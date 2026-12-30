// Which task waits for which, and what holds for all that a bot started for one thing. Only this
// file writes who waits, so every wait goes through the same look for a circle, whatever it is for.
// Nothing here answers or lets anything run: that is in tasks.ts. All of it is in the caller's transaction.
import type { Group, Step, Task } from "@fenir/protocol"
import { titleFor } from "./chats.ts"
import { Refused } from "./commands.ts"
import type { Db } from "./storage.ts"
import { usedIn } from "./tokens.ts"

/** That many tasks for one thing, until the person writes again. */
const mostTogether = 8
/** So often the bot can go on with what it started for one thing without the person. */
const mostRepairs = 2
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
  return db.prepare("UPDATE waits SET over = ?, came = ? WHERE of = ? AND over IS NULL RETURNING chat, kind, anyway, message").all(now, came, chat) as Waited[]
}
/** It waits no longer for what it was to begin after, whatever comes of that. */
export const waitNoMore = (db: Db, chat: string, now: number): void => { db.prepare("UPDATE waits SET over = ? WHERE chat = ? AND kind = 'start' AND over IS NULL").run(now, chat) }

/** What a task was to begin after, and how each came out. `came`: null where it doesn't wait any more. `task`: null once that is deleted. */
export const beforeIt = (db: Db, chat: string) => db.prepare("SELECT of AS task, anyway, came FROM waits WHERE chat = ? AND kind = 'start' ORDER BY nr").all(chat) as { task: string | null; anyway: number; came: Task["state"] | "deleted" | null }[]
const isMissing = "SELECT 1 FROM waits WHERE chat = t.chat AND kind = 'start' AND anyway = 0 AND came <> 'done'"
/** Those that wait to begin and don't have to any longer. `missing`: something that they need isn't done, so they can't. */
export const ready = (db: Db) => db.prepare(`SELECT t.chat, EXISTS (${isMissing}) AS missing FROM tasks t WHERE t.state = 'waiting' AND t.why = 'others' AND (EXISTS (${isMissing}) OR NOT EXISTS (SELECT 1 FROM waits WHERE chat = t.chat AND kind = 'start' AND over IS NULL)) ORDER BY t.nr`).all() as { chat: string; missing: number }[]

type GroupRow = { id: string; chat: string; told: number | null; most: number; repairs: number }
export const groupRow = (db: Db, group: string) => db.prepare("SELECT id, chat, told, most, repairs FROM together WHERE id = ?").get(group) as GroupRow | undefined
const membersOf = (db: Db, group: string) => db.prepare("SELECT chat FROM tasks WHERE together = ? ORDER BY nr").all(group).map((t) => t.chat as string)
export function groupOf(db: Db, g: GroupRow): Group {
  const tasks = membersOf(db, g.id)
  return { id: g.id, from: g.chat, tasks, most: g.most, used: tasks.reduce((n, t) => n + usedIn(db, t), 0) }
}
/** The group of a task, if that is still at work and has used all that it may use together. */
export function atLimit(db: Db, chat: string): GroupRow | undefined {
  const g = db.prepare("SELECT g.id, g.chat, g.told, g.most, g.repairs FROM together g JOIN tasks t ON t.together = g.id WHERE t.chat = ? AND g.told IS NULL").get(chat) as GroupRow | undefined
  return g && groupOf(db, g).used >= g.most ? g : undefined
}
/** Throws if there is no room for one more. */
export function roomIn(db: Db, group: string): void {
  if (membersOf(db, group).length >= mostTogether) throw new Refused(`There are ${mostTogether} tasks for this already, which is the most. Go on with what there is, and tell the person what is missing.`)
}
/** The bot goes on with a group in an answer that Fenir began. If the group was at rest, it isn't any more, and that happens only so often. */
export function repair(db: Db, group: string): void {
  if (groupRow(db, group)?.told === null) return
  if (!db.prepare("UPDATE together SET told = NULL, repairs = repairs + 1 WHERE id = ? AND repairs < ?").run(group, mostRepairs).changes) throw new Refused("You went on with this twice already without the person. Tell them what there is and what is missing.")
}
/** Those groups whose bot can be told something now: it isn't in the middle of what it was told before, or of the answer that started them. */
const canTell = `told IS NULL AND NOT EXISTS (SELECT 1 FROM messages WHERE id = g.id AND state = 'writing') AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.chat = g.chat AND m.wakes = 1 AND m.card ->> 'group' = g.id
  AND NOT EXISTS (SELECT 1 FROM messages WHERE chat = m.chat AND created > m.created AND sender = 'model' AND state <> 'writing'))`, open = "SELECT 1 FROM tasks WHERE together = g.id AND state IN ('queued', 'running', 'waiting')"
type Tell = { id: string; chat: string; next: string }
/** Those in which nothing is open any more, each once. */
export function atRest(db: Db, now: number): Tell[] {
  const all = db.prepare(`SELECT id, chat, next FROM together g WHERE ${canTell} AND NOT EXISTS (${open})`).all() as Tell[]
  for (const g of all) db.prepare("UPDATE together SET told = ? WHERE id = ?").run(now, g.id)
  return all
}
/** Those in which something failed that the bot wanted to hear of at once, while others go on. That counts as going on without the person. */
export function inHurry(db: Db): Tell[] {
  const failed = "hurry = 1 AND state IN ('failed', 'partly')"
  const all = db.prepare(`SELECT id, chat, next FROM together g WHERE ${canTell} AND repairs < ? AND EXISTS (${open}) AND EXISTS (SELECT 1 FROM tasks WHERE together = g.id AND ${failed})`).all(mostRepairs) as Tell[]
  for (const g of all) {
    db.prepare("UPDATE together SET repairs = repairs + 1 WHERE id = ?").run(g.id)
    db.prepare(`UPDATE tasks SET hurry = 0 WHERE together = ? AND ${failed}`).run(g.id)
  }
  return all
}

/** All that a task was, and what it waited for, for the person. */
export const historyOf = (db: Db, chat: string): { states: Step[]; waits: { task: string | null; kind: Wait["kind"]; anyway: boolean; since: number; over: number | null; came: string | null }[] } => ({
  states: db.prepare("SELECT at, state, why, by FROM task_states WHERE chat = ? ORDER BY nr").all(chat) as Step[],
  waits: db.prepare("SELECT of AS task, kind, anyway, since, over, came FROM waits WHERE chat = ? ORDER BY nr").all(chat).map((w) => ({ ...w, anyway: w.anyway === 1 })) as ReturnType<typeof historyOf>["waits"],
})
