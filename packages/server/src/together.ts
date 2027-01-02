// Which task waits for which, and what holds for all that a bot started for one thing. Only this
// file writes who waits, so every wait goes through the same look for a circle, whatever it is for.
// Nothing here answers or lets anything run: that is in tasks.ts. All of it is in the caller's transaction.
import type { Between, Came, Card, Group, Step, Task } from "@fenir/protocol"
import { titleFor } from "./chats.ts"
import { Refused } from "./commands.ts"
import { idleMost } from "./loops.ts"
import { fingerprint, type Db } from "./storage.ts"
import { usedByGroup, usedIn } from "./tokens.ts"

/** "start": it begins after the other. "question": it asked the other something. "helper": the other works for it. */
export type Wait = { chat: string; of: string; kind: "start" | "question" | "helper"; anyway?: boolean; message?: string }
export type Waited = { chat: string; kind: Wait["kind"]; anyway: number; message: string | null }

const titleOf = (db: Db, task: string): string => titleFor(db, task, db.prepare("SELECT title FROM chats WHERE id = ?").get(task)?.title as string ?? "")
const endedAs = (db: Db, task: string) => db.prepare("SELECT state FROM tasks WHERE chat = ? AND state NOT IN ('queued', 'running', 'waiting')").get(task)?.state as Task["state"] | undefined

/** From `of` on, who waits for whom up to `chat`, if a wait of `chat` for `of` would close a circle. */
export function circle(db: Db, chat: string, of: string): string[] | undefined {
  if (chat === of) return [of]
  const all = db.prepare(`WITH RECURSIVE after (chat) AS (SELECT ? UNION SELECT w.of FROM after JOIN waits w ON w.chat = after.chat WHERE w.over IS NULL)
    SELECT w.chat, w.of FROM after JOIN waits w ON w.chat = after.chat WHERE w.over IS NULL`).all(of) as { chat: string; of: string }[]
  const by = Map.groupBy(all, (w) => w.chat), from = new Map<string, string>(), next = [of]
  for (const at of next) for (const w of by.get(at) ?? []) if (w.of !== of && !from.has(w.of)) { from.set(w.of, at); next.push(w.of) }
  if (!from.has(chat)) return undefined
  const way = [chat]
  while (way[0] !== of) way.unshift(from.get(way[0]!)!)
  return way
}
/** One task waits for another from here on. If that has ended, the wait is over at once. Refused if they would wait for each other. */
export function waitFor(db: Db, w: Wait, now: number): void {
  const way = circle(db, w.chat, w.of)
  if (way) {
    const all = way.map((x) => `"${titleOf(db, x)}"`)
    throw new Refused(way.length === 1 ? "A task can't wait for itself." : `They would wait for each other for ever: ${all.slice(1).map((to, i) => `${all[i]} waits for ${to}`).join(", ")}.`)
  }
  if (db.prepare("SELECT 1 FROM waits WHERE chat = ? AND of = ? AND kind = ? AND over IS NULL").get(w.chat, w.of, w.kind)) throw new Refused(`It waits for "${titleOf(db, w.of)}" already.`)
  const came = w.kind === "question" ? null : endedAs(db, w.of) ?? null // one that has ended still answers
  db.prepare("INSERT INTO waits (chat, of, kind, anyway, message, since, over, came) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(w.chat, w.of, w.kind, Number(w.anyway ?? false), w.message ?? null, now, came && now, came)
}
/** A task ended or is about to be deleted. Closes the waits for it and its own, and says who waited for it. */
export function settle(db: Db, chat: string, came: Task["state"] | "deleted", now: number): Waited[] {
  db.prepare("UPDATE waits SET over = ? WHERE chat = ? AND over IS NULL").run(now, chat)
  if (came === "deleted") {
    const used = usedIn(db, chat)
    db.prepare("UPDATE together SET gone = gone + ? WHERE id = (SELECT together FROM tasks WHERE chat = ?)").run(used, chat)
    db.prepare("UPDATE tasks SET gone = gone + ? WHERE chat = (SELECT parent FROM chats WHERE id = ?)").run(used, chat)
    // What came of it goes too, so whoever hasn't begun can't have that any more.
    db.prepare("UPDATE waits SET came = 'deleted' WHERE of = ? AND kind = 'start' AND came IS NOT NULL AND NOT EXISTS (SELECT 1 FROM task_states WHERE chat = waits.chat AND state = 'running')").run(chat)
  }
  return db.prepare("UPDATE waits SET over = ?, came = ? WHERE of = ? AND over IS NULL RETURNING chat, kind, anyway, message").all(now, came, chat) as Waited[]
}
/** One that had ended is at work again. Whoever still waits for others to begin waits for its new result too. Gives those. That closes no circle: one that ended waits for nothing. */
export const waitAgain = (db: Db, chat: string): string[] => db.prepare(`UPDATE waits SET over = NULL, came = NULL WHERE of = ? AND kind = 'start' AND came IS NOT NULL
  AND EXISTS (SELECT 1 FROM tasks t WHERE t.chat = waits.chat AND t.state = 'waiting' AND t.why = 'others' AND NOT ${hasBegun}) RETURNING chat`).all(chat).map((w) => w.chat as string)
/** It waits no longer, whatever comes of the others. */
export const waitNoMore = (db: Db, chat: string, now: number): void => { db.prepare("UPDATE waits SET over = ? WHERE chat = ? AND over IS NULL").run(now, chat) }

/** A question that has no answer yet. `open`: the one that asked still waits for it. */
export type Question = { nr: number; chat: string; of: string | null; message: string | null; open: number; came: Task["state"] | "deleted" | null }
const question = "SELECT nr, chat, of, message, over IS NULL AS open, came FROM waits w WHERE kind = 'question' AND heard = 0"
/** Those to a task, the oldest first. One whose asker went on without the answer is there too, until that ends. */
export const questionsTo = (db: Db, of: string) => db.prepare(`${question} AND of = ? AND came IS NULL AND (over IS NULL OR EXISTS (SELECT 1 FROM tasks WHERE chat = w.chat AND state IN ('queued', 'running', 'waiting'))) ORDER BY nr`).all(of) as Question[]
/** Those of them that it had read when it began this answer. Of each that asks only the last, since an answer to that is one to those before it. */
export const readBy = (db: Db, of: string, message: string | undefined): Question[] => [...new Map(questionsTo(db, of)
  .filter((q) => message === undefined || db.prepare("SELECT 1 FROM messages q JOIN messages m ON m.id = ?2 WHERE q.id = ?1 AND q.created < m.created").get(q.message, message)).map((q) => [q.chat, q])).values()]
/** Those to one that ended or was deleted without an answer. */
export const leftOpen = (db: Db) => db.prepare(`${question} AND came IS NOT NULL ORDER BY nr`).all() as Question[]
/** Whether a task asked something and has to wait for the answer. */
export const hasAsked = (db: Db, chat: string): boolean => db.prepare("SELECT 1 FROM waits WHERE chat = ? AND kind = 'question' AND heard = 0 AND (over IS NULL OR came IS NOT NULL) LIMIT 1").get(chat) !== undefined
/** The one that asked has the answer. What it had asked the same one before and went on without counts as answered too. */
export const heard = (db: Db, q: Question, now: number): void => { db.prepare("UPDATE waits SET heard = 1, came = CASE WHEN over IS NULL THEN 'answered' ELSE came END, over = coalesce(over, ?) WHERE kind = 'question' AND heard = 0 AND chat = ? AND of IS ? AND nr <= ?").run(now, q.chat, q.of, q.nr) }
/** Tasks that were asked something while they don't work, so that they have to be woken for it. */
export const askedAtRest = (db: Db): string[] => db.prepare("SELECT w.of FROM waits w JOIN tasks t ON t.chat = w.of WHERE w.kind = 'question' AND w.over IS NULL AND t.state NOT IN ('queued', 'running') AND coalesce(t.why, '') NOT IN ('approval', 'browser') GROUP BY w.of ORDER BY min(w.nr)").all().map((r) => r.of as string)
/** Tasks that had begun and wait for nobody any more. */
export const goOnNow = (db: Db): string[] => db.prepare(`SELECT t.chat FROM tasks t WHERE t.state = 'waiting' AND t.why = 'others' AND ${hasBegun}
  AND NOT EXISTS (SELECT 1 FROM waits WHERE chat = t.chat AND (over IS NULL OR (kind = 'question' AND heard = 0 AND came IS NOT NULL))) ORDER BY t.nr`).all().map((r) => r.chat as string)

/** What a task was to begin after, and how each came out. `came`: null where it doesn't wait any more. `task`: null once that is deleted. */
export const beforeIt = (db: Db, chat: string) => db.prepare("SELECT of AS task, anyway, came FROM waits WHERE chat = ? AND kind = 'start' ORDER BY nr").all(chat) as { task: string | null; anyway: number; came: Task["state"] | "deleted" | null }[]
const hasBegun = "EXISTS (SELECT 1 FROM task_states WHERE chat = t.chat AND state = 'running')"
export const begun = (db: Db, chat: string): boolean => db.prepare(`SELECT ${hasBegun} AS begun FROM (SELECT ? AS chat) t`).get(chat)!.begun === 1
const isMissing = "SELECT 1 FROM waits WHERE chat = t.chat AND kind = 'start' AND anyway = 0 AND came <> 'done'"
/** What kept one from beginning that is blocked: `came` is how that had ended, and `state` how it is now. Both are null for one that is deleted by now. */
export const blockedBy = (db: Db, chat: string) => db.prepare("SELECT w.of AS task, CASE WHEN w.of IS NULL THEN NULL ELSE w.came END AS came, t.state, t.why FROM waits w LEFT JOIN tasks t ON t.chat = w.of WHERE w.chat = ? AND w.kind = 'start' AND w.anyway = 0 AND w.came <> 'done' ORDER BY w.nr").all(chat) as { task: string | null; came: Task["state"] | null; state: Task["state"] | null; why: Task["why"] }[]
/** Whether all that it needed is done by now. */
export const canBegin = (db: Db, chat: string): boolean => blockedBy(db, chat).every((b) => b.state === "done")
/** Those that are blocked since this one wasn't done. */
export const blocks = (db: Db, chat: string): string[] => db.prepare("SELECT DISTINCT w.chat FROM waits w JOIN tasks t ON t.chat = w.chat WHERE w.of = ? AND w.kind = 'start' AND w.anyway = 0 AND w.came <> 'done' AND t.why = 'before'").all(chat).map((w) => w.chat as string)
/** Its bot hears of it once more, with all that belong together with it. */
export const tellAgain = (db: Db, chat: string): void => { db.prepare("UPDATE together SET told = NULL WHERE id = (SELECT together FROM tasks WHERE chat = ?)").run(chat) }
/** Those that wait to begin, once all that they wait for is over. `missing`: something that they need isn't done, so they can't. */
export const ready = (db: Db) => db.prepare(`SELECT t.chat, EXISTS (${isMissing}) AS missing FROM tasks t WHERE t.state = 'waiting' AND t.why = 'others' AND NOT ${hasBegun} AND NOT EXISTS (SELECT 1 FROM waits WHERE chat = t.chat AND kind = 'start' AND over IS NULL) ORDER BY t.nr`).all() as { chat: string; missing: number }[]

type GroupRow = { id: string; chat: string; told: number | null; most: number; idle: number; gone: number }
export const groupRow = (db: Db, group: string) => db.prepare("SELECT id, chat, told, most, idle, gone FROM together WHERE id = ?").get(group) as GroupRow | undefined
/** Whether all that may be used is. `most`: 0 for as much as it needs. */
export const isUsedUp = (used: number, most: number | null): boolean => !!most && used >= most
/** Without their helpers. */
const membersOf = (db: Db, group: string) => db.prepare("SELECT t.chat FROM tasks t JOIN chats c ON c.id = t.chat WHERE t.together = ? AND c.parent = (SELECT chat FROM together WHERE id = t.together) ORDER BY t.nr").all(group).map((t) => t.chat as string)
/** Also by their helpers, and by those that were deleted. */
export const usedInGroup = (db: Db, g: GroupRow): number => usedByGroup(db, g.id) + g.gone
export function groupOf(db: Db, g: GroupRow): Group {
  return { id: g.id, from: g.chat, tasks: membersOf(db, g.id), most: g.most || null, used: usedInGroup(db, g) }
}
/** How the message of the person begins that the bot started it for. Undefined if something else led to it, such as what Fenir said. */
export function topicOf(db: Db, group: string): string | undefined {
  const m = db.prepare("SELECT m.sender, substr(m.text, 1, 400) AS text FROM messages g JOIN messages m ON m.chat = g.chat AND m.created < g.created AND m.sender <> 'model' WHERE g.id = ? ORDER BY m.created DESC LIMIT 1").get(group) as { sender: string; text: string } | undefined
  return m?.sender === "person" && m.text.trim() ? [...m.text.trim()].slice(0, 200).join("") : undefined
}
const page = 50
/** What they told and asked each other, helpers too, the latest first. A question that one was reminded of is there once. */
export function toldIn(db: Db, group: string, before?: string): { told: Between[]; next: string | null } {
  const at = before === undefined ? Number.MAX_SAFE_INTEGER : Number(db.prepare("SELECT rowid AS at FROM messages WHERE id = ?").get(before)?.at ?? 0)
  const all = db.prepare(`SELECT m.id, m.card ->> 'kind' AS kind, t.chat AS "from", m.chat AS "to", m.text, m.created FROM messages m LEFT JOIN tasks t ON t.chat = m.card ->> 'task'
    WHERE m.chat IN (SELECT chat FROM tasks WHERE together = ?) AND m.sender = 'fenir' AND m.card ->> 'kind' IN ('finding', 'question', 'answer') AND m.rowid < ?
    AND (m.card ->> 'kind' <> 'question' OR EXISTS (SELECT 1 FROM waits WHERE message = m.id)) ORDER BY m.rowid DESC LIMIT ?`).all(group, at, page + 1) as Between[]
  return { told: all.slice(0, page), next: all.length > page ? all[page - 1]!.id : null }
}
/** The group of a task, if that has used all that it may use together. That also holds for one that goes on after its bot was told. */
export function atLimit(db: Db, chat: string): GroupRow | undefined {
  const g = db.prepare("SELECT g.id, g.chat, g.told, g.most, g.idle, g.gone FROM together g JOIN tasks t ON t.together = g.id WHERE t.chat = ?").get(chat) as GroupRow | undefined
  return g?.most && isUsedUp(usedInGroup(db, g), g.most) ? g : undefined
}
/** The bot goes on with a group in an answer that Fenir began, as often as that brings something new. If the group was at rest, it isn't any more. */
export function repair(db: Db, group: string): void {
  if ((groupRow(db, group)?.idle ?? 0) >= idleMost) throw new Refused(`The last ${idleMost} rounds of tasks for this brought nothing new. Tell the person what you tried, what is in the way, and what you need from them to go on.`)
  db.prepare("UPDATE together SET told = NULL WHERE id = ?").run(group)
}
/** The person wants more of it. */
export const anew = (db: Db, group: string): void => { db.prepare("UPDATE together SET told = NULL, idle = 0 WHERE id = ?").run(group) }
/**
 * How many rounds in a row brought nothing new, with the one that ends now. Something is new if a task got done, or did a part, and none of them
 * had come out like that with the same words. One that the person stopped says nothing either way.
 * While others still run, only what the bot began after the last round that counted is another one, since what failed side by side is one.
 */
function idleOf(db: Db, g: { id: string; chat: string; early: number }): number {
  const ended = db.prepare("SELECT chat, state, came, (SELECT max(rowid) FROM messages WHERE chat = t.chat AND sender = 'fenir' AND card ->> 'kind' IN ('goal', 'told')) AS began, (SELECT max(nr) FROM task_states WHERE chat = t.chat) AS nr FROM tasks t WHERE together = ? AND state IN ('done', 'partly', 'failed') ORDER BY nr").all(g.id) as { chat: string; state: string; came: string | null; began: number; nr: number }[]
  const known = new Set(ended.flatMap((t) => t.came?.split(" ").slice(1) ?? [])), now = ended.filter((t) => t.came?.split(" ")[0] !== String(t.nr))
  const heard = Number(db.prepare("SELECT coalesce(g.counted, (SELECT min(rowid) FROM messages WHERE chat = g.chat AND sender = 'fenir' AND card ->> 'group' = g.id)) AS row FROM together g WHERE id = ?").get(g.id)!.row ?? Infinity), counts = now.length > 0 && (!g.early || now.some((t) => t.began > heard))
  let fresh = false
  for (const t of now) {
    const words = db.prepare("SELECT text FROM messages WHERE chat = ? AND sender = 'fenir' AND card ->> 'kind' = 'task' AND card ->> 'task' = ? ORDER BY created DESC LIMIT 1").get(g.chat, t.chat)?.text as string | undefined, came = fingerprint(`${t.state} ${words ?? ""}`)
    if (t.state !== "failed" && !known.has(came)) fresh = true
    known.add(came)
    db.prepare("UPDATE tasks SET came = ? WHERE chat = ?").run([t.nr, ...new Set([...t.came?.split(" ").slice(1) ?? [], came])].join(" "), t.chat) // all that it ever reported, since it can go back and forth
  }
  return fresh || counts ? Number(db.prepare("UPDATE together SET idle = CASE WHEN ? THEN 0 ELSE idle + 1 END, counted = (SELECT max(rowid) FROM messages) WHERE id = ? RETURNING idle").get(Number(fresh), g.id)!.idle) : groupRow(db, g.id)!.idle
}
/** Groups whose bot can be told something now: it isn't in the middle of the answer that started them, or of what it was told of one before. So each of its answers is about one group. */
const canTell = `told IS NULL AND NOT EXISTS (SELECT 1 FROM messages WHERE id = g.id AND state = 'writing') AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.chat = g.chat AND m.wakes = 1 AND m.card ->> 'kind' = 'then'
  AND NOT EXISTS (SELECT 1 FROM messages WHERE chat = m.chat AND created > m.created AND sender = 'model' AND state <> 'writing'))`, open = "SELECT 1 FROM tasks WHERE together = g.id AND state IN ('queued', 'running', 'waiting')"
/** In SQL, for the group `g`: one task of which its bot only says what came of it, so it counts as one on its own. */
export const isSingle = "(g.next = '' AND (SELECT count(*) FROM tasks t JOIN chats c ON c.id = t.chat WHERE t.together = g.id AND c.parent = g.chat) = 1)"
/** Whether the bot has read what came of all of them in the answer that started them, and had nothing else to do with it. Then it has said so there. Whoever stopped one knows that. */
const hasRead = `(next = '' AND EXISTS (SELECT 1 FROM messages WHERE id = g.id AND state = 'done') AND NOT EXISTS (SELECT 1 FROM tasks t JOIN chats c ON c.id = t.chat WHERE t.together = g.id AND c.parent = g.chat AND t.state <> 'stopped'
  AND t.seen IS NOT g.id || ' ' || (SELECT max(nr) FROM task_states WHERE chat = t.chat)))`
/** The bot reads in this answer what came of a task that has ended, as it is now. Only the answer that started it says it then, so no other counts. */
export const sees = (db: Db, chat: string, answer: string): void => { db.prepare("UPDATE tasks SET seen = ?2 || ' ' || (SELECT max(nr) FROM task_states WHERE chat = ?1) WHERE chat = ?1 AND together = ?2").run({ 1: chat, 2: answer }) }
type Apart = NonNullable<Extract<Card, { kind: "then" }>["apart"]>[number]
/** `wants`: what the bot wanted to do once all have ended, as far as it wasn't asked to do that yet. */
type Tell = { id: string; chat: string; wants: string; early: number; idle: number }
/**
 * The next group whose bot hears of it, once: nothing in it is open any more. Or something failed that the bot wanted to hear of at once while others go on.
 * Undefined if there is none. What the bot is told has to be saved before the next one is asked for.
 */
export function toTell(db: Db, now: number): Tell | undefined {
  const failed = "together = g.id AND hurry = 1 AND state IN ('failed', 'partly')"
  db.prepare(`UPDATE together AS g SET told = ? WHERE ${canTell} AND NOT EXISTS (${open}) AND ${hasRead}`).run(now)
  const g = db.prepare(`SELECT id, chat, wants, EXISTS (${open}) AS early FROM together g WHERE ${canTell} AND (NOT EXISTS (${open}) OR EXISTS (SELECT 1 FROM tasks WHERE ${failed})) ORDER BY early, rowid LIMIT 1`).get() as Omit<Tell, "idle"> | undefined
  if (!g) return undefined
  if (!g.early) db.prepare("UPDATE together SET told = ?, wants = '' WHERE id = ?").run(now, g.id)
  const idle = idleOf(db, g)
  db.prepare("UPDATE tasks SET hurry = 0 WHERE together = ? AND state IN ('failed', 'partly')").run(g.id) // it hears of those now
  return { ...g, idle }
}

/**
 * Those of a group as its bot is told of them now. They stay one group as long as the bot goes on by itself, since what they may use and the rounds that bring nothing
 * count together. So it says which of them the bot knows from the time before.
 */
export function toldNow(db: Db, g: { id: string; chat: string }, all: Came[], apart: Apart[]): { tasks: Came[]; apart: Apart[] } {
  const last = db.prepare("SELECT rowid AS row, card FROM messages WHERE chat = ? AND sender = 'fenir' AND card ->> 'kind' = 'then' AND card ->> 'group' = ? AND card ->> 'early' IS NULL ORDER BY rowid DESC LIMIT 1").get(g.chat, g.id) as { row: number; card: string } | undefined
  if (!last) return { tasks: all, apart }
  const was = JSON.parse(last.card) as { tasks: Came[]; apart?: Apart[] }, said = db.prepare("SELECT 1 FROM messages WHERE chat = ? AND rowid > ? AND sender = 'fenir' AND card ->> 'kind' = 'task' AND card ->> 'task' = ? LIMIT 1")
  const tasks = all.map((t): Came => {
    const had = was.tasks.find((x) => x.task === t.task)
    return had ? { ...t, known: had.state === t.state && had.why === t.why && had.can === t.can && !said.get(g.chat, last.row, t.task) ? "same" : "again" } : t
  }), anew = new Set(tasks.flatMap((t) => (t.known === "same" ? [] : [t.task]))), pair = (x: Apart) => JSON.stringify([[...x.tasks].sort(), x.by?.task, x.by?.at, x.by?.came])
  // That somebody brought them together since is news, also if nothing else of the two is.
  return { tasks, apart: apart.filter((x) => x.tasks.some((t) => anew.has(t)) || !was.apart?.some((y) => pair(x) === pair(y))) }
}

/** All that a task was, and what it waited for, for the person. */
export const historyOf = (db: Db, chat: string): { states: Step[]; waits: { task: string | null; kind: Wait["kind"]; anyway: boolean; since: number; over: number | null; came: string | null }[] } => ({
  states: db.prepare("SELECT at, state, why, by FROM task_states WHERE chat = ? ORDER BY nr").all(chat) as Step[],
  waits: db.prepare("SELECT of AS task, kind, anyway, since, over, came FROM waits WHERE chat = ? ORDER BY nr").all(chat).map((w) => ({ ...w, anyway: w.anyway === 1 })) as ReturnType<typeof historyOf>["waits"],
})
