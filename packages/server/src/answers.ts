// Takes a person's message and gets it answered. What will be sent is saved
// before it is sent, and no request is ever sent again by itself.
import { randomUUID } from "node:crypto"
import { callsOf, EngineError, runTurn, type Answer, type Request, type Tool as Described, type ToolCall, type ToolResult, type Turn, type Wait } from "@fenir/engine"
import type { Choice, Message, ModelRef, State } from "@fenir/protocol"
import { nextN, readTo, titleOf, touch, type Chats, type DidId } from "./chats.ts"
import { Refused } from "./commands.ts"
import { addedTo, contextOf, fits, joined, turnsOf, type Fit, type For } from "./context.ts"
import { dayIn } from "./days.ts"
import type { Memory } from "./memory/store.ts"
import type { Models } from "./models.ts"
import { note } from "./notices/store.ts"
import { profileOf } from "./profile.ts"
import { NotFound, transaction, type Access, type Db } from "./storage.ts"
import { settle, sumOf, type How } from "./tokens.ts"
import type { Updates } from "./updates.ts"

const saveEveryMs = 1000
/** How often the model can ask for tools in one answer. Then it has to answer without. */
const mostRounds = 8

/** Something that a model can do while it answers. It gets the asking person's own access and the chat from the server, whatever the model says. `did`: what the person is shown of it. A `Refused` that it throws is told to the model. `outside`: it reads something that doesn't come from this person or from Fenir. */
export type Tool = Described & { outside?: true; run(a: Access, chat: string, input: Record<string, unknown>): Promise<ToolResult & { did?: DidId }> }
const waits: Record<Wait["wait"], string> = {
  "plan-limit": "Your ChatGPT plan has reached its limit. Try again later, or choose another model.",
  "plan-unavailable": "Your ChatGPT plan can't be used right now. Try again later, or choose another model.",
}

/** Ends an answer. Without a count no model read anything, so there is nothing to say about where it began. */
function close(db: Db, message: string, o: { text: string; state: State; problem?: string | undefined; until?: number | undefined; kept?: string | undefined }, now: number): void {
  const count = sumOf(db, message)
  const { changes } = db.prepare("UPDATE messages SET n = ?, text = ?, state = ?, problem = ?, until = ?, count = ?, kept = ?, since = CASE WHEN ? THEN since END WHERE id = ?")
    .run(nextN(db), o.text, o.state, o.problem ?? null, o.until ?? null, count ? JSON.stringify(count) : null, o.kept ?? null, count ? 1 : 0, message)
  if (changes) note(db, message, o.state, now)
}

/** An answer that is being written. `id`: its last request, and `sent`: whether that is still open. `text`: all that the person sees, and `before`: what of it was there before that request. */
type Begun = { id: string; sent: boolean; message: string; ref: Choice; request: Request; before: string; text: string; rounds: number }

export function openAnswers(chats: Chats, models: Models, updates: Updates, now: () => number = Date.now, tools: Tool[] = [], give?: Memory["give"]) {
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
      close(db, id, { text, state: "interrupted", problem: "Fenir stopped while this was being written." }, now())
      touch(db, chat)
    }
  }))

  /** Later than every other message of its chat, also when the clock was set back. */
  const nextTime = (db: Db, chat: string) => Math.max(now(), Number(db.prepare("SELECT max(created) AS last FROM messages WHERE chat = ?").get(chat)!.last ?? 0) + 1)

  /** Who answers in a chat, and with what. */
  function by(a: Access, chat: string, ref: ModelRef): For {
    const { bot, kind } = chats.get(a, chat), able = tools.length > 0 && models.takesTools(a, ref)
    const { name, personality, instructions } = chats.bot(a, bot)
    return { bot: { name, kind, personality, instructions, profile: profileOf(chats.open(a)) }, ref, context: models.find(a, ref)?.context, tools: able ? tools.map(({ name, description, input }) => ({ name, description, input })) : [] }
  }
  /** What the model gets next, or a refusal that says why it can't. Asked before each request, also between two rounds of an answer, which `answering` is then. */
  function fitting(db: Db, a: Access, chat: string, ref: ModelRef, answering?: string): Omit<Fit, "full"> {
    const { full, ...fit } = contextOf(db, chat, by(a, chat, ref), answering), name = models.find(a, ref)?.name
    if (full === "message") throw new Refused(`This message is too long for ${name}. Make it shorter, or choose a model with more room.`)
    if (full === "chat") throw new Refused(`This session is too long for ${name}. Start a new session, or choose a model with more room.`)
    return fit
  }

  /** Saves the request that is sent next. */
  function enter(db: Db, chat: string, message: string, ref: ModelRef, estimate: number): string {
    const id = randomUUID()
    db.prepare("INSERT INTO requests (id, chat, message, account, model, purpose, estimate, started) VALUES (?, ?, ?, ?, ?, 'chat', ?, ?)").run(id, chat, message, ref.account, ref.model, estimate, now())
    return id
  }
  /**
   * What the model gets for a new answer. The first time that a message is sent, what the bot remembers about it is saved
   * with it. After that it goes out as it was. If the chat only fits without that, it goes without.
   */
  function withMemory(db: Db, a: Access, chat: string, ref: ModelRef): Omit<Fit, "full"> {
    const last = db.prepare("SELECT created, since FROM messages m WHERE chat = ? AND sender = 'model' AND EXISTS (SELECT 1 FROM requests WHERE message = m.id) ORDER BY created DESC LIMIT 1").get(chat) as { created: number; since: string | null } | undefined
    const asks = db.prepare("SELECT id, text FROM messages WHERE chat = ? AND created > ? AND sender = 'person' ORDER BY created").all(chat, last?.created ?? -1) as { id: string; text: string }[]
    const message = asks.at(-1)?.id
    if (!give || !message) return fitting(db, a, chat, ref)
    const timeOf = (id: string | null | undefined) => (id ? Number(db.prepare("SELECT created FROM messages WHERE id = ?").get(id)?.created ?? 0) : 0)
    const text = asks.map((m) => m.text).join("\n\n")
    try {
      const start = timeOf(last?.since)
      give(a, chat, message, text, start)
      const fit = fitting(db, a, chat, ref), begins = timeOf(fit.since)
      if (begins === start) return fit
      give(a, chat, message, text, begins) // what was left out with the old messages counts as not sent
      return fitting(db, a, chat, ref)
    } catch (e) {
      if (!(e instanceof Refused)) throw e
      db.prepare("DELETE FROM given WHERE message = ?").run(message)
      return fitting(db, a, chat, ref)
    }
  }
  /** Saves an answer that is still empty and the request for it. */
  function begin(db: Db, a: Access, chat: string): Begun {
    const ref = chats.modelOf(a, chat)!, { estimate, since, ...said } = withMemory(db, a, chat, ref), message = randomUUID(), created = nextTime(db, chat)
    touch(db, chat)
    db.prepare("INSERT INTO messages (id, chat, n, created, text, sender, account, model, state, since) VALUES (?, ?, ?, ?, '', 'model', ?, ?, 'writing', ?)").run(message, chat, nextN(db), created, ref.account, ref.model, since ?? null)
    return { id: enter(db, chat, message, ref, estimate), sent: true, message, ref, request: { ...said, model: ref.model }, before: "", text: "", rounds: 0 }
  }
  /** Saves the next request of the same answer, which has what the tools gave. */
  function goOn(db: Db, a: Access, chat: string, b: Begun): void {
    const { estimate, since, ...said } = fitting(db, a, chat, b.ref, b.message)
    db.prepare("UPDATE messages SET since = ? WHERE id = ?").run(since ?? null, b.message)
    Object.assign(b, { id: enter(db, chat, b.message, b.ref, estimate), sent: true, request: { ...said, model: b.ref.model, ...(b.rounds >= mostRounds ? { answerNow: true } : {}) } })
  }

  /** Whether the last thing in the chat is something the person said. */
  const waiting = (db: Db, chat: string) => db.prepare("SELECT sender FROM messages WHERE chat = ? ORDER BY created DESC LIMIT 1").get(chat)?.sender === "person"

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
  function finish(db: Db, a: Access, chat: string, b: Begun, how: How, end: Parameters<typeof close>[2]): void {
    transaction(db, () => { touch(db, chat); if (b.sent) settled(db, b.id, addedTo(b.before, end.text), how); close(db, b.message, end, now()); if (how.state === "stopped") readTo(db, chat) }) // the finished answer is the last an app hears
    chats.live.delete(b.message)
    chats.saved(a.space)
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
      note(db, message, "failed", now())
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

  /** Saves a turn in which the model asked for tools, with its calls, before any of them runs. */
  function called(db: Db, b: Begun, said: Answer, calls: ToolCall[]): void {
    const text = joined([b.before, said.text])
    transaction(db, () => {
      settled(db, b.id, said.text, { state: "done", ended: now(), tokens: said.tokens })
      let nr = Number(db.prepare("SELECT coalesce(max(nr), 0) AS nr FROM parts WHERE message = ?").get(b.message)!.nr)
      db.prepare("INSERT INTO parts (message, nr, kept, text) VALUES (?, ?, ?, ?)").run(b.message, ++nr, said.kept, said.text)
      for (const c of calls) db.prepare("INSERT INTO parts (message, nr, text, call, name, input) VALUES (?, ?, '', ?, ?, ?)").run(b.message, ++nr, c.id, c.name, JSON.stringify(c.input))
      db.prepare("UPDATE messages SET text = ? WHERE id = ?").run(text, b.message)
    })
    Object.assign(b, { sent: false, before: text, text, rounds: b.rounds + 1 })
  }

  /** Runs one tool. What went wrong in it is told to the model, and to the log only what kind of thing it was. */
  async function runTool(a: Access, chat: string, c: ToolCall): Promise<ToolResult & { did?: DidId }> {
    try { return await tools.find((t) => t.name === c.name)!.run(a, chat, c.input) } catch (e) {
      if (e instanceof Refused || e instanceof NotFound) return { text: e.message, failed: true }
      console.error(`A tool failed: ${(e as Error).name}`)
      return { text: "Something went wrong on the server. It isn't known whether this took effect.", failed: true }
    }
  }

  /** Answers until nothing in the chat waits for one. `first` is saved already. */
  async function answerAll(db: Db, a: Access, chat: string, first: Begun): Promise<void> {
    const r = { writing: undefined as Begun | undefined, stop: new AbortController() }
    let next: Begun | undefined = first
    running.set(key(a.space, chat), r)
    const turn = ({ signal }: AbortController): Turn => ({
      async build() {
        signal.throwIfAborted()
        if (r.writing) {
          transaction(db, () => goOn(db, a, chat, r.writing!))
          return r.writing.request
        }
        const b = next ?? transaction(db, () => begin(db, a, chat))
        next = undefined
        r.writing = b
        chats.live.set(b.message, { space: a.space, chat, text: "" })
        chats.saved(a.space)
        return b.request
      },
      ask: () => ask(db, a, chat, r.writing!, signal),
      async save(said) {
        if (closed || signal.aborted) return "done" // it is saved already, or the next start finds it as it was
        const b = r.writing!, calls = callsOf(b.request, said)
        if (calls.length) { called(db, b, said, calls); return "more" }
        // A provider refuses a chat with a call that nobody answered. So a call that doesn't run isn't kept, only what was said beside it.
        const stray = said.calls.length > 0, how: How = { state: "done", ended: now(), tokens: said.tokens }, text = joined([b.before, said.text])
        if (stray && !said.text && !said.cut) finish(db, a, chat, b, { ...how, state: "failed" }, { text, state: text ? "interrupted" : "failed", problem: b.request.tools.length ? "The model went on using tools instead of answering." : "The model tried to use a tool instead of answering, and there are none here." })
        else finish(db, a, chat, b, how, { text, state: said.cut ? "too-long" : "done", ...(stray ? {} : { kept: said.kept }) })
        r.writing = undefined
        return waiting(db, chat) ? "more" : "done"
      },
      async runTool(c) {
        const stopped = Promise.withResolvers<never>(), stop = () => stopped.reject(signal.reason)
        signal.addEventListener("abort", stop, { once: true })
        // What a stopped one still gives is dropped: the model hears that nobody knows how it ended.
        try { return await Promise.race([stopped.promise, runTool(a, chat, c)]) } finally { signal.removeEventListener("abort", stop) }
      },
      async saveResult(c, given: ToolResult & { did?: DidId }) {
        signal.throwIfAborted()
        const { message } = r.writing!
        transaction(db, () => {
          // In order, since a model can give two calls the same ID.
          db.prepare("UPDATE parts SET result = ?2, failed = ?3 WHERE message = ?1 AND nr = (SELECT min(nr) FROM parts WHERE message = ?1 AND call IS NOT NULL AND result IS NULL)").run({ 1: message, 2: given.text, 3: Number(given.failed ?? false) })
          if (given.did) db.prepare("UPDATE messages SET did = json_insert(coalesce(did, '[]'), '$[#]', json(?)), n = ? WHERE id = ?").run(JSON.stringify(given.did), nextN(db), message)
        })
        if (given.did) chats.saved(a.space)
      },
    })
    try {
      do {
        const stop = r.stop = new AbortController()
        try {
          const end = await runTurn(turn(stop), stop.signal), b = r.writing
          if (end !== "done" && b && !closed) finish(db, a, chat, b, { state: "failed", ended: now(), refused: true }, { text: b.text, state: b.text ? "interrupted" : "failed", problem: waits[end.wait], until: end.until })
        } catch (e) {
          if (closed) return
          if (r.writing) failed(db, a, chat, r.writing, e)
          else if (e instanceof Refused) refuse(db, a, chat, e.message)
          else if (!stop.signal.aborted) throw e
        }
        r.writing = undefined
      } while (!closed && waiting(db, chat))
    } catch (e) {
      if (!closed && !(e instanceof NotFound)) console.error(`An answer couldn't be saved: ${(e as Error).name} ${(e as NodeJS.ErrnoException).code ?? ""}`)
    } finally {
      running.delete(key(a.space, chat)) // right after the last look, so that no message comes between
    }
  }

  return {
    /** Saves a person's message, and answers it. The same ID again gives back what was saved and does nothing more. */
    /** `zone`: where the person is, for which day it is there. */
    send(a: Access, chat: string, id: string, text: string, zone = "UTC"): Message {
      if (!text.trim()) throw new Refused("There is no text in this message.")
      const db = chats.open(a), { kind } = chats.get(a, chat), at = key(a.space, chat)
      let first: Begun | undefined
      const sent = transaction(db, () => {
        const known = db.prepare("SELECT chat, text, sender, n, created FROM messages WHERE id = ?").get(id) as { chat: string; text: string; sender: Message["from"]; n: number; created: number } | undefined
        if (known) {
          if (known.chat !== chat || known.text !== text || known.sender !== "person") throw new Refused("Another message already has this ID.")
          return { n: known.n, created: known.created }
        }
        if (!chats.modelOf(a, chat)) throw new Refused("Choose a model first.")
        const n = nextN(db), created = nextTime(db, chat)
        db.prepare("INSERT INTO messages (id, chat, n, created, text, sender, day) VALUES (?, ?, ?, ?, ?, 'person', ?)").run(id, chat, n, created, text, dayIn(zone, now()))
        db.prepare("UPDATE chats SET n = ?, active = ?, title = CASE title WHEN '' THEN ? ELSE title END WHERE id = ?").run(nextN(db), now(), kind === "session" ? titleOf(text) : "", chat)
        readTo(db, chat) // whoever goes on has read what was there
        if (!running.has(at)) first = begin(db, a, chat)
        else fitting(db, a, chat, chats.modelOf(a, chat)!) // what is still being written isn't in it yet
        return { n, created }
      })
      if (first) void answerAll(db, a, chat, first)
      else chats.saved(a.space)
      return { id, chat, ...sent, text, from: "person" }
    },
    /** Throws if the chat is too long to go on with this model, or the model can't answer that way. Null: its bot's. */
    checkModel(a: Access, chat: string, model: Choice | null): void {
      if (model) models.check(a, model)
      const ref = chats.wouldUse(a, chat, model), now = chats.modelOf(a, chat), found = ref && models.find(a, ref)
      // The same model in another way takes no more room, and sending says it if there is none.
      if (found && !(now?.account === ref!.account && now.model === ref!.model) && !fits(chats.open(a), chat, by(a, chat, ref!))) throw new Refused(`This session is too long for ${found.name}. Choose a model with more room, or start a new session with it.`)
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
      const after = db.prepare("SELECT id, sender FROM messages WHERE chat = ? AND created > ? ORDER BY created LIMIT 1").get(chat, m.created) as { id: string; sender: Message["from"] } | undefined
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
    drop: (a: Access, chat: string): void => halt(chats.open(a), a, chat),
    close(): void {
      closed = true
      for (const r of running.values()) r.stop.abort()
    },
  }
}
export type Answers = ReturnType<typeof openAnswers>
