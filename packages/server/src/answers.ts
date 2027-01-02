// Takes a person's message and gets it answered. What will be sent is saved
// before it is sent. When a model can't be asked for a moment, an answer waits and
// asks again from what is saved, unless words of it had come. A task does that in
// a new answer, so that it takes no place meanwhile. After a stop of the server, an
// answer goes on from what is saved too, also from words of it. No tool ever runs again.
import { randomUUID } from "node:crypto"
import { setTimeout as pause } from "node:timers/promises"
import { callsOf, EngineError, keptAs, runTurn, type Answer, type Request, type Tool as Described, type ToolCall, type Turn, type Wait } from "@fenir/engine"
import type { Carried, Chat, Choice, How as Way, Message, ModelRef, State, Waiting } from "@fenir/protocol"
import { addDid, brokeOften, cutOff, goalOf, nextN, nextTime as laterThan, owed, readTo, titleOf, touch, type Chats, type DidId } from "./chats.ts"
import { Later, Refused } from "./commands.ts"
import { added, besideTexts, contextOf, offIn, roomIn, fromFenir, sentOn, unfinished, type Fit, type For } from "./context.ts"
import { dayIn, zoneNow } from "./days.ts"
import { ended as forgetEnded } from "./memory/forget.ts"
import { beginsFor } from "./handing.ts"
import { changesIn, forgotIn, readable } from "./memory/readable.ts"
import { closing } from "./approvals.ts"
import type { Boundary, Looked } from "./memory/boundary.ts"
import type { Models } from "./models.ts"
import { note, unread } from "./notices/store.ts"
import { markFor, readOutside } from "./outside.ts"
import { openLooks, type Listened } from "./looks.ts"
import { profileOf } from "./profile.ts"
import type { Kept } from "./kept/store.ts"
import { forgetMade } from "./kept/forget.ts"
import { arrives, waitsForFiles } from "./kept/rows.ts"
import { codesOf, tell } from "./kept/told.ts"
import { came, noted, refusal, sameOf, stuck, type Does, type Gave } from "./loops.ts"
import { limitsOf, nextOf } from "./reader/next.ts"
import type { Reader } from "./reader/run.ts"
import { beginOf, inUse, sentFrom, waiting as ready } from "./reader/summaries.ts"
import { momentInWords } from "./schedules/times.ts"
import { askShorter, lastRound, plainly, shorten, stepsNow } from "./shorter.ts"
import { learnsNow } from "./skills/save.ts"
import type { SkillRef } from "./skills/shown.ts"
import type { SkillUse } from "./skills/use.ts"
import { NotFound, transaction, type Access, type Db } from "./storage.ts"
import { longestWait, newsSince, quietly, type End, type Tasks } from "./tasks.ts"
import { aside, estimate, partOfAnswer, roomUnknown, settle, sumOf, takenIn, type How } from "./tokens.ts"
import { isWake } from "./follows/is.ts"
import type { Updates } from "./updates.ts"
import { dropSteps, keepThought, type Thought } from "./steps.ts"
import { addedTo, joined, turnsOf } from "./turns.ts"
import { withSaid, type Lost } from "./kept/spoken.ts"
import { endsWaiting, waitsForBrowser } from "./handback.ts"
import { add, filesIn, goodFilesIn, hold, holdAll, known as knownWaiting, letGo, readyToSteer, take, takeBack, takeNext, takeSteers, waitingIn, type Kept as Waits } from "./waiting.ts"

const saveEveryMs = 1000
/** An answer in a chat asks again after a failure that can pass, later each time, until the person stops it. `free`: no model read anything. What may have cost something is asked at most once an hour in the end. */
export const againIn = (failed: number, free: boolean): number => Math.min(free ? 15 * 60_000 : longestWait, 2000 * 4 ** (failed - 1))
/** While it waits for that, it looks this often whether its chat has another model by now. */
const lookEveryMs = 5000
/** What is waited for, or the end of the answer. */
async function orStopped<T>(what: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  const stopped = Promise.withResolvers<never>(), stop = () => stopped.reject(signal.reason)
  signal.addEventListener("abort", stop, { once: true })
  try { return await Promise.race([stopped.promise, what]) } finally { signal.removeEventListener("abort", stop) }
}
/** A step that took this long, as one that waited for the person's yes, says what time it is after it. */
const longStep = 5 * 60_000
/** What of a text that was cut off can stay: up to the end of its last whole paragraph, and never half of a block of code. */
export function wholeOf(text: string): string {
  let at = 0, end = 0, fence = "", deep = 0 // how far in its block of code begins, which can be in a list
  for (const line of text.split(/(?<=\n)/)) {
    const [, list = "", mark] = /^((?:\s*(?:[-*+]|\d+[.)]|>)(?=\s))*\s*)(`{3,}|~{3,})/.exec(line) ?? []
    if (mark && !fence) { fence = mark; deep = list.length }
    else if (mark && mark.startsWith(fence) && list.length <= deep + 3 && !line.trim().slice(mark.length)) fence = ""
    else if (!fence && !line.trim() && line.endsWith("\n")) end = at
    at += line.length
  }
  return text.slice(0, end).trimEnd()
}

/** Something that a model can do while it answers. It ends at the signal, and closes what it had open. It gets the asking person's own access and the chat from the server, whatever the model says. `did`: what the person is shown of it. A `Refused` that it throws is told to the model. `sight`: only for a model that is known to see pictures. `hears`: the same for one that hears. `outside`: it reads something that doesn't come from this person or from Fenir, see outside.ts. `acts`, `looks`, `watches` and `aside`: see `Does` in loops.ts. `there`: whether a model gets it in this chat now. Without that it always does. `work`: a task has it, and no others. A bot can start tasks as long as one of them would be there with `true`. With "too" it isn't worth one by itself, with "learning" a task has it only while it answers "/learn", and with "only" nothing else has it. "lead": only a task that may have helpers. "wake": only a bot that looks by itself at what is due. `reads`: it changes nothing, opens no address and asks nobody, or not with this input. Without that, a task that only answers a question can't use it, see `mayRun` in tasks.ts. `skill`: what it gave is this of a skill, whose text is never saved with the chat. `about`: what else a model is told of it in this chat. `news`: something came to the chat, so whoever only waits stops waiting, and ends nothing. `sees`: whether its model is known to see pictures. */
export type Tool = Described & { outside?: true; sight?: true; hears?: true; as?(a: Access, chat: string, sees: boolean): Partial<Described>; there?(a: Access, chat: string): boolean; work?: true | "too" | "learning" | "only" | "lead" | "wake"; reads?: boolean | ((input: Record<string, unknown>) => boolean); acts?(input: Record<string, unknown>): Does["acts"]; looks?: true; watches?(input: Record<string, unknown>): boolean; aside?(input: Record<string, unknown>): string[]; run(a: Access, chat: string, input: Record<string, unknown>, signal: AbortSignal, news?: AbortSignal, sees?: boolean | null): Promise<Given> }
/** `picture`, `sound`: for this answer only. */
type Given = Gave & { did?: DidId; skill?: SkillRef; picture?: { jpeg: string; width: number; height: number }; sound?: Listened }
const waits: Record<Wait["wait"], string> = {
  "plan-limit": "Your ChatGPT plan has reached its limit. Try again later, or choose another model.",
  "plan-unavailable": "Your ChatGPT plan can't be used right now. Try again later, or choose another model.",
  "grok-limit": "xAI says that your Grok plan is used up or doesn't cover this. Try again later, or choose another model.",
}

/** A task that has to wait, or was stopped, ends its loop with this. Nothing went wrong. */
const paused = new Error("paused")

/** Ends an answer. Without a count no model read anything, so there is nothing to say about where it began. */
function close(db: Db, message: string, o: { text: string; state: State; problem?: string | undefined; until?: number | undefined; kept?: string | undefined }): void {
  const count = sumOf(db, message)
  db.prepare("UPDATE messages SET n = ?, text = ?, state = ?, problem = ?, until = ?, count = ?, kept = ?, since = CASE WHEN ? THEN since END WHERE id = ?")
    .run(nextN(db), o.text, o.state, o.problem ?? null, o.until ?? null, count ? JSON.stringify(count) : null, o.kept ?? null, count ? 1 : 0, message)
}

/** An answer that is being written. `id`: its last request, and `sent`: whether that is still open. `text`: all that the person sees, and `before`: what of it was there before that request. `forgot`: how often its bot had forgotten something, or a skill had changed, when that request was made, and `began`: how often it had forgotten something when the answer began. `looking`: what is remembered about it and which skills fit, until that is there and the first request is made. `step`: the one that runs, by its number in `step_counts`. `until`: when it asks its model again, while it waits for that. `shortens`: its request asks for its steps up to there in short, so nothing of that is an answer. */
type Found = { memories: Looked | undefined; skills: string[] }
type Begun = { /** It waited for the sound of a recording, which it does once. */ listened?: true; looking?: () => Promise<Found>; forgot: number; began: number; id: string; sent: boolean; message: string; ref: Choice; request: Request; before: string; text: string; step?: number; thought?: Thought; until?: number; shortens?: { upto: number; most: number; gone: number } | undefined; /** What the person had read before the server stopped, until its model writes on. If that never does, it stays. */ was?: string; /** What its last request had room for, and what it had taken in by then. */ spare: number; taken: number }

/** `helps`: it is a helper. */
type Where = { kind: string; helps: number }
const whereOf = (db: Db, chat: string) => db.prepare("SELECT c.kind, p.chat IS NOT NULL AS helps FROM chats c LEFT JOIN tasks p ON p.chat = c.parent WHERE c.id = ?").get(chat) as Where
/** Whether a chat has a tool now. Asked when a request is made and again when the tool runs, since the person can have changed it. */
const has = (db: Db, a: Access, chat: string, { kind, helps }: Where, t: Tool): boolean => !!(kind !== "task" ? t.work === undefined || t.work === true || t.work === "too" || t.work === "learning" : isWake(db, chat) ? (t.work && t.work !== "only" && t.work !== "lead" && t.work !== "learning") || t.name === "search_memory" || t.name === "reminder"
  : t.work === "lead" ? !helps : (t.work === "learning" ? learnsNow(db, chat) : t.work && t.work !== "wake") || (t.name === "search_memory" && db.prepare("SELECT 1 FROM comings WHERE task = ?").get(chat) !== undefined) /* the bot itself does that */) && (t.there?.(a, chat) ?? true)

/** Who answers in a chat, and with what. */
export const asksOf = (chats: Chats, models: Models, tools: Tool[] = [], skills?: Pick<SkillUse, "list">) => (a: Access, chat: string, ref: Choice): For => {
  const db = chats.open(a), { asked, bot, together } = db.prepare("SELECT c.bot, t.asked, t.together FROM chats c LEFT JOIN tasks t ON t.chat = c.id WHERE c.id = ?").get(chat) as { bot: string; asked: string | null; together: string | null }, where = whereOf(db, chat)
  // A run of a schedule is its bot's own work, so it is that bot there.
  const its = where.kind === "task" ? db.prepare("SELECT tell FROM comings WHERE task = ?").get(chat) : undefined, run = its !== undefined, tell = its?.tell === "news" || its?.tell === "once" ? its.tell : undefined
  const seen = models.sees(a, ref), hears = models.hears(a, ref), mine = tools.filter((t) => (seen === true || !t.sight) && (hears || !t.hears) && has(db, a, chat, where, t)), able = mine.length > 0 && models.takesTools(a, ref), { name, personality, instructions } = chats.bot(a, bot), read = readable(db)
  // It gets only what it is about. The messages it came from can be gone by now.
  const task = asked === null ? {} : where.kind === "task" && isWake(db, chat) ? { task: { itself: true as const, wake: true as const, goal: "", asked: [] } } : { task: { ...(run ? { itself: true as const } : {}), ...(together !== null || (where.kind === "task" && db.prepare("SELECT 1 FROM chats c JOIN tasks t ON t.chat = c.parent WHERE c.id = ?").get(chat)) ? { toBot: true as const } : {}), ...(tell ? { tell: tell as "news" | "once" } : {}), goal: goalOf(db, chat), code: db.prepare("SELECT coalesce(r.name, c.name) AS name, c.branch FROM copies c JOIN repositories r ON r.id = c.repository WHERE c.chat = ?").get(chat) as { name: string; branch: string } | undefined, asked: (JSON.parse(asked) as string[]).flatMap((id) => { const m = db.prepare("SELECT text, created, written, zone, day FROM messages WHERE id = ? AND sender = 'person'").get(id) as { text: string } & Parameters<typeof sentOn>[0] | undefined; return m ? [{ text: [read(id, m.text), ...codesOf(db, id)].filter((x) => x).join("\n"), on: sentOn(m) }] : [] }) } }
  return { bot: { name, personality, instructions, profile: profileOf(db) }, ...task, ref, context: models.known(a, ref).context, blind: seen === false, hears, tools: able ? mine.map((t) => { const { name, description, input } = { ...t, ...t.as?.(a, chat, seen === true) }; return { name, description, input } }) : [], ...(skills && able && mine.some((t) => t.name === "skill") ? { skills: skills.list(a, chat) } : {}) }
}

export function openAnswers(chats: Chats, models: Models, updates: Updates, reader: Pick<Reader, "look" | "drop">, tasks: Tasks, now: () => number = Date.now, tools: Tool[] = [], memory?: Pick<Boundary, "before" | "give" | "ended">, kept?: Pick<Kept, "attach" | "dropUnsent" | "saidIn" | "ownVoice" | "giveNamed" | "sounding">, skills?: Omit<SkillUse, "tool" | "changed">) {
  /** Apps make the IDs of chats, so two spaces can have the same one. */
  const key = (space: string, chat: string) => `${space}/${chat}`
  /** By `key`: the chats that are being answered. `writing`: the answer that is on its way, and what gives up on it. */
  const running = new Map<string, { writing: Begun | undefined; stop: AbortController; news: AbortController; /** It waits to ask its model again. */ pauses: boolean }>()
  /** Something came to a chat, so a tool that only waits needn't any longer. */
  function heard(db: Db, a: Access, chat: string): void { const r = running.get(key(a.space, chat)), why = r?.writing && newsSince(db, chat, r.writing.message); if (why) r!.news.abort(why) }
  let closed = false
  /** By space: the answers that were under way when the server stopped, and go on. */
  const left = new Map<string, { message: string; chat: string; forgot: number; began: number }[]>()
  /** What the bot asked and nobody answered ends once the person says something, since words are never a yes. `late`: those that no tool waits for any more, in the same transaction, and what that gives is done after it. `now`: the others, once it is saved. */
  let ends = { late: (_a: Access, _chat: string): (() => void) => () => {}, now: (_a: Access, _chat: string) => {} }
  const settled = (db: Db, id: string, text: string, how: How) => models.counted(id, settle(db, id, text, how))

  // Whatever was being written when the server stopped is as far as it got, also if that was in a tool or between two requests. No tool runs again.
  // A task goes on in a new answer. One in a chat is the same answer still, and its model hears what nobody knows the end of.
  chats.onOpen((db, space, broke) => transaction(db, () => {
    for (const { id, message, purpose } of db.prepare("SELECT id, message, purpose FROM requests WHERE state = 'sent'").all() as { id: string; message: string | null; purpose: string }[]) {
      const m = purpose === "chat" && message !== null ? db.prepare("SELECT text FROM messages WHERE id = ?").get(message) : undefined
      settled(db, id, m ? addedTo(joined(turnsOf(db, message!)), m.text as string) : "", { state: "lost", ended: now() })
    }
    const waited: { message: string; chat: string; forgot: number; began: number }[] = []
    for (const { id, chat, text, until, began } of db.prepare("SELECT id, chat, text, until, began FROM messages WHERE state = 'writing'").all() as { id: string; chat: string; text: string; until: number | null; began: number | null }[]) {
      if (began !== null && !tasks.is(db, chat)) {
        if (until === null && !asksStill(db, id) && !waitsForBrowser(db, id)) { // one that only waited broke nothing
          const often = Number(db.prepare("UPDATE messages SET starts = iif(?, 0, starts + ?) WHERE id = ? RETURNING starts").get(Number(wroteMore(db, chat, id, text, began)), Number(broke), id)!.starts), wait = broke ? tasks.waitAfter(often) : 0
          if (wait) db.prepare("UPDATE messages SET n = ?, problem = ?, until = ? WHERE id = ?").run(nextN(db), brokeOften, now() + wait, id)
          if (broke && often === quietly + 1) unread(db, id, true, now()) // it takes longer than a moment
        }
        forgetMade(db, id)
        cutSteps(db, id)
        waited.push({ message: id, chat, forgot: changesIn(db, chat), began })
        touch(db, chat)
        continue
      }
      if (broke && !db.prepare("SELECT 1 FROM tasks WHERE chat = ? AND state = 'waiting'").get(chat)) db.prepare("UPDATE messages SET starts = 1 WHERE id = ?").run(id) // for a task, whose next answer is another one. One that only waited broke nothing
      close(db, id, { text, state: "interrupted", problem: cutOff })
      forgetEnded(db, id)
      forgetMade(db, id)
      if (!tasks.is(db, chat)) note(db, id, "interrupted", now())
      touch(db, chat)
    }
    holdAll(db)
    left.set(space, waited)
  }))
  /** What a model had written of its last turn when the server stopped, as far as that is whole. What was forgotten meanwhile can be in it, and then none of it counts. */
  const wholeDraft = (db: Db, chat: string, before: string, text: string, began: number): string => text !== before && text.startsWith(before) && forgotIn(db, chat) === began ? wholeOf(addedTo(before, text)) : ""
  /** Whether an answer got further with words alone since the server started the last time. */
  const wroteMore = (db: Db, chat: string, message: string, text: string, began: number): boolean => wholeDraft(db, chat, joined(turnsOf(db, message)), text, began) !== ""
  /** Whether the person can still answer what an answer asked them before the server stopped. */
  const asksStill = (db: Db, message: string): boolean => db.prepare("SELECT 1 FROM approvals x JOIN parts p ON p.message = x.message AND p.nr = x.part WHERE x.message = ? AND x.answer IS NULL AND x.later IS NOT NULL AND p.result IS NULL").get(message) !== undefined
  /** Says of each call that the server stopped in or before what is known of it. One whose question is still open waits for that, and one that runs commands said it itself by now. */
  function cutSteps(db: Db, message: string): void {
    // One that only its tool could carry out was taken back as the server stopped, or nobody waits for it any more.
    const wasAsked = db.prepare("SELECT 1 FROM approvals WHERE message = ? AND part = ? AND later IS NULL AND (answer IS NULL OR answer = 'withdrawn')")
    const browser = waitsForBrowser(db, message)
    if (browser) addDid(db, message, { kind: "browsed", id: message }) // says so, also if it had asked them for something there, which nobody can answer any more
    for (const p of db.prepare("SELECT nr, started FROM parts p WHERE message = ?1 AND call IS NOT NULL AND result IS NULL AND NOT EXISTS (SELECT 1 FROM approvals WHERE message = ?1 AND part = p.nr AND answer IS NULL AND later IS NOT NULL)").all({ 1: message }) as { nr: number; started: number | null }[]) {
      if (browser && p.started !== null) continue // the person still has it
      const asked = p.started !== null && wasAsked.get(message, p.nr) !== undefined
      const text = p.started === null ? "Fenir was restarted before this ran, so it did nothing. Call it again if you still need it."
        : asked ? "Fenir was restarted while this waited for the person's yes. That question is gone, and what it was about wasn't done. Ask again if it is still needed."
        : `Fenir was restarted in the middle of this. ${unfinished} If it changes something, don't do it again before you found out, and tell the person if you can't.`
      db.prepare("UPDATE parts SET result = ?, failed = 1 WHERE message = ? AND nr = ?").run(text, message, p.nr)
      if (asked) db.prepare("UPDATE step_counts SET came = ?2 WHERE message = ?1 AND nr = (SELECT max(nr) FROM step_counts WHERE message = ?1)").run({ 1: message, 2: came.nothing })
    }
    db.prepare("UPDATE approvals SET answer = 'withdrawn', at = ? WHERE message = ? AND later IS NULL AND answer IS NULL").run(now(), message)
  }
  /** A person's chats, with the answers that were under way when the server stopped under way again. */
  function open(a: Access): Db {
    const db = chats.open(a), those = left.get(a.space)
    left.delete(a.space)
    for (const { message, chat, forgot, began } of those ?? []) {
      const m = db.prepare("SELECT text, account, model FROM messages WHERE id = ? AND state = 'writing'").get(message) as { text: string; account: string; model: string } | undefined, now = m && chats.modelOf(a, chat)
      if (!m) continue // its chat was deleted
      const ref = now?.account === m.account && now.model === m.model ? now : { account: m.account, model: m.model }
      chats.live.set(message, { space: a.space, chat, text: m.text })
      void answerAll(db, a, chat, undefined, { message, ref, text: m.text, before: m.text, forgot, began, id: "", sent: false, spare: 0, taken: 0, request: { model: ref.model, system: "", messages: [], tools: [] } })
    }
    return db
  }

  const nextTime = (db: Db, chat: string) => laterThan(db, chat, now())

  const looks = openLooks(), asks = asksOf(chats, models, tools, skills), by = (a: Access, chat: string, ref: Choice): For => ({ ...asks(a, chat, ref), looks })
  /** What to say when it isn't the chat that takes the room, but what the person wrote for the bot and about themselves. */
  function textsTooLong(a: Access, ref: ModelRef, chat: string, { parts, raw, estimate }: Fit): string | undefined {
    const room = roomIn(models.known(a, ref).context ?? null), by = (x = 0) => Math.ceil(x * estimate / raw), told = by((parts.bot ?? 0) + (parts.about ?? 0)), n = (x: number) => x.toLocaleString("en-US")
    return estimate - told <= room && told >= by(parts.chat) ? `What ${chats.bot(a, chats.get(a, chat).bot).name} is told about itself and about you takes about ${n(told)} tokens, and ${models.find(a, ref)?.name} has room for ${n(room)}. Make those texts shorter, or choose a model with more room.` : undefined
  }
  function fitting<T extends Fit>(a: Access, ref: ModelRef, chat: string, fit: T): T {
    if (fit.full) throw new Refused(textsTooLong(a, ref, chat, fit) ?? `This message is too long for ${models.find(a, ref)?.name}. Make it shorter, or choose a model with more room.`)
    return fit
  }
  /** What the model gets next, or a refusal that says why it can't. Asked before each request, also between two rounds of an answer, which `answering` is then. */
  function next(db: Db, a: Access, chat: string, ref: Choice, answering?: string, before?: number): { fit: ReturnType<typeof nextOf>; request: Request } {
    const fit = fitting(a, ref, chat, nextOf(db, chat, by(a, chat, ref), limitsOf(db, ref, models.known(a, ref)), now(), answering, before))
    return { fit, request: { model: ref.model, system: fit.system, messages: fit.messages, tools: fit.tools, ...(fit.tools.length && stuck(db, chat) ? { answerNow: true } : {}) } }
  }

  /** Saves the request that is sent next. */
  function enter(db: Db, chat: string, message: string, ref: ModelRef, fit: ReturnType<typeof nextOf>): string {
    const id = randomUUID()
    db.prepare("INSERT INTO requests (id, chat, message, account, model, purpose, estimate, started, summary, began, raw, parts, task) VALUES (?, ?, ?, ?, ?, 'chat', ?, ?, ?, ?, ?, ?, ?)")
      .run(id, chat, message, ref.account, ref.model, fit.estimate, now(), fit.summary, fit.began, fit.raw, JSON.stringify(fit.parts), Number(tasks.is(db, chat)))
    markFor(db, message, fit)
    skills?.keepList(db, chat, fit.summary)
    skills?.keepPicked(db, chat, fit.picked)
    return id
  }
  /** What the person said since the last answer, and from when on messages were sent for that. `before`: the last they said before that answer. */
  function askedIn(db: Db, chat: string, answer?: string): { message: string; text: string; start: number; before: string | undefined } | undefined {
    const last = db.prepare("SELECT id, created FROM messages m WHERE chat = ? AND sender = 'model' AND EXISTS (SELECT 1 FROM requests WHERE message = m.id) ORDER BY created DESC LIMIT 1").get(chat) as { id: string; created: number } | undefined
    const asks = db.prepare("SELECT id, text FROM messages WHERE chat = ? AND created > ? AND created < coalesce((SELECT created FROM messages WHERE id = ?), 9e15) AND sender = 'person' ORDER BY created").all(chat, last?.created ?? -1, answer ?? null) as { id: string; text: string }[], read = readable(db)
    const before = last && db.prepare("SELECT id, text FROM messages WHERE chat = ? AND created < ? AND sender = 'person' ORDER BY created DESC LIMIT 1").get(chat, last.created)
    return asks.length ? { message: asks.at(-1)!.id, text: asks.map((m) => read(m.id, m.text)).filter((x) => x).join("\n\n"), start: last ? sentFrom(db, last.id) : 0, before: before && read(before.id as string, before.text as string) } : undefined
  }
  /**
   * What the model gets for a new answer. The first time that a message is sent, what the bot remembers about it is saved
   * with it. After that it goes out as it was. If the chat, or what came after its summary, only fits without that, it goes without.
   * `looked`: what was found for it before. `answer`: the one that is about to be written.
   */
  function withMemory(db: Db, a: Access, chat: string, ref: Choice, found: Found | undefined, answer: string): ReturnType<typeof next> & { /** Restrictions that could do harm and didn't go along. */ left: number } {
    const asked = askedIn(db, chat, answer)
    if (!asked || !(memory || skills) || tasks.is(db, chat)) return { ...next(db, a, chat, ref, answer), left: 0 }
    const { message, text, start } = asked
    let limits = { went: 0, left: 0 }
    const without = () => { for (const table of ["given", "skill_hints"]) db.prepare(`DELETE FROM ${table} WHERE message = ?`).run(message); return { ...next(db, a, chat, ref, answer), left: limits.went + limits.left } }
    const give = (from: number, summary: string | null) => { skills?.hint(db, chat, message, found?.skills ?? [], from, summary); return memory?.give(a, chat, message, text, from, found?.memories) ?? limits }
    try {
      limits = give(start, inUse(db, chat)?.id ?? null)
      const first = next(db, a, chat, ref, answer), begins = beginOf(db, first.fit.since, first.fit.summary)
      if (begins === start) return { ...first, left: limits.left }
      limits = give(begins, first.fit.summary) // what was left out with the old messages, or is in the summary now, counts as not sent
      const { fit, request } = next(db, a, chat, ref, answer), short = inUse(db, chat)
      // What neither the summary nor the messages have would be lost to the model.
      return short && (fit.since !== undefined || fit.summary !== short.id) ? without() : { fit, request, left: limits.left }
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
  /** Whether an answer is a part of a task's work, which goes on in another answer. One that only answers a question to a task is like any in a chat. */
  const inParts = (db: Db, chat: string) => tasks.is(db, chat) && !tasks.onlyReads(db, chat)
  const roomFor = (db: Db, message: string, fit: Fit) => ({ spare: fit.spare - aside, taken: takenIn(db, message) })
  /** The person sees it at the answer, whatever the bot makes of it. */
  const says = (db: Db, message: string, left: number) => { if (left) addDid(db, message, { kind: "left-out", id: String(left) }) }
  /** Puts what models get of the files at the messages before this answer, where that isn't there yet. */
  const told = (db: Db, a: Access, chat: string, ref: ModelRef, answer: string) => tell(db, chat, { before: answer, reads: by(a, chat, ref).tools!.some((t) => t.name === "read"), room: models.known(a, ref).context ?? null })
  /** Until the sound of its recordings is there, for a model that hears. It is made while their words are found, so mostly it is there already. */
  const soundOf = (a: Access, chat: string, ref: ModelRef): Promise<unknown> | undefined => (models.hears(a, ref) ? kept?.sounding(a, chat) : undefined)
  /** Saves an answer that is still empty, and the request for it unless that waits for what is remembered. Then a message that is too long is refused all the same. */
  function begin(db: Db, a: Access, chat: string, zone = zoneNow(db)): Begun {
    const ref = chats.modelOf(a, chat)!, message = randomUUID()
    touch(db, chat)
    // It is there first, since its request says when it began. After a clock was set back, `created` keeps the order and `written` has the time.
    const at = now(), created = laterThan(db, chat, at)
    db.prepare("INSERT INTO messages (id, chat, n, created, text, sender, account, model, state, zone, written) VALUES (?, ?, ?, ?, '', 'model', ?, ?, 'writing', ?, ?)").run(message, chat, nextN(db), created, ref.account, ref.model, zone, created - at < 60_000 ? null : at)
    if (!tasks.is(db, chat)) beginsFor(db, chat, message)
    return beginning(db, a, chat, ref, message)
  }
  /** The first request of an answer that is there, and what was remembered for it. Also after a start, if it had none yet. */
  function beginning(db: Db, a: Access, chat: string, ref: Choice, message: string): Begun {
    told(db, a, chat, ref, message)
    const asked = tasks.is(db, chat) ? undefined : askedIn(db, chat, message), memories = asked && memory?.before(a, chat, asked.text, asked.before), near = asked && skills?.before(a, chat, asked.text), sound = soundOf(a, chat, ref)
    const looking = memories || near || sound ? async (): Promise<Found> => { const [m, s] = await Promise.all([memories?.(), near?.(), sound]); return { memories: m, skills: s ?? [] } } : undefined
    const { fit, request, left } = looking ? { ...wouldBe(db, () => next(db, a, chat, ref, message)), left: 0 } : withMemory(db, a, chat, ref, undefined, message), forgot = changesIn(db, chat)
    // `began` is saved, since what was forgotten during the answer can be in its steps, also after a start.
    db.prepare("UPDATE messages SET since = ?, began = ? WHERE id = ?").run(looking ? null : fit.since ?? null, forgotIn(db, chat), message)
    says(db, message, left)
    const b = { message, ref, request, ...(sound ? { listened: true as const } : {}), before: "", text: "", forgot, began: forgotIn(db, chat), ...roomFor(db, message, fit) }
    return looking ? { ...b, id: "", sent: false, looking } : { ...b, id: enter(db, chat, message, ref, fit), sent: true }
  }
  /** Saves the first request of an answer that waited for it. What was found before something was forgotten isn't used. */
  function firstRequest(db: Db, a: Access, chat: string, b: Begun, found: Found): void {
    const forgot = changesIn(db, chat), { fit, request, left } = withMemory(db, a, chat, b.ref, forgot === b.forgot ? found : undefined, b.message)
    says(db, b.message, left)
    delete b.looking
    db.prepare("UPDATE messages SET since = ?, began = ? WHERE id = ?").run(fit.since ?? null, forgotIn(db, chat), b.message)
    Object.assign(b, { id: enter(db, chat, b.message, b.ref, fit), sent: true, request, forgot, began: forgotIn(db, chat), ...roomFor(db, b.message, fit) })
  }
  /** Tokens that older steps in short take, at most. */
  const mostShort = (context: number | null | undefined) => Math.min(4000, Math.floor((context ?? roomUnknown) / 10))
  /** Saves the next request of the same answer, which has what the tools gave. */
  function goOn(db: Db, a: Access, chat: string, b: Begun): void {
    if (changesIn(db, chat) !== b.forgot) looks.drop(b.message) // one can show it, and the numbers of what tools gave begin anew
    told(db, a, chat, b.ref, b.message) // a recording that was heard again meanwhile
    const context = models.known(a, b.ref).context ?? roomUnknown, most = mostShort(context), last = inParts(db, chat) || !by(a, chat, b.ref).tools!.length /* then it gets none of its steps */ ? undefined : lastRound(db, b.message)
    const begins = (got: ReturnType<typeof next>, shortens?: number) => {
      db.prepare("UPDATE messages SET since = ? WHERE id = ?").run(got.fit.since ?? null, b.message)
      Object.assign(b, { id: enter(db, chat, b.message, b.ref, got.fit), sent: true, ...roomFor(db, b.message, got.fit), forgot: changesIn(db, chat), request: got.request, shortens: shortens === undefined ? undefined : { upto: shortens, most, gone: goneIn(b) } })
    }
    const fitsIn = (before?: number) => { try { return next(db, a, chat, b.ref, b.message, before) } catch (e) { if (!(e instanceof Refused) || !last) throw e; return undefined } }
    let all = fitsIn()
    const steps = stepsNow(db, b.message)
    // Also if hardly anything more could be read, as long as that gives room.
    if (last?.older && (!all || steps > partOfAnswer * context || (steps > most && all.fit.spare - aside < most))) {
      // It is asked from what it has read already, without what came last. That stays as it is.
      const read = fitsIn(last.nr), text = fromFenir(askShorter(most)), size = estimate(text)
      if (read && read.fit.spare >= size) {
        const { fit, request } = read
        return begins({ fit: { ...fit, estimate: fit.estimate + size, raw: fit.raw + size, parts: added(fit.parts, { rules: size }) }, request: { ...request, messages: [...request.messages, { from: "person", text, fenir: true }], answerNow: true } }, last.nr - 1)
      }
      shorten(db, b.message, { upto: last.nr - 1, text: plainly(db, b.message, last.nr - 1, most) })
      all = fitsIn()
    }
    if (!all) { // what came last is too much by itself
      const upto = Number(db.prepare("SELECT max(nr) AS nr FROM parts WHERE message = ?").get(b.message)!.nr)
      shorten(db, b.message, { upto, text: plainly(db, b.message, upto, most) })
    }
    begins(all ?? next(db, a, chat, b.ref, b.message))
  }
  /** Takes an answer up where a stop of the server cut it off. What it had written of its last turn stays as far as that is whole, as a turn of its own, and the model goes on after it. In a transaction. */
  function takeUp(db: Db, a: Access, chat: string, b: Begun): void {
    if (!db.prepare("SELECT 1 FROM requests WHERE message = ?").get(b.message)) return void Object.assign(b, beginning(db, a, chat, b.ref, b.message))
    const before = joined(turnsOf(db, b.message))
    if (b.text !== before) {
      const some = wholeDraft(db, chat, before, b.text, b.began), text = joined([before, some])
      if (some) db.prepare("INSERT INTO parts (message, nr, kept, text) SELECT ?1, coalesce(max(nr), 0) + 1, ?2, ?3 FROM parts WHERE message = ?1").run({ 1: b.message, 2: keptAs(b.ref.model, some, null), 3: some })
      db.prepare("UPDATE messages SET text = ?1, n = ?2 WHERE id = ?3").run({ 1: text, 2: nextN(db), 3: b.message })
      if (some) db.prepare("UPDATE messages SET said = json_insert(coalesce(said, json_array(?1)), '$[#]', ?2) WHERE id = ?3").run({ 1: text.length - some.length, 2: text.length + 2, 3: b.message })
      Object.assign(b, { before: text, text, was: b.text })
      const live = chats.live.get(b.message)
      if (live) live.text = text
    }
    goOn(db, a, chat, b)
  }
  /** How often a file that it can have read was deleted while it was written. */
  const goneIn = (b: Begun): number => chats.live.get(b.message)?.gone ?? 0
  /** Keeps the older steps of an answer in short, as its model wrote that, or as far as Fenir can say it. Unless something was forgotten or a file deleted meanwhile: then the next request is made anew. In a transaction. */
  function shortened(db: Db, chat: string, b: Begun, said?: Answer): void {
    const { upto, most, gone } = b.shortens!
    if (said) settled(db, b.id, said.text, { state: "done", ended: now(), tokens: said.tokens })
    b.sent = false
    b.shortens = undefined
    if (changesIn(db, chat) !== b.forgot || goneIn(b) !== gone) return
    shorten(db, b.message, { upto, text: said?.text.trim() ? `${said.text.trim()}${said.cut ? "\n[This breaks off here.]" : ""}` : plainly(db, b.message, upto, most) })
  }

  /** Whether there is something to answer now, and all that came with it is there. */
  const waiting = (db: Db, chat: string) => owed(db, chat) && !waitsForFiles(db, chat, tasks.is(db, chat)) && tasks.may(db, chat)

  /** Refuses if what is in the chat now can't be sent. What is still being written isn't in it yet, or a file isn't. A summary that leaves no room for it won't be sent. */
  function fits(db: Db, a: Access, chat: string): void {
    const ref = chats.modelOf(a, chat)
    if (!ref) throw new Refused("Choose a model first.")
    fitting(a, ref, chat, contextOf(db, chat, by(a, chat, ref)))
  }
  /** What a person says is in the chat from here on. `written`: when, if it waited. In a transaction. Gives what to do once that is saved. */
  function say(db: Db, a: Access, chat: string, { id, text: typed, zone, written, files = [], said = kept?.saidIn(db, files) ?? [], lost = [], skills: picked = [] }: { id: string; text: string; zone: string; written?: number; files?: string[]; said?: string[]; lost?: Lost[]; skills?: string[] }): () => void {
    const ended = ends.late(a, chat), { kind, bot } = chats.get(a, chat), created = nextTime(db, chat), text = withSaid(typed, said)
    // What is in a file wasn't written by the person, or nobody knows. What they spoke into Fenir themselves is theirs.
    db.prepare("INSERT INTO messages (id, chat, n, created, text, sender, day, zone, outside, written) VALUES (?, ?, ?, ?, ?, 'person', ?, ?, ?, ?)").run(id, chat, nextN(db), created, text, dayIn(zone, written ?? now()), zone, files.length && !kept?.ownVoice(db, files) ? 2 : 0, written ?? null)
    const attached = kept?.attach(db, a, id, bot, files, false, lost), named = kept?.giveNamed(db, a, bot, text, files)
    if (picked.length) skills?.pick(db, chat, id, picked, written !== undefined)
    db.prepare("UPDATE chats SET n = ?, active = ?, title = CASE title WHEN '' THEN ? ELSE title END WHERE id = ?").run(nextN(db), now(), kind === "session" ? titleOf(text.trim() ? text : db.prepare("SELECT name FROM message_files WHERE message = ? AND nr = 0").get(id)!.name as string) : "", chat)
    if (kind === "task") tasks.said(db, chat, created)
    return () => { attached?.(); named?.(); ended() }
  }
  /** Lets those in that `take` gives. If they can't be sent now, all of this chat stays and is held, so the person hears why when they send it themselves. */
  function goIn(db: Db, a: Access, chat: string, take: (db: Db, chat: string) => Waits[]): void {
    let all: (() => void)[]
    try {
      all = transaction(db, () => {
        const said = take(db, chat).map((w) => say(db, a, chat, w))
        if (said.length) fits(db, a, chat)
        return said
      })
    } catch (e) {
      if (!(e instanceof Refused)) throw e
      transaction(db, () => hold(db, chat))
      return
    }
    for (const then of all) then()
    if (all.length) ends.now(a, chat)
  }
  /** Whether the bot has work in this chat that a queued message waits for. A task that asked the person something waits for what they say, so that goes in. */
  const busy = (db: Db, a: Access, chat: string) => (tasks.is(db, chat) ? tasks.works(db, chat) && !tasks.asks(db, chat) : running.has(key(a.space, chat)) || owed(db, chat))
  /** Lets in the next message that waited for the bot to be done, if it is. Into a task that isn't, only what steers and has its files by now. */
  function letIn(db: Db, a: Access, chat: string): void {
    if (!waitingIn(db, chat).some((w) => !w.held)) return
    const task = tasks.is(db, chat)
    if (!task && owed(db, chat)) return
    goIn(db, a, chat, task && busy(db, a, chat) ? takeSteers : takeNext)
    chats.saved(a.space)
  }

  /** What an answer is doing changed, so apps get it again. */
  function show(db: Db, a: Access, message: string): void {
    db.prepare("UPDATE messages SET n = ? WHERE id = ?").run(nextN(db), message)
    chats.saved(a.space)
  }

  /** Sends one request, and keeps what comes back as it comes. */
  async function ask(db: Db, a: Access, chat: string, b: Begun, signal: AbortSignal): Promise<Answer | Wait> {
    let saving: NodeJS.Timeout | undefined
    const save = () => { saving = undefined; db.prepare("UPDATE messages SET text = ? WHERE id = ?").run(b.text, b.message) }
    const { model: _, ...request } = b.request
    const stopped = Promise.withResolvers<never>()
    const stop = () => stopped.reject(signal.reason)
    const thoughtOut = () => { const live = chats.live.get(b.message); if (live?.thinking !== undefined) { delete live.thinking; show(db, a, b.message) } }
    delete b.thought
    signal.addEventListener("abort", stop, { once: true })
    try {
      // Whoever stops it can go on at once, however long the provider takes to let go.
      return await Promise.race([stopped.promise, models.ask(a, b.ref, {
        ...request, id: b.id, about: chat, signal, beside: isWake(db, chat),
        think(text) {
          if (closed || signal.aborted || b.shortens) return
          const live = chats.live.get(b.message)
          b.thought ??= { text: "", started: now(), ended: now() }
          b.thought.text += text
          b.thought.ended = now()
          if (!live || live.thinking !== undefined) return
          live.thinking = b.thought.started
          show(db, a, b.message)
        },
        calls: () => { if (!closed && !signal.aborted) thoughtOut() },
        write(text) {
          if (closed || signal.aborted || !text || b.shortens) return
          const at = b.text.length, live = chats.live.get(b.message)
          delete b.was
          thoughtOut()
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
    } finally { clearTimeout(saving); signal.removeEventListener("abort", stop); delete chats.live.get(b.message)?.thinking }
  }

  /** Whether an answer asks its model again by itself after this. Then its last request is saved as failed, and the person sees why and when it goes on. Only before any word of it came, since those would be written anew. */
  function asksAgain(db: Db, a: Access, chat: string, b: Begun, e: unknown): boolean {
    if (!(e instanceof EngineError) || !e.passes || b.text !== b.before || inParts(db, chat)) return false
    return transaction(db, () => {
      settled(db, b.id, "", { state: "failed", ended: now(), refused: e.reason !== "failed" })
      b.sent = false
      const all = db.prepare("SELECT state FROM requests WHERE message = ? ORDER BY rowid DESC").all(b.message), since = all.findIndex((r) => r.state !== "failed"), failed = since < 0 ? all.length : since
      b.until = Math.max(e.until ?? 0, now() + againIn(failed, e.reason !== "failed"))
      db.prepare("UPDATE messages SET n = ?, problem = ?, until = ? WHERE id = ?").run(nextN(db), e.message, b.until, b.message)
      if (!tasks.is(db, chat) && (failed === quietly + 1 || (failed === 1 && b.until > now() + longestWait))) unread(db, b.message, true, now()) // it takes longer than a moment
      touch(db, chat)
      return true
    })
  }
  /** The model its chat has now, if that isn't the one that writes it. */
  const elsewhere = (a: Access, chat: string, b: Begun): Choice | undefined => { const c = chats.modelOf(a, chat); return c && (c.account !== b.ref.account || c.model !== b.ref.model) ? c : undefined }
  /** Waits until an answer can ask again, or the person wrote something or chose another model. Since before a start it can also wait for their answer to what it asked. */
  async function pauses(db: Db, a: Access, chat: string, b: Begun, r: { news: AbortController; pauses: boolean }, signal: AbortSignal): Promise<void> {
    const until = () => Number(db.prepare("SELECT until FROM messages WHERE id = ?").get(b.message)?.until ?? 0) // the person can end it
    // Only what it can take in ends the wait. It looks by itself too, since a model can also change with the chat's bot, or once a summary is there.
    r.pauses = true
    try {
      for (let asks; !readyToSteer(db, chat).length && ((asks = asksStill(db, b.message)) || ((waitsForBrowser(db, b.message) || (until() > now() && !elsewhere(a, chat, b))) && !tasks.pause(db, chat, b.message, undefined)));) {
        r.news = new AbortController()
        await pause(asks || until() <= now() ? lookEveryMs : Math.min(Math.max(until() - now(), 0), lookEveryMs), undefined, { signal: AbortSignal.any([signal, r.news.signal]) }).catch(() => signal.throwIfAborted())
      }
    } finally { r.pauses = false }
    signal.throwIfAborted()
    transaction(db, () => {
      endsWaiting(db, chat, "other")
      const chosen = elsewhere(a, chat, b)
      if (chosen) b.ref = chosen
      db.prepare("UPDATE messages SET n = ?, problem = NULL, until = NULL, account = ?, model = ? WHERE id = ?").run(nextN(db), b.ref.account, b.ref.model, b.message)
      touch(db, chat)
    })
    delete b.until
    chats.saved(a.space)
  }

  const thought = (db: Db, b: Begun) => { if (!chats.live.get(b.message)?.private) keepThought(db, b.message, b.thought) }
  /** Saves how an answer ended, and its last request if that is still open. */
  function finish(db: Db, a: Access, chat: string, b: Begun, how: How, end: Parameters<typeof close>[2] & Pick<End, "wait" | "pause" | "stray" | "passes">): void {
    transaction(db, () => {
      touch(db, chat)
      if (b.sent) settled(db, b.id, addedTo(b.before, end.text), how)
      if (b.was !== undefined && end.text === b.before && end.state !== "done") end = { ...end, text: b.was, state: end.state === "failed" ? "interrupted" : end.state }
      // One that was written while something was forgotten can have that in its thoughts and in what its tools gave. So only what the person sees of it stays, without that.
      const clean = forgotIn(db, chat) === b.began, said = tasks.saidIn(db, chat, b.message)
      if (clean) thought(db, b)
      else dropSteps(db, b.message)
      // What the model read for its last words can have been changed since. They stay, and its hidden notes don't.
      close(db, b.message, clean && changesIn(db, chat) === b.forgot ? end : { ...end, kept: undefined })
      forgetMade(db, b.message)
      memory?.ended(a, b.message) // first, since a task's report repeats what it says
      if (!tasks.ended(db, chat, b.message, { ...end, said: clean || !said ? said : { ...said, left: null }, canSay: b.request.tools.length > 0 })) note(db, b.message, end.state, now())
      if (how.state === "stopped") {
        unread(db, b.message, false, now())
        readTo(db, chat)
        if (end.pause !== "steer") db.prepare("UPDATE chats SET waits = 0 WHERE id = ?").run(chat) // whoever stops it doesn't want it to go on with the browser either, whoever interrupts it writes on
      }
      if (end.state !== "done" && end.state !== "too-long" && end.pause !== "steer" && !tasks.is(db, chat)) hold(db, chat)
    }) // the finished answer is the last an app hears
    chats.live.delete(b.message)
    looks.drop(b.message)
    chats.saved(a.space)
    reader.look(a, chat)
  }

  function failed(db: Db, a: Access, chat: string, b: Begun, e: unknown): void {
    const known = e instanceof EngineError || e instanceof Refused
    if (!known) console.error(`An answer failed: ${(e as Error).name}`)
    const problem = known ? e.message : "Something went wrong on the server."
    const state = b.text ? "interrupted" : "failed"
    // Only "failed" comes after something was sent.
    const refused = e instanceof Refused || (e instanceof EngineError && e.reason !== "failed")
    finish(db, a, chat, b, { state, ended: now(), refused }, { text: b.text, state, problem, ...(e instanceof Later && tasks.is(db, chat) ? { wait: true, until: e.until } : e instanceof EngineError && e.passes ? { passes: { until: e.until } } : {}) })
  }

  /** Answers with why nothing was asked. */
  function refuse(db: Db, a: Access, chat: string, problem: string): void {
    const ref = chats.modelOf(a, chat)!
    transaction(db, () => {
      const message = randomUUID()
      touch(db, chat)
      if (!tasks.is(db, chat)) hold(db, chat)
      db.prepare("INSERT INTO messages (id, chat, n, created, text, sender, account, model, state, problem) VALUES (?, ?, ?, ?, '', 'model', ?, ?, 'failed', ?)").run(message, chat, nextN(db), nextTime(db, chat), ref.account, ref.model, problem)
      if (!tasks.ended(db, chat, message, { state: "failed", text: "", problem })) note(db, message, "failed", now())
    })
    chats.saved(a.space)
  }

  /** Ends the answer that is on its way as stopped, whatever the provider still sends. `goesOn`: the person wrote something that is answered instead. */
  function halt(db: Db, a: Access, chat: string, goesOn = false): void {
    const r = running.get(key(a.space, chat)), b = r?.writing
    if (!r || !b) return
    finish(db, a, chat, b, { state: "stopped", ended: now() }, { text: b.text, state: "stopped", ...(goesOn ? { pause: "steer" } : {}) })
    r.writing = undefined
    r.stop.abort()
    if (r.pauses && asksStill(db, b.message)) ends.now(a, chat) // no tool waits for the answer to that, which would take it back
  }

  /** Whether an interrupt means the answer that is being written: the one that it names, or what that became when the person steered or a task went on in a new one. */
  function means(db: Db, a: Access, chat: string, named: string): boolean {
    const b = running.get(key(a.space, chat))?.writing
    return !!b && (b.message === named || db.prepare(`SELECT 1 FROM messages x WHERE x.id = ?1 AND x.chat = ?2 AND NOT EXISTS (SELECT 1 FROM messages m WHERE chat = ?2 AND sender = 'model' AND id <> ?3 AND created >= x.created AND state <> 'steered'
      AND coalesce((SELECT card ->> 'kind' FROM messages WHERE chat = ?2 AND created > m.created ORDER BY created LIMIT 1), '') <> 'part')`).get({ 1: named, 2: chat, 3: b.message }) !== undefined)
  }
  /** Something the person said was saved while the bot may be working. `named`: the answer that ends for it. */
  function heardNow(db: Db, a: Access, chat: string, named?: string): void {
    if (named !== undefined && means(db, a, chat, named)) halt(db, a, chat, true)
    else heard(db, a, chat)
    ends.now(a, chat)
  }

  const toolOf = (c: ToolCall) => tools.find((t) => t.name === c.name), doesOf = (c: ToolCall): Does => { const t = toolOf(c); return { acts: t?.acts?.(c.input) ?? false, looks: t?.looks ?? false, watches: t?.watches?.(c.input) ?? false, aside: t?.aside?.(c.input) ?? [] } }
  /** Counts a step of an answer from here on. Its row says nothing of an end until there is one. A name that a model made up isn't saved. */
  function step(db: Db, message: string, c: ToolCall): number {
    return Number(db.prepare("INSERT INTO step_counts (message, nr, tool, started, same) SELECT ?1, coalesce(max(nr), 0) + 1, ?2, ?3, ?4 FROM step_counts WHERE message = ?1 RETURNING nr").get({ 1: message, 2: toolOf(c)?.name ?? "unknown", 3: now(), 4: sameOf(c, doesOf(c)) })!.nr)
  }

  /** Saves a turn in which the model asked for tools, with its calls, before any of them runs. */
  function called(db: Db, chat: string, b: Begun, said: Answer, calls: ToolCall[]): void {
    const text = joined([b.before, said.text])
    transaction(db, () => {
      settled(db, b.id, said.text, { state: "done", ended: now(), tokens: said.tokens })
      // Where each thing it said begins, and where the next one will.
      if (said.text) db.prepare("UPDATE messages SET text = ?1, said = json_insert(coalesce(said, json_array(?2)), '$[#]', ?3), n = ?4 WHERE id = ?5").run({ 1: text, 2: text.length - said.text.length, 3: text.length + 2, 4: nextN(db), 5: b.message })
      if (tasks.is(db, chat)) touch(db, chat) // the list of tasks says what each said last
      if (changesIn(db, chat) !== b.forgot) return // none of them runs, and the model is asked anew
      thought(db, b)
      let nr = Number(db.prepare("SELECT coalesce(max(nr), 0) AS nr FROM parts WHERE message = ?").get(b.message)!.nr)
      db.prepare("INSERT INTO parts (message, nr, kept, text) VALUES (?, ?, ?, ?)").run(b.message, ++nr, said.kept, said.text)
      for (const c of calls) {
        const outside = toolOf(c)?.outside ?? false
        db.prepare("INSERT INTO parts (message, nr, text, call, name, input, outside) VALUES (?, ?, '', ?, ?, ?, ?)").run(b.message, ++nr, c.id, c.name, JSON.stringify(c.input), Number(outside))
        if (outside) readOutside(db, b.message)
      }
    })
    Object.assign(b, { sent: false, before: text, text })
    if (said.text) delete b.was
    delete b.thought // it is saved, and what ends the answer from here on would save it again
  }

  /** Runs one tool. What went wrong in it is told to the model, and to the log only what kind of thing it was. */
  async function runTool(a: Access, chat: string, c: ToolCall, signal: AbortSignal, news: AbortSignal, sees: boolean | null): Promise<Given> {
    try {
      const tool = toolOf(c)!, db = chats.open(a)
      if (!has(db, a, chat, whereOf(db, chat), tool)) throw new Refused(`You can't use ${c.name} here any more.`)
      const no = tasks.mayRun(db, chat, tool.reads, c.input)
      if (no) return { text: no, failed: true } // not `refused`, or it could lose the tool to answer with
      return await tool.run(a, chat, c.input, signal, news, sees)
    } catch (e) {
      if (signal.aborted) throw e // nobody waits for it any more
      if (e instanceof Refused || e instanceof NotFound) return { text: e.message, failed: true }
      console.error(`A tool failed: ${(e as Error).name}`)
      return { text: "Something went wrong on the server. It isn't known whether this took effect.", failed: true, unknown: true }
    }
  }

  /** Answers until nothing in the chat waits for one. `first` is saved already, and `waited` waits to ask its model again. */
  async function answerAll(db: Db, a: Access, chat: string, first?: Begun, waited?: Begun): Promise<void> {
    const r = { writing: waited, stop: new AbortController(), news: new AbortController(), pauses: false }
    let next: Begun | undefined = first
    running.set(key(a.space, chat), r)
    const turn = ({ signal }: AbortController): Turn => ({
      async build() {
        signal.throwIfAborted()
        const back = r.writing !== undefined && r.writing === waited
        if (r.writing && !r.writing.sent && (back || r.writing.until !== undefined)) { waited = undefined; await pauses(db, a, chat, r.writing, r, signal) }
        if (r.writing) goIn(db, a, chat, takeSteers)
        const why = r.writing && tasks.pause(db, chat, r.writing.message, models.known(a, r.writing.ref).context)
        if (why) {
          const b = r.writing!
          finish(db, a, chat, b, { state: "done", ended: now() }, { text: b.text, state: why === "steer" ? "steered" : "done", ...(why === "end" ? {} : { pause: why }) })
          r.writing = undefined
        }
        if (r.writing) {
          const sound = r.writing.listened ? undefined : soundOf(a, chat, r.writing.ref)
          if (sound) { r.writing.listened = true; await orStopped(sound, signal); signal.throwIfAborted() }
          transaction(db, () => (back ? takeUp : goOn)(db, a, chat, r.writing!))
          if (back) chats.saved(a.space) // it can be shorter now, and what an app has only grows by itself
          if (!r.writing.looking) return r.writing.request
          next = r.writing
        }
        if (!next && !tasks.may(db, chat)) throw paused
        const b = next ?? transaction(db, () => begin(db, a, chat))
        next = undefined
        r.writing = b
        if (!chats.live.has(b.message)) chats.live.set(b.message, { space: a.space, chat, text: "" })
        chats.saved(a.space)
        if (b.looking) {
          const found = await orStopped(b.looking(), signal)
          signal.throwIfAborted()
          transaction(db, () => firstRequest(db, a, chat, b, found))
        }
        return b.request
      },
      async ask() {
        const b = r.writing!
        try { return await ask(db, a, chat, b, signal) } catch (e) {
          if (closed || signal.aborted) throw e
          if (!asksAgain(db, a, chat, b, e)) {
            if (!b.shortens || !(e instanceof EngineError)) throw e
            transaction(db, () => { if (b.sent) settled(db, b.id, "", { state: "failed", ended: now(), refused: e.reason !== "failed" }); shortened(db, chat, b) })
          }
          chats.saved(a.space)
          return "again"
        }
      },
      async save(said) {
        if (closed || signal.aborted) return "done" // it is saved already, or the next start finds it as it was
        const b = r.writing!, calls = callsOf(b.request, said)
        if (b.shortens) { transaction(db, () => shortened(db, chat, b, said)); return "more" }
        if (calls.length) { called(db, chat, b, said, calls); if (tasks.is(db, chat)) chats.saved(a.space); return "more" }
        // A provider refuses a chat with a call that nobody answered. So a call that doesn't run isn't kept, only what was said beside it.
        const stray = said.calls.length > 0, how: How = { state: "done", ended: now(), tokens: said.tokens }, text = joined([b.before, said.text])
        if (stray && !said.text && !said.cut) finish(db, a, chat, b, { ...how, state: "failed" }, { text, state: text ? "interrupted" : "failed", problem: b.request.tools.length ? "The model went on using tools instead of answering." : "The model tried to use a tool instead of answering, and there are none here.", stray: true })
        else finish(db, a, chat, b, how, { text, state: said.cut ? "too-long" : "done", ...(stray ? {} : { kept: said.kept }) })
        r.writing = undefined
        return waiting(db, chat) ? "more" : "done"
      },
      async runTool(c) {
        // Something was forgotten, or a skill changed, since the model was asked. What it wants to do could bring that back, and it gets to decide anew.
        const b = r.writing!
        const no = refusal(db, chat, c, doesOf(c))
        b.step = step(db, b.message, c)
        db.prepare("UPDATE parts SET started = ?2 WHERE message = ?1 AND nr = (SELECT min(nr) FROM parts WHERE message = ?1 AND call IS NOT NULL AND result IS NULL)").run({ 1: b.message, 2: now() })
        show(db, a, b.message)
        if (changesIn(db, chat) !== b.forgot) return { text: "This didn't run.", failed: true }
        if (no) return { text: no, failed: true, refused: true } satisfies Gave
        r.news = new AbortController()
        const why = newsSince(db, chat, b.message) ?? (readyToSteer(db, chat).length ? "said" : undefined)
        if (why) r.news.abort(why)
        const stopped = Promise.withResolvers<never>(), stop = () => stopped.reject(signal.reason)
        signal.addEventListener("abort", stop, { once: true })
        // What a stopped one still gives is dropped: the model hears that nobody knows how it ended.
        try {
          const given = await Promise.race([stopped.promise, runTool(a, chat, c, signal, r.news.signal, models.sees(a, b.ref))])
          if (given.did?.kind === "forgot" || (given.skill && "saved" in given.skill)) { b.forgot = changesIn(db, chat); looks.drop(b.message) } // it did that itself, so what else it asked for still goes
          return given
        } finally { signal.removeEventListener("abort", stop) }
      },
      async saveResult(c, given: Given) {
        signal.throwIfAborted()
        const b = r.writing!, { message } = b
        transaction(db, () => {
          const nr = b.step ?? step(db, message, c) // one that couldn't run has no row yet
          db.prepare("UPDATE step_counts SET ms = max(0, ? - started) WHERE message = ? AND nr = ?").run(now(), message, nr)
          const { ms } = db.prepare("SELECT ms FROM step_counts WHERE message = ? AND nr = ?").get(message, nr) as { ms: number }
          // The time comes last, since what came of it is compared without it.
          const gave = noted(db, chat, message, nr, c, doesOf(c), given), text = ms < longStep ? gave : `${gave}\n\n${fromFenir(`It is now ${momentInWords(now(), zoneNow(db))}.`)}`
          db.prepare("UPDATE step_counts SET tokens = ? WHERE message = ? AND nr = ?").run(given.skill && "open" in given.skill ? given.skill.size : estimate(text), message, nr)
          db.prepare("UPDATE messages SET starts = 0 WHERE id = ?1 AND starts > 0 AND EXISTS (SELECT 1 FROM step_counts WHERE message = ?1 AND nr = ?2 AND came = ?3)").run({ 1: message, 2: nr, 3: came.fresh })
          delete b.step
          // In order, since a model can give two calls the same ID.
          const part = db.prepare("UPDATE parts SET result = ?2, failed = ?3, ms = max(0, ?4 - started), skill = ?5 WHERE message = ?1 AND nr = (SELECT min(nr) FROM parts WHERE message = ?1 AND call IS NOT NULL AND result IS NULL) RETURNING nr").get({ 1: message, 2: text, 3: Number(given.failed ?? false), 4: now(), 5: given.skill ? JSON.stringify(given.skill) : null })!
          const look = given.picture ?? given.sound
          if (look) looks.add(message, part.nr as number, look)
          if (given.did) addDid(db, message, given.did)
        })
        show(db, a, message)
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
        if (!closed) letIn(db, a, chat)
      } while (!closed && waiting(db, chat))
    } catch (e) {
      if (!closed && !(e instanceof NotFound)) console.error(`An answer couldn't be saved: ${(e as Error).name} ${(e as NodeJS.ErrnoException).code ?? ""}`)
    } finally {
      running.delete(key(a.space, chat)) // right after the last look, so that no message comes between
      if (!closed) try { tasks.next(a) } catch (e) { console.error(`Tasks couldn't go on: ${(e as Error).name}`) }
    }
  }

  /** Saves what the person wrote, in the caller's transaction: in the chat, or as something that waits. The same again changes nothing. `said`: it is in the chat now. `attached`: to call after that. `first`: the answer to it, which begins then. */
  function bringIn(db: Db, a: Access, chat: string, { id, text, zone, files: some, skills: picked = [], how }: { id: string; text: string; zone: string; files: string[]; skills?: string[]; how: Way }): { said: boolean; attached?: (() => void) | undefined; first?: Begun } {
    const files = [...new Set(some)], { kind, bot } = chats.get(a, chat), at = key(a.space, chat)
    if (!text.trim() && !files.length) throw new Refused("There is no text in this message.")
    const known = db.prepare("SELECT chat, text, sender FROM messages WHERE id = ?").get(id) as { chat: string; text: string; sender: Message["from"] } | undefined, waits = knownWaiting(db, id)
    // It can have fewer files than it was sent with: some never came, and the person let it go without.
    const lost = (f: string) => !db.prepare("SELECT 1 FROM files WHERE id = ? AND state <> 'failed'").get(f)
    const same = (had: unknown[]) => { let i = 0; return files.every((f) => (had[i] === f || (had[i] === null && lost(f)) ? ++i > 0 : lost(f))) && i === had.length }
    if (known) {
      const had = db.prepare("SELECT file, words FROM message_files WHERE message = ? ORDER BY nr").all(id) // one that was deleted since has no ID any more
      if (known.chat !== chat || known.text !== withSaid(text, had.flatMap((f) => (f.words as string | null) ?? [])) || known.sender !== "person" || !same(had.map((f) => f.file))) throw new Refused("Another message already has this ID.")
      return { said: false }
    }
    if (waits) {
      if (waits.text === null && waits.chat === chat) throw new Refused("This message was taken back.")
      const had = filesIn(db, id)
      if (waits.chat !== chat || waits.text !== text || !same(had)) throw new Refused("Another message already has this ID.")
      return { said: false }
    }
    if (!chats.modelOf(a, chat)) throw new Refused("Choose a model first.")
    // One that steers doesn't hold up what is under way for a file that is still coming.
    if ((how === "queue" && busy(db, a, chat)) || (how === "steer" && running.has(at) && arrives(db, chat, files))) {
      add(db, chat, { id, text, zone, how, skills: picked, now: now() })
      return { said: false, attached: kept?.attach(db, a, id, bot, files, true) }
    }
    const attached = say(db, a, chat, { id, text, zone, files, skills: picked })
    readTo(db, chat) // whoever goes on has read what was there
    if (!running.has(at) && kind !== "task" && waiting(db, chat)) return { said: true, attached, first: begin(db, a, chat, zone) }
    fits(db, a, chat)
    return { said: true, attached }
  }

  tasks.use({
    heard: (a, chat) => heard(chats.open(a), a, chat),
    /** It is its turn. What it has to answer is saved. */
    wake(a, chat) {
      const db = chats.open(a), r = running.get(key(a.space, chat))
      heard(db, a, chat)
      if (r?.pauses) r.news.abort("said")
      if (closed || running.has(key(a.space, chat)) || !waiting(db, chat)) return // whoever answers it looks again at the end
      if (!chats.modelOf(a, chat)) { // it waits for the person to choose one
        if (!tasks.is(db, chat)) return
        transaction(db, () => tasks.hold(db, chat, "It has no model anymore. Choose one for its bot, and write to it to go on."))
        chats.saved(a.space)
        return tasks.next(a) // its place is free
      }
      let first: Begun
      try { first = transaction(db, () => begin(db, a, chat)) } catch (e) { if (!(e instanceof Refused)) throw e; refuse(db, a, chat, e.message); return }
      void answerAll(db, a, chat, first)
    },
    /** An answer that has waited for its browser since before the server stopped goes on, if there is one. */
    handedBack(a, chat, how) {
      const db = chats.open(a), r = running.get(key(a.space, chat))
      if (!r?.pauses || !transaction(db, () => endsWaiting(db, chat, how))) return false
      r.news.abort("said")
      return true
    },
    halt: (a, chat) => halt(chats.open(a), a, chat),
    pick: (db, chat, message, ids) => skills?.pick(db, chat, message, ids),
  })

  return {
    /**
     * Saves a person's message, and answers it once its files are there. The same ID again gives back what was saved and does nothing more.
     * `zone`: where the person is, for what day and time it is there. `files`: the IDs of those that they added, and `skills` of those that it is to be answered with. `how`: what it does while the bot is
     * working, and `answer`: the one that an interrupt means. Gives what waits, if it isn't in the chat yet.
     */
    send(a: Access, chat: string, id: string, text: string, zone = "UTC", { files = [], skills: picked = [], how = "steer", answer }: { files?: string[]; skills?: string[]; how?: Way; answer?: string | undefined } = {}): Message | Waiting {
      const db = open(a), { kind } = chats.get(a, chat)
      if (isWake(db, chat)) throw new Refused("The bot looks at this by itself. Write to it in its Bot Chat.")
      if (how === "interrupt" && !(answer && means(db, a, chat, answer))) how = "steer" // that answer is over
      const { said, attached, first } = transaction(db, () => bringIn(db, a, chat, { id, text, zone, files, skills: picked, how }))
      attached?.()
      if (said) heardNow(db, a, chat, how === "interrupt" ? answer : undefined)
      if (first) void answerAll(db, a, chat, first)
      else chats.saved(a.space)
      if (kind === "task") tasks.next(a)
      return waitingIn(db, chat).find((w) => w.id === id) ?? chats.message(a, chat, id)
    },
    use(e: typeof ends): void { ends = e },
    /** Goes on with the answers of a person that were under way when the server stopped. */
    goOn(a: Access): void { if (!closed) open(a) },
    /** What a message that waits does from now on. One that is in the chat by now stays there. */
    changeWaiting(a: Access, chat: string, id: string, how: Way, answer?: string): Chat {
      const db = open(a), { kind } = chats.get(a, chat), at = key(a.space, chat)
      let first: Begun | undefined, attached: (() => void) | undefined, said = false
      if (how === "interrupt" && !(answer && means(db, a, chat, answer))) how = "steer"
      transaction(db, () => {
        const w = knownWaiting(db, id)
        if (w?.chat !== chat || w.text === null) {
          if (!db.prepare("SELECT 1 FROM messages WHERE id = ? AND chat = ?").get(id, chat)) throw new NotFound()
          return
        }
        if (!chats.modelOf(a, chat)) throw new Refused("Choose a model first.")
        const left = goodFilesIn(db, id)
        if (!w.text.trim() && !left.length) throw new Refused("None of its files came. Add them again.")
        if ((how === "queue" && busy(db, a, chat)) || (how === "steer" && running.has(at) && arrives(db, chat, left))) return letGo(db, chat, id, how)
        said = true
        attached = say(db, a, chat, take(db, chat, id)!)
        readTo(db, chat)
        if (!running.has(at) && kind !== "task" && waiting(db, chat)) first = begin(db, a, chat)
        else fits(db, a, chat)
      })
      attached?.()
      if (said) heardNow(db, a, chat, how === "interrupt" ? answer : undefined)
      if (first) void answerAll(db, a, chat, first)
      else chats.saved(a.space)
      if (kind === "task") tasks.next(a)
      return chats.get(a, chat)
    },
    /** Takes one back that isn't in the chat yet. Twice does no harm, and one that went in by now is refused. `drop`: its files go too. */
    takeBack(a: Access, chat: string, id: string, drop = false): Chat {
      const db = open(a)
      chats.get(a, chat)
      if (db.prepare("SELECT 1 FROM messages WHERE id = ? AND chat = ?").get(id, chat)) throw new Refused("This message is in the chat already.")
      if (transaction(db, () => takeBack(db, chat, id, now()))) {
        if (drop) kept?.dropUnsent(a, filesIn(db, id).filter((f) => f !== null))
        chats.saved(a.space)
      }
      else if (knownWaiting(db, id)?.chat !== chat) throw new NotFound()
      return chats.get(a, chat)
    },
    /** Another model was chosen, so an answer that waits to ask again needn't any longer. */
    chose(a: Access, chat: string): void { const r = running.get(key(a.space, chat)); if (r?.pauses) r.news.abort() },
    /** A file came, or won't, so what waited for it may be answered now. */
    look(a: Access, chat: string): void {
      const db = open(a), r = running.get(key(a.space, chat))
      if (r && !closed && readyToSteer(db, chat).length) { r.news.abort(); ends.now(a, chat) } // it goes in at the next step
      if (!closed && tasks.is(db, chat)) {
        if (!r) letIn(db, a, chat) // its answer ended before the file came
        return tasks.next(a)
      }
      if (!closed && !running.has(key(a.space, chat)) && waiting(db, chat) && chats.modelOf(a, chat)) void answerAll(db, a, chat)
    },
    /** The same words of the person to several tasks for one thing, each with an ID of its own. All of them have it, or none. */
    sendTogether(a: Access, group: string, to: { task: string; id: string }[], text: string, zone = "UTC", files: string[] = []): (Message | Waiting)[] {
      const db = chats.open(a)
      if (!to.length || new Set(to.map((t) => t.task)).size < to.length) throw new Refused("Name each task that this is for once.")
      const sent = transaction(db, () => to.map(({ task, id }) => {
        if (!db.prepare("SELECT 1 FROM tasks WHERE chat = ? AND together = ?").get(task, group)) throw new NotFound()
        return { task, ...bringIn(db, a, task, { id, text, zone, files, how: "steer" }) }
      }))
      for (const { task, said, attached } of sent) { attached?.(); if (said) heardNow(db, a, task) }
      chats.saved(a.space)
      tasks.next(a)
      return to.map(({ task, id }) => waitingIn(db, task).find((w) => w.id === id) ?? chats.message(a, task, id))
    },
    /**
     * Whether a chat needs a summary before it fits this model. Then it goes on with the one it has until there is one.
     * Throws if not even its last exchange fits, or the model can't answer that way. Null: its bot's.
     */
    checkModel(a: Access, chat: string, model: Choice | null): { later: boolean } {
      if (model) models.check(a, model)
      const ref = chats.wouldUse(a, chat, model), has = chats.modelOf(a, chat), found = ref && models.find(a, ref), db = open(a)
      // The same model in another way takes no more room, and sending says it if there is none.
      if (!found?.context || (has?.account === ref!.account && has.model === ref!.model)) return { later: false }
      const fit = contextOf(db, chat, by(a, chat, ref!), { all: true, summary: ready(db, chat) ?? inUse(db, chat) })
      const alone = contextOf(db, chat, by(a, chat, ref!), { all: true })
      if (alone.full) throw new Refused(textsTooLong(a, ref!, chat, alone) ?? `This session is too long for ${found.name}. Choose a model with more room, or start a new session with it.`)
      // Without a model that can make one now, it goes on with the newest messages that fit.
      return { later: (!!fit.full || fit.needs > limitsOf(db, ref!, models.known(a, ref!)).room) && !!has && !!models.find(a, has) }
    },
    /** What goes with each message beside the person's own texts: to each of their bots in its Bot Chat, in one `chat`, or to a bot that isn't made yet, with the model `to`. */
    carried(a: Access, of: { chat: string } | { to: ModelRef } | undefined = undefined): Carried[] {
      const db = chats.open(a), counts = db.prepare("SELECT total(input) AS input, total(raw) AS raw FROM (SELECT input, raw FROM requests WHERE account = ? AND model = ? AND purpose = 'chat' AND counted = 'final' AND raw > 0 ORDER BY started DESC LIMIT 20)")
      const one = (bot: string | null, chat: string): Carried[] => {
        const ref = chats.modelOf(a, chat), found = ref && models.find(a, ref)
        if (!ref || !found) return []
        const { input, raw } = counts.get(ref.account, ref.model) as { input: number; raw: number }, { context = null } = models.known(a, ref), part = (x: number) => Math.round(x * 100) / 100
        return [{ bot, model: { account: ref.account, model: ref.model }, name: found.name, rest: besideTexts(asks(a, chat, ref)), rate: raw ? part(input / raw) : null, judged: part(offIn(db, chat)), room: context === null ? null : roomIn(context) }]
      }
      if (!of) return chats.bots(a).flatMap((b) => one(b.id, b.chat))
      if ("chat" in of) return one(chats.get(a, of.chat).bot, of.chat)
      return models.find(a, of.to) ? chats.asNew(a, of.to, (chat) => one(null, chat)) : []
    },
    /** Ends an answer where it is. One that has ended stays as it is, so that a stop that came late does no harm to the next. */
    stop(a: Access, chat: string, message: string): Message {
      const db = open(a), m = chats.message(a, chat, message)
      if (m.from !== "model") throw new Refused("Only an answer can be stopped.")
      if (running.get(key(a.space, chat))?.writing?.message === message) halt(db, a, chat)
      return chats.message(a, chat, message)
    },
    /** An answer that waits to go on, because its model can't be asked or the server broke down in it, does so now. One that waits for nothing of that stays as it is. */
    goOnNow(a: Access, chat: string, message: string): Message {
      const db = open(a), m = chats.message(a, chat, message), r = running.get(key(a.space, chat))
      if (m.from !== "model") throw new Refused("Only an answer can go on.")
      if (r?.writing?.message === message && Number(db.prepare("UPDATE messages SET n = ?, problem = NULL, until = NULL WHERE id = ? AND state = 'writing' AND until IS NOT NULL").run(nextN(db), message).changes)) {
        unread(db, message, false, now()) // what it waited for is no news any more
        if (r.pauses) r.news.abort("said")
        chats.saved(a.space)
      }
      return chats.message(a, chat, message)
    },
    /**
     * Asks again after `message`, the last in its chat: an answer that didn't get to its end, or
     * something the person said that was never answered. Gives the new answer. If there is one
     * already, because the same was asked twice, it gives that and does nothing more.
     */
    again(a: Access, chat: string, message: string): Message {
      const db = open(a), m = chats.message(a, chat, message)
      if (tasks.is(db, chat)) throw new Refused("Write to the task to go on with it.")
      const after = db.prepare("SELECT id, sender FROM messages WHERE chat = ? AND created > ? AND NOT (sender = 'fenir' AND wakes = 0) ORDER BY created LIMIT 1").get(chat, m.created) as { id: string; sender: Message["from"] } | undefined
      if (after?.sender === "model") return chats.message(a, chat, after.id)
      if (after) throw new Refused("The chat has gone on since.")
      if (m.from === "model" && !["stopped", "interrupted", "failed"].includes(m.state)) throw new Refused(m.state === "writing" ? "This answer is still being written." : "This answer is finished.")
      if (running.has(key(a.space, chat))) throw new Refused("Fenir is answering this now.")
      if (!chats.modelOf(a, chat)) throw new Refused("Choose a model first.")
      let ended: (() => void) | undefined
      const first = transaction(db, () => {
        ended = ends.late(a, chat) // it is asked anew
        db.prepare("UPDATE chats SET active = ? WHERE id = ?").run(now(), chat) // it moves up in the list, as when they write
        readTo(db, chat)
        return begin(db, a, chat)
      })
      ended?.()
      void answerAll(db, a, chat, first)
      return chats.message(a, chat, first.message)
    },
    /** How many tokens the answer that is being written there can still take in before its next request, by the model that writes it. */
    left(a: Access, chat: string): number {
      const db = chats.open(a), b = running.get(key(a.space, chat))?.writing
      if (!b) throw new Refused("Nothing is being answered here.")
      const taken = takenIn(db, b.message), spare = b.spare - (taken - b.taken)
      // An answer in a chat puts its older steps in short when they fill too much of it. One of a task goes on in another.
      return Math.floor(tasks.is(db, chat) ? Math.min(partOfAnswer * (models.known(a, b.ref).context ?? roomUnknown) - taken, spare) : spare)
    },
    /** What its next request has room for, with what its older steps take, since those are put in short where what comes needs the room. What it has read in all doesn't count. */
    could(a: Access, chat: string): number {
      const db = chats.open(a), b = running.get(key(a.space, chat))?.writing
      if (!b) throw new Refused("Nothing is being answered here.")
      const round = inParts(db, chat) ? undefined : lastRound(db, b.message), older = round?.older ? Math.max(0, stepsNow(db, b.message, round.nr) - mostShort(models.known(a, b.ref).context)) : 0
      return Math.floor(b.spare - (takenIn(db, b.message) - b.taken) + older)
    },
    /** Stops what is being written in a chat that was just deleted. */
    drop(a: Access, chat: string): void {
      halt(open(a), a, chat)
      reader.drop(a, chat)
    },
    close(): void {
      closed = true
      for (const r of running.values()) r.stop.abort(closing)
    },
  }
}
export type Answers = ReturnType<typeof openAnswers>
