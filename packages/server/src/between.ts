// What tasks that belong together say to each other: what one found, what one asks another, and
// the answer. All of it is Fenir's words around theirs, in the chat of the one that is to hear it, and
// never the person's. Who waits for whom is in together.ts, and when anything runs in tasks.ts.
// All of it is in the caller's transaction.
import type { Card, Task } from "@fenir/protocol"
import { fenirSays, titleFor, titleOf } from "./chats.ts"
import { Refused } from "./commands.ts"
import { codeOf } from "./context.ts"
import { readable } from "./memory/readable.ts"
import type { Db } from "./storage.ts"
import { groupRow, heard, questionsTo, readBy, waitFor, type Question } from "./together.ts"

export const othersTool = "others"
type Peer = { id: string; title: string; state: Task["state"]; why: Task["why"]; together: string | null; held: number; begun: number }
const isOpen = (t: Pick<Peer, "state">) => t.state === "queued" || t.state === "running" || t.state === "waiting"

/** Those that belong together with a task: started for the same thing, its helpers, the one that it helps, and the other helpers of that. */
export const peersOf = (db: Db, chat: string) => (db.prepare(`SELECT c.id, c.title, t.state, t.why, t.together, t.held, EXISTS (SELECT 1 FROM task_states WHERE chat = t.chat AND state = 'running') AS begun
  FROM (SELECT t.together, c.parent, EXISTS (SELECT 1 FROM tasks WHERE chat = c.parent) AS helps FROM tasks t JOIN chats c ON c.id = t.chat WHERE t.chat = ?1) me, tasks t JOIN chats c ON c.id = t.chat
  WHERE t.chat <> ?1 AND (t.together = me.together OR c.parent = ?1 OR c.id = me.parent OR (me.helps AND c.parent = me.parent)) ORDER BY t.nr`).all({ 1: chat }) as Peer[]).map((p) => ({ ...p, title: titleFor(db, p.id, p.title) }))

const meant = <T extends { id: string; title: string }>(all: T[], name: string): T[] => { const same = (x: string) => x.trim().toLowerCase(), some = all.filter((t) => codeOf(t.id) === same(name)); return some.length ? some : all.filter((t) => same(t.title) === same(titleOf(name))) }
/** Whether this is the title or code of one of them. */
export const isOneOf = (all: { id: string; title: string }[], name: unknown): boolean => typeof name === "string" && meant(all, name).length > 0
/** Those of some tasks that are meant, by their titles or codes. `none`: what to say if there is no such one. */
export function named<T extends { id: string; title: string }>(all: T[], names: unknown, field: string, none: (name: string) => string): T[] {
  const given = typeof names === "string" ? [names] : names ?? []
  if (!Array.isArray(given) || given.some((x) => typeof x !== "string")) throw new Refused(`"${field}" has to be a list of titles or codes.`)
  return [...new Set((given as string[]).map((name) => {
    const found = meant(all, name)
    if (found.length > 1) throw new Refused(`Two tasks are called "${name}". Use the code: ${found.map((t) => codeOf(t.id)).join(" or ")}.`)
    if (!found.length) throw new Refused(none(name))
    return found[0]!
  }))]
}
/** As a model may read it. */
export const titled = (db: Db, chat: string): { id: string; title: string } => ({ id: chat, title: titleFor(db, chat, db.prepare("SELECT title FROM chats WHERE id = ?").get(chat)!.title as string) })
const listOf = (all: { title: string }[]) => all.map((t) => `"${t.title}"`).join(", ")

/** What a task says to others. `outside`: what it says can come from strangers. */
export type Saying = { to: Peer[]; say: string; outside: boolean; now: number }
/** The last that one asked another. `row`: its place among the messages of all chats, whose times can't be compared once a clock was set back. `since`: when that was, by the clock that a task's states have too. */
const lastAsked = (db: Db, me: string, to: string) => db.prepare("SELECT m.text, m.rowid AS row, w.since FROM messages m JOIN waits w ON w.message = m.id WHERE m.chat = ? AND m.card ->> 'kind' = 'question' AND m.card ->> 'task' = ? ORDER BY m.created DESC LIMIT 1").get(to, me) as { text: string; row: number; since: number } | undefined
/** The group of a task, if its bot is still to be told how it came out. */
const awaited = (db: Db, group: string | null): boolean => group !== null && groupRow(db, group)?.told === null
/** One tells others what it found. One that has ended doesn't read it, so its bot does. Gives what the one that found it is told. */
export function tell(db: Db, me: { id: string; title: string }, { to, say, outside, now }: Saying): string {
  const lines: string[] = [], has = to.filter(isOpen), late = to.filter((t) => !isOpen(t)), said = late.filter((t) => awaited(db, t.together))
  for (const t of [...has, ...said]) fenirSays(db, t.id, { kind: "finding", task: me.id, title: me.title } satisfies Card, { now, text: say, outside, wakes: isOpen(t) ? 2 : 3 })
  if (has.length) lines.push(`Told ${listOf(has)}.`)
  if (said.length) lines.push(`${listOf(said)} ended before, so what you found goes to the bot that began all of this, once all of you have ended.`)
  if (late.length > said.length) lines.push(`${listOf(late.filter((t) => !said.includes(t)))} ended before and won't hear of it. Put it into what you say last.`)
  return lines.join(" ")
}
/** One asks another, and waits for it from its next step on. Undefined if so, or why there won't be an answer. */
export function ask(db: Db, me: { id: string; title: string }, { to: [t], say, outside, now }: Saying): string | undefined {
  if (!t!.begun) return `"${t!.title}" hasn't done anything, so it can't answer. Go on with what you know.`
  if (t!.state === "stopped" || t!.held) return `"${t!.title}" was stopped and doesn't answer. Go on with what you know.`
  const works = t!.state === "running" || t!.state === "queued" || t!.why === "approval" || t!.why === "browser", before = lastAsked(db, me.id, t!.id)
  // It did nothing since, so it would say the same again. An answer that never came can be asked for once more.
  if (!works && before?.text === say && db.prepare("SELECT 1 FROM messages WHERE chat = ?1 AND rowid > ?2 AND card ->> 'kind' = 'answer' AND card ->> 'task' = ?3").get({ 1: me.id, 2: before.row, 3: t!.id })
    && !db.prepare("SELECT 1 FROM task_states WHERE chat = ? AND at > ?").get(t!.id, before.since)) throw new Refused(`You asked "${t!.title}" exactly that, it answered, and it has done nothing since. Go on with that answer, or ask something else.`)
  const { id } = fenirSays(db, t!.id, { kind: "question", task: me.id, title: me.title, ...(works ? {} : { reads: true }) } satisfies Card, { now, text: say, outside, wakes: works ? 2 : true })
  try { waitFor(db, { chat: me.id, of: t!.id, kind: "question", message: id }, now) } catch (e) { throw e instanceof Refused ? new Refused(`${e.message} So you can't ask this now. If it asked you something, answer that first. Otherwise go on with what you know, or end as partly done with your question as what is missing.`) : e }
  return undefined
}
/** Gives an answer to the one that asked. If that went on without it, it is something to know, and nothing if it has ended. */
export function answer(db: Db, q: Question, o: { title: string; text: string; outside: boolean; wrong?: boolean; now: number }): void {
  heard(db, q, o.now)
  const asker = db.prepare("SELECT state FROM tasks WHERE chat = ?").get(q.chat) as Pick<Peer, "state"> | undefined
  if (asker && isOpen(asker)) fenirSays(db, q.chat, { kind: "answer", task: q.of, title: o.title, ...(o.wrong ? { wrong: true } : {}) } satisfies Card, { now: o.now, text: o.text, outside: o.outside, wakes: q.open || q.came !== null ? true : 2 })
}
/** An answer of a task is all that it says to the questions that it had read and didn't answer. */
export function answerRead(db: Db, me: { id: string; title: string }, message: string, text: string, o: { outside: boolean; now: number }): void {
  for (const q of readBy(db, me.id, message)) answer(db, q, { ...o, title: me.title, text: text || "It gave no answer." })
}
/** Those who ask say so again, since the one that is asked has said something after it that didn't answer them. */
export function askAgain(db: Db, chat: string, now: number): void {
  for (const q of questionsTo(db, chat)) {
    const m = q.open && q.message ? db.prepare("SELECT id, text, card, outside FROM messages WHERE id = ?").get(q.message) : undefined
    if (m) fenirSays(db, chat, { ...JSON.parse(m.card as string), reads: true }, { now, text: readable(db)(m.id as string, m.text as string), wakes: true, outside: m.outside === 1 })
  }
}

const unread = "chat = ?1 AND wakes = 2 AND card ->> 'kind' = 'finding' AND created > coalesce((SELECT max(created) FROM messages WHERE chat = ?1 AND sender = 'model'), 0)"
/** Whether a task that wants to end was told something that nobody would read then, since its bot isn't told of a group any more. */
export const hasToRead = (db: Db, chat: string): boolean => db.prepare(`SELECT 1 FROM messages WHERE ${unread} LIMIT 1`).get({ 1: chat }) !== undefined && !awaited(db, db.prepare("SELECT together FROM tasks WHERE chat = ?").get(chat)!.together as string | null)
/** What a task was told and never read, now that it has ended. Its bot hears of that. */
export const leaveUnread = (db: Db, chat: string): void => { db.prepare(`UPDATE messages SET wakes = 3 WHERE ${unread}`).run({ 1: chat }) }
/** It goes on, so it reads that itself. */
export const readUnread = (db: Db, chat: string): void => { db.prepare("UPDATE messages SET wakes = 2 WHERE chat = ? AND wakes = 3 AND card ->> 'told' IS NULL").run(chat) }
/** What was said about the finished work of a group, each once. */
export const aboutFinished = (db: Db, group: string): string[] => db.prepare("UPDATE messages SET card = json_set(card, '$.told', 1) WHERE wakes = 3 AND card ->> 'told' IS NULL AND chat IN (SELECT chat FROM tasks WHERE together = ?) RETURNING id, created").all(group).toSorted((a, b) => Number(a.created) - Number(b.created)).map((m) => m.id as string)

/** What came of a task, as it was said in the chat that it belongs to. */
export function reportOf(db: Db, task: string | null, came: string): { text: string; outside: boolean; why?: Task["why"] } {
  const m = task === null ? undefined : db.prepare("SELECT id, text, outside, card ->> 'why' AS why FROM messages WHERE chat = (SELECT parent FROM chats WHERE id = ?1) AND sender = 'fenir' AND card ->> 'kind' = 'task' AND card ->> 'task' = ?1 AND card ->> 'state' = ?2 ORDER BY created DESC LIMIT 1").get({ 1: task, 2: came })
  return { text: m ? readable(db)(m.id as string, m.text as string) : "", outside: Number(m?.outside ?? 0) > 0, ...(m ? { why: m.why as Task["why"] } : {}) }
}
/** What the one that asked hears if the other ended without an answer. */
export function endedAnswer(db: Db, q: Question): { text: string; outside: boolean } {
  if (q.came === "stopped" || q.came === "deleted") return { text: `It was ${q.came} and doesn't answer.`, outside: false }
  const { text, outside } = reportOf(db, q.of, q.came!)
  return { text: `It ${q.came === "failed" ? "failed" : "ended"} without answering that. What it said last:\n\n${text}`, outside }
}
