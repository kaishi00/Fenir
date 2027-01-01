// Work that a bot does by itself, in a chat of its own that belongs to another one. The
// answer loop is the same as everywhere, and asks here where a task is different: when it
// may run, when an answer has to end so that the next can begin, and what its end means.
// Each state is saved in the same transaction as what led to it. So a task that runs always
// has something to answer, and after a restart that is all it takes to go on.
import type { Came, Card, Choice, Did, Group, State, Step, Task } from "@fenir/protocol"
import { cells, choiceOf, type Chosen } from "./bots.ts"
import { mayBrowse } from "./browser-tool.ts"
import { cutOff, fenirSays, nextN, owed, showAgain, titleFor, titleOf, touch, type Chats } from "./chats.ts"
import { Refused } from "./commands.ts"
import { cameTo } from "./context.ts"
import { readable } from "./memory/readable.ts"
import { note } from "./notices/store.ts"
import { NotFound, transaction, type Access, type Db, type Server } from "./storage.ts"
import { madeIn, waitsForFiles } from "./kept/rows.ts"
import { handOn } from "./kept/told.ts"
import { stuck } from "./loops.ts"
import { anew, atLimit, beforeIt, begun, groupOf, groupRow, historyOf, isUsedUp, ready, repair, settle, toTell, usedInGroup, waitAgain, waitFor, waitNoMore } from "./together.ts"
import { takenIn, usedIn } from "./tokens.ts"
import { lastWords, turnsOf } from "./turns.ts"
import { hold as holdWaiting } from "./waiting.ts"

/**
 * What holds until a person says otherwise. `n`: so many of theirs run at once, and the others wait for their turn. How many there can be has no end:
 * one that waits costs nothing. `one`, `together`: the tokens of a task on its own, and of all for one thing. 0: as many as they need.
 */
type Limits = { n: number; one: number; together: number }
/** Of the places, a schedule's runs take at most half, so that they leave room for what the person asks for. */
const forRuns = (n: number) => Math.ceil(n / 2)
const usual: Limits = { n: 8, one: 2_000_000, together: 4_000_000 }
const longestGoal = 8000, page = 50
/** Tokens that the steps of one answer come to before it ends and another goes on. Only what is before the last answer can be put in a summary. */
const longestAnswer = 8000
/** How long it waits at least until it asks a model again that was at its limit, and at most until it looks at the time again. */
const minute = 60_000, longestWait = 3600_000
/** After a failure that can pass it asks again, later each time. The person hears of it once that takes longer than a moment. */
const againIn = (failed: number) => Math.min(longestWait, 15_000 * 4 ** (failed - 1))
export const quietly = 3
/** So many in a row that a model may have read, and been paid for, with nothing done in between, and it ends. One that reached no model goes on trying. The same for an answer in a chat. */
export const failsMost = 6

type Row = { chat: string; state: Task["state"]; why: Task["why"]; was: string | null; until: number | null; most: number; began: number; ended: number | null; held: number }
/** Whether something came to a chat that this answer of it hasn't read. */
export const cameSince = (db: Db, chat: string, message: string): boolean =>
  db.prepare("SELECT 1 FROM messages WHERE chat = ?1 AND created > (SELECT created FROM messages WHERE id = ?2) AND (sender = 'person' OR wakes = 1) LIMIT 1").get({ 1: chat, 2: message }) !== undefined
/** Why an answer ends between two of its steps, which only "steer" does outside of tasks: there is something new to answer. "end": it said how the task came out. */
export type Pause = "steer" | "end" | "part" | "limit"
/** How a task came out, as it says itself. `left`: what is missing. */
export type Said = { how: "done" | "partly" | "person" | "nothing"; left: string | null }
export const endTool = "end_task"
/** How an answer ended. `wait`: its model can't be used now. `said`: how the task came out, and `canSay`: its model has the tool for that. */
export type End = { state: State; text: string; problem?: string | undefined; until?: number | undefined; wait?: true; pause?: Pause | undefined; said?: Said | undefined; canSay?: boolean; /** It wanted a tool instead of its last words. */ stray?: true; /** What went wrong can go by itself. `free`: no model read anything. `until`: when it does, if anybody said. */ passes?: { free: boolean; until: number | undefined } }
export type Start = { id: string; from: string; goal: string; title?: string | undefined; most?: number | null | undefined; asked?: string[]; outside?: boolean; next?: Next | undefined; by?: Step["by"]; model?: Choice | null }
/** What came of a run of a scheduled task, or what it waits for. `message`: its last words, if it is that which says so. */
export type Outcome = { title: string; state: Task["state"]; why: Task["why"]; text: string; outside: boolean; message?: string | undefined }
/** For a task that is one of several. `what`: what its bot does once all have ended. `repair`: the bot goes on with a group without the person. `after`: those that it begins after, `anyway` also if one of them isn't done. `hurry`: the bot wants to know at once if it fails. */
export type Next = { together: string; what: string; repair?: boolean; after?: string[]; anyway?: boolean; hurry?: boolean }

const many = (tokens: number) => (tokens >= 1e6 ? `${(tokens / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 })} million` : tokens.toLocaleString("en-US"))
const isOpen = (t: Row) => t.state === "queued" || t.state === "running" || t.state === "waiting"
/** Also one that had ended, was taken up again and then stopped, which is what it was before. */
const isHeld = (t: Row) => t.state === "stopped" || t.held > 0 || t.why === "stopped-twice"
const rowOf = (db: Db, chat: string) => db.prepare("SELECT chat, state, why, was, until, most, began, ended, held FROM tasks WHERE chat = ?").get(chat) as Row | undefined
/** What the person is told of one that waits. */
const waitsFor: Record<"model" | "stopped-twice", string> = {
  model: "Its model can't be used now.",
  "stopped-twice": "Fenir stopped twice while this was in the same step, so it doesn't try that again by itself. It goes on when you write to it.",
}

export function openTasks(server: Server, chats: Chats, now: () => number = Date.now, changed: (person: string) => void = () => {}, there: (a: Access, model: Choice) => boolean = () => true) {
  /** Set once there is something that answers. */
  let answers: { heard(a: Access, chat: string): void; wake(a: Access, chat: string): void; halt(a: Access, chat: string): void } | undefined, closed = false
  /** By space, for the next one that goes on by itself. */
  const timers = new Map<string, NodeJS.Timeout>()
  /** Whose doing it is what changes now. */
  let doer: Step["by"] = "fenir"
  /** By space and chat: those in the middle of a step that gave up their place, and what tells them that they have one again. */
  const places = new Map<string, () => void>()
  const stops: ((a: Access, chat: string) => void)[] = []
  /** Where a state changed since `next` told the apps. */
  const untold = new WeakSet<Db>()
  /** Takes what came of a task where its schedule wants it. False if no schedule started it. */
  let deliver: (db: Db, chat: string, o: Outcome) => boolean = () => false, afterwards: (a: Access) => void = () => {}

  chats.showsDid("task", (a, id): Did | undefined => {
    try { const { title, task } = chats.get(a, id); return task && { kind: "task", task: id, title, state: task.state } } catch (e) { if (e instanceof NotFound) return undefined; throw e }
  })
  chats.showsCard("task", (a, card) => { const now = chats.open(a).prepare("SELECT title FROM chats WHERE id = ?").get(card.task); const files = madeIn(chats.open(a), card.task); return { card: { ...card, ...(now ? { title: now.title as string } : { task: null }), ...(files.length ? { files } : {}) } } })
  chats.showsCard("limit", (a, card) => { 
    const db = chats.open(a), g = groupRow(db, card.group), open = g ? db.prepare("SELECT why FROM tasks WHERE together = ? AND ended IS NULL").all(g.id) : [], used = open.some((t) => t.why === "limit") ? usedInGroup(db, g!) : 0
    return { card: { ...card, ...(open.length ? { now: g!.most || null } : {}), ...(isUsedUp(used, g?.most ?? 0) ? { most: Math.max(used, g!.most) } : {}) } }
  })

  function as<T>(by: Step["by"], f: () => T): T { const was = doer; doer = by; try { return f() } finally { doer = was } }
  const noted = (db: Db, chat: string, state: Task["state"], why: Task["why"]) => db.prepare("INSERT INTO task_states (chat, at, state, why, by) VALUES (?, ?, ?, ?, ?)").run(chat, now(), state, why, doer)
  /** In the caller's transaction, as all that follows here. */
  function put(db: Db, chat: string, state: Task["state"], why: Task["why"] = null, until: number | null = null): void {
    const ended = state === "done" || state === "partly" || state === "failed" || state === "stopped", was = rowOf(db, chat)!
    if (was.state !== state || was.why !== why) noted(db, chat, state, why)
    db.prepare("UPDATE tasks SET state = ?, why = ?, until = ?, ended = ?, was = CASE WHEN ? THEN NULL ELSE was END WHERE chat = ?").run(state, why, until, ended ? now() : null, Number(ended || why === "person"), chat)
    if (ended) db.prepare("UPDATE chats SET active = ? WHERE id = ?").run(now(), chat) // the last that ended comes first
    if (ended) for (const w of settle(db, chat, state, now())) touch(db, w.chat) // `next` lets them go on
    if (ended) db.prepare("UPDATE chats SET waits = 0 WHERE id = ?").run(chat) // nor for its browser, whoever opens it again
    if (state === "stopped" || state === "failed") holdWaiting(db, chat)
    touch(db, chat)
    showAgain(db, chat)
    untold.add(db)
  }
  /** Tells the chat it belongs to, and the person, what came of it. `quiet`: that was the person's own doing, so they know. */
  function report(db: Db, chat: string, text: string, quiet = false, message?: string): void {
    const { title, parent, state, why, next: goesOn } = db.prepare("SELECT c.title, c.parent, t.state, t.why, (SELECT 1 FROM together WHERE id = t.together AND told IS NULL) AS next FROM chats c JOIN tasks t ON t.chat = c.id WHERE c.id = ?").get(chat) as { title: string; parent: string; state: Task["state"]; why: Task["why"]; next: 1 | null }
    const outside = db.prepare("SELECT 1 FROM messages WHERE chat = ? AND outside > 0 LIMIT 1").get(chat) !== undefined
    if (deliver(db, chat, { title, state, why, text, outside, message })) return
    const { id } = fenirSays(db, parent, { kind: "task", task: chat, title, state, why }, { now: now(), text, outside })
    if (!quiet && (state === "waiting" || goesOn === null)) note(db, id, state === "done" ? "done" : "failed", now()) // else its bot says something once all of them have ended
  }
  const goOn = (db: Db, chat: string) => fenirSays(db, chat, { kind: "part" }, { now: now(), wakes: true })
  /** How many answers of it failed one after another since it last did something, or the person wrote. */
  function failedInRow(db: Db, chat: string): number {
    const all = db.prepare("SELECT state, EXISTS (SELECT 1 FROM parts WHERE message = m.id) AS did FROM messages m WHERE chat = ?1 AND sender = 'model' AND created > coalesce((SELECT max(created) FROM messages WHERE chat = ?1 AND sender = 'person'), 0) ORDER BY created DESC").all(chat) as { state: State; did: number }[]
    const last = all.findIndex((m) => m.did || (m.state !== "failed" && m.state !== "interrupted"))
    return last < 0 ? all.length : all[last]!.did && (all[last]!.state === "failed" || all[last]!.state === "interrupted") ? last + 1 : last
  }
  /** `quiet`: nobody is told yet. */
  function waits(db: Db, chat: string, why: keyof typeof waitsFor | "limit", o: { until?: number | null; problem?: string | undefined; quiet?: boolean } = {}): void {
    put(db, chat, "waiting", why, o.until ?? null)
    if (o.quiet) return
    // One that asked its model again by itself, and still has to wait, says nothing new unless it got further meanwhile, or someone wrote to it.
    // What came after what it said last is told by the rows, since the two chats' times can't be compared once a clock was set back.
    const { parent } = db.prepare("SELECT parent FROM chats WHERE id = ?").get(chat) as { parent: string }, last = db.prepare("SELECT card, rowid AS row FROM messages WHERE chat = ? AND sender = 'fenir' AND card ->> 'task' = ? ORDER BY rowid DESC LIMIT 1").get(parent, chat)
    if (why === "model" && last && (JSON.parse(last.card as string) as { why: string }).why === "model"
      && !db.prepare("SELECT 1 FROM messages m WHERE chat = ? AND rowid > ? AND (sender = 'person' OR card ->> 'kind' = 'told' OR EXISTS (SELECT 1 FROM parts WHERE message = m.id)) LIMIT 1").get(chat, last.row!)) return
    report(db, chat, o.problem ?? (why === "limit" ? "" : waitsFor[why]))
  }
  /** At a limit, its own or the one of its group. For a group the person is asked once, however many are at it. */
  function hold(db: Db, t: Row): void {
    const used = usedIn(db, t.chat), g = isUsedUp(used, t.most) ? undefined : atLimit(db, t.chat)
    if (!g) return waits(db, t.chat, "limit", { problem: `It has used ${many(used)} tokens, and may use ${many(t.most)}. What it did is kept, and it goes on from there once it may use more.` })
    const first = db.prepare("UPDATE together SET asked = 1 WHERE id = ? AND asked = 0").run(g.id).changes > 0
    if (t.why !== "limit") put(db, t.chat, "waiting", "limit") // else every app would get it again each time that `next` looks
    if (!first) return
    note(db, fenirSays(db, g.chat, { kind: "limit", group: g.id } satisfies Card, { now: now(), text: `The tasks for this wait. Together they have used ${many(usedInGroup(db, g))} tokens, and may use ${many(g.most)}. What they did is kept, and they go on from there once they may use more.` }).id, "failed", now())
  }
  const isFull = (db: Db, t: Row) => isUsedUp(usedIn(db, t.chat), t.most) || atLimit(db, t.chat) !== undefined
  /**
   * Whether this answer may have lost sight of something that was written to it, since what it works on or since it last went through that:
   * after the answer to that it did something else, or was written to again. Its last words are no more than that answer where it did nothing since,
   * so to go through everything would only bring them again. What it did within that answer doesn't count either: it read what was written right before all of it.
   * It does count after what its bot passed on, which a real model was seen to read and leave out.
   */
  const mayMiss = (db: Db, chat: string, began: number) => db.prepare(`SELECT 1 FROM messages w JOIN messages x ON x.chat = w.chat
    WHERE w.chat = ?1 AND w.created > max(?2, coalesce((SELECT max(created) FROM messages WHERE chat = ?1 AND sender = 'fenir' AND card ->> 'kind' = 'check'), 0)) AND (w.sender = 'person' OR w.card ->> 'kind' = 'told')
      AND x.created > (SELECT min(created) FROM messages WHERE chat = ?1 AND sender = 'model' AND created > w.created) - (w.sender = 'fenir')
      AND (x.sender = 'person' OR x.card ->> 'kind' = 'told' OR EXISTS (SELECT 1 FROM parts WHERE message = x.id AND call IS NOT NULL AND name <> ?3)) LIMIT 1`).get({ 1: chat, 2: began, 3: endTool }) !== undefined
  /** Has it go through what was written to it before it ends, if it may have missed something. */
  function goThrough(db: Db, t: Row): boolean {
    if (stuck(db, t.chat) || !mayMiss(db, t.chat, t.began)) return false
    fenirSays(db, t.chat, { kind: "check" }, { now: now(), wakes: true })
    return true
  }
  /** What one that had ended was before it was taken up again, for as long as it only answers and does nothing. */
  const asBefore = (db: Db, t: Row) => (t.was === null || db.prepare("SELECT 1 FROM parts p JOIN messages m ON m.id = p.message WHERE m.chat = ? AND m.created > ? AND p.call IS NOT NULL AND p.name <> ? LIMIT 1").get(t.chat, t.began, endTool) ? undefined : JSON.parse(t.was) as Pick<Row, "state" | "why">)
  /** Stopped. If it had ended and has done nothing since, it is again what it was, and what waits for it has that. */
  const stopped = (db: Db, t: Row): void => { const was = asBefore(db, t); put(db, t.chat, was?.state ?? "stopped", was?.why ?? null); db.prepare("UPDATE tasks SET held = ? WHERE chat = ?").run(now(), t.chat); holdWaiting(db, t.chat) }
  /** Something new to do: it gets its turn, unless it has used up its tokens. */
  function takeUp(db: Db, t: Row, created: number): void {
    if (t.held) db.prepare("UPDATE tasks SET held = 0 WHERE chat = ?").run(t.chat)
    if (!isOpen(t)) {
      db.prepare("UPDATE tasks SET began = ?, was = ? WHERE chat = ?").run(created, JSON.stringify({ state: t.state, why: t.why }), t.chat)
      for (const chat of waitAgain(db, t.chat)) touch(db, chat)
    } else if (t.why === "person") db.prepare("UPDATE tasks SET began = ? WHERE chat = ?").run(created, t.chat)
    if (!begun(db, t.chat)) db.prepare("UPDATE tasks SET began = ? WHERE chat = ?").run(created, t.chat) // it reads that when it begins
    if (t.state === "running" || t.state === "queued" || t.why === "others" || t.why === "approval") return // it reads that once it goes on
    if (isFull(db, t)) (t.why === "limit" ? put(db, t.chat, "waiting", "limit") : hold(db, t)) // one that waited for that had said so
    else put(db, t.chat, "queued")
  }

  // What ran when the server stopped goes on, and the request that was cut off is asked once more. Not a second time: perhaps that is what stops it.
  // The same goes for a tool that was cut off, if the model then calls it again in the same way.
  function takeUpAgain(db: Db): void {
    // One that had its answer and only waited for a place goes on too, with nothing cut off.
    for (const { chat } of db.prepare("SELECT chat FROM tasks WHERE state = 'queued'").all() as { chat: string }[]) if (!owed(db, chat)) transaction(db, () => { goOn(db, chat); touch(db, chat) })
    // One whose question ended with the server goes on like one that ran, and hears that nobody answered.
    for (const { chat } of db.prepare("SELECT chat FROM tasks t WHERE state = 'running' OR (state = 'waiting' AND why = 'approval' AND NOT EXISTS (SELECT 1 FROM approvals x JOIN messages m ON m.id = x.message WHERE m.chat = t.chat AND x.answer IS NULL AND x.later IS NOT NULL))").all() as { chat: string }[]) transaction(db, () => {
      const last = db.prepare("SELECT problem, (SELECT count(*) FROM parts WHERE message = m.id AND result IS NOT NULL) AS steps, (SELECT json_array(name, input) FROM parts WHERE message = m.id AND call IS NOT NULL AND result IS NULL ORDER BY nr LIMIT 1) AS at FROM messages m WHERE chat = ? AND sender = 'model' ORDER BY created DESC LIMIT 2").all(chat) as { problem: string | null; steps: number; at: string | null }[]
      const twice = !owed(db, chat) && last.length === 2 && last.every((m) => m.problem === cutOff) && !last[0]!.steps && last[0]!.at === last[1]!.at
      if (!owed(db, chat)) goOn(db, chat)
      if (twice) { waits(db, chat, "stopped-twice"); db.prepare("UPDATE tasks SET held = ? WHERE chat = ?").run(now(), chat) }
      else put(db, chat, "queued")
    })
  }

  /** Puts what came of the others into a task that waited for them. Gives what it needs and doesn't have. */
  function hearsOfOthers(db: Db, chat: string): string[] {
    const parent = db.prepare("SELECT parent FROM chats WHERE id = ?").get(chat)!.parent as string, short: string[] = []
    for (const { task, anyway, came } of beforeIt(db, chat)) {
      if (came === null) continue
      const t = task === null ? undefined : db.prepare("SELECT c.title, t.state, t.why FROM chats c JOIN tasks t ON t.chat = c.id WHERE c.id = ?").get(task) as Omit<Came, "task"> | undefined
      // What it had reported is what models may read of it. One that was stopped reported nothing.
      const m = task === null ? undefined : db.prepare("SELECT id, text, outside, card ->> 'why' AS why FROM messages WHERE chat = ? AND sender = 'fenir' AND card ->> 'kind' = 'task' AND card ->> 'task' = ? AND card ->> 'state' = ? ORDER BY created DESC LIMIT 1").get(parent, task, came)
      const card = { kind: "task", task, title: t?.title ?? "A deleted task", state: came === "deleted" ? "stopped" : came, why: m ? m.why as Came["why"] : t?.state === came ? t.why : null } satisfies Card
      fenirSays(db, chat, card, { now: now(), text: m ? readable(db)(m.id as string, m.text as string) : "", outside: Number(m?.outside ?? 0) > 0 })
      if (came !== "done" && !anyway) short.push(came === "deleted" ? "A task that it needed was deleted." : `It needed "${titleFor(db, task, card.title)}", which ${cameTo(card)}.`)
    }
    return short
  }
  /** Lets those begin that waited for others, or ends them if something that they need isn't done. That can end the next ones in turn. */
  function letBegin(db: Db): void {
    for (let all = ready(db); all.length; all = ready(db)) for (const { chat, missing } of all) {
      const short = hearsOfOthers(db, chat)
      put(db, chat, missing ? "failed" : "queued", missing ? "before" : null)
      if (missing) report(db, chat, `It never began. ${short.join(" ")}`)
    }
  }
  /** Tells the bot once when all that it started together have ended, however they did, and before that if something failed that it can't wait with. While it answers it can still start more. */
  function tellBots(db: Db): void {
    for (let g = toTell(db, now()); g; g = toTell(db, now())) {
      const { id, chat, next, early, idle } = g
      const all = db.prepare("SELECT t.chat AS task, c.title, t.state, t.why FROM tasks t JOIN chats c ON c.id = t.chat WHERE t.together = ? ORDER BY t.nr").all(id) as unknown as Came[]
      if (all.length) fenirSays(db, chat, { kind: "then", group: id, tasks: all, ...(early ? { early: true } : {}), ...(idle ? { idle } : {}) } satisfies Card, { now: now(), wakes: true, text: next, outside: db.prepare("SELECT 1 FROM messages WHERE id = ? AND outside > 0").get(id) !== undefined })
    }
  }
  const limitsOf = (db: Db): Limits => (db.prepare("SELECT n, one, together FROM tasks_at_once").get() as Limits | undefined) ?? usual
  function setLimits(db: Db, to: Partial<Limits>): void {
    const { n, one, together } = { ...limitsOf(db), ...to }
    db.exec("DELETE FROM tasks_at_once")
    db.prepare("INSERT INTO tasks_at_once (n, one, together) VALUES (?, ?, ?)").run(n, one, together)
  }
  /** Lets those begin whose turn it is, and looks again when the next one can go on. */
  function next(a: Access): void {
    if (closed || !answers) return
    const db = chats.open(a), begin: string[] = []
    transaction(db, () => {
      letBegin(db)
      tellBots(db)
      for (const { chat } of db.prepare("SELECT chat FROM tasks WHERE state = 'waiting' AND until <= ?").all(now())) put(db, chat as string, "queued")
      // It may use more now, or a provider said later that it had used less.
      for (const { chat } of db.prepare("SELECT chat FROM tasks WHERE state = 'waiting' AND why = 'limit'").all()) { const t = rowOf(db, chat as string)!; if (!isFull(db, t)) put(db, t.chat, "queued"); else if (!isUsedUp(usedIn(db, t.chat), t.most)) hold(db, t) }
      const free = limitsOf(db).n - Number(db.prepare("SELECT count(*) AS n FROM tasks WHERE state = 'running'").get()!.n)
      // Each group is counted once, however many of its tasks wait for their turn.
      const full = db.prepare("SELECT DISTINCT together AS id FROM tasks WHERE state = 'queued' AND together IS NOT NULL").all().map((g) => groupRow(db, g.id as string)!).filter((g) => g.most && isUsedUp(usedInGroup(db, g), g.most)).map((g) => g.id)
      for (const { chat } of db.prepare("SELECT chat FROM tasks WHERE state = 'queued' AND together IN (SELECT value FROM json_each(?))").all(JSON.stringify(full))) hold(db, rowOf(db, chat as string)!)
      let runs = forRuns(limitsOf(db).n) - Number(db.prepare("SELECT count(*) AS n FROM tasks t JOIN comings c ON c.task = t.chat WHERE t.state = 'running'").get()!.n)
      // Those that had begun go first, and then the oldest. One whose file is still on its way has its turn once that is there.
      for (const { chat } of db.prepare("SELECT chat, EXISTS (SELECT 1 FROM comings WHERE task = t.chat) AS run FROM tasks t WHERE state = 'queued' ORDER BY EXISTS (SELECT 1 FROM task_states WHERE chat = t.chat AND state = 'running') DESC, nr").all().filter((t) => !waitsForFiles(db, t.chat as string, true) && (!t.run || runs-- > 0)).slice(0, Math.max(0, free))) { put(db, chat as string, "running"); begin.push(chat as string) }
    })
    // Other chats where Fenir told the bot something that nobody has begun to answer.
    const told = db.prepare("SELECT DISTINCT m.chat FROM messages m JOIN chats c ON c.id = m.chat WHERE m.wakes = 1 AND c.kind <> 'task' AND NOT EXISTS (SELECT 1 FROM messages WHERE chat = m.chat AND created > m.created AND sender = 'model')").all().map((r) => r.chat as string)
    begin.push(...told)
    if (untold.delete(db) || begin.length) chats.saved(a.space)
    afterwards(a)
    for (const chat of begin) { const back = places.get(`${a.space}/${chat}`); if (back) back(); else answers.wake(a, chat) }
    if (untold.delete(db)) { chats.saved(a.space); return next(a) } // one that couldn't begin leaves its place to another
    clearTimeout(timers.get(a.space))
    timers.delete(a.space)
    const until = db.prepare("SELECT min(until) AS at FROM tasks WHERE state = 'waiting'").get()!.at as number | null
    if (until !== null) timers.set(a.space, setTimeout(() => { try { next(a) } catch (e) { if (!closed) console.error(`Tasks couldn't go on: ${(e as Error).name}`) } }, Math.min(longestWait, Math.max(1000, until - now()))).unref())
  }

  /** `own`: the person means this one, and not what holds for all. */
  function limitOne(db: Db, chat: string, most: number | null, own = true): void {
    db.prepare("UPDATE tasks SET most = ?, own = ? WHERE chat = ?").run(most ?? 0, Number(own), chat)
    const t = rowOf(db, chat)!
    if (t.state === "waiting" && t.why === "limit" && !isFull(db, t)) as("person", () => put(db, chat, "queued"))
    else touch(db, chat)
  }
  function limitAll(db: Db, group: string, most: number | null, own = true): void {
    // If it is still too little, the person was asked already.
    const g = groupRow(db, group)!, still = isUsedUp(usedInGroup(db, g), most)
    db.prepare("UPDATE together SET most = ?1, own = ?2, asked = asked AND ?3 WHERE id = ?4").run(most ?? 0, Number(own), Number(still), group)
    for (const m of db.prepare("SELECT id FROM messages WHERE chat = ? AND card ->> 'kind' = 'limit' AND card ->> 'group' = ?").all(g.chat, g.id)) db.prepare("UPDATE messages SET n = ? WHERE id = ?").run(nextN(db), m.id!)
    touch(db, g.chat)
    for (const { chat } of db.prepare("SELECT chat FROM tasks WHERE together = ? AND state = 'waiting' AND why = 'limit'").all(g.id)) if (!isFull(db, rowOf(db, chat as string)!)) as("person", () => put(db, chat as string, "queued"))
  }
  /** Throws if it isn't a task. */
  function find(a: Access, chat: string): Row {
    const t = rowOf(chats.open(a), chat)
    if (!t) throw new NotFound()
    return t
  }

  /** How it says that the task came out, if that is the last thing it did in this answer. */
  function saidIn(db: Db, chat: string, message: string): Said | undefined {
    const last = db.prepare("SELECT name, input, result, failed FROM parts WHERE message = ? AND call IS NOT NULL ORDER BY nr DESC LIMIT 1").get(message)
    if (last?.name !== endTool || last.result === null || last.failed || !rowOf(db, chat)) return undefined
    const { how, left } = JSON.parse(last.input as string) as Said
    return { how, left: how === "partly" ? left : null }
  }
  const wasAsked = (db: Db, chat: string, since: number) => db.prepare("SELECT max(created) AS at FROM messages WHERE chat = ? AND created > ? AND sender = 'fenir' AND card ->> 'kind' = 'how'").get(chat, since)!.at !== null
  /** Whether it was asked to go through everything, did nothing more and has said its last words before. Then those count. */
  const onlyEnds = (db: Db, chat: string, message: string, since: number) => db.prepare(`SELECT 1 FROM messages c WHERE chat = ?1 AND created > ?3 AND card ->> 'kind' = 'check' AND EXISTS (SELECT 1 FROM messages WHERE chat = ?1 AND sender = 'model' AND text <> '' AND created BETWEEN ?3 AND c.created)
    AND NOT EXISTS (SELECT 1 FROM parts p JOIN messages m ON m.id = p.message WHERE m.chat = ?1 AND m.created > c.created AND p.call IS NOT NULL AND p.name <> ?4) AND created < (SELECT created FROM messages WHERE id = ?2) ORDER BY created DESC LIMIT 1`).get({ 1: chat, 2: message, 3: since, 4: endTool }) !== undefined

  /** What the person chose for a bot's tasks, as long as they can use it. */
  function modelFor(a: Access, bot: string): Choice | null {
    const { taskModel } = chats.bot(a, bot)
    return taskModel && there(a, taskModel) ? taskModel : null
  }
  /** In the caller's transaction. The same ID again changes nothing. */
  function startIn(db: Db, a: Access, o: Start): void {
    const goal = o.goal.trim(), title = titleOf(o.title?.trim() || goal)
    if (!goal) throw new Refused("Say what the task is to do.")
    if (goal.length > longestGoal) throw new Refused(`What a task is to do can have at most ${longestGoal} characters.`)
    if (db.prepare("SELECT 1 FROM gone WHERE chat = ?").get(o.id)) throw new Refused("This task was deleted.")
    const has = db.prepare("SELECT kind, parent FROM chats WHERE id = ?").get(o.id)
    if (has) { if (has.kind !== "task" || has.parent !== o.from) throw new Refused("Another chat already has this ID."); return }
    const from = db.prepare("SELECT * FROM chats WHERE id = ?").get(o.from) as (Chosen & { bot: string; kind: string }) | undefined
    if (!from) throw new NotFound()
    if (from.kind === "task") throw new Refused("A task can't start another one.")
    const own = o.model ?? modelFor(a, from.bot) ?? choiceOf(from)
    if (o.model === undefined && !own && !chats.modelOf(a, o.from)) throw new Refused("Choose a model first.") // one of a schedule is there in any case, and says what it lacks
    db.prepare("INSERT INTO chats (id, bot, kind, parent, n, title, account, model, effort, fast, created, active) VALUES (?, ?, 'task', ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(o.id, from.bot, o.from, nextN(db), title, ...cells(own), now(), now())
    const { id: said, created } = fenirSays(db, o.id, { kind: "goal" }, { now: now(), text: goal, wakes: true, outside: o.outside ?? false })
    if (o.next?.repair) repair(db, o.next.together)
    const limits = limitsOf(db), most = o.most === undefined ? (o.next ? 0 : limits.one) : o.most ?? 0
    if (o.asked) handOn(db, o.from, o.asked, said)
    if (o.next) db.prepare("INSERT INTO together (id, chat, next, most) VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO UPDATE SET next = CASE WHEN instr(next, ?3) THEN next ELSE next || char(10) || ?3 END").run({ 1: o.next.together, 2: o.from, 3: o.next.what, 4: limits.together })
    const after = [...new Set(o.next?.after ?? [])]
    db.prepare("INSERT INTO tasks (chat, asked, state, why, most, own, began, together, hurry) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(o.id, JSON.stringify(o.asked ?? [said]), after.length ? "waiting" : "queued", after.length ? "others" : null, most, Number(o.most !== undefined), created, o.next?.together ?? null, Number(o.next?.hurry ?? false))
    as(o.by ?? "person", () => noted(db, o.id, after.length ? "waiting" : "queued", after.length ? "others" : null))
    for (const of of after) waitFor(db, { chat: o.id, of, kind: "start", anyway: o.next!.anyway ?? false }, now())
  }

  return {
    next, saidIn, startIn, modelFor,
    /** In the caller's transaction: it can't begin with its model, and says why. */
    hold(db: Db, chat: string, problem: string): void { waits(db, chat, "model", { problem }) },
    /** `then`: called for a person once that is saved. */
    delivers(f: typeof deliver, then: typeof afterwards): void { deliver = f; afterwards = then },
    /** What else of a task ends when it is stopped. */
    onStop(f: (a: Access, chat: string) => void): void { stops.push(f) },
    is: (db: Db, chat: string): boolean => rowOf(db, chat) !== undefined,
    /** What answers its chats. From here on tasks run. */
    use(those: NonNullable<typeof answers>): void { answers = those; chats.onOpen(takeUpAgain) },

    /** Whether a chat may go on now. One that isn't a task always may. A task that has used all its tokens waits from here on. */
    may(db: Db, chat: string): boolean {
      const t = rowOf(db, chat)
      if (!t) return true
      if (t.state !== "running" || !isFull(db, t)) return t.state === "running"
      transaction(db, () => hold(db, t))
      return false
    },
    /** It asked the person something in the middle of a step. Until they answer, another one has its place. */
    holds(a: Access, chat: string): void {
      const db = chats.open(a)
      if (rowOf(db, chat)?.state !== "running") return
      transaction(db, () => put(db, chat, "waiting", "approval"))
      next(a)
    },
    /** They answered. It goes on as soon as there is a place. */
    async placeFor(a: Access, chat: string, signal: AbortSignal): Promise<void> {
      const db = chats.open(a), at = `${a.space}/${chat}`, t = rowOf(db, chat)
      if (!t || t.state === "running") return
      const place = Promise.withResolvers<void>(), stop = () => place.reject(signal.reason)
      signal.throwIfAborted()
      places.set(at, place.resolve)
      signal.addEventListener("abort", stop, { once: true })
      try {
        if (t.state === "waiting" && t.why === "approval") transaction(db, () => put(db, chat, "queued"))
        next(a)
        if (rowOf(db, chat)?.state !== "running") await place.promise
      } finally { places.delete(at); signal.removeEventListener("abort", stop) }
    },
    /** A chat goes on in a new answer, since the one that asked the person something is gone. In a transaction. The caller then calls `next`. */
    goesOn(db: Db, chat: string): void {
      const t = rowOf(db, chat)
      if (t && t.why !== "approval") return
      goOn(db, chat)
      if (t) put(db, chat, "queued")
    },

    /** The person wrote to it, or its bot did. In that transaction. The caller then calls `next`. */
    said(db: Db, chat: string, created: number): void { const t = rowOf(db, chat); if (t) as("person", () => takeUp(db, t, created)) },
    /** Whether a task isn't over yet. */
    works: (db: Db, chat: string): boolean => isOpen(rowOf(db, chat)!),
    /** Whether one that wants to end has to go through what was written to it first. A real model that was told "write your last words" took itself for finished then, and no longer did what it had left out. */
    notYet(db: Db, chat: string): boolean { const t = rowOf(db, chat); return t !== undefined && isOpen(t) && transaction(db, () => goThrough(db, t)) },
    /** Whether it has asked the person something. */
    asks: (db: Db, chat: string): boolean => { const t = rowOf(db, chat); return t?.state === "waiting" && t.why === "person" },
    /** Whether an answer has to end before its next request. `context`: what its model has room for. */
    pause(db: Db, chat: string, message: string, context: number | null | undefined): Pause | undefined {
      const t = rowOf(db, chat)
      if (!t) return !waitsForFiles(db, chat) && db.prepare("SELECT 1 FROM messages WHERE chat = ?1 AND created > (SELECT created FROM messages WHERE id = ?2) AND sender = 'person' LIMIT 1").get({ 1: chat, 2: message }) ? "steer" : undefined
      if (!waitsForFiles(db, chat, true) && cameSince(db, chat, message)) return "steer"
      // It writes its last words beside that, or after it.
      if (saidIn(db, chat, message) && (turnsOf(db, message).at(-1) || wasAsked(db, chat, t.began) || onlyEnds(db, chat, message, t.began))) return "end"
      if (isFull(db, t)) return "limit"
      if (stuck(db, chat)) return undefined // its last words come next
      return takenIn(db, message) > Math.min(longestAnswer, (context ?? Infinity) / 5) ? "part" : undefined
    },
    /** An answer of a task ended. In that transaction. False if it isn't one, or if the person should hear of this answer as of any other. */
    ended(db: Db, chat: string, message: string, end: End): boolean {
      const t = rowOf(db, chat)
      if (!t) return false
      // The person interrupted what waited for their yes, which is gone with it. What they wrote gets its turn.
      if (end.pause === "steer" && t.why === "approval") { put(db, chat, "queued"); return true }
      if (t.state !== "running") return true // it was stopped before
      if (end.state === "stopped" && end.pause !== "steer") { as(doer === "fenir" ? "person" : doer, () => stopped(db, t)); return true }
      if (waitsForFiles(db, chat, true)) { put(db, chat, "queued"); return true }
      if (end.pause === "steer") return true
      if (end.pause) {
        goOn(db, chat)
        if (end.pause === "limit") hold(db, t)
        return true
      }
      if (end.wait) {
        if (!owed(db, chat)) goOn(db, chat)
        waits(db, chat, "model", { until: Math.max(end.until ?? now() + longestWait, now() + minute), problem: end.problem }) // an hour if nobody says how long
        return true
      }
      if (end.passes && !asBefore(db, t)) {
        const n = failedInRow(db, chat), { free, until } = end.passes, soon = now() + againIn(n)
        if (free || n < failsMost) {
          if (!owed(db, chat)) goOn(db, chat)
          waits(db, chat, "model", { until: until === undefined ? soon : n === 1 ? until : Math.max(until, soon), problem: end.problem, quiet: n <= quietly && (until ?? 0) <= now() + longestWait })
          return true
        }
      }
      if (owed(db, chat)) return true
      const lost = end.stray && stuck(db, chat), good = lost || end.state === "done" || end.state === "too-long"
      if (good && goThrough(db, t)) return true
      // One that got nowhere has said what is in its way, and waits like one that asks, also where it wanted another tool instead.
      const { canSay } = end, said = end.said ?? (good && stuck(db, chat) ? { how: "person", left: null } satisfies Said : undefined), was = asBefore(db, t)
      // A question to one that had ended is answered there, like in any other chat, and changes nothing.
      if (was && (!good || !said || said.how === was.state)) {
        put(db, chat, was.state, was.why)
        if (!good) holdWaiting(db, chat)
        return false
      }
      if (good && !said && canSay && !wasAsked(db, chat, t.began)) { fenirSays(db, chat, { kind: "how" }, { now: now(), wakes: true }); return true }
      if (!good) put(db, chat, "failed")
      else if (!said) put(db, chat, "partly", "unsaid")
      else if (said.how === "person") put(db, chat, "waiting", "person")
      else if (said.how === "nothing") put(db, chat, "done", "nothing")
      else put(db, chat, said.how)
      // What was forgotten meanwhile is hidden in its answers by now, and its report is as models may read those.
      const read = readable(db)
      let hidden = false
      const words = (id: string, text: string) => { const clean = read(id, text); hidden ||= clean !== text; return clean === text ? lastWords(db, id, text) : clean }
      let last = words(message, end.text)
      if (!last) { const m = db.prepare("SELECT id, text FROM messages WHERE chat = ? AND created > ? AND sender = 'model' AND text <> '' ORDER BY created DESC LIMIT 1").get(chat, t.began); if (m) last = words(m.id as string, m.text as string) }
      if (good && said?.left && !hidden) last = `${last}\n\nStill missing: ${said.left}`
      report(db, chat, good && !lost ? last : [end.problem, last].filter(Boolean).join("\n\n"), false, message)
      return true
    },

    /** The same ID again gives the one there is, whatever became of it, and starts nothing. */
    start(a: Access, o: Start): void {
      const db = chats.open(a)
      transaction(db, () => startIn(db, a, o))
      chats.saved(a.space)
      next(a)
    },
    /** The person gave a chat's browser back. Its bot goes on if it had stopped for that, unless its task has ended or it may not use one any more. Stopping an answer or turning the browser off ends the waiting. Once, however often this is said. */
    gaveBack(a: Access, chat: string): void {
      const db = chats.open(a)
      if (!db.prepare("SELECT 1 FROM chats WHERE id = ? AND waits = 1").get(chat)) return
      const goes = transaction(db, () => {
        if (!db.prepare("UPDATE chats SET waits = 0 WHERE id = ? AND waits = 1").run(chat).changes) return false
        const t = rowOf(db, chat)
        if ((t && !isOpen(t)) || !mayBrowse(db, chat)) return false
        const { created } = fenirSays(db, chat, { kind: "back" }, { now: now(), wakes: true })
        if (t) takeUp(db, t, created)
        return true
      })
      if (!goes) return
      chats.saved(a.space)
      next(a)
    },
    /** Whether it was stopped, so that only the person can have it go on: they write to it, or ask for exactly that somewhere else. */
    isHeld: (a: Access, chat: string): boolean => isHeld(find(a, chat)),
    /** Since when, if it is. */
    heldAt: (a: Access, chat: string): number | undefined => { const t = find(a, chat); return isHeld(t) ? t.held || (t.ended ?? 0) : undefined },
    /**
     * Its bot passes something on. `own`: it counts like what the person writes to it, since they saw it or had just asked for it. `from`: the chat where it does. `asked`: the person had just written there. `yes`: the person wants it to go on, though it was stopped.
     * In a transaction. Gives what to do once that is saved.
     */
    tell(a: Access, chat: string, text: string, o: { from: string; outside: boolean; asked: boolean; yes?: true; theirs?: string[] }): () => void {
      const t = find(a, chat), db = chats.open(a)
      if (!text.trim()) throw new Refused("Say what to pass on.")
      if (!o.yes && isHeld(t)) throw new Refused("It was stopped, and goes on only if the person wants that. Ask them.")
      const together = db.prepare("SELECT together FROM tasks WHERE chat = ?").get(chat)!.together as string | null
      if (together !== null) (o.asked ? anew : repair)(db, together)
      as("bot", () => takeUp(db, t, fenirSays(db, chat, { kind: "told", from: o.from, ...(o.theirs?.length ? { asked: o.theirs } : {}) } satisfies Card, { now: now(), text, wakes: true, outside: o.outside }).created))
      return () => { chats.saved(a.space); answers?.heard(a, chat); next(a) }
    },
    /** What it did stays, and a message goes on with it. */
    stop(a: Access, chat: string, by: "person" | "bot" = "person"): void {
      const t = find(a, chat), db = chats.open(a)
      for (const f of stops) f(a, chat)
      if (!isOpen(t)) return
      as(by, () => {
        answers?.halt(a, chat)
        const now = find(a, chat)
        if (isOpen(now)) { transaction(db, () => stopped(db, now)); chats.saved(a.space) }
      })
      next(a)
    },
    /** Fewer than run now stop none of them. */
    allow(a: Access, n: number): void {
      const db = chats.open(a)
      transaction(db, () => setLimits(db, { n }))
      changed(a.person)
      next(a)
    },
    /** What tasks may use from here on, and those that there are, unless the person gave them another limit themselves. `null`: as much as they need. */
    budget(a: Access, o: { one?: number | null; together?: number | null }): void {
      const db = chats.open(a)
      transaction(db, () => {
        const was = limitsOf(db)
        if (o.one !== undefined && (o.one ?? 0) !== was.one) for (const { chat } of db.prepare("SELECT chat FROM tasks WHERE own = 0 AND together IS NULL").all()) limitOne(db, chat as string, o.one, false)
        if (o.together !== undefined && (o.together ?? 0) !== was.together) for (const { id } of db.prepare("SELECT id FROM together WHERE own = 0").all()) limitAll(db, id as string, o.together, false)
        setLimits(db, { ...(o.one === undefined ? {} : { one: o.one ?? 0 }), ...(o.together === undefined ? {} : { together: o.together ?? 0 }) })
      })
      changed(a.person)
      chats.saved(a.space)
      next(a)
    },
    limit(a: Access, chat: string, most: number | null): void {
      find(a, chat)
      const db = chats.open(a)
      transaction(db, () => limitOne(db, chat, most))
      chats.saved(a.space)
      next(a)
    },
    /** It needs an answer from the person, who has none. So it ends with what it had, and its group goes on. */
    without(a: Access, chat: string): void {
      const t = find(a, chat), db = chats.open(a)
      if (t.state !== "waiting" || t.why !== "person") return
      const asked = db.prepare("SELECT id, text FROM messages WHERE sender = 'fenir' AND card ->> 'kind' = 'task' AND card ->> 'task' = ?1 AND chat = (SELECT parent FROM chats WHERE id = ?1) ORDER BY created DESC LIMIT 1").get({ 1: chat })
      transaction(db, () => as("person", () => {
        put(db, chat, "partly")
        report(db, chat, `It ended without an answer from the person.${asked ? ` It had said:\n\n${readable(db)(asked.id as string, asked.text as string)}` : ""}`, true)
      }))
      chats.saved(a.space)
      next(a)
    },
    /** The person doesn't want it to wait for the others. */
    begin(a: Access, chat: string): void {
      const t = find(a, chat), db = chats.open(a)
      if (t.why !== "others") return
      transaction(db, () => { hearsOfOthers(db, chat); waitNoMore(db, chat, now()); as("person", () => put(db, chat, "queued")) })
      chats.saved(a.space)
      next(a)
    },
    history(a: Access, chat: string): ReturnType<typeof historyOf> { find(a, chat); return historyOf(chats.open(a), chat) },
    /** How many tokens those of a group may use together. Those that waited for more go on. */
    limitTogether(a: Access, group: string, most: number | null): Group {
      const db = chats.open(a), g = groupRow(db, group)
      if (!g) throw new NotFound()
      transaction(db, () => limitAll(db, group, most))
      chats.saved(a.space)
      next(a)
      return groupOf(db, groupRow(db, group)!)
    },
    /** A page of them, the one that was used last first. `words`: all of these are in its title or in what was said in it. */
    list(a: Access, o: { before?: string | undefined; bot?: string | undefined; from?: string | undefined; words?: string | undefined; open?: boolean }): { tasks: ReturnType<Chats["get"]>[]; next: string | null; atOnce: number; budget: { one: number | null; together: number | null } } {
      const db = chats.open(a), [, active, row] = /^(\d{1,15})_(\d{1,15})$/.exec(o.before ?? "") ?? []
      if (o.before !== undefined && !row) throw new NotFound()
      const words = (o.words ?? "").split(/\s+/).filter(Boolean).slice(0, 10).map((w) => `%${w.replace(/[\\%_]/g, "\\$&")}%`)
      const rows = db.prepare(`SELECT c.id, c.active, c.rowid AS row FROM chats c JOIN tasks t ON t.chat = c.id WHERE c.kind = 'task' AND (c.active, c.rowid) < (?1, ?2) AND (?3 IS NULL OR c.bot = ?3) AND (?4 IS NULL OR c.parent = ?4)
          AND (?5 = 0 OR t.state IN ('queued', 'running', 'waiting'))
          AND NOT EXISTS (SELECT 1 FROM json_each(?6) w WHERE c.title NOT LIKE w.value ESCAPE '\\' AND NOT EXISTS (SELECT 1 FROM messages WHERE chat = c.id AND text LIKE w.value ESCAPE '\\'))
        ORDER BY c.active DESC, c.rowid DESC LIMIT ?7`)
        .all({ 1: row ? Number(active) : Number.MAX_SAFE_INTEGER, 2: Number(row ?? 0), 3: o.bot ?? null, 4: o.from ?? null, 5: Number(o.open ?? false), 6: JSON.stringify(words), 7: page + 1 }) as { id: string; active: number; row: number }[]
      const some = rows.slice(0, page), last = some.at(-1), limits = limitsOf(db)
      return { tasks: some.map((r) => chats.get(a, r.id)), next: rows.length > page ? `${last!.active}_${last!.row}` : null, atOnce: limits.n, budget: { one: limits.one || null, together: limits.together || null } }
    },

    /** Goes on with what was open when the server stopped. */
    async resume(also: (a: Access) => void): Promise<void> {
      for (const p of server.db.prepare("SELECT id, space FROM people").all()) {
        if (closed) return
        try { const a = server.access(p.id as string, p.space as string); also(a); next(a) } catch (e) { if (!closed) console.error(`Tasks couldn't go on: ${(e as Error).name} ${(e as NodeJS.ErrnoException).code ?? ""}`) }
        await new Promise((r) => setImmediate(r)) // so that a person who is already there goes first
      }
    },
    close(): void { closed = true; for (const t of timers.values()) clearTimeout(t) },
  }
}
export type Tasks = ReturnType<typeof openTasks>
