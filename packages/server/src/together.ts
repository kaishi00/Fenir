// Which task waits for which, and what holds for all that a bot started for one thing. Only this
// file writes who waits, so every wait goes through the same look for a circle, whatever it is for.
// Nothing here answers or lets anything run: that is in tasks.ts. All of it is in the caller's transaction.
import type { Group, Step, Task } from "@fenir/protocol"
import { titleFor } from "./chats.ts"
import { Refused } from "./commands.ts"
import { idleMost } from "./loops.ts"
import { fingerprint, type Db } from "./storage.ts"
import { usedIn } from "./tokens.ts"

/** That many open tasks for one thing. */
const mostTogether = 8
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
  const came = endedAs(db, w.of) ?? null
  db.prepare("INSERT INTO waits (chat, of, kind, anyway, message, since, over, came) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(w.chat, w.of, w.kind, Number(w.anyway ?? false), w.message ?? null, now, came && now, came)
}
/** A task ended or is about to be deleted. Closes the waits for it and its own, and says who waited for it. */
export function settle(db: Db, chat: string, came: Task["state"] | "deleted", now: number): Waited[] {
  db.prepare("UPDATE waits SET over = ? WHERE chat = ? AND over IS NULL").run(now, chat)
  if (came === "deleted") {
    db.prepare("UPDATE together SET gone = gone + ? WHERE id = (SELECT together FROM tasks WHERE chat = ?)").run(usedIn(db, chat), chat)
    // What came of it goes too, so whoever hasn't begun can't have that any more.
    db.prepare("UPDATE waits SET came = 'deleted' WHERE of = ? AND kind = 'start' AND came IS NOT NULL AND NOT EXISTS (SELECT 1 FROM task_states WHERE chat = waits.chat AND state = 'running')").run(chat)
  }
  return db.prepare("UPDATE waits SET over = ?, came = ? WHERE of = ? AND over IS NULL RETURNING chat, kind, anyway, message").all(now, came, chat) as Waited[]
}
/** One that had ended is at work again. Whoever still waits for others to begin waits for its new result too. Gives those. That closes no circle: one that ended waits for nothing. */
export const waitAgain = (db: Db, chat: string): string[] => db.prepare(`UPDATE waits SET over = NULL, came = NULL WHERE of = ? AND kind = 'start' AND came IS NOT NULL
  AND EXISTS (SELECT 1 FROM tasks WHERE chat = waits.chat AND state = 'waiting' AND why = 'others') RETURNING chat`).all(chat).map((w) => w.chat as string)
/** It waits no longer for what it was to begin after, whatever comes of that. */
export const waitNoMore = (db: Db, chat: string, now: number): void => { db.prepare("UPDATE waits SET over = ? WHERE chat = ? AND kind = 'start' AND over IS NULL").run(now, chat) }

/** What a task was to begin after, and how each came out. `came`: null where it doesn't wait any more. `task`: null once that is deleted. */
export const beforeIt = (db: Db, chat: string) => db.prepare("SELECT of AS task, anyway, came FROM waits WHERE chat = ? AND kind = 'start' ORDER BY nr").all(chat) as { task: string | null; anyway: number; came: Task["state"] | "deleted" | null }[]
/** Whether it ever got its turn. */
export const begun = (db: Db, chat: string): boolean => db.prepare("SELECT 1 FROM task_states WHERE chat = ? AND state = 'running' LIMIT 1").get(chat) !== undefined
const isMissing = "SELECT 1 FROM waits WHERE chat = t.chat AND kind = 'start' AND anyway = 0 AND came <> 'done'"
/** Those that wait to begin, once all that they wait for is over. `missing`: something that they need isn't done, so they can't. */
export const ready = (db: Db) => db.prepare(`SELECT t.chat, EXISTS (${isMissing}) AS missing FROM tasks t WHERE t.state = 'waiting' AND t.why = 'others' AND NOT EXISTS (SELECT 1 FROM waits WHERE chat = t.chat AND kind = 'start' AND over IS NULL) ORDER BY t.nr`).all() as { chat: string; missing: number }[]

type GroupRow = { id: string; chat: string; told: number | null; most: number; idle: number; gone: number }
export const groupRow = (db: Db, group: string) => db.prepare("SELECT id, chat, told, most, idle, gone FROM together WHERE id = ?").get(group) as GroupRow | undefined
const membersOf = (db: Db, group: string) => db.prepare("SELECT chat FROM tasks WHERE together = ? ORDER BY nr").all(group).map((t) => t.chat as string)
export function groupOf(db: Db, g: GroupRow): Group {
  const tasks = membersOf(db, g.id)
  return { id: g.id, from: g.chat, tasks, most: g.most, used: tasks.reduce((n, t) => n + usedIn(db, t), g.gone) }
}
/** The group of a task, if that has used all that it may use together. That also holds for one that goes on after its bot was told. */
export function atLimit(db: Db, chat: string): GroupRow | undefined {
  const g = db.prepare("SELECT g.id, g.chat, g.told, g.most, g.idle, g.gone FROM together g JOIN tasks t ON t.together = g.id WHERE t.chat = ?").get(chat) as GroupRow | undefined
  return g && groupOf(db, g).used >= g.most ? g : undefined
}
/** Throws if there is no room for one more. */
export function roomIn(db: Db, group: string): void {
  if (Number(db.prepare("SELECT count(*) AS n FROM tasks WHERE together = ? AND state IN ('queued', 'running', 'waiting')").get(group)!.n) >= mostTogether) throw new Refused(`There are ${mostTogether} open tasks for this already, which is the most at once. Start more when these have ended.`)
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
type Tell = { id: string; chat: string; next: string; early: number; idle: number }
/**
 * The next group whose bot hears of it, once: nothing in it is open any more. Or something failed that the bot wanted to hear of at once while others go on.
 * Undefined if there is none. What the bot is told has to be saved before the next one is asked for.
 */
export function toTell(db: Db, now: number): Tell | undefined {
  const failed = "together = g.id AND hurry = 1 AND state IN ('failed', 'partly')"
  const g = db.prepare(`SELECT id, chat, next, EXISTS (${open}) AS early FROM together g WHERE ${canTell} AND (NOT EXISTS (${open}) OR EXISTS (SELECT 1 FROM tasks WHERE ${failed})) ORDER BY early, rowid LIMIT 1`).get() as Omit<Tell, "idle"> | undefined
  if (!g) return undefined
  if (!g.early) db.prepare("UPDATE together SET told = ? WHERE id = ?").run(now, g.id)
  const idle = idleOf(db, g)
  db.prepare("UPDATE tasks SET hurry = 0 WHERE together = ? AND state IN ('failed', 'partly')").run(g.id) // it hears of those now
  return { ...g, idle }
}

/** All that a task was, and what it waited for, for the person. */
export const historyOf = (db: Db, chat: string): { states: Step[]; waits: { task: string | null; kind: Wait["kind"]; anyway: boolean; since: number; over: number | null; came: string | null }[] } => ({
  states: db.prepare("SELECT at, state, why, by FROM task_states WHERE chat = ? ORDER BY nr").all(chat) as Step[],
  waits: db.prepare("SELECT of AS task, kind, anyway, since, over, came FROM waits WHERE chat = ? ORDER BY nr").all(chat).map((w) => ({ ...w, anyway: w.anyway === 1 })) as ReturnType<typeof historyOf>["waits"],
})
