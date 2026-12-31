// Takes a person's message and gets it answered. What will be sent is saved
// before it is sent, and no request is ever sent again by itself.
import { randomUUID } from "node:crypto"
import { callsOf, EngineError, runTurn, type Answer, type Request, type Tool as Described, type ToolCall, type ToolResult, type Turn, type Wait } from "@fenir/engine"
import type { Choice, Message, ModelRef, State } from "@fenir/protocol"
import { addDid, cutOff, goalOf, nextN, nextTime as laterThan, owed, readTo, titleOf, touch, type Chats, type DidId } from "./chats.ts"
import { Refused } from "./commands.ts"
import { addedTo, contextOf, joined, turnsOf, type Fit, type For } from "./context.ts"
import { dayIn } from "./days.ts"
import type { MemoryRow } from "./memory/rank.ts"
import { changesIn, forgotIn, readable } from "./memory/readable.ts"
import type { Boundary } from "./memory/boundary.ts"
import type { Models } from "./models.ts"
import { note } from "./notices/store.ts"
import { markFor, readOutside } from "./outside.ts"
import { profileOf } from "./profile.ts"
import type { Kept } from "./kept/store.ts"
import { waitsForFiles } from "./kept/rows.ts"
import { codesOf, tell } from "./kept/told.ts"
import { limitsOf, nextOf } from "./reader/next.ts"
import type { Reader } from "./reader/run.ts"
import { beginOf, inUse, sentFrom, waiting as ready } from "./reader/summaries.ts"
import { learnsNow } from "./skills/save.ts"
import type { SkillRef } from "./skills/shown.ts"
import type { SkillUse } from "./skills/use.ts"
import { NotFound, transaction, type Access, type Db } from "./storage.ts"
import type { End, Tasks } from "./tasks.ts"
import { estimate, settle, sumOf, type How } from "./tokens.ts"
import type { Updates } from "./updates.ts"

const saveEveryMs = 1000
/** How often the model can ask for tools in one answer. Then it has to answer without. */
const mostRounds = 8

/** Something that a model can do while it answers. It ends at the signal, and closes what it had open. It gets the asking person's own access and the chat from the server, whatever the model says. `did`: what the person is shown of it. A `Refused` that it throws is told to the model. `outside`: it reads something that doesn't come from this person or from Fenir, see outside.ts. `there`: whether a model gets it in this chat now. Without that it always does. `skill`: what it gave is this of a skill, whose text is never saved with the chat. `work`: a task has it, and no others. A bot can start tasks as long as one of them would be there with `true`. With "too" it isn't worth one by itself, with "learning" a task has it only while it answers "/learn", and with "only" nothing else has it. */
export type Tool = Described & { outside?: true; there?(a: Access, chat: string): boolean; work?: true | "too" | "learning" | "only"; run(a: Access, chat: string, input: Record<string, unknown>, signal: AbortSignal): Promise<Given> }
type Given = ToolResult & { did?: DidId; skill?: SkillRef }
const waits: Record<Wait["wait"], string> = {
  "plan-limit": "Your ChatGPT plan has reached its limit. Try again later, or choose another model.",
  "plan-unavailable": "Your ChatGPT plan can't be used right now. Try again later, or choose another model.",
}

/** A task that has to wait, or was stopped, ends its loop with this. Nothing went wrong. */
const paused = new Error("paused")

/** Ends an answer. Without a count no model read anything, so there is nothing to say about where it began. */
function close(db: Db, message: string, o: { text: string; state: State; problem?: string | undefined; until?: number | undefined; kept?: string | undefined }): void {
  const count = sumOf(db, message)
  db.prepare("UPDATE messages SET n = ?, text = ?, state = ?, problem = ?, until = ?, count = ?, kept = ?, since = CASE WHEN ? THEN since END WHERE id = ?")
    .run(nextN(db), o.text, o.state, o.problem ?? null, o.until ?? null, count ? JSON.stringify(count) : null, o.kept ?? null, count ? 1 : 0, message)
}

/** An answer that is being written. `id`: its last request, and `sent`: whether that is still open. `text`: all that the person sees, and `before`: what of it was there before that request. `forgot`: how often its bot had forgotten something, or a skill had changed, when that request was made, and `began`: how often it had forgotten something when the answer began. `looking`: what is remembered about it and which skills fit, until that is there and the first request is made. `step`: the one that runs, by its number in `step_counts`. */
type Found = { memories: MemoryRow[] | undefined; skills: string[] }
type Begun = { looking?: () => Promise<Found>; forgot: number; began: number; id: string; sent: boolean; message: string; ref: Choice; request: Request; before: string; text: string; rounds: number; step?: number }

/** Who answers in a chat, and with what. */
export const asksOf = (chats: Chats, models: Models, tools: Tool[] = [], skills?: Pick<SkillUse, "list">) => (a: Access, chat: string, ref: Choice): For => {
  const db = chats.open(a), { asked, kind, bot } = db.prepare("SELECT c.kind, c.bot, t.asked FROM chats c LEFT JOIN tasks t ON t.chat = c.id WHERE c.id = ?").get(chat) as { kind: string; bot: string; asked: string | null }
  const has = ({ work }: Tool) => (kind !== "task" ? work !== "only" : work === "learning" ? learnsNow(db, chat) : work)
  const mine = tools.filter((t) => has(t) && (t.there?.(a, chat) ?? true)), able = mine.length > 0 && models.takesTools(a, ref), { name, personality, instructions } = chats.bot(a, bot), read = readable(db)
  // It gets only what it is about. The messages it came from can be gone by now.
  const task = asked === null ? {} : { task: { goal: goalOf(db, chat), asked: (JSON.parse(asked) as string[]).flatMap((id) => { const m = db.prepare("SELECT text FROM messages WHERE id = ? AND sender = 'person'").get(id); return m ? [[read(id, m.text as string), ...codesOf(db, id)].filter((x) => x).join("\n")] : [] }) } }
  return { bot: { name, personality, instructions, profile: profileOf(db) }, ...task, ref, context: models.known(a, ref).context, tools: able ? mine.map(({ name, description, input }) => ({ name, description, input })) : [], ...(skills && able && mine.some((t) => t.name === "skill") ? { skills: skills.list(a, chat) } : {}) }
}

export function openAnswers(chats: Chats, models: Models, updates: Updates, reader: Pick<Reader, "look" | "drop">, tasks: Tasks, now: () => number = Date.now, tools: Tool[] = [], memory?: Pick<Boundary, "before" | "give" | "ended">, kept?: Pick<Kept, "attach">, skills?: Omit<SkillUse, "tool" | "changed">) {
  /** Apps make the IDs of chats, so two spaces can have the same one. */
  const key = (space: string, chat: string) => `${space}/${chat}`
  /** By `key`: the chats that are being answered. `writing`: the answer that is on its way, and what gives up on it. */
  const running = new Map<string, { writing: Begun | undefined; stop: AbortController }>()
  let closed = false
  const settled = (db: Db, id: string, text: string, how: How) => models.counted(id, settle(db, id, text, how))

  // Whatever was being written when the server stopped is as far as it got, also if that was in a tool or between two requests. No tool runs again.
  chats.onOpen((db) => transaction(db, () => {
    for (const { id, message, purpose } of db.prepare("SELECT id, message, purpose FROM requests WHERE state = 'sent'").all() as { id: string; message: string | null; purpose: string }[]) {
      const m = purpose === "chat" && message !== null ? db.prepare("SELECT text FROM messages WHERE id = ?").get(message) : undefined
      settled(db, id, m ? addedTo(joined(turnsOf(db, message!)), m.text as string) : "", { state: "lost", ended: now() })
    }
    for (const { id, chat, text } of db.prepare("SELECT id, chat, text FROM messages WHERE state = 'writing'").all() as { id: string; chat: string; text: string }[]) {
      close(db, id, { text, state: "interrupted", problem: cutOff })
      if (!tasks.is(db, chat)) note(db, id, "interrupted", now())
      touch(db, chat)
    }
  }))

  const nextTime = (db: Db, chat: string) => laterThan(db, chat, now())

  const by = asksOf(chats, models, tools, skills)
  function fitting<T extends Fit>(a: Access, ref: ModelRef, fit: T): T {
    if (fit.full) throw new Refused(`This message is too long for ${models.find(a, ref)?.name}. Make it shorter, or choose a model with more room.`)
    return fit
  }
  /** What the model gets next, or a refusal that says why it can't. Asked before each request, also between two rounds of an answer, which `answering` is then. */
  function next(db: Db, a: Access, chat: string, ref: Choice, answering?: string): { fit: ReturnType<typeof nextOf>; request: Request } {
    const fit = fitting(a, ref, nextOf(db, chat, by(a, chat, ref), limitsOf(db, ref, models.known(a, ref)), now(), answering))
    return { fit, request: { model: ref.model, system: fit.system, messages: fit.messages, tools: fit.tools } }
  }

  /** Saves the request that is sent next. */
  function enter(db: Db, chat: string, message: string, ref: ModelRef, fit: ReturnType<typeof nextOf>): string {
    const id = randomUUID()
    db.prepare("INSERT INTO requests (id, chat, message, account, model, purpose, estimate, started, summary, began, raw) VALUES (?, ?, ?, ?, ?, 'chat', ?, ?, ?, ?, ?)")
      .run(id, chat, message, ref.account, ref.model, fit.estimate, now(), fit.summary, fit.began, fit.raw)
    markFor(db, message, fit)
    skills?.keepList(db, chat, fit.summary)
    return id
  }
  /** What the person said since the last answer, and from when on messages were sent for that. */
  function askedIn(db: Db, chat: string, answer?: string): { message: string; text: string; start: number } | undefined {
    const last = db.prepare("SELECT id, created FROM messages m WHERE chat = ? AND sender = 'model' AND EXISTS (SELECT 1 FROM requests WHERE message = m.id) ORDER BY created DESC LIMIT 1").get(chat) as { id: string; created: number } | undefined
    const asks = db.prepare("SELECT id, text FROM messages WHERE chat = ? AND created > ? AND created < coalesce((SELECT created FROM messages WHERE id = ?), 9e15) AND sender = 'person' ORDER BY created").all(chat, last?.created ?? -1, answer ?? null) as { id: string; text: string }[], read = readable(db)
    return asks.length ? { message: asks.at(-1)!.id, text: asks.map((m) => read(m.id, m.text)).filter((x) => x).join("\n\n"), start: last ? sentFrom(db, last.id) : 0 } : undefined
  }
  /**
   * What the model gets for a new answer. The first time that a message is sent, what the bot remembers about it is saved
   * with it. After that it goes out as it was. If the chat, or what came after its summary, only fits without that, it goes without.
   * `found`: what was found for it before. `answer`: the one that is about to be written, if it is saved already.
   */
  function withMemory(db: Db, a: Access, chat: string, ref: Choice, found?: Found, answer?: string): ReturnType<typeof next> {
    const asked = askedIn(db, chat, answer)
    if (!asked || !(memory || skills) || tasks.is(db, chat)) return next(db, a, chat, ref, answer)
    const { message, text, start } = asked
    const without = () => { for (const table of ["given", "skill_hints"]) db.prepare(`DELETE FROM ${table} WHERE message = ?`).run(message); return next(db, a, chat, ref, answer) }
    const give = (from: number, summary: string | null) => { memory?.give(a, chat, message, text, from, found?.memories); skills?.hint(db, chat, message, found?.skills ?? [], from, summary) }
    try {
      give(start, inUse(db, chat)?.id ?? null)
      const first = next(db, a, chat, ref, answer), begins = beginOf(db, first.fit.since, first.fit.summary)
      if (begins === start) return first
      give(begins, first.fit.summary) // what was left out with the old messages, or is in the summary now, counts as not sent
      const { fit, request } = next(db, a, chat, ref, answer), short = inUse(db, chat)
      // What neither the summary nor the messages have would be lost to the model.
      return short && (fit.since !== undefined || fit.summary !== short.id) ? without() : { fit, request }
    } catch (e) {
      if (!(e instanceof Refused)) throw e
      return without()
    }
  }
  /** What it gives, without what it saves: until the request is there, a summary that waits isn't in use. In a transaction. */
  function wouldBe<T>(db: Db, run: () => T): T {
    db.exec("SAVEPOINT look")
    try { return run() } finally { db.exec("ROLLBACK TO look; RELEASE look") }
  }
  /** Saves an answer that is still empty, and the request for it unless that waits for what is remembered. Then a message that is too long is refused all the same. */
  function begin(db: Db, a: Access, chat: string): Begun {
    const ref = chats.modelOf(a, chat)!
    tell(db, chat, { reads: by(a, chat, ref).tools!.some((t) => t.name === "read"), room: models.known(a, ref).context ?? null })
    const asked = tasks.is(db, chat) ? undefined : askedIn(db, chat), memories = asked && memory?.before(a, chat, asked.text), fits = asked && skills?.before(a, chat, asked.text)
    const looking = memories || fits ? async (): Promise<Found> => { const [m, s] = await Promise.all([memories?.(), fits?.()]); return { memories: m, skills: s ?? [] } } : undefined
    const { fit, request } = looking ? wouldBe(db, () => next(db, a, chat, ref)) : withMemory(db, a, chat, ref), message = randomUUID(), created = nextTime(db, chat), forgot = changesIn(db, chat)
    touch(db, chat)
    db.prepare("INSERT INTO messages (id, chat, n, created, text, sender, account, model, state, since) VALUES (?, ?, ?, ?, '', 'model', ?, ?, 'writing', ?)").run(message, chat, nextN(db), created, ref.account, ref.model, looking ? null : fit.since ?? null)
    const b = { message, ref, request, before: "", text: "", rounds: 0, forgot, began: forgotIn(db, chat) }
    return looking ? { ...b, id: "", sent: false, looking } : { ...b, id: enter(db, chat, message, ref, fit), sent: true }
  }
  /** Saves the first request of an answer that waited for it. What was found before something was forgotten isn't used. */
  function firstRequest(db: Db, a: Access, chat: string, b: Begun, found: Found): void {
    const forgot = changesIn(db, chat), { fit, request } = withMemory(db, a, chat, b.ref, forgot === b.forgot ? found : undefined, b.message)
    delete b.looking
    db.prepare("UPDATE messages SET since = ? WHERE id = ?").run(fit.since ?? null, b.message)
    Object.assign(b, { id: enter(db, chat, b.message, b.ref, fit), sent: true, request, forgot, began: forgotIn(db, chat) })
  }
  /** Saves the next request of the same answer, which has what the tools gave. */
  function goOn(db: Db, a: Access, chat: string, b: Begun): void {
    const { fit, request } = next(db, a, chat, b.ref, b.message)
    db.prepare("UPDATE messages SET since = ? WHERE id = ?").run(fit.since ?? null, b.message)
    Object.assign(b, { id: enter(db, chat, b.message, b.ref, fit), sent: true, forgot: changesIn(db, chat), request: { ...request, ...(b.rounds >= mostRounds && !tasks.is(db, chat) ? { answerNow: true } : {}) } })
  }

  /** Whether there is something to answer now, and all that came with it is there. */
  const waiting = (db: Db, chat: string) => owed(db, chat) && !waitsForFiles(db, chat, tasks.is(db, chat)) && tasks.may(db, chat)

  /** Sends one request, and keeps what comes back as it comes. */
  async function ask(db: Db, a: Access, chat: string, b: Begun, signal: AbortSignal): Promise<Answer | Wait> {
    let saving: NodeJS.Timeout | undefined
    const save = () => { saving = undefined; db.prepare("UPDATE messages SET text = ? WHERE id = ?").run(b.text, b.message) }
    const { model: _, ...request } = b.request
    const stopped = Promise.withResolvers<never>()
    const stop = () => stopped.reject(signal.reason)
    signal.addEventListener("abort", stop, { once: true })
    try {
      // Whoever stops it can go on at once, however long the provider takes to let go.
      return await Promise.race([stopped.promise, models.ask(a, b.ref, {
        ...request, id: b.id, signal,
        write(text) {
          if (closed || signal.aborted || !text) return
          const at = b.text.length, live = chats.live.get(b.message)
          if (at && b.text === b.before) text = `\n\n${text}`
          b.text += text
          if (live) live.text = b.text
          if (!at) { touch(db, chat); chats.saved(a.space) }
          updates.text(a.space, { kind: "text", chat, message: b.message, at, text })
          saving ??= setTimeout(save, saveEveryMs)
        },
        heard({ id: theirs, tokens: t }) {
          if (closed || signal.aborted) return
          db.prepare("UPDATE requests SET provider_id = coalesce(?, provider_id), input = coalesce(?, input), output = coalesce(?, output), cached = coalesce(?, cached) WHERE id = ?")
            .run(theirs ?? null, t?.input ?? null, t?.output ?? null, t?.cached ?? null, b.id)
        },
      })])
    } finally { clearTimeout(saving); signal.removeEventListener("abort", stop) }
  }

  /** Saves how an answer ended, and its last request if that is still open. */
  function finish(db: Db, a: Access, chat: string, b: Begun, how: How, end: Parameters<typeof close>[2] & Pick<End, "wait" | "pause">): void {
    transaction(db, () => {
      touch(db, chat)
      if (b.sent) settled(db, b.id, addedTo(b.before, end.text), how)
      // One that was written while something was forgotten can have that in its thoughts and in what its tools gave. So only what the person sees of it stays, without that.
      const clean = forgotIn(db, chat) === b.began, said = tasks.saidIn(db, chat, b.message)
      if (!clean) db.prepare("DELETE FROM parts WHERE message = ?").run(b.message)
      // What the model read for its last words can have been changed since. They stay, and its thoughts don't.
      close(db, b.message, clean && changesIn(db, chat) === b.forgot ? end : { ...end, kept: undefined })
      memory?.ended(a, b.message) // first, since a task's report repeats what it says
      if (!tasks.ended(db, chat, b.message, { ...end, said: clean || !said ? said : { ...said, left: null }, canSay: b.request.tools.length > 0 })) note(db, b.message, end.state, now())
      if (how.state === "stopped") readTo(db, chat)
    }) // the finished answer is the last an app hears
    chats.live.delete(b.message)
    chats.saved(a.space)
    reader.look(a, chat)
  }

  function failed(db: Db, a: Access, chat: string, b: Begun, e: unknown): void {
    const known = e instanceof EngineError || e instanceof Refused
    if (!known) console.error(`An answer failed: ${(e as Error).name}`)
    const problem = known ? e.message : "Something went wrong on the server."
    const state = b.text ? "interrupted" : "failed"
    // Only "failed" comes after something was sent.
    finish(db, a, chat, b, { state, ended: now(), refused: e instanceof Refused || (e instanceof EngineError && e.reason !== "failed") }, { text: b.text, state, problem })
  }

  /** Answers with why nothing was asked. */
  function refuse(db: Db, a: Access, chat: string, problem: string): void {
    const ref = chats.modelOf(a, chat)!
    transaction(db, () => {
      const message = randomUUID()
      touch(db, chat)
      db.prepare("INSERT INTO messages (id, chat, n, created, text, sender, account, model, state, problem) VALUES (?, ?, ?, ?, '', 'model', ?, ?, 'failed', ?)").run(message, chat, nextN(db), nextTime(db, chat), ref.account, ref.model, problem)
      if (!tasks.ended(db, chat, message, { state: "failed", text: "", problem })) note(db, message, "failed", now())
    })
    chats.saved(a.space)
  }

  /** Ends the answer that is on its way as stopped, whatever the provider still sends. */
  function halt(db: Db, a: Access, chat: string): void {
    const r = running.get(key(a.space, chat)), b = r?.writing
    if (!r || !b) return
    finish(db, a, chat, b, { state: "stopped", ended: now() }, { text: b.text, state: "stopped" })
    r.writing = undefined
    r.stop.abort()
  }

  const toolOf = (c: ToolCall) => tools.find((t) => t.name === c.name)
  /** Counts a step of an answer from here on. Its row says nothing of an end until there is one. A name that a model made up isn't saved. */
  function step(db: Db, message: string, c: ToolCall): number {
    return Number(db.prepare("INSERT INTO step_counts (message, nr, tool, started) SELECT ?1, coalesce(max(nr), 0) + 1, ?2, ?3 FROM step_counts WHERE message = ?1 RETURNING nr").get({ 1: message, 2: toolOf(c)?.name ?? "unknown", 3: now() })!.nr)
  }

  /** Saves a turn in which the model asked for tools, with its calls, before any of them runs. */
  function called(db: Db, chat: string, b: Begun, said: Answer, calls: ToolCall[]): void {
    const text = joined([b.before, said.text])
    transaction(db, () => {
      settled(db, b.id, said.text, { state: "done", ended: now(), tokens: said.tokens })
      db.prepare("UPDATE messages SET text = ? WHERE id = ?").run(text, b.message)
      if (changesIn(db, chat) !== b.forgot) return // none of them runs, and the model is asked anew
      let nr = Number(db.prepare("SELECT coalesce(max(nr), 0) AS nr FROM parts WHERE message = ?").get(b.message)!.nr)
      db.prepare("INSERT INTO parts (message, nr, kept, text) VALUES (?, ?, ?, ?)").run(b.message, ++nr, said.kept, said.text)
      for (const c of calls) {
        const outside = toolOf(c)?.outside ?? false
        db.prepare("INSERT INTO parts (message, nr, text, call, name, input, outside) VALUES (?, ?, '', ?, ?, ?, ?)").run(b.message, ++nr, c.id, c.name, JSON.stringify(c.input), Number(outside))
        if (outside) readOutside(db, b.message)
      }
    })
    Object.assign(b, { sent: false, before: text, text, rounds: b.rounds + 1 })
  }

  /** Runs one tool. What went wrong in it is told to the model, and to the log only what kind of thing it was. */
  async function runTool(a: Access, chat: string, c: ToolCall, signal: AbortSignal): Promise<Given> {
    try { return await toolOf(c)!.run(a, chat, c.input, signal) } catch (e) {
      if (signal.aborted) throw e // nobody waits for it any more
      if (e instanceof Refused || e instanceof NotFound) return { text: e.message, failed: true }
      console.error(`A tool failed: ${(e as Error).name}`)
      return { text: "Something went wrong on the server. It isn't known whether this took effect.", failed: true }
    }
  }

  /** Answers until nothing in the chat waits for one. `first` is saved already. */
  async function answerAll(db: Db, a: Access, chat: string, first?: Begun): Promise<void> {
    const r = { writing: undefined as Begun | undefined, stop: new AbortController() }
    let next: Begun | undefined = first
    running.set(key(a.space, chat), r)
    const turn = ({ signal }: AbortController): Turn => ({
      async build() {
        signal.throwIfAborted()
        const why = r.writing && tasks.pause(db, chat, r.writing.message, models.known(a, r.writing.ref).context)
        if (why) {
          const b = r.writing!
          finish(db, a, chat, b, { state: "done", ended: now() }, { text: b.text, state: why === "steer" ? "steered" : "done", ...(why === "end" ? {} : { pause: why }) })
          r.writing = undefined
        }
        if (r.writing) {
          transaction(db, () => goOn(db, a, chat, r.writing!))
          return r.writing.request
        }
        if (!next && !tasks.may(db, chat)) throw paused
        const b = next ?? transaction(db, () => begin(db, a, chat))
        next = undefined
        r.writing = b
        chats.live.set(b.message, { space: a.space, chat, text: "" })
        chats.saved(a.space)
        if (b.looking) {
          const stopped = Promise.withResolvers<never>(), stop = () => stopped.reject(signal.reason)
          signal.addEventListener("abort", stop, { once: true })
          const found = await Promise.race([stopped.promise, b.looking()]).finally(() => signal.removeEventListener("abort", stop))
          signal.throwIfAborted()
          transaction(db, () => firstRequest(db, a, chat, b, found))
        }
        return b.request
      },
      ask: () => ask(db, a, chat, r.writing!, signal),
      async save(said) {
        if (closed || signal.aborted) return "done" // it is saved already, or the next start finds it as it was
        const b = r.writing!, calls = callsOf(b.request, said)
        if (calls.length) { called(db, chat, b, said, calls); return "more" }
        // A provider refuses a chat with a call that nobody answered. So a call that doesn't run isn't kept, only what was said beside it.
        const stray = said.calls.length > 0, how: How = { state: "done", ended: now(), tokens: said.tokens }, text = joined([b.before, said.text])
        if (stray && !said.text && !said.cut) finish(db, a, chat, b, { ...how, state: "failed" }, { text, state: text ? "interrupted" : "failed", problem: b.request.tools.length ? "The model went on using tools instead of answering." : "The model tried to use a tool instead of answering, and there are none here." })
        else finish(db, a, chat, b, how, { text, state: said.cut ? "too-long" : "done", ...(stray ? {} : { kept: said.kept }) })
        r.writing = undefined
        return waiting(db, chat) ? "more" : "done"
      },
      async runTool(c) {
        // Something was forgotten, or a skill changed, since the model was asked. What it wants to do could bring that back, and it gets to decide anew.
        const b = r.writing!
        b.step = step(db, b.message, c)
        if (changesIn(db, chat) !== b.forgot) return { text: "This didn't run.", failed: true }
        const stopped = Promise.withResolvers<never>(), stop = () => stopped.reject(signal.reason)
        signal.addEventListener("abort", stop, { once: true })
        // What a stopped one still gives is dropped: the model hears that nobody knows how it ended.
        try {
          const given = await Promise.race([stopped.promise, runTool(a, chat, c, signal)])
          if (given.did?.kind === "forgot" || (given.skill && "saved" in given.skill)) b.forgot = changesIn(db, chat) // it did that itself, so what else it asked for still goes
          return given
        } finally { signal.removeEventListener("abort", stop) }
      },
      async saveResult(c, given: Given) {
        signal.throwIfAborted()
        const b = r.writing!, { message } = b
        transaction(db, () => {
          const nr = b.step ?? step(db, message, c) // one that couldn't run has no row yet
          db.prepare("UPDATE step_counts SET ms = max(0, ? - started), failed = ?, tokens = ? WHERE message = ? AND nr = ?").run(now(), Number(given.failed ?? false), given.skill && "open" in given.skill ? given.skill.size : estimate(given.text), message, nr)
          delete b.step
          // In order, since a model can give two calls the same ID.
          db.prepare("UPDATE parts SET result = ?2, failed = ?3, skill = ?4 WHERE message = ?1 AND nr = (SELECT min(nr) FROM parts WHERE message = ?1 AND call IS NOT NULL AND result IS NULL)").run({ 1: message, 2: given.text, 3: Number(given.failed ?? false), 4: given.skill ? JSON.stringify(given.skill) : null })
          if (given.did) addDid(db, message, given.did)
        })
        if (given.did) chats.saved(a.space)
        reader.look(a, chat) // one answer can fill the room by itself
      },
    })
    try {
      do {
        const stop = r.stop = new AbortController()
        try {
          const end = await runTurn(turn(stop), stop.signal), b = r.writing
          if (end !== "done" && b && !closed) finish(db, a, chat, b, { state: "failed", ended: now(), refused: true }, { text: b.text, state: b.text ? "interrupted" : "failed", problem: waits[end.wait], until: end.until, wait: true })
        } catch (e) {
          if (closed) return
          if (r.writing) failed(db, a, chat, r.writing, e)
          else if (e instanceof Refused) refuse(db, a, chat, e.message)
          else if (e !== paused && !stop.signal.aborted) throw e
        }
        r.writing = undefined
      } while (!closed && waiting(db, chat))
    } catch (e) {
      if (!closed && !(e instanceof NotFound)) console.error(`An answer couldn't be saved: ${(e as Error).name} ${(e as NodeJS.ErrnoException).code ?? ""}`)
    } finally {
      running.delete(key(a.space, chat)) // right after the last look, so that no message comes between
      if (!closed) try { tasks.next(a) } catch (e) { console.error(`Tasks couldn't go on: ${(e as Error).name}`) }
    }
  }

  tasks.use({
    /** It is its turn. What it has to answer is saved. */
    wake(a, chat) {
      const db = chats.open(a)
      if (closed || running.has(key(a.space, chat)) || !waiting(db, chat)) return // whoever answers it looks again at the end
      let first: Begun
      try { first = transaction(db, () => begin(db, a, chat)) } catch (e) { if (!(e instanceof Refused)) throw e; refuse(db, a, chat, e.message); return }
      void answerAll(db, a, chat, first)
    },
    halt: (a, chat) => halt(chats.open(a), a, chat),
    pick: (db, chat, message, ids) => skills?.pick(db, chat, message, ids),
  })

  return {
    /** Saves a person's message, and answers it once its files are there. The same ID again gives back what was saved and does nothing more. */
    /** `zone`: where the person is, for which day it is there. `files`: the IDs of those that they added. `skills`: those that it is to be answered with. */
    send(a: Access, chat: string, id: string, text: string, zone = "UTC", o: { files?: string[]; skills?: string[] } = {}): Message {
      const files = [...new Set(o.files)]
      if (!text.trim() && !files.length) throw new Refused("There is no text in this message.")
      const db = chats.open(a), { kind, bot } = chats.get(a, chat), at = key(a.space, chat)
      let first: Begun | undefined, attached: (() => void) | undefined
      transaction(db, () => {
        const known = db.prepare("SELECT chat, text, sender FROM messages WHERE id = ?").get(id) as { chat: string; text: string; sender: Message["from"] } | undefined
        if (known) {
          const had = db.prepare("SELECT file FROM message_files WHERE message = ? ORDER BY nr").all(id) // one that was deleted since has no ID any more
          if (known.chat !== chat || known.text !== text || known.sender !== "person" || had.length !== files.length || had.some((f, i) => f.file !== null && f.file !== files[i])) throw new Refused("Another message already has this ID.")
          return
        }
        if (!chats.modelOf(a, chat)) throw new Refused("Choose a model first.")
        // What is in a file wasn't written by the person, or nobody knows.
        const created = nextTime(db, chat)
        db.prepare("INSERT INTO messages (id, chat, n, created, text, sender, day, outside) VALUES (?, ?, ?, ?, ?, 'person', ?, ?)").run(id, chat, nextN(db), created, text, dayIn(zone, now()), files.length ? 2 : 0)
        attached = kept?.attach(db, a, id, bot, files)
        if (o.skills?.length) skills?.pick(db, chat, id, o.skills)
        db.prepare("UPDATE chats SET n = ?, active = ?, title = CASE title WHEN '' THEN ? ELSE title END WHERE id = ?").run(nextN(db), now(), kind === "session" ? titleOf(text.trim() ? text : db.prepare("SELECT name FROM message_files WHERE message = ? AND nr = 0").get(id)!.name as string) : "", chat)
        readTo(db, chat) // whoever goes on has read what was there
        if (kind === "task") tasks.said(db, chat, created)
        if (!running.has(at) && kind !== "task" && waiting(db, chat)) first = begin(db, a, chat)
        else { // what is still being written isn't in it yet, or a file isn't
          const ref = chats.modelOf(a, chat)!
          fitting(a, ref, contextOf(db, chat, by(a, chat, ref))) // a summary that leaves no room for it won't be sent
        }
      })
      attached?.()
      if (first) void answerAll(db, a, chat, first)
      else chats.saved(a.space)
      if (kind === "task") tasks.next(a)
      return chats.message(a, chat, id)
    },
    /** A file came, or won't, so what waited for it may be answered now. */
    look(a: Access, chat: string): void {
      const db = chats.open(a)
      if (!closed && tasks.is(db, chat)) return tasks.next(a)
      if (!closed && !running.has(key(a.space, chat)) && waiting(db, chat) && chats.modelOf(a, chat)) void answerAll(db, a, chat)
    },
    /**
     * Whether a chat needs a summary before it fits this model. Then it goes on with the one it has until there is one.
     * Throws if not even its last exchange fits, or the model can't answer that way. Null: its bot's.
     */
    checkModel(a: Access, chat: string, model: Choice | null): { later: boolean } {
      if (model) models.check(a, model)
      const ref = chats.wouldUse(a, chat, model), has = chats.modelOf(a, chat), found = ref && models.find(a, ref), db = chats.open(a)
      // The same model in another way takes no more room, and sending says it if there is none.
      if (!found?.context || (has?.account === ref!.account && has.model === ref!.model)) return { later: false }
      const fit = contextOf(db, chat, by(a, chat, ref!), { all: true, summary: ready(db, chat) ?? inUse(db, chat) })
      if (contextOf(db, chat, by(a, chat, ref!), { all: true }).full) throw new Refused(`This session is too long for ${found.name}. Choose a model with more room, or start a new session with it.`)
      // Without a model that can make one now, it goes on with the newest messages that fit.
      return { later: (!!fit.full || fit.needs > limitsOf(db, ref!, models.known(a, ref!)).room) && !!has && !!models.find(a, has) }
    },
    /** Ends an answer where it is. One that has ended stays as it is, so that a stop that came late does no harm to the next. */
    stop(a: Access, chat: string, message: string): Message {
      const db = chats.open(a), m = chats.message(a, chat, message)
      if (m.from !== "model") throw new Refused("Only an answer can be stopped.")
      if (running.get(key(a.space, chat))?.writing?.message === message) halt(db, a, chat)
      return chats.message(a, chat, message)
    },
    /**
     * Asks again after `message`, the last in its chat: an answer that didn't get to its end, or
     * something the person said that was never answered. Gives the new answer. If there is one
     * already, because the same was asked twice, it gives that and does nothing more.
     */
    again(a: Access, chat: string, message: string): Message {
      const db = chats.open(a), m = chats.message(a, chat, message)
      if (tasks.is(db, chat)) throw new Refused("Write to the task to go on with it.")
      const after = db.prepare("SELECT id, sender FROM messages WHERE chat = ? AND created > ? AND NOT (sender = 'fenir' AND wakes = 0) ORDER BY created LIMIT 1").get(chat, m.created) as { id: string; sender: Message["from"] } | undefined
      if (after?.sender === "model") return chats.message(a, chat, after.id)
      if (after) throw new Refused("The chat has gone on since.")
      if (m.from === "model" && !["stopped", "interrupted", "failed"].includes(m.state)) throw new Refused(m.state === "writing" ? "This answer is still being written." : "This answer is finished.")
      if (running.has(key(a.space, chat))) throw new Refused("Fenir is answering this now.")
      if (!chats.modelOf(a, chat)) throw new Refused("Choose a model first.")
      const first = transaction(db, () => {
        db.prepare("UPDATE chats SET active = ? WHERE id = ?").run(now(), chat) // it moves up in the list, as when they write
        readTo(db, chat)
        return begin(db, a, chat)
      })
      void answerAll(db, a, chat, first)
      return chats.message(a, chat, first.message)
    },
    /** Stops what is being written in a chat that was just deleted. */
    drop(a: Access, chat: string): void {
      halt(chats.open(a), a, chat)
      reader.drop(a, chat)
    },
    close(): void {
      closed = true
      for (const r of running.values()) r.stop.abort()
    },
  }
}
export type Answers = ReturnType<typeof openAnswers>
