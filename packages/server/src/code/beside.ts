// What tasks that work in one repository have to do with each other: with whose changes one
// begins, what it hears of the others, and what it is told before it ends. Each has a copy of
// its own, so nothing here keeps anybody from working. Git itself is asked by work.ts.
import type { Changes } from "@fenir/protocol"
import { peersOf, titled } from "../between.ts"
import { untagged } from "../outside.ts"
import { transaction, type Db } from "../storage.ts"
import { beforeIt } from "../together.ts"

/** As the runner names another task: `at`: one state of it, if not its newest. `in`: the state of it that came in already. */
export type Other = { chat: string; branch: string; at?: string; in?: string }
/** What a copy began with. `files`: where that one doesn't go together with those before it, so it isn't in there. `chat`: null for the newest state of the repository's branch. `branch`: what is to be merged for it, if that has another name. */
export type Begun = { chat: string | null; files: string[]; branch?: string }[]
/** How the runner found two tasks: whether all of the other is in this one, and where the two don't go together. */
export type Compared = { now: string | null; all: { chat: string; now: string; inside: boolean; files: string[] }[] }

type Near = { chat: string; branch: string; ended: string | null; now: string | null; there: number; open: number; done: number; /** Whether it is the same bot's, for the same one. */ own: number }
const near = `SELECT c.chat, c.branch, c.ended, c.now, c.state = 'there' AS there, t.state IN ('queued', 'running', 'waiting') AS open, t.state IN ('done', 'partly') AS done,
  (SELECT bot FROM chats WHERE id = c.chat) = (SELECT bot FROM chats WHERE id = me.chat) AND t.giver IS (SELECT giver FROM tasks WHERE chat = me.chat) AS own
  FROM copies me JOIN copies c ON c.repository = me.repository AND c.chat <> me.chat JOIN tasks t ON t.chat = c.chat
  WHERE me.chat = ? AND EXISTS (SELECT 1 FROM task_states WHERE chat = t.chat AND state = 'running') ORDER BY t.nr`
/** Every other task of this person that has done something in the same repository. `with`: it belongs together with this one. */
function others(db: Db, chat: string): (Near & { with: boolean })[] {
  const all = db.prepare(near).all(chat) as Near[], peers = new Set(all.length ? peersOf(db, chat).map((p) => p.id) : [])
  return all.map((o) => ({ ...o, with: peers.has(o.chat) }))
}
const isHelperOf = (db: Db, chat: string, lead: string) => db.prepare("SELECT 1 FROM chats WHERE id = ? AND parent = ?").get(chat, lead) !== undefined
const branchOf = (db: Db, chat: string) => db.prepare("SELECT branch FROM copies WHERE chat = ?").get(chat)?.branch as string | undefined

/** What a new copy is to begin with: a helper's with what its task had when it started it, else with what the tasks did that this one waited for. */
export function beginsWith(db: Db, chat: string): Other[] {
  const { at, lead } = db.prepare("SELECT c.at, x.parent AS lead FROM copies c JOIN chats x ON x.id = c.chat WHERE c.chat = ?").get(chat) as { at: string | null; lead: string }
  if (at !== null) return [{ chat: lead, branch: branchOf(db, lead)!, at }]
  const all = new Map(others(db, chat).map((o) => [o.chat, o]))
  return beforeIt(db, chat).flatMap(({ task, came }) => { const o = task === null || came === null ? undefined : all.get(task); return o ? [{ chat: o.chat, branch: o.branch, ...(o.ended !== null && o.now !== null ? { in: o.now } : {}) }] : [] })
}
/** Those whose changes one can get, with whether each still works on them. */
export const reachable = (db: Db, chat: string) => others(db, chat).filter((o) => o.with && o.ended === null).map((o) => ({ chat: o.chat, branch: o.branch, open: o.open === 1 }))

const calls = (db: Db, chat: string) => `"${untagged(titled(db, chat).title)}"`
const names = (all: string[]) => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`)
const shown = 20
const filesIn = (all: string[]) => untagged(`${all.slice(0, shown).join(", ")}${all.length > shown ? ` and ${all.length - shown} more` : ""}`)
/** What a copy began without, since it didn't go together with the rest: for its person, who sees it beside what was changed. */
export const leftOut = (db: Db, begun: string | null): Changes["apart"] => (JSON.parse(begun ?? "[]") as Begun).flatMap((b) => (!b.files.length || b.chat !== null && branchOf(db, b.chat) === undefined ? [] : [{ title: b.chat === null ? null : titled(db, b.chat).title, files: b.files, ...(b.branch === undefined ? {} : { elsewhere: true as const }) }]))
/** What a bot has to know of what its copy began with, in words. */
export function begunWith(db: Db, chat: string, begun: Begun, base: string): string {
  const there = begun.filter((b) => b.chat === null || branchOf(db, b.chat) !== undefined), its = there.filter((b) => b.chat !== null && !b.files.length), out = there.filter((b) => b.files.length)
  const helps = db.prepare("SELECT at FROM copies WHERE chat = ?").get(chat)?.at != null
  return [
    ...(its.length ? [`Your copy begins with the changes of ${names(its.map((b) => calls(db, b.chat!)))}${helps ? ", as they were when it started you" : ""}.`] : []),
    ...out.map((b) => `${b.chat === null ? `The newest state of ${base} isn't` : `The changes of ${calls(db, b.chat)} aren't`} in it, because the same places were changed in ${filesIn(b.files)}. Do this first: merge ${b.chat === null ? b.branch ?? `origin/${base}` : branchOf(db, b.chat)}, which is in your copy, and keep what both are for.`),
  ].join("\n")
}

/** The files of the repository that it changed itself with its tools. */
function changedBy(db: Db, chat: string): Set<string> {
  return new Set(db.prepare("SELECT DISTINCT p.input ->> 'path' AS path FROM parts p JOIN messages m ON m.id = p.message WHERE m.chat = ? AND p.name IN ('edit_file', 'write_file') AND p.result IS NOT NULL AND p.failed = 0").all(chat).flatMap((p) => (typeof p.path === "string" ? [plainPath(p.path)] : [])))
}
const plainPath = (p: string) => p.replaceAll("\\", "/").split("/").filter((x) => x && x !== ".").join("/")
const both = "INSERT OR IGNORE INTO crossings (chat, other, file, told) VALUES (?, ?, ?, ?)"
const whose = (db: Db, o: Near) => (o.own ? calls(db, o.chat) : "a task of another bot")
/** Of those that ended with changes which don't go together with its own: what it hasn't heard yet. */
function unheard(db: Db, chat: string, base: string, all: (Near & { with: boolean })[]): string[] {
  const fresh = db.prepare("UPDATE crossings SET told = 1 WHERE chat = ? AND file = '' AND told = 0 RETURNING other, files").all(chat) as { other: string; files: string }[]
  return all.flatMap((o) => {
    const apart = fresh.find((f) => f.other === o.chat), who = whose(db, o)
    return apart ? [`${who[0]!.toUpperCase()}${who.slice(1)} has ended, and its changes don't go together with yours in ${filesIn(JSON.parse(apart.files))}. ${o.with ? `Get them with repository and update, and merge ${o.branch}.` : `Whichever of you comes into ${base} second has to take in the other first.`}`] : []
  })
}
/**
 * What a task has to hear of others in its repository, and didn't yet: that one works on the same file, or ended with changes that don't go
 * together with its own. It comes with whatever a tool gives, so it takes no request of its own and wakes nobody. `path`: what it changed just now.
 */
export function news(db: Db, chat: string, base: string, path?: string): string {
  const all = others(db, chat), open = all.filter((o) => o.open)
  return transaction(db, () => {
    if (open.length) {
      const mine = changedBy(db, chat)
      if (path) mine.add(plainPath(path))
      if (mine.size) for (const o of open) for (const file of changedBy(db, o.chat)) if (mine.has(file)) { db.prepare(both).run(chat, o.chat, file, 0); db.prepare(both).run(o.chat, chat, file, 0) }
    }
    const fresh = db.prepare("UPDATE crossings SET told = 1 WHERE chat = ? AND file <> '' AND told = 0 RETURNING other, file").all(chat) as { other: string; file: string }[], lines: string[] = []
    for (const o of all) {
      const same = fresh.filter((f) => f.other === o.chat).map((f) => f.file)
      if (same.length && o.open) lines.push(`Beside you, ${whose(db, o)} changes ${filesIn(same)} too. Each of you has a copy of its own, so nothing is lost. Keep what you change there to what your task needs.`)
    }
    lines.push(...unheard(db, chat, base, all))
    return lines.join("\n")
  })
}

/** With whom a task that wants to end is compared. Of those that don't belong to it, only the ones at work: what becomes of the others is the person's to say. `live`: what it has now counts. */
export const toCompare = (db: Db, chat: string) => others(db, chat).filter((o) => o.ended === null && (o.open || (o.with && o.done))).map((o) => ({ chat: o.chat, live: o.open === 1 && o.there === 1 }))
/**
 * Saves how this task goes together with the others, and gives what it has to hear before it ends: once for each state of them.
 * Of two that don't go together, the one that ends last hears it here. One that still works hears it with its next step, or here if that is to end.
 * `x`: undefined if nothing has to be compared, or nobody can now.
 */
export function beforeEnd(db: Db, chat: string, base: string, x: Compared | undefined): string | undefined {
  const all = new Map(others(db, chat).map((o) => [o.chat, o])), lines: string[] = []
  const save = (of: string, other: string, files: string[] | null, now: string): boolean => {
    const was = db.prepare("SELECT now, files FROM crossings WHERE chat = ? AND other = ? AND file = ''").get(of, other)
    if (was?.now === now && was.files === JSON.stringify(files ?? [])) return false
    db.prepare("INSERT OR REPLACE INTO crossings (chat, other, file, files, now, told) VALUES (?, ?, '', ?, ?, ?)").run(of, other, JSON.stringify(files ?? []), now, Number(of === chat))
    return true
  }
  transaction(db, () => {
    lines.push(...unheard(db, chat, base, [...all.values()]))
    if (x) for (const o of all.values()) {
      const c = x.all.find((y) => y.chat === o.chat)
      if (!c || (!c.files.length && c.inside)) { db.prepare("DELETE FROM crossings WHERE file = '' AND ((chat = ?1 AND other = ?2) OR (chat = ?2 AND other = ?1))").run({ 1: chat, 2: o.chat }); continue }
      const title = whose(db, o)
      if (c.files.length && o.open) save(o.chat, chat, c.files, x.now!)
      else if (c.files.length) { if (save(chat, o.chat, c.files, c.now)) lines.push(`Your changes and those of ${title}, which has ended, don't go together in ${filesIn(c.files)}. Get them with repository and update, and merge ${o.branch}, if both are to be there. Else say in your last words that they don't go together.`) }
      else {
        db.prepare("DELETE FROM crossings WHERE file = '' AND chat = ? AND other = ?").run(o.chat, chat)
        if (o.done && isHelperOf(db, o.chat, chat)) { if (save(chat, o.chat, null, c.now)) lines.push(`The changes of your helper ${title} aren't in yours. Get them with repository and update, and merge ${o.branch}. If you don't need them, say so in your last words.`) }
        else db.prepare("DELETE FROM crossings WHERE file = '' AND chat = ? AND other = ?").run(chat, o.chat)
      }
    }
  })
  return lines.length ? `Before you end:\n${lines.map((l) => `- ${l}`).join("\n")}` : undefined
}
/** Those of a group that ended with changes which don't go together, for the bot that began them. */
export const apartIn = (db: Db, group: string): { tasks: [string, string]; files: string[] }[] => {
  const some = new Map<string, { tasks: [string, string]; files: string[] }>()
  for (const r of db.prepare("SELECT x.chat, x.other, x.files FROM crossings x JOIN tasks a ON a.chat = x.chat JOIN tasks b ON b.chat = x.other WHERE x.file = '' AND a.together = ?1 AND b.together = ?1 AND a.state IN ('done', 'partly') AND b.state IN ('done', 'partly') ORDER BY a.nr, b.nr").all({ 1: group })) {
    const files = JSON.parse(r.files as string) as string[], tasks = [r.chat as string, r.other as string] as [string, string]
    if (files.length) some.set([...tasks].sort().join(), { tasks, files })
  }
  return [...some.values()]
}
