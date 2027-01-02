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
import { cameTo, readableOf, roomIn } from "./context.ts"
import { followTask } from "./follows/tasks.ts"
import { readable } from "./memory/readable.ts"
import { note } from "./notices/store.ts"
import { apartIn } from "./code/beside.ts"
import { branchFor } from "./code/branch.ts"
import { learns } from "./skills/learn.ts"
import { NotFound, transaction, type Access, type Db, type Server } from "./storage.ts"
import { aboutFinished, answer, answerRead, ask, askAgain, endedAnswer, hasToRead, leaveUnread, named, peersOf, readUnread, reportOf, tell, titled } from "./between.ts"
import { madeIn, waitsForFiles } from "./kept/rows.ts"
import { handOn } from "./kept/told.ts"
import { gives, handFiles, handText, taskFor, worksFor } from "./handing.ts"
import { beganToWait, dropWaits, endWait, toWake, waitsIn, woken } from "./events/waits.ts"
import { nameTo, unreadable } from "./long/store.ts"
import { came, stuck } from "./loops.ts"
import { anew, askedAtRest, atLimit, beforeIt, begun, blocks, canBegin, circle, goOnNow, groupOf, groupRow, hasAsked, historyOf, isSingle, isUsedUp, leftOpen, questionsTo, readBy, ready, repair, settle, tellAgain, toldIn, toldNow, toTell, usedInGroup, waitAgain, waitFor, waitNoMore } from "./together.ts"
import { takenIn, usedByTask } from "./tokens.ts"
import { lastWords, turnsOf } from "./turns.ts"
import { hold as holdWaiting } from "./waiting.ts"

/**
 * What holds until a person says otherwise. `n`: so many of theirs run at once, and the others wait for their turn. How many there can be has no end:
 * one that waits costs nothing. `one`, `together`: the tokens of a task on its own, and of all for one thing. 0: as many as they need.
 */
type Limits = { n: number; one: number; together: number }
const usual: Limits = { n: 8, one: 2_000_000, together: 4_000_000 }
const longestGoal = 8000, page = 50
/** Tokens that the steps of one answer come to before it ends and another goes on. Only what is before the last answer can be put in a summary. */
const longestAnswer = 8000
/** How long it waits at least until it asks a model again that was at its limit, and at most until it looks at the time again. */
export const longestWait = 3600_000
const minute = 60_000
/** After a failure that can pass it asks again, later each time. The person hears of it once that takes longer than a moment. */
/** Whether an answer `m` did something that brought anything new (loops.ts). A step that failed, or gave the same as before, didn't. */
const gotFurther = `EXISTS (SELECT 1 FROM step_counts WHERE message = m.id AND came = ${came.fresh})`
/** What was under way each time when the server broke down, without anything new in between, can be what breaks it. So from the second time on it waits before it goes on, longer each time, and the server is there for everyone meanwhile. */
const afterBreaks = (broke: number): number => (broke < 2 ? 0 : Math.min(longestWait, 2000 * 4 ** (broke - 1)))
const againIn = (failed: number) => Math.min(longestWait, 15_000 * 4 ** (failed - 1))
export const quietly = 3

type Row = { chat: string; state: Task["state"]; why: Task["why"]; was: string | null; until: number | null; most: number; began: number; ended: number | null; held: number }
/** Whether something came to a chat that this answer of it hasn't read. `reads`: that only answers a question, so nothing else is for it. */
export const cameSince = (db: Db, chat: string, message: string, reads = false): boolean =>
  db.prepare("SELECT 1 FROM messages WHERE chat = ?1 AND created > (SELECT created FROM messages WHERE id = ?2) AND (sender = 'person' OR (wakes = 1 AND (NOT ?3 OR card ->> 'kind' IN ('question', 'told')))) LIMIT 1").get({ 1: chat, 2: message, 3: Number(reads) }) !== undefined
/** What came during an answer that a step which only waits stops waiting for. "asked": another task asks this one something, which it reads without ending its answer. */
export const newsSince = (db: Db, chat: string, message: string): "said" | "asked" | undefined => (cameSince(db, chat, message) ? "said" : questionsTo(db, chat).some((q) => q.open && db.prepare("SELECT 1 FROM messages q JOIN messages m ON m.id = ?2 WHERE q.id = ?1 AND q.created > m.created").get(q.message, message)) ? "asked" : undefined)
/** Why an answer ends between two of its steps, which only "steer" does outside of tasks: there is something new to answer. "end": it said how the task came out, or answered all that it was woken for. "asked": it asked another one, and waits. "event": it waits for something outside of Fenir. */
export type Pause = "steer" | "end" | "asked" | "event" | "part" | "limit"
/** How a task came out, as it says itself. `left`: what is missing. */
export type Said = { how: "done" | "partly" | "person" | "nothing"; left: string | null }
export const endTool = "end_task"
/** How an answer ended. `wait`: its model can't be used now. `said`: how the task came out, and `canSay`: its model has the tool for that. */
export type End = { state: State; text: string; problem?: string | undefined; until?: number | undefined; wait?: true; pause?: Pause | undefined; said?: Said | undefined; canSay?: boolean; /** It wanted a tool instead of its last words. */ stray?: true; /** What went wrong can go by itself. `until`: when it does, if anybody said. */ passes?: { until: number | undefined } }
/** What a task has in its repository, by commit. `now`: null if that is nothing of its own. */
export type Given = { of: string; now: string | null }
export type Start = { id: string; from: string; goal: string; title?: string | undefined; most?: number | null | undefined; asked?: string[]; outside?: boolean; repository?: string | undefined; /** For a helper: what its task's copy is now. */ at?: string; /** Those whose changes it begins with, each as it is at this moment. */ changes?: Given[]; next?: Next | undefined; by?: Step["by"]; model?: Choice | null; helper?: true; /** Those that it is to work with from the start. */ skills?: string[]; bot?: string | undefined; /** Bots whose rights count in it too. */ works?: string[]; /** Fenir wrote it, so it can be longer. */ long?: true }
/** What came of a run of a scheduled task, or what it waits for. `message`: its last words, if it is that which says so. */
/**
 * Tasks that a bot began by itself, to look at what is due, see follows/wakes.ts. They run beside the others, and what they come to is their own. All of it in the caller's transaction.
 * `may`: false if it is over. `ended`: an answer of it ended. Undefined if it goes on like any other task.
 */
export type Wakes = { is(db: Db, chat: string): boolean; may(db: Db, chat: string): boolean; over(db: Db, chat: string, message: string): boolean; ended(db: Db, chat: string, message: string, end: End, stuck: boolean): true | undefined; waits(db: Db, chat: string): void; /** It ended in another way. */ cut(db: Db, chat: string, by: "person" | "bot" | "fenir"): void; /** It asked the person something in this message. */ asks(db: Db, chat: string, message: string): void; /** Why a task that one began can't go on by itself. */ mayNot(db: Db, chat: string): string | undefined; /** What a task came to is for nobody any more. */ lost(db: Db, chat: string): boolean }
export type Outcome = { title: string; state: Task["state"]; why: Task["why"]; text: string; outside: boolean; message?: string | undefined }
/** For a task that is one of several. `what`: what its bot does once all have ended. `repair`: the bot goes on with a group without the person. `after`: those that it begins after, `anyway` also if one of them isn't done. `hurry`: the bot wants to know at once if it fails. */
export type Next = { together: string; what: string; repair?: boolean; after?: string[]; anyway?: boolean; hurry?: boolean }

const many = (tokens: number) => (tokens >= 1e6 ? `${(tokens / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 })} million` : tokens.toLocaleString("en-US"))
/** It waits for the person inside a tool, and its answer goes on after that. */
const inStep = (t: Row) => t.state === "waiting" && (t.why === "approval" || t.why === "browser")
const isOpen = (t: Row) => t.state === "queued" || t.state === "running" || t.state === "waiting"
/** Also one that had ended, was taken up again and then stopped, which is what it was before. */
const isHeld = (t: Row) => t.state === "stopped" || t.held > 0
const rowOf = (db: Db, chat: string) => db.prepare("SELECT chat, state, why, was, until, most, began, ended, held FROM tasks WHERE chat = ?").get(chat) as Row | undefined
const noTokens = "It has used all the tokens that it may use, so it doesn't answer."
/** What the person is told of one that waits. */
const waitsFor: Record<"model" | "stopped-twice", string> = {
  model: "Its model can't be used now.",
  "stopped-twice": "Fenir stopped unexpectedly more than once while this was in the same step. It goes on by itself, and waits longer each time.",
}

export function openTasks(server: Server, chats: Chats, now: () => number = Date.now, changed: (person: string) => void = () => {}, there: (a: Access, model: Choice) => boolean = () => true, contextOf: (a: Access, chat: string) => number | null = () => null) {
  /** Set once there is something that answers. */
  let answers: { heard(a: Access, chat: string): void; handedBack(a: Access, chat: string, how: "given" | "without"): boolean; wake(a: Access, chat: string): void; halt(a: Access, chat: string): void; pick(db: Db, chat: string, message: string, skills: string[]): void } | undefined, closed = false
  /** By space, for the next one that goes on by itself. */
  const timers = new Map<string, NodeJS.Timeout>()
  /** Whose doing it is what changes now. */
  let doer: Step["by"] = "fenir"
  /** By space and chat: those in the middle of a step that gave up their place, and what tells them that they have one again. */
  const places = new Map<string, () => void>()
  const stops: ((a: Access, chat: string) => void)[] = []
  /** Where a state changed since `next` told the apps. */
  const untold = new WeakSet<Db>()
  /** Tasks whose work isn't going on, and that answer a question now. After a restart there are none, and each is woken again. */
  const readers = new WeakMap<Db, Set<string>>(), readersIn = (db: Db): Set<string> => { let all = readers.get(db); if (!all) readers.set(db, all = new Set()); return all }
  /** Those that were stopped with the task they help, and perhaps still work on something. */
  const cut = new WeakMap<Db, Set<string>>()
  /** Chats whose answer waits for the person since before a start, who said something now. */
  const answered = new WeakMap<Db, Set<string>>()
  /** Takes what came of a task where its schedule wants it. False if no schedule started it. */
  let deliver: (db: Db, chat: string, o: Outcome) => boolean = () => false, afterwards: (a: Access) => void = () => {}

  let wakes: Wakes | undefined
  const isWake = (db: Db, chat: string) => wakes?.is(db, chat) ?? false

  chats.showsDid("task", (a, id): Did | undefined => {
    try { const { title, task } = chats.get(a, id); return task && { kind: "task", task: id, title, state: task.state, why: task.why, ...(task.can ? { can: true } : {}) } } catch (e) { if (e instanceof NotFound) return undefined; throw e }
  })
  chats.showsCard("task", (a, card) => { const now = chats.open(a).prepare("SELECT title FROM chats WHERE id = ?").get(card.task); const files = madeIn(chats.open(a), card.task); return { card: { ...card, ...(chats.open(a).prepare("SELECT 1 FROM comings WHERE task = ?").get(card.task) ? { result: true } : {}) /* an older server didn't save that */, ...(now ? { title: now.title as string } : { task: null }), ...(files.length ? { files } : {}) } } })
  chats.showsCard("limit", (a, card) => { 
    const db = chats.open(a), g = groupRow(db, card.group), open = g ? db.prepare("SELECT why FROM tasks WHERE together = ? AND ended IS NULL").all(g.id) : [], used = open.some((t) => t.why === "limit") ? usedInGroup(db, g!) : 0
    return { card: { ...card, ...(open.length ? { now: g!.most || null } : {}), ...(isUsedUp(used, g?.most ?? 0) ? { most: Math.max(used, g!.most) } : {}) } }
  })

  function as<T>(by: Step["by"], f: () => T): T { const was = doer; doer = by; try { return f() } finally { doer = was } }
  const noted = (db: Db, chat: string, state: Task["state"], why: Task["why"]) => db.prepare("INSERT INTO task_states (chat, at, state, why, by) VALUES (?, ?, ?, ?, ?)").run(chat, now(), state, why, doer)
  /** What the card of a group's limit offers has changed. */
  function showLimit(db: Db, g: { id: string; chat: string }): void {
    const cards = db.prepare("SELECT id FROM messages WHERE chat = ? AND card ->> 'kind' = 'limit' AND card ->> 'group' = ?").all(g.chat, g.id)
    for (const m of cards) db.prepare("UPDATE messages SET n = ? WHERE id = ?").run(nextN(db), m.id!)
    if (cards.length) touch(db, g.chat)
  }
  /** In the caller's transaction, as all that follows here. */
  function put(db: Db, chat: string, state: Task["state"], why: Task["why"] = null, until: number | null = null): void {
    const ended = state === "done" || state === "partly" || state === "failed" || state === "stopped", was = rowOf(db, chat)!
    if (was.state !== state || was.why !== why) noted(db, chat, state, why)
    db.prepare("UPDATE tasks SET state = ?, why = ?, until = ?, ended = ?, was = CASE WHEN ? THEN NULL ELSE was END WHERE chat = ?").run(state, why, until, ended ? now() : null, Number(ended || why === "person"), chat)
    if (was.why === "event" && why !== "event") woken(db, chat)
    if (ended) {
      dropWaits(db, chat, now())
      db.prepare("UPDATE chats SET active = ? WHERE id = ?").run(now(), chat) // the last that ended comes first
      for (const w of settle(db, chat, state, now())) touch(db, w.chat) // `next` lets them go on
      leaveUnread(db, chat)
      db.prepare("UPDATE chats SET waits = 0 WHERE id = ?").run(chat) // nor for its browser, whoever opens it again
      for (const h of helpersOf(db, chat)) { put(db, h, "stopped"); cut.set(db, (cut.get(db) ?? new Set()).add(h)) } // nobody is there for what they do
    }
    if (state === "stopped" || state === "failed") holdWaiting(db, chat)
    if (ended || (was.why === "limit") !== (why === "limit")) for (const g of db.prepare("SELECT id, chat FROM together WHERE id = (SELECT together FROM tasks WHERE chat = ?)").all(chat)) showLimit(db, g as { id: string; chat: string })
    if (ended && isWake(db, chat)) wakes!.cut(db, chat, doer)
    followTask(db, chat, doer, now())
    touch(db, chat)
    showAgain(db, chat)
    // What was blocked by it shows whether it can begin now. It never does by itself: what it does may not fit any more, or must not come twice. So its bot hears of it.
    if (was.state !== state) for (const b of blocks(db, chat)) {
      touch(db, b)
      showAgain(db, b)
      if (state === "done" && !(was.was && JSON.parse(was.was).state === "done") && canBegin(db, b)) tellAgain(db, b)
    }
    untold.add(db)
  }
  /** The open ones that a task began. */
  const helpersOf = (db: Db, chat: string) => db.prepare("SELECT t.chat FROM tasks t JOIN chats c ON c.id = t.chat WHERE c.parent = ? AND t.state IN ('queued', 'running', 'waiting') ORDER BY t.nr").all(chat).map((r) => r.chat as string)
  /** The task that one helps. */
  const helps = (db: Db, chat: string): Row | undefined => rowOf(db, db.prepare("SELECT parent FROM chats WHERE id = ?").get(chat)!.parent as string)
  const isOutside = (db: Db, chat: string) => db.prepare("SELECT 1 FROM messages WHERE chat = ? AND outside > 0 LIMIT 1").get(chat) !== undefined
  /** Tells the chat it belongs to, and the person, what came of it. `quiet`: that was the person's own doing, so they know. */
  function report(db: Db, chat: string, text: string, quiet = false, message?: string): void {
    const { title, parent, state, why, next: goesOn } = db.prepare("SELECT c.title, c.parent, t.state, t.why, (SELECT 1 FROM together WHERE id = t.together AND told IS NULL) AS next FROM chats c JOIN tasks t ON t.chat = c.id WHERE c.id = ?").get(chat) as { title: string; parent: string; state: Task["state"]; why: Task["why"]; next: 1 | null }
    if (isWake(db, chat) && why !== "limit") return wakes!.waits(db, chat) // that the person can give it more
    if (wakes?.lost(db, chat)) return
    const to = rowOf(db, parent), hears = to !== undefined && isOpen(to)
    const outside = isOutside(db, chat)
    if (deliver(db, chat, { title, state, why, text, outside, message })) return
    handFiles(db, parent, madeIn(db, chat).map((f) => f.file!))
    const { id } = fenirSays(db, parent, { kind: "task", task: chat, title, state, why, ...(to ? { helper: true } : {}), ...(state !== "waiting" && (goesOn !== null || hears) ? { then: true } : {}), ...(state !== "waiting" && db.prepare("SELECT 1 FROM helps WHERE task = ?").get(chat) ? { result: true } : {}) /* its bot isn't asked about one that it began by itself, so nobody else says it */ } satisfies Card, { now: now(), text, outside, wakes: hears && state !== "waiting" ? 2 : false })
    if (!quiet && (state === "waiting" || (goesOn === null && !hears))) note(db, id, state === "done" ? "done" : "failed", now()) // else its bot says something once all of them have ended
  }
  const goOn = (db: Db, chat: string) => fenirSays(db, chat, { kind: "part" }, { now: now(), wakes: true })
  /** How many answers of it failed one after another since it last got further, or the person wrote. */
  function failedInRow(db: Db, chat: string): number {
    const all = db.prepare(`SELECT state, ${gotFurther} AS did FROM messages m WHERE chat = ?1 AND sender = 'model' AND created > coalesce((SELECT max(created) FROM messages WHERE chat = ?1 AND sender = 'person'), 0) ORDER BY created DESC`).all(chat) as { state: State; did: number }[]
    const last = all.findIndex((m) => m.did || (m.state !== "failed" && m.state !== "interrupted"))
    return last < 0 ? all.length : all[last]!.did && (all[last]!.state === "failed" || all[last]!.state === "interrupted") ? last + 1 : last
  }
  /** `quiet`: nobody is told yet. */
  function waits(db: Db, chat: string, why: keyof typeof waitsFor | "limit", o: { until?: number | null; problem?: string | undefined; quiet?: boolean } = {}): void {
    put(db, chat, "waiting", why, o.until ?? null)
    if (o.quiet || (why === "stopped-twice" && isWake(db, chat))) return // a look that waits for that isn't over, and nobody has to know
    // One that asked its model again by itself, and still has to wait, says nothing new unless it got further meanwhile, or someone wrote to it.
    // What came after what it said last is told by the rows, since the two chats' times can't be compared once a clock was set back.
    const { parent } = db.prepare("SELECT parent FROM chats WHERE id = ?").get(chat) as { parent: string }, last = db.prepare("SELECT card, rowid AS row FROM messages WHERE chat IN (?1, ?2) AND sender = 'fenir' AND card ->> 'kind' = 'task' AND card ->> 'task' = ?2 ORDER BY rowid DESC LIMIT 1").get({ 1: parent, 2: chat }) // that of a scheduled task is in its own chat
    if (why !== "limit" && last && (JSON.parse(last.card as string) as { why: string }).why === why
      && !db.prepare(`SELECT 1 FROM messages m WHERE chat = ? AND rowid > ? AND (sender = 'person' OR card ->> 'kind' = 'told' OR ${gotFurther}) LIMIT 1`).get(chat, last.row!)) return
    report(db, chat, o.problem ?? (why === "limit" ? "" : waitsFor[why]))
  }
  /** At a limit, its own or the one of its group. For a group the person is asked once, however many are at it. */
  function hold(db: Db, t: Row): void {
    const own = ownFull(db, t), g = own ? undefined : atLimit(db, t.chat)
    if (own) return waits(db, t.chat, "limit", { problem: `${own.of === t.chat ? "It" : "The task that it helps"} has used ${many(own.used)} tokens, and may use ${many(own.most)}. What it did is kept, and it goes on from there once it may use more.` })
    if (!g) return waits(db, t.chat, "limit")
    const first = db.prepare("UPDATE together SET asked = 1 WHERE id = ? AND asked = 0").run(g.id).changes > 0
    if (t.why !== "limit") put(db, t.chat, "waiting", "limit") // else every app would get it again each time that `next` looks
    if (!first) return
    note(db, fenirSays(db, g.chat, { kind: "limit", group: g.id } satisfies Card, { now: now(), text: `The tasks for this wait. Together they have used ${many(usedInGroup(db, g))} tokens, and may use ${many(g.most)}. What they did is kept, and they go on from there once they may use more.` }).id, "failed", now())
  }
  /** One whose helper ended without a word of its own, since somebody stopped or deleted it, hears that. */
  function hearsOfHelper(db: Db, chat: string, gone = false): void {
    const t = helps(db, chat)
    if (t && isOpen(t)) fenirSays(db, t.chat, { kind: "task", task: gone ? null : chat, title: titled(db, chat).title, state: "stopped", why: null, helper: true } satisfies Card, { now: now(), wakes: 2 })
  }
  chats.onRemove((db, a, { chat, bot }) => {
    const all = bot === undefined ? [chat!, ...chats.tasksOf(a, chat!)] : db.prepare("SELECT id FROM chats WHERE bot = ?").all(bot).map((r) => r.id as string)
    const t = chat === undefined ? undefined : rowOf(db, chat)
    if (t && isOpen(t)) hearsOfHelper(db, chat!, true)
    return () => { for (const x of all) readersIn(db).delete(x) } // it answers nobody any more
  })
  /** What helpers use counts for the task that they help too. */
  function ownFull(db: Db, t: Row): { of: string; used: number; most: number } | undefined {
    const used = usedByTask(db, t.chat), to = helps(db, t.chat)
    return isUsedUp(used, t.most) ? { of: t.chat, used, most: t.most } : to && ownFull(db, to)
  }
  const isFull = (db: Db, t: Row) => ownFull(db, t) !== undefined || atLimit(db, t.chat) !== undefined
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
  /** Whether it was only asked what is worth keeping of it, see skills/learn.ts. */
  const learning = (db: Db, t: Row) => t.was !== null && learns((db.prepare("SELECT text FROM messages WHERE chat = ? AND created = ? AND sender = 'person'").get(t.chat, t.began)?.text as string | undefined) ?? "")
  /** What one that had ended was before it was taken up again, for as long as it only answers and does nothing, or only looks for what is worth keeping. */
  const asBefore = (db: Db, t: Row) => (t.was === null || !learning(db, t) && db.prepare("SELECT 1 FROM parts p JOIN messages m ON m.id = p.message WHERE m.chat = ? AND m.created > ? AND p.call IS NOT NULL AND p.name <> ? LIMIT 1").get(t.chat, t.began, endTool) ? undefined : JSON.parse(t.was) as Pick<Row, "state" | "why">)
  /** Stopped. If it had ended and has done nothing since, it is again what it was, and what waits for it has that. */
  const stopped = (db: Db, t: Row): void => { const was = asBefore(db, t); put(db, t.chat, was?.state ?? "stopped", was?.why ?? null); db.prepare("UPDATE tasks SET held = ? WHERE chat = ?").run(now(), t.chat); holdWaiting(db, t.chat); if (!was) hearsOfHelper(db, t.chat) }
  /** Something new to do: it gets its turn, unless it has used up its tokens. */
  function takeUp(db: Db, t: Row, created: number): void {
    if (begun(db, t.chat) || t.why === "before") { // one that was blocked had only heard how the others were then
      waitNoMore(db, t.chat, now()) // it goes on without what it had asked
      created = hearsOfDone(db, t.chat, created)
    }
    if (t.held) db.prepare("UPDATE tasks SET held = 0 WHERE chat = ?").run(t.chat)
    if (!isOpen(t)) {
      readUnread(db, t.chat)
      db.prepare("UPDATE tasks SET began = ?, was = ? WHERE chat = ?").run(created, JSON.stringify({ state: t.state, why: t.why }), t.chat)
      for (const chat of waitAgain(db, t.chat)) touch(db, chat)
    } else if (t.why === "person") db.prepare("UPDATE tasks SET began = ? WHERE chat = ?").run(created, t.chat)
    if (!begun(db, t.chat)) db.prepare("UPDATE tasks SET began = ? WHERE chat = ?").run(created, t.chat) // it reads that when it begins
    if (t.state === "running" || t.state === "queued" || inStep(t) || (t.why === "others" && !begun(db, t.chat))) return // it reads that once it goes on
    if (isFull(db, t)) (t.why === "limit" ? put(db, t.chat, "waiting", "limit") : hold(db, t)) // one that waited for that had said so
    else put(db, t.chat, "queued")
  }

  /** When those go on that wait after the breakdown before this start. */
  const apart: number[] = []
  /**
   * How long it waits after so many breakdowns. Only what was under way counts, and nobody knows which of several it was. So they go on one after another:
   * the one that breaks the server then does it alone and waits ever longer, and the others get further meanwhile. None waits longer for that:
   * each has a moment of its own before its time is up, as far as can be from those of the others, and never sooner than it had waited the last time.
   */
  function waitAfter(broke: number): number {
    const wait = afterBreaks(broke), least = Math.max(wait / 4, afterBreaks(Math.min(broke - 1, 6))), from = now(), parts = 256 // after six it had waited as long as it can below an hour
    if (!wait) return 0
    let best = wait, most = -1
    for (let i = 0; i <= parts; i++) {
      const at = Math.round(wait - (wait - least) * i / parts), far = Math.min(...apart.map((x) => Math.abs(x - from - at)))
      if (far > most) [best, most] = [at, far]
    }
    apart.push(from + best)
    return best
  }

  // What ran when the server stopped goes on, and the request that was cut off is asked once more. Where the server broke down in the same request again, or in the same call of a tool,
  // perhaps that is what breaks it. So then it waits first. `broke`: the server wasn't stopped on purpose, and those in which that happened have `starts`.
  function takeUpAgain(db: Db, broke: boolean): void {
    // One that had its answer and only waited for a place goes on too, with nothing cut off.
    for (const { chat } of db.prepare("SELECT chat FROM tasks WHERE state = 'queued'").all() as { chat: string }[]) if (!owed(db, chat)) transaction(db, () => { goOn(db, chat); touch(db, chat) })
    // One whose question ended with the server goes on like one that ran, and hears that nobody answered.
    for (const { chat } of db.prepare("SELECT chat FROM tasks t WHERE state = 'running' OR (state = 'waiting' AND why IN ('approval', 'browser') AND NOT EXISTS (SELECT 1 FROM approvals x JOIN messages m ON m.id = x.message WHERE m.chat = t.chat AND x.answer IS NULL AND x.later IS NOT NULL))").all() as { chat: string }[]) transaction(db, () => {
      const last = db.prepare("SELECT problem, starts, (SELECT count(*) FROM parts WHERE message = m.id AND result IS NOT NULL) AS steps, (SELECT json_array(name, input) FROM parts WHERE message = m.id AND call IS NOT NULL AND result IS NULL ORDER BY nr LIMIT 1) AS at FROM messages m WHERE chat = ?1 AND sender = 'model' AND created > coalesce((SELECT max(created) FROM messages WHERE chat = ?1 AND sender = 'person'), 0) ORDER BY created DESC").all({ 1: chat }) as { problem: string | null; starts: number; steps: number; at: string | null }[]
      const other = last.findIndex((m, i) => m.problem !== cutOff || m.at !== last[0]!.at || (i > 0 && last[i - 1]!.steps > 0)) // got further after it
      const times = broke && !owed(db, chat) ? last.slice(0, other < 0 ? undefined : other).filter((m) => m.starts).length : 0
      if (hasAsked(db, chat) && !owed(db, chat, true)) return put(db, chat, "waiting", "others")
      const at = db.prepare("SELECT id FROM messages WHERE chat = ? AND sender = 'model' ORDER BY created DESC LIMIT 1").get(chat)
      if (at && beganToWait(db, at.id as string) && !owed(db, chat, true)) return put(db, chat, "waiting", "event")
      // Its person still has its browser, which the chat remembers. Giving that back lets it go on, and so does whatever they write.
      if (!owed(db, chat) && db.prepare("SELECT 1 FROM chats WHERE id = ? AND waits = 1").get(chat) && mayBrowse(db, chat)) return put(db, chat, "waiting", "person")
      if (!owed(db, chat)) goOn(db, chat)
      const wait = waitAfter(times)
      if (wait) waits(db, chat, "stopped-twice", { until: now() + wait, quiet: times <= quietly })
      else put(db, chat, "queued")
    })
  }

  function hearsOf(db: Db, chat: string, task: string | null, came: Task["state"] | "deleted"): Came & { id: string } {
    const t = task === null ? undefined : db.prepare("SELECT c.title, t.state, t.why FROM chats c JOIN tasks t ON t.chat = c.id WHERE c.id = ?").get(task) as Omit<Came, "task"> | undefined
    // What it had reported is what models may read of it. One that was stopped reported nothing.
    const { why, ...said } = reportOf(db, task, came)
    const card = { kind: "task", task, title: t?.title ?? "A deleted task", state: came === "deleted" ? "stopped" : came, why: why !== undefined ? why : t?.state === came ? t.why : null } satisfies Card
    const { id } = fenirSays(db, chat, card, { now: now(), ...said })
    handFiles(db, chat, madeIn(db, task).map((f) => f.file!))
    return { ...card, id }
  }
  /**
   * A task that somebody wrote to hears what those that belong together with it have done by then, each once. The person's words are often about all of it, so a real model did their work a second time.
   * Not those of another bot, and no helper, which sees only its goal. It stands before what they wrote at `created`, which is what there is to answer. Gives when that is from here on.
   */
  function hearsOfDone(db: Db, chat: string, created: number): number {
    if (helps(db, chat)) return created
    const ends = "('done', 'partly', 'failed')", all = db.prepare(`SELECT t.chat AS task, t.state FROM tasks me JOIN chats mine ON mine.id = me.chat JOIN tasks t ON t.together = me.together AND t.chat <> me.chat JOIN chats c ON c.id = t.chat AND c.parent = mine.parent AND c.bot = mine.bot
      WHERE me.chat = ?1 AND t.state IN ${ends} AND NOT EXISTS (SELECT 1 FROM messages WHERE chat = ?1 AND sender = 'fenir' AND card ->> 'kind' = 'task' AND card ->> 'task' = t.chat
        AND rowid > coalesce((SELECT max(rowid) FROM messages WHERE chat = mine.parent AND sender = 'fenir' AND card ->> 'kind' = 'task' AND card ->> 'task' = t.chat AND card ->> 'state' IN ${ends}), 0)) ORDER BY t.nr`).all({ 1: chat }) as { task: string; state: Task["state"] }[]
    if (!all.length) return created
    return putBefore(db, chat, created, all.map(({ task, state }) => () => hearsOf(db, chat, task, state).id))
  }
  /** Has what Fenir says stand before what was written at `created`, so that this is still the last that there is to answer. Gives when that is from here on. */
  function putBefore(db: Db, chat: string, created: number, says: (() => string)[]): number {
    const last = Number(db.prepare("SELECT max(created) AS at FROM messages WHERE chat = ? AND created < ?").get(chat, created)!.at ?? 0), later = Math.max(0, last + says.length + 1 - created)
    // No two have the same time, so the last one moves first. Each is a change of its own, or an app that gets a few changes at a time misses some.
    if (later) for (const { id } of db.prepare("SELECT id FROM messages WHERE chat = ? AND created >= ? ORDER BY created DESC").all(chat, created) as { id: string }[]) db.prepare("UPDATE messages SET created = created + ?, n = ? WHERE id = ?").run(later, nextN(db), id)
    if (later) db.prepare("UPDATE tasks SET began = began + ? WHERE chat = ? AND began >= ?").run(later, chat, created)
    for (const [i, say] of says.entries()) db.prepare("UPDATE messages SET created = ? WHERE id = ?").run(created + later - says.length + i, say())
    return created + later
  }
  /** Puts what came of the others into a task that waited for them. Gives what it needs and doesn't have. */
  function hearsOfOthers(db: Db, chat: string): string[] {
    const short: string[] = [], hears = beforeIt(db, chat).flatMap(({ task, anyway, came }) => (came === null ? [] : [() => {
      const card = hearsOf(db, chat, task, came)
      if (came !== "done" && !anyway) short.push(came === "deleted" ? "A task that it needed was deleted." : `It needed "${titleFor(db, task, card.title)}", which ${cameTo(card)}.`)
      return card.id
    }]))
    // What somebody wrote to it while it waited stays the last that it reads.
    const wrote = db.prepare("SELECT min(created) AS at FROM messages WHERE chat = ?1 AND (sender = 'person' OR card ->> 'kind' = 'told') AND created > (SELECT min(created) FROM messages WHERE chat = ?1)").get({ 1: chat })!.at as number | null
    if (wrote === null) for (const say of hears) say(); else putBefore(db, chat, wrote, hears)
    return short
  }
  /** Lets those begin that waited for others, or ends them if something that they need isn't done. That can end the next ones in turn. */
  function letBegin(db: Db): void {
    for (let all = ready(db); all.length; all = ready(db)) for (const { chat, missing } of all) {
      const short = hearsOfOthers(db, chat)
      put(db, chat, missing ? "failed" : "queued", missing ? "before" : null)
      if (missing) report(db, chat, short.join(" "))
    }
  }
  /** Tells the bot once when all that it started together have ended, however they did, and before that if something failed that it can't wait with. While it answers it can still start more. */
  function tellBots(db: Db): void {
    for (let g = toTell(db, now()); g; g = toTell(db, now())) {
      const { id, chat, wants, early, idle } = g
      const all = db.prepare("SELECT t.chat AS task, c.title, t.state, t.why FROM tasks t JOIN chats c ON c.id = t.chat WHERE t.together = ? AND c.parent = ? ORDER BY t.nr").all(id, chat).map((t) => ({ ...t, ...(t.why === "before" && canBegin(db, t.task as string) ? { can: true } : {}) })) as unknown as Came[]
      const said = early ? [] : aboutFinished(db, id), { tasks, apart } = toldNow(db, g, all, early ? [] : apartIn(db, id))
      for (const m of db.prepare("SELECT card ->> 'task' AS task, text FROM messages WHERE id IN (SELECT value FROM json_each(?))").all(JSON.stringify(said))) nameTo(db, m.task as string, chat, m.text as string)
      if (all.length) fenirSays(db, chat, { kind: "then", group: id, tasks, ...(early ? { early: true } : {}), ...(idle ? { idle } : {}), ...(said.length ? { said } : {}), ...(apart.length ? { apart } : {}) } satisfies Card, { now: now(), wakes: true, text: wants, outside: db.prepare("SELECT 1 FROM messages WHERE outside > 0 AND id IN (SELECT value FROM json_each(?)) LIMIT 1").get(JSON.stringify([id, ...said])) !== undefined })
    }
  }
  /** Wakes those that were asked something while their work doesn't go on, as far as there is a place, or says that they don't answer. */
  function letAnswer(db: Db, places: number, can: (chat: string) => boolean): string[] {
    const all = readersIn(db), some: string[] = []
    for (const chat of askedAtRest(db)) {
      const t = rowOf(db, chat)!
      if (all.has(chat) || t.why === "stopped-twice") continue // it goes on by itself, and reads that then
      const first = db.prepare("SELECT created FROM messages WHERE id = ?").get(questionsTo(db, chat)[0]!.message)?.created as number | undefined ?? 0
      const tried = Number(db.prepare("SELECT count(*) AS n FROM messages WHERE chat = ? AND created > ? AND problem = ?").get(chat, first, cutOff)!.n)
      const no = isFull(db, t) ? noTokens : t.why === "model" || !can(chat) ? "It can't go on now, so it doesn't answer." : tried > 1 ? "It couldn't answer." : undefined
      if (no) { for (const q of readBy(db, chat, undefined)) answer(db, q, { title: titled(db, chat).title, text: no, outside: false, now: now() }); continue }
      if (some.length >= places) continue
      if (!owed(db, chat)) askAgain(db, chat, now())
      all.add(chat)
      some.push(chat)
    }
    return some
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
      for (const q of leftOpen(db)) answer(db, q, { title: q.of === null ? "A deleted task" : titled(db, q.of).title, ...endedAnswer(db, q), now: now() })
      letBegin(db)
      tellBots(db)
      for (const { chat } of db.prepare("SELECT chat FROM tasks WHERE state = 'waiting' AND until <= ?").all(now())) put(db, chat as string, "queued")
      const places = () => Math.max(0, limitsOf(db).n - Number(db.prepare("SELECT count(*) AS n FROM tasks WHERE state = 'running' AND chat NOT IN (SELECT chat FROM wakes)").get()!.n) - readersIn(db).size)
      // It may use more now, or a provider said later that it had used less.
      for (const { chat } of db.prepare("SELECT chat FROM tasks WHERE state = 'waiting' AND why = 'limit'").all()) { const t = rowOf(db, chat as string)!; if (readersIn(db).has(t.chat)) continue; else if (!isFull(db, t)) put(db, t.chat, "queued"); else if (!ownFull(db, t)) hold(db, t) }
      for (const { chat } of db.prepare("SELECT chat FROM tasks WHERE state = 'queued' AND chat IN (SELECT chat FROM wakes)").all()) { put(db, chat as string, "running"); begin.push(chat as string) } // a set time doesn't wait for a place
      begin.push(...letAnswer(db, places(), (chat) => chats.modelOf(a, chat) !== null)) // somebody waits for those
      for (const chat of goOnNow(db)) if (readersIn(db).has(chat)) continue; else if (!isFull(db, rowOf(db, chat)!)) put(db, chat, "queued"); else hold(db, rowOf(db, chat)!)
      for (const chat of toWake(db)) if (readersIn(db).has(chat)) continue; else if (!isFull(db, rowOf(db, chat)!)) put(db, chat, "queued"); else hold(db, rowOf(db, chat)!)
      // Each group is counted once, however many of its tasks wait for their turn.
      const full = db.prepare("SELECT DISTINCT together AS id FROM tasks WHERE state = 'queued' AND together IS NOT NULL").all().map((g) => groupRow(db, g.id as string)!).filter((g) => g.most && isUsedUp(usedInGroup(db, g), g.most)).map((g) => g.id)
      for (const { chat } of db.prepare("SELECT chat FROM tasks WHERE state = 'queued' AND together IN (SELECT value FROM json_each(?))").all(JSON.stringify(full))) hold(db, rowOf(db, chat as string)!)
      // Those that had begun go first, and then the oldest. One whose file is still on its way has its turn once that is there.
      for (const { chat } of (db.prepare("SELECT chat FROM tasks t WHERE state = 'queued' ORDER BY EXISTS (SELECT 1 FROM task_states WHERE chat = t.chat AND state = 'running') DESC, nr").all() as { chat: string }[]).filter((t) => !waitsForFiles(db, t.chat, true)).slice(0, places())) {
        // What they wrote while it waited for its turn is often about what the others did meanwhile.
        const wrote = db.prepare("SELECT min(created) AS at FROM messages WHERE chat = ?1 AND (sender = 'person' OR card ->> 'kind' = 'told') AND created > coalesce((SELECT max(created) FROM messages WHERE chat = ?1 AND sender = 'model'), 0)").get({ 1: chat })!.at as number | null
        if (wrote !== null) hearsOfDone(db, chat, wrote)
        if (!begun(db, chat)) {
          const peers = peersOf(db, chat).map((p) => p.id)
          if (peers.length) db.prepare("UPDATE messages SET card = json_set(card, '$.with', json(?)) WHERE chat = ? AND card ->> 'kind' = 'goal'").run(JSON.stringify(peers), chat)
        } else if (!owed(db, chat)) goOn(db, chat) // it answered somebody meanwhile
        put(db, chat, "running")
        begin.push(chat)
      }
    })
    const stopped = [...cut.get(db) ?? []]
    cut.delete(db)
    for (const chat of stopped) { for (const f of stops) f(a, chat); answers.halt(a, chat) }
    // Other chats where Fenir told the bot something that nobody has begun to answer.
    const told = db.prepare("SELECT DISTINCT m.chat FROM messages m JOIN chats c ON c.id = m.chat WHERE m.wakes = 1 AND c.kind <> 'task' AND NOT EXISTS (SELECT 1 FROM messages WHERE chat = m.chat AND created > m.created AND sender = 'model')").all().map((r) => r.chat as string)
    begin.push(...told, ...answered.get(db) ?? [])
    answered.delete(db)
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
    touch(db, chat)
    for (const x of [chat, ...helpersOf(db, chat)]) { const t = rowOf(db, x)!; if (t.state === "waiting" && t.why === "limit" && !isFull(db, t)) as("person", () => put(db, x, "queued")) }
  }
  function limitAll(db: Db, group: string, most: number | null, own = true): void {
    // If it is still too little, the person was asked already.
    const g = groupRow(db, group)!, still = isUsedUp(usedInGroup(db, g), most)
    db.prepare("UPDATE together SET most = ?1, own = ?2, asked = asked AND ?3 WHERE id = ?4").run(most ?? 0, Number(own), Number(still), group)
    showLimit(db, g)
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
  /** An answer to a question ended, of a task whose work doesn't go on. How that had come out stays as it is. */
  function endedReading(db: Db, t: Row, message: string, end: End): void {
    const all = readersIn(db), { chat } = t, me = titled(db, chat), works = t.state === "running" || t.state === "queued"
    if (end.pause === "steer") { if (works) all.delete(chat); return } // the person wrote to it, or another one asks something
    all.delete(chat)
    const good = end.state === "done" || end.state === "too-long"
    if (end.state === "stopped") {
      for (const q of readBy(db, chat, undefined)) answer(db, q, { title: me.title, text: "It was stopped and doesn't answer.", outside: false, now: now() })
      if (isOpen(t)) as(doer === "fenir" ? "person" : doer, () => { put(db, chat, "stopped"); hearsOfHelper(db, chat) })
    } else answerRead(db, me, message, good ? readable(db)(message, lastWords(db, message, end.text)) || (end.pause === "limit" ? noTokens : "") : "It couldn't answer.", { outside: good && isOutside(db, chat), now: now() })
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
    if (goal.length > longestGoal && !o.long) throw new Refused(`What a task is to do can have at most ${longestGoal} characters.`)
    if (db.prepare("SELECT 1 FROM gone WHERE chat = ?").get(o.id)) throw new Refused("This task was deleted.")
    const has = db.prepare("SELECT kind, parent FROM chats WHERE id = ?").get(o.id)
    if (has) { if (has.kind !== "task" || has.parent !== o.from) throw new Refused("Another chat already has this ID."); return }
    const from = db.prepare("SELECT * FROM chats WHERE id = ?").get(o.from) as (Chosen & { bot: string; kind: string }) | undefined
    if (!from) throw new NotFound()
    const lead = rowOf(db, o.from)
    if (lead && !o.helper) throw new Refused("A task can't start another one.")
    if (lead && helps(db, o.from)) throw new Refused("A helper can't start another one.")
    const bot = o.bot ?? from.bot, giver = lead ? db.prepare("SELECT giver FROM tasks WHERE chat = ?").get(o.from)!.giver as string | null : bot === from.bot ? null : from.bot, rest = lead || o.next ? worksFor(db, o.from)!.givers.filter((g) => g !== giver) : [] // what an answer starts is for whom that is, and what the person, a schedule or Fenir starts there is the bot's own
    if (giver && !lead && rest.length) throw new Refused("This is work for another bot already, so it can't be handed on. Start a task of your own for it.")
    if (!db.prepare("SELECT 1 FROM bots WHERE id = ?").get(bot)) throw new NotFound()
    const own = o.model ?? (lead ? null : modelFor(a, bot)) ?? (bot === from.bot ? choiceOf(from) : null) // a helper goes on with its task's, and another bot with its own
    if (o.model === undefined && !own && !(bot === from.bot ? chats.modelOf(a, o.from) : chats.bot(a, bot).model)) throw new Refused("Choose a model first.") // one of a schedule is there in any case, and says what it lacks
    db.prepare("INSERT INTO chats (id, bot, kind, parent, n, title, account, model, effort, fast, created, active) VALUES (?, ?, 'task', ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(o.id, bot, o.from, nextN(db), title, ...cells(own), now(), now())
    const repository = lead ? db.prepare("SELECT repository FROM copies WHERE chat = ?").get(o.from)?.repository ?? undefined : o.repository // a helper works in its task's
    const code = repository === undefined ? undefined : db.prepare("SELECT id, name FROM repositories WHERE id = ?").get(repository)
    if (repository !== undefined && !code) throw new NotFound()
    const { id: said, created } = fenirSays(db, o.id, { kind: "goal" }, { now: now(), text: goal, wakes: true, outside: o.outside ?? false })
    if (o.next?.repair) repair(db, o.next.together)
    const limits = limitsOf(db), most = o.most === undefined ? (o.next || lead ? 0 : limits.one) : o.most ?? 0
    if (o.skills?.length) answers?.pick(db, o.id, said, o.skills)
    if (o.asked) handOn(db, o.from, o.asked, said)
    // A single one that its bot only says something about is one on its own. With a second one the limit for all of them counts.
    if (o.next && db.prepare("INSERT INTO together (id, chat, next, wants, most) VALUES (?1, ?2, ?3, ?3, ?4) ON CONFLICT DO UPDATE SET told = NULL, wants = CASE WHEN instr(wants, ?3) THEN wants WHEN wants = '' THEN ?3 ELSE wants || char(10) || ?3 END, next = CASE WHEN instr(next, ?3) THEN next WHEN next = '' THEN ?3 ELSE next || char(10) || ?3 END RETURNING own, most").get({ 1: o.next.together, 2: o.from, 3: o.next.what, 4: o.next.what ? limits.together : limits.one })!.own === 0
      && db.prepare("SELECT 1 FROM tasks WHERE together = ? LIMIT 1").get(o.next.together)) limitAll(db, o.next.together, limits.together, false)
    const after = [...new Set(o.next?.after ?? [])]
    db.prepare("INSERT INTO tasks (chat, asked, state, why, most, own, began, together, hurry, giver) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(o.id, JSON.stringify(o.asked ?? [said]), after.length ? "waiting" : "queued", after.length ? "others" : null, most, Number(o.most !== undefined), created, o.next?.together ?? (lead ? db.prepare("SELECT together FROM tasks WHERE chat = ?").get(o.from)!.together! : null), Number(o.next?.hurry ?? false), giver)
    taskFor(db, o.id, [...rest, ...(o.works ?? [])]) // also what an answer starts that acts on what came of another bot's scheduled task
    nameTo(db, o.from, o.id, [goal, ...db.prepare("SELECT text FROM messages WHERE id IN (SELECT value FROM json_each(?))").all(JSON.stringify(o.asked ?? [])).map((m) => m.text as string)].join("\n")) // it gets their words too
    // The files with what the person said last, and what a helper's task was given itself.
    handText(db, o.id, db.prepare("SELECT l.id FROM message_files x JOIN long l ON l.file = x.file AND l.bot = ?1 AND l.whole = 1 WHERE x.message IN (SELECT value FROM json_each(?2)) UNION SELECT long FROM handed WHERE chat = ?3").all({ 1: from.bot, 2: JSON.stringify(o.asked ?? []), 3: lead ? o.from : null }).map((r) => r.id as string))
    if (giver || lead) handFiles(db, o.id, db.prepare("SELECT file FROM message_files WHERE file IS NOT NULL AND message IN (SELECT value FROM json_each(?)) UNION SELECT file FROM handed_files WHERE chat = ?").all(JSON.stringify(o.asked ?? []), lead ? o.from : null).map((r) => r.file as string))
    as(o.by ?? "person", () => noted(db, o.id, after.length ? "waiting" : "queued", after.length ? "others" : null))
    for (const of of after) waitFor(db, { chat: o.id, of, kind: "start", anyway: o.next!.anyway ?? false }, now())
    if (code) db.prepare("INSERT INTO copies (chat, repository, name, branch, at) VALUES (?, ?, ?, ?, ?)").run(o.id, code.id!, code.name!, branchFor(title, o.id), lead ? o.at ?? null : null)
    for (const [nr, g] of (code ? o.changes ?? [] : []).entries()) db.prepare("INSERT INTO given_changes (chat, nr, of, now) VALUES (?, ?, ?, ?)").run(o.id, nr, g.of, g.now)
  }

  return {
    next, saidIn, startIn, modelFor,
    /** In the caller's transaction: it can't begin with its model, and says why. */
    hold(db: Db, chat: string, problem: string): void { waits(db, chat, "model", { problem }) },
    /** In the caller's transaction: it is over without a model. `message`: what says so in its chat. */
    ends(db: Db, chat: string, state: "done" | "failed", text: string, message?: string): void { put(db, chat, state); report(db, chat, text, false, message) },
    /** `then`: called for a person once that is saved. */
    delivers(f: typeof deliver, then: typeof afterwards): void { deliver = f; afterwards = then },
    /** Those that a bot begins by itself. */
    wakes(w: Wakes): void { wakes = w },
    /** In the caller's transaction: how one of those ended, or that it has to answer again. */
    settle(db: Db, chat: string, state: "done" | "failed" | "stopped"): void { put(db, chat, state) },
    /** What else of a task ends when it is stopped. */
    onStop(f: (a: Access, chat: string) => void): void { stops.push(f) },
    is: (db: Db, chat: string): boolean => rowOf(db, chat) !== undefined,
    /** What answers its chats. From here on tasks run. */
    waitAfter,
    use(those: NonNullable<typeof answers>): void { answers = those; chats.onOpen((db, _, broke) => takeUpAgain(db, broke)) },

    /** Whether a chat may go on now. One that isn't a task always may. A task that has used all its tokens waits from here on. */
    may(db: Db, chat: string): boolean {
      const t = rowOf(db, chat)
      if (!t || readersIn(db).has(chat)) return true
      if (isWake(db, chat)) return t.state === "running" && transaction(db, () => { const may = wakes!.may(db, chat), full = may && isFull(db, t); if (full) hold(db, t); return may && !full })
      const not = t.state === "running" ? wakes?.mayNot(db, chat) : undefined
      if (not !== undefined) { transaction(db, () => waits(db, chat, "model", { problem: not })); return false }
      if (t.state !== "running" || !isFull(db, t)) return t.state === "running"
      transaction(db, () => hold(db, t))
      return false
    },
    /** It waits for the person in the middle of a step: for what they say, or for its browser, which they have. `message`: where it asked. Until then, another one has its place. */
    holds(a: Access, chat: string, why: "approval" | "browser" = "approval", message?: string): void {
      const db = chats.open(a)
      if (message && isWake(db, chat)) { transaction(db, () => wakes!.asks(db, chat, message)); chats.saved(a.space) }
      if (rowOf(db, chat)?.state !== "running") return
      transaction(db, () => put(db, chat, "waiting", why))
      next(a)
    },
    /** They answered. It goes on as soon as there is a place. */
    async placeFor(a: Access, chat: string, signal: AbortSignal): Promise<void> {
      const db = chats.open(a), at = `${a.space}/${chat}`, t = rowOf(db, chat)
      if (!t || t.state === "running" || readersIn(db).has(chat)) return // one that only answers a question has no place
      const place = Promise.withResolvers<void>(), stop = () => place.reject(signal.reason)
      signal.throwIfAborted()
      places.set(at, place.resolve)
      signal.addEventListener("abort", stop, { once: true })
      try {
        if (inStep(t)) transaction(db, () => put(db, chat, "queued"))
        next(a)
        if (rowOf(db, chat)?.state !== "running") await place.promise
      } finally { places.delete(at); signal.removeEventListener("abort", stop) }
    },
    /** The person answered what the answer `asked` had asked before the server stopped. A chat goes on in the answer that asked, or in a new one if that is gone. In a transaction. The caller then calls `next`. */
    goesOn(db: Db, chat: string, asked: string): void {
      const t = rowOf(db, chat)
      if (t && t.why !== "approval") return
      // The answer that asked is there again after a start, and goes on itself.
      if (!t && db.prepare("SELECT 1 FROM messages WHERE id = ? AND state = 'writing'").get(asked)) return void (answered.get(db) ?? answered.set(db, new Set()).get(db)!).add(chat)
      goOn(db, chat)
      if (t) put(db, chat, "queued")
    },

    /** What kept it from its model is over. In a transaction. The caller then calls `next`. */
    freed(db: Db, chat: string): void {
      const t = rowOf(db, chat)
      if (t?.state !== "waiting" || t.why !== "model") return
      if (!owed(db, chat)) goOn(db, chat)
      as("person", () => put(db, chat, "queued"))
    },

    /** The person wrote to it, or its bot did. In that transaction. The caller then calls `next`. */
    said(db: Db, chat: string, created: number): void { const t = rowOf(db, chat); if (t) as("person", () => takeUp(db, t, created)) },
    /**
     * Whether a chat may use a tool now, or why not. Asked right before each call, so what changed since the model was asked counts.
     * A task that only answers a question, since its work doesn't go on, can read and nothing else.
     */
    mayRun(db: Db, chat: string, reads: boolean | ((input: Record<string, unknown>) => boolean) | undefined, input: Record<string, unknown>): string | undefined {
      const t = rowOf(db, chat)
      if (!t || (t.state === "running" && !readersIn(db).has(chat)) || (typeof reads === "function" ? reads(input) : reads)) return undefined
      return "This didn't run. This is a question to a task that isn't working now. You can only read."
    },
    onlyReads: (db: Db, chat: string): boolean => readersIn(db).has(chat),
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
      if (isWake(db, chat)) return !waitsForFiles(db, chat, true) && cameSince(db, chat, message) ? "steer" : wakes!.over(db, chat, message) ? "end" : isFull(db, t) ? "limit" : undefined
      if (!readersIn(db).has(chat) && hasAsked(db, chat)) return "asked" // if the person wrote meanwhile, it isn't waiting any more
      const reads = readersIn(db).has(chat)
      if (!waitsForFiles(db, chat, true) && cameSince(db, chat, message, reads)) return "steer"
      // It answered with the tool, or said it and thought that this ends its task.
      if (reads) return !questionsTo(db, chat).length || (turnsOf(db, message).at(-1) && db.prepare("SELECT name FROM parts WHERE message = ? AND call IS NOT NULL ORDER BY nr DESC LIMIT 1").get(message)?.name === endTool) ? "end" : isFull(db, t) ? "limit" : undefined
      // It writes its last words beside that, or after it.
      if (saidIn(db, chat, message) && (turnsOf(db, message).at(-1) || wasAsked(db, chat, t.began) || onlyEnds(db, chat, message, t.began))) return "end"
      if (beganToWait(db, message)) return "event"
      if (isFull(db, t)) return "limit"
      if (db.prepare("SELECT 1 FROM messages WHERE chat = ?1 AND created > (SELECT created FROM messages WHERE id = ?2) AND wakes = 2 LIMIT 1").get({ 1: chat, 2: message })) return "steer" // it is asked something now anyway
      if (learning(db, t)) return undefined // the next answer wouldn't know what it is for
      if (stuck(db, chat)) return undefined // its last words come next
      return takenIn(db, message) > Math.min(longestAnswer, (context ?? Infinity) / 5) ? "part" : undefined
    },
    /** An answer of a task ended. In that transaction. False if it isn't one, or if the person should hear of this answer as of any other. */
    ended(db: Db, chat: string, message: string, end: End): boolean {
      const t = rowOf(db, chat)
      if (!t) return false
      if (readersIn(db).has(chat)) { endedReading(db, t, message, end); return true }
      // The person interrupted what waited for them, and that is gone with it. What they wrote gets its turn.
      if (end.pause === "steer" && inStep(t)) { put(db, chat, "queued"); return true }
      if (t.state !== "running") return true // it was stopped before
      const own = isWake(db, chat) ? wakes!.ended(db, chat, message, end, stuck(db, chat)) : undefined
      if (own) return own
      if (end.state === "stopped" && end.pause !== "steer") { as(doer === "fenir" ? "person" : doer, () => stopped(db, t)); return true }
      if (waitsForFiles(db, chat, true)) { put(db, chat, "queued"); return true }
      if (end.pause === "steer") return true
      if (end.pause === "asked") { put(db, chat, "waiting", "others"); return true }
      if (end.pause === "event") { if (!owed(db, chat, true)) put(db, chat, "waiting", "event"); return true }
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
      if (end.passes) {
        const n = failedInRow(db, chat), { until } = end.passes, soon = now() + againIn(n)
        if (!owed(db, chat)) goOn(db, chat)
        waits(db, chat, "model", { until: until === undefined ? soon : n === 1 ? until : Math.max(until, soon), problem: end.problem, quiet: n <= quietly && (until ?? 0) <= now() + longestWait })
        return true
      }
      if (owed(db, chat, true) || ((end.state === "done" || end.state === "too-long") && hasToRead(db, chat))) return true
      const lost = end.stray && stuck(db, chat), good = lost || end.state === "done" || end.state === "too-long"
      if (good && !end.said && waitsIn(db, chat).length) { // also beside helpers: once all of those have ended, it goes on too
        answerRead(db, titled(db, chat), message, readable(db)(message, lastWords(db, message, end.text)), { outside: isOutside(db, chat), now: now() })
        put(db, chat, "waiting", "event")
        return true
      }
      if (good && goThrough(db, t)) return true
      const helpers = helpersOf(db, chat)
      // What was forgotten meanwhile is hidden in its answers by now, and its report is as models may read those.
      const read = readable(db)
      let hidden = false
      const words = (id: string, text: string) => { const clean = read(id, text); hidden ||= clean !== text; return clean === text ? lastWords(db, id, text) : clean }
      const give = (text: string) => { if (good) answerRead(db, titled(db, chat), message, text, { outside: isOutside(db, chat), now: now() }) }
      if (good && !end.said && helpers.length) {
        give(words(message, end.text)) // it waits for those, and one of them can be who asks
        if (owed(db, chat)) return true // one of them asked it something, or is done
        for (const of of helpers) if (!circle(db, chat, of)) waitFor(db, { chat, of, kind: "helper" }, now())
        put(db, chat, "waiting", "others")
        return true
      }
      // One that got nowhere has said what is in its way, and waits like one that asks, also where it wanted another tool instead.
      const { canSay } = end, said = end.said ?? (good && stuck(db, chat) ? { how: "person", left: null } satisfies Said : undefined), was = asBefore(db, t)
      // A question to one that had ended is answered there, like in any other chat, and changes nothing.
      if (was && (learning(db, t) || !good || !said || said.how === was.state)) {
        give(words(message, end.text))
        put(db, chat, was.state, was.why)
        if (!good) holdWaiting(db, chat)
        return false
      }
      if (good && !said && canSay && !wasAsked(db, chat, t.began)) { fenirSays(db, chat, { kind: "how" }, { now: now(), wakes: true }); return true } // what it has said may be only how far it is
      let last = words(message, end.text)
      if (!last) { const m = db.prepare("SELECT id, text FROM messages WHERE chat = ? AND created > ? AND sender = 'model' AND text <> '' ORDER BY created DESC LIMIT 1").get(chat, t.began); if (m) last = words(m.id as string, m.text as string) }
      give(last) // before it has ended, which closes what it was asked
      if (!good) put(db, chat, "failed")
      else if (!said) put(db, chat, "partly", "unsaid")
      else if (said.how === "person") put(db, chat, "waiting", "person")
      else if (said.how === "nothing") put(db, chat, "done", "nothing")
      else put(db, chat, said.how)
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
    /** The person gave a chat's browser back. Its bot goes on if it had stopped for that, unless its task has ended or it may not use one any more. Stopping an answer or turning the browser off ends the waiting. Once, however often this is said. `waited`: whether something in an answer still waits for it, and goes on by itself. */
    gaveBack(a: Access, chat: string, waited: () => boolean): void {
      const db = chats.open(a)
      if (!db.prepare("SELECT 1 FROM chats WHERE id = ? AND waits = 1").get(chat) || waited()) return
      if (answers?.handedBack(a, chat, "given")) return
      const goes = transaction(db, () => {
        if (!db.prepare("UPDATE chats SET waits = 0 WHERE id = ? AND waits = 1").run(chat).changes) return false
        const t = rowOf(db, chat)
        if ((t && !isOpen(t)) || !mayBrowse(db, chat)) return false
        const before = t ? [] : worksFor(db, chat)!.givers, { id: card, created } = fenirSays(db, chat, { kind: "back" }, { now: now(), wakes: true })
        for (const giver of before) gives(db, card, giver) // it goes on with what it gave the browser away for
        if (t) takeUp(db, t, created)
        return true
      })
      if (!goes) return
      chats.saved(a.space)
      next(a)
    },
    /** The person lets an answer go on without its browser, which has waited for that since before the server stopped. False if none does. */
    withoutBrowser: (a: Access, chat: string): boolean => answers?.handedBack(a, chat, "without") ?? false,
    /** Whether it was stopped, so that only the person can have it go on: they write to it, or ask for exactly that somewhere else. */
    isHeld: (a: Access, chat: string): boolean => isHeld(find(a, chat)),
    /** Since when, if it is. */
    heldAt: (a: Access, chat: string): number | undefined => { const t = find(a, chat); return isHeld(t) ? t.held || (t.ended ?? 0) : undefined },
    /**
     * Its bot passes something on to one or several, which counts like what the person writes to them. `words`: these are the person's own, word for word. `theirs`: what they had written, which goes with it. `from`: the chat where it does. `sent`: the messages of theirs whose files go with it.
     * `asked`: the person had just written there. `yes`: the person wants those that were stopped to go on. In a transaction. Gives what to do once that is saved.
     */
    tell(a: Access, to: string[], text: string, o: { from: string; outside: boolean; asked: boolean; words?: boolean; theirs?: string[]; sent?: string[]; yes?: true }): () => void {
      const db = chats.open(a)
      if (!text.trim()) throw new Refused("Say what to pass on.")
      for (const chat of new Set(to)) {
        const t = find(a, chat)
        if (!o.yes && isHeld(t)) throw new Refused("It was stopped, and goes on only if the person wants that. Ask them.")
        const together = db.prepare("SELECT together FROM tasks WHERE chat = ?").get(chat)!.together as string | null
        if (together !== null) (o.asked ? anew : repair)(db, together)
        const { id, created } = fenirSays(db, chat, { kind: "told", from: o.from, ...(o.words ? { words: true } : o.theirs?.length ? { asked: o.theirs } : {}) } satisfies Card, { now: now(), text, wakes: true, outside: o.outside })
        handOn(db, o.from, o.sent ?? [], id, true)
        if (worksFor(db, chat)?.giver) handFiles(db, chat, db.prepare("SELECT file FROM message_files WHERE message = ? AND file IS NOT NULL").all(id).map((r) => r.file as string))
        as("bot", () => takeUp(db, t, created))
      }
      return () => { chats.saved(a.space); for (const chat of to) answers?.heard(a, chat); next(a) }
    },
    /** One task says something to those that belong together with it. Gives what it is told of that. */
    others(a: Access, chat: string, o: { to: unknown; say: string; shows: string; ask: boolean; answer: boolean; wrong: boolean; outside: boolean }): string {
      const db = chats.open(a), me = titled(db, chat), peers = peersOf(db, chat), { say, shows, outside } = o, there = peers.length ? ` There are: ${peers.map((p) => `"${p.title}"`).join(", ")}.` : "", none = (name: string) => `There is no task "${name}" that belongs together with this one.${there}`
      if (!say) throw new Refused('"say" needs something in it.')
      const text = shows ? `${say}\n\nWhat shows it: ${shows}` : say
      /** All of it is saved and arrives, but a task reads only what its model has room for. */
      const partly = (to: { id: string; title: string }[]) => {
        const less = to.flatMap((p) => { const out = text.length - readableOf(text, roomIn(contextOf(a, p.id))); return out > 0 ? [`"${p.title}" reads only the beginning and the end: ${out} characters are left out of the middle.`] : [] })
        return less.length ? ` ${less.join(" ")} If they are needed, say them in parts, or put them in a file and name its code.` : ""
      }
      const not = unreadable(db, chat, text)
      if (not) throw new Refused(`There is nothing here with the code ${not}.`)
      const told = transaction(db, () => {
        if (o.answer) {
          const all = readBy(db, chat, db.prepare("SELECT id FROM messages WHERE chat = ? AND sender = 'model' ORDER BY created DESC LIMIT 1").get(chat)?.id as string | undefined), who = o.to === undefined ? undefined : named(peers, o.to, "to", none).map((p) => p.id), some = who ? all.filter((q) => who.includes(q.chat)) : all
          if (!some.length) throw new Refused("Nobody waits for an answer from this task.")
          if (new Set(some.map((q) => q.chat)).size > 1) throw new Refused(`Say in "to" whom you answer: ${some.map((q) => `"${titled(db, q.chat).title}"`).join(" or ")}.`)
          const finished = !isOpen(find(a, chat)), together = db.prepare("SELECT together FROM tasks WHERE chat = ?").get(chat)!.together as string | null
          answer(db, some.at(-1)!, { title: me.title, text, outside, wrong: o.wrong && finished, now: now() })
          if (o.wrong && finished && together !== null && groupRow(db, together)?.told === null) fenirSays(db, chat, { kind: "finding", task: chat, title: me.title } satisfies Card, { now: now(), text, outside, wakes: 3 })
          return `It has your answer.${partly(peers.filter((p) => p.id === some[0]!.chat))}`
        }
        const all = o.to === "all" || (Array.isArray(o.to) && o.to.length === 1 && o.to[0] === "all"), to = all && !o.ask ? peers : named(peers, o.to, "to", none)
        if (!to.length) throw new Refused(peers.length ? `Say in "to" for whom it is.${there}` : "Nothing else belongs together with this task.")
        if (!o.ask && !shows) throw new Refused('Say in "shows" what shows it: a file, a line, an address or a result.')
        if (o.ask && to.length > 1) throw new Refused("Ask one at a time.")
        return (o.ask ? ask(db, me, { to, say: text, outside, now: now() }) ?? "It was asked. You go on once the answer is here." : tell(db, me, { to, say: text, outside, now: now() })) + partly(to)
      })
      chats.saved(a.space)
      if (o.ask) for (const p of peers) answers?.heard(a, p.id)
      next(a)
      return told
    },
    /** Whether something of its helpers is still to come, or came and it hasn't read that. */
    helped: (db: Db, chat: string): boolean => helpersOf(db, chat).length > 0 || db.prepare("SELECT 1 FROM messages WHERE chat = ?1 AND wakes = 2 AND card ->> 'helper' = 1 AND created > (SELECT max(created) FROM messages WHERE chat = ?1 AND sender = 'model') LIMIT 1").get({ 1: chat }) !== undefined,
    /** What it did stays, and a message goes on with it. */
    stop(a: Access, chat: string, by: "person" | "bot" = "person"): void {
      const t = find(a, chat), db = chats.open(a)
      for (const f of stops) f(a, chat)
      if (!isOpen(t) && !readersIn(db).has(chat)) return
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
        for (const which of ["one", "together"] as const) {
          const most = o[which]
          if (most !== undefined && (most ?? 0) !== was[which]) for (const { id } of db.prepare(`SELECT id FROM together g WHERE own = 0 AND ${which === "one" ? "" : "NOT "}${isSingle}`).all()) limitAll(db, id as string, most, false)
        }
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
    /** The person doesn't want it to wait for the others, for an answer of theirs, or for something outside. Or it is blocked, and is to begin now. */
    begin(a: Access, chat: string): void {
      const t = find(a, chat), db = chats.open(a)
      if (t.why === "event") {
        transaction(db, () => { for (const w of waitsIn(db, chat)) endWait(db, w.id, "without", { now: now() }) })
        chats.saved(a.space)
        return next(a)
      }
      if (t.state === "waiting" && (t.why === "stopped-twice" || (t.why === "model" && t.until !== null))) { // it would by itself, only later
        transaction(db, () => { if (!owed(db, chat)) goOn(db, chat); as("person", () => put(db, chat, "queued")) })
        chats.saved(a.space)
        return next(a)
      }
      if (t.why !== "others" && t.why !== "before") return
      transaction(db, () => {
        if (t.why === "before") { tellAgain(db, chat); return as("person", () => takeUp(db, t, now())) }
        if (!begun(db, chat)) hearsOfOthers(db, chat)
        waitNoMore(db, chat, now())
        as("person", () => put(db, chat, "queued"))
      })
      chats.saved(a.space)
      next(a)
    },
    history(a: Access, chat: string): ReturnType<typeof historyOf> { find(a, chat); return historyOf(chats.open(a), chat) },
    /** Those that a bot started for one thing, and a page of what they told each other. */
    group(a: Access, group: string, before?: string): { group: Group } & ReturnType<typeof toldIn> {
      const db = chats.open(a), g = groupRow(db, group)
      if (!g) throw new NotFound()
      return { group: groupOf(db, g), ...toldIn(db, group, before) }
    },
    /** How many tokens those of a group may use together. Those that waited for more go on. */
    limitTogether(a: Access, group: string, most: number | null): Group {
      const db = chats.open(a), g = groupRow(db, group)
      if (!g) throw new NotFound()
      transaction(db, () => limitAll(db, group, most))
      chats.saved(a.space)
      next(a)
      return groupOf(db, groupRow(db, group)!)
    },
    /** A page of them, the one that was used last first. `for`: only what is for this bot, also where another one does it. `words`: all of these are in its title or in what was said in it. */
    list(a: Access, o: { before?: string | undefined; bot?: string | undefined; for?: string; from?: string | undefined; words?: string | undefined; open?: boolean; helpers?: false }): { tasks: ReturnType<Chats["get"]>[]; with: ReturnType<Chats["get"]>[]; next: string | null; atOnce: number; budget: { one: number | null; together: number | null } } {
      const db = chats.open(a), [, active, row] = /^(\d{1,15})_(\d{1,15})$/.exec(o.before ?? "") ?? []
      if (o.before !== undefined && !row) throw new NotFound()
      const words = (o.words ?? "").split(/\s+/).filter(Boolean).slice(0, 10).map((w) => `%${w.replace(/[\\%_]/g, "\\$&")}%`)
      const rows = db.prepare(`SELECT c.id, c.active, c.rowid AS row FROM chats c JOIN tasks t ON t.chat = c.id WHERE c.kind = 'task' AND c.id NOT IN (SELECT chat FROM wakes) AND (c.active, c.rowid) < (?1, ?2) AND (?3 IS NULL OR c.bot = ?3 OR t.giver = ?3) AND (?9 IS NULL OR coalesce(t.giver, c.bot) = ?9) AND (?4 IS NULL OR c.parent = ?4)
          AND (?8 OR NOT EXISTS (SELECT 1 FROM tasks WHERE chat = c.parent))
          AND (?5 = 0 OR t.state IN ('queued', 'running', 'waiting'))
          AND NOT EXISTS (SELECT 1 FROM json_each(?6) w WHERE c.title NOT LIKE w.value ESCAPE '\\' AND NOT EXISTS (SELECT 1 FROM messages WHERE chat = c.id AND text LIKE w.value ESCAPE '\\'))
        ORDER BY c.active DESC, c.rowid DESC LIMIT ?7`)
        .all({ 1: row ? Number(active) : Number.MAX_SAFE_INTEGER, 2: Number(row ?? 0), 3: o.bot ?? null, 4: o.from ?? null, 5: Number(o.open ?? false), 6: JSON.stringify(words), 7: page + 1, 8: Number(o.helpers ?? true), 9: o.for ?? null }) as { id: string; active: number; row: number }[]
      const some = rows.slice(0, page), last = some.at(-1), limits = limitsOf(db)
      // Those for one thing are one line in the list of a bot's tasks, so none of them is missing there.
      const more = words.length || o.bot === undefined ? [] : db.prepare("SELECT chat FROM tasks WHERE together IN (SELECT together FROM tasks WHERE chat IN (SELECT value FROM json_each(?1))) AND chat NOT IN (SELECT value FROM json_each(?1)) ORDER BY nr").all(JSON.stringify(some.map((r) => r.id))) as { chat: string }[]
      return { tasks: some.map((r) => chats.get(a, r.id)), with: more.map((r) => chats.get(a, r.chat)), next: rows.length > page ? `${last!.active}_${last!.row}` : null, atOnce: limits.n, budget: { one: limits.one || null, together: limits.together || null } }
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
