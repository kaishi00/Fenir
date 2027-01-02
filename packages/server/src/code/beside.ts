// What tasks that work in one repository have to do with each other: with whose changes one
// begins, what it hears of the others, and what it is told before it ends. Each has a copy of
// its own, so nothing here keeps anybody from working. Git itself is asked by work.ts.
import type { Card, Changes } from "@fenir/protocol"
import { peersOf, titled } from "../between.ts"
import { untagged } from "../outside.ts"
import { transaction, type Db } from "../storage.ts"
import { beforeIt } from "../together.ts"

/** As the runner names another task: `at`: one state of it, if not its newest. `newest`: with `at`, the newest state of the repository's branch goes in too. `in`: the state of it that came in already. */
export type Other = { chat: string; branch: string; at?: string; newest?: true; in?: string }
/** What a copy began with. `files`: where that one doesn't go together with those before it, so it isn't in there. `chat`: null for the newest state of the repository's branch. `branch`: what is to be merged for it, if that has another name. `gone`: what it had isn't there any more. */
export type Begun = { chat: string | null; files: string[]; branch?: string; gone?: true }[]
/** How the runner found two tasks: whether all of the other is in this one, and where the two don't go together. `came`: all of the other is where it belongs already. */
export type Compared = { now: string | null; all: { chat: string; now: string; inside: boolean; files: string[]; came?: true }[] }

type Near = { chat: string; branch: string; ended: string | null; now: string | null; there: number; open: number; done: number; /** Whether it is the same bot's, for the same one. */ own: number }
const near = `SELECT c.chat, c.branch, c.ended, c.now, c.state = 'there' AS there, t.state IN ('queued', 'running', 'waiting') AS open, t.state IN ('done', 'partly') AS done,
  (SELECT bot FROM chats WHERE id = c.chat) = (SELECT bot FROM chats WHERE id = me.chat) AND t.giver IS (SELECT giver FROM tasks WHERE chat = me.chat) AS own
  FROM copies me JOIN copies c ON c.repository = me.repository AND c.chat <> me.chat JOIN tasks t ON t.chat = c.chat
  WHERE me.chat = ? AND EXISTS (SELECT 1 FROM task_states WHERE chat = t.chat AND state = 'running') ORDER BY t.nr`
/** Those whose changes a task was given or waited for, and those that these had from others in the same way. One that worked elsewhere hands nothing on. */
const sourcesOf = (db: Db, chat: string) => db.prepare(`WITH RECURSIVE link (chat, of) AS (SELECT chat, of FROM given_changes UNION SELECT chat, of FROM waits WHERE kind = 'start'),
  near (chat, of) AS (SELECT l.chat, l.of FROM link l JOIN copies me ON me.chat = l.chat JOIN copies c ON c.chat = l.of AND c.repository = me.repository),
  source (of) AS (SELECT of FROM near WHERE chat = ? UNION SELECT l.of FROM source s JOIN near l ON l.chat = s.of) SELECT of FROM source`).all(chat).map((r) => r.of as string)
const givenTo = (db: Db, chat: string) => db.prepare("SELECT of, now FROM given_changes WHERE chat = ? ORDER BY nr").all(chat) as { of: string | null; now: string | null }[]
/** Every other task of this person that has done something in the same repository. `with`: it belongs together with this one, or this one builds on it. */
function others(db: Db, chat: string): (Near & { with: boolean })[] {
  const all = db.prepare(near).all(chat) as Near[], peers = new Set(all.length ? [...peersOf(db, chat).map((p) => p.id), ...sourcesOf(db, chat)] : [])
  return all.map((o) => ({ ...o, with: peers.has(o.chat) }))
}
const isHelperOf = (db: Db, chat: string, lead: string) => db.prepare("SELECT 1 FROM chats WHERE id = ? AND parent = ?").get(chat, lead) !== undefined
const branchOf = (db: Db, chat: string) => db.prepare("SELECT branch FROM copies WHERE chat = ?").get(chat)?.branch as string | undefined

/** What a new copy is to begin with: a helper's with what its task had when it started it, else with the changes that it was given, and with what the tasks did that this one waited for. */
export function beginsWith(db: Db, chat: string): Other[] {
  const { at, lead } = db.prepare("SELECT c.at, x.parent AS lead FROM copies c JOIN chats x ON x.id = c.chat WHERE c.chat = ?").get(chat) as { at: string | null; lead: string }
  if (at !== null) return [{ chat: lead, branch: branchOf(db, lead)!, at }]
  const all = new Map(others(db, chat).map((o) => [o.chat, o]))
  const one = (of: string | null, more: Partial<Other> = {}): Other[] => { const o = of === null ? undefined : all.get(of); return o ? [{ chat: o.chat, branch: o.branch, ...more, ...(o.ended !== null && o.now !== null ? { in: o.now } : {}) }] : [] }
  return [...givenTo(db, chat).flatMap((g) => (g.now === null ? [] : one(g.of, { at: g.now, newest: true }))), ...beforeIt(db, chat).flatMap(({ task, came }) => (came === null ? [] : one(task)))]
}
/** Those whose changes one can get, with whether each still works on them. */
export const reachable = (db: Db, chat: string) => others(db, chat).filter((o) => o.with && o.ended === null).map((o) => ({ chat: o.chat, branch: o.branch, open: o.open === 1 }))

/** A task that waits for this one and builds on the other too. So what doesn't go together between them is its part, and neither of the two has to do anything about it. */
const joins = (db: Db, chat: string, other: string): string | undefined => db.prepare("SELECT w.chat FROM waits w JOIN copies c ON c.chat = w.chat JOIN copies me ON me.chat = w.of AND me.repository = c.repository WHERE w.of = ? AND w.kind = 'start' AND w.over IS NULL ORDER BY w.nr").all(chat).map((w) => w.chat as string).find((w) => sourcesOf(db, w).includes(other))

const calls = (db: Db, chat: string) => `"${untagged(titled(db, chat).title)}"`
const names = (all: string[]) => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`)
const shown = 20
const filesIn = (all: string[]) => untagged(`${all.slice(0, shown).join(", ")}${all.length > shown ? ` and ${all.length - shown} more` : ""}`)
/** What a copy began without, since it didn't go together with the rest: for its person, who sees it beside what was changed. */
export const leftOut = (db: Db, begun: string | null): Changes["apart"] => (JSON.parse(begun ?? "[]") as Begun).flatMap((b) => (!b.files.length || b.chat !== null && branchOf(db, b.chat) === undefined ? [] : [{ title: b.chat === null ? null : titled(db, b.chat).title, files: b.files, ...(b.branch === undefined ? {} : { elsewhere: true as const }) }]))
/** What a bot has to know of what its copy began with, in words. */
export function begunWith(db: Db, chat: string, begun: Begun, base: string): string {
  const there = begun.filter((b) => b.chat === null || branchOf(db, b.chat) !== undefined), given = givenTo(db, chat), isGiven = (b: Begun[number]) => given.some((g) => g.of === b.chat), its = there.filter((b) => b.chat !== null && !b.files.length && !b.gone), out = there.filter((b) => b.files.length)
  const helps = db.prepare("SELECT at FROM copies WHERE chat = ?").get(chat)?.at != null
  const begins = (all: Begun, as: string) => (all.length ? [`Your copy begins with the changes of ${names(all.map((b) => calls(db, b.chat!)))}${as}.`] : [])
  return [
    ...begins(its.filter(isGiven), ", as they were when you were started"),
    ...begins(its.filter((b) => !isGiven(b)), helps ? ", as they were when it started you" : ""),
    // Whoever started it counts on all of them, so what isn't there is never left unsaid.
    ...given.flatMap((g) => (g.of === null ? ["A task whose changes you were to begin with was deleted, so they aren't in your copy. Say so if your work needs them."]
      : begun.some((b) => b.chat === g.of && b.gone) ? [`The changes of ${calls(db, g.of)}, as they were when you were started, aren't there any more. Get what it has now with repository and update, if your work needs them.`]
      : begun.some((b) => b.chat === g.of) ? [] : [`${calls(db, g.of)} has no changes that aren't in ${base} already.`])),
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
const joined = (db: Db, chat: string, other: string) => { const by = joins(db, chat, other); return by && `${calls(db, by)} begins after both of you and brings them together, so leave that to it.` }
/** Of those that ended with changes which don't go together with its own: what it hasn't heard yet. */
function unheard(db: Db, chat: string, base: string, all: (Near & { with: boolean })[]): string[] {
  const fresh = db.prepare("UPDATE crossings SET told = 1 WHERE chat = ? AND file = '' AND told = 0 RETURNING other, files").all(chat) as { other: string; files: string }[]
  return all.flatMap((o) => {
    const apart = fresh.find((f) => f.other === o.chat), who = whose(db, o)
    return apart ? [`${who[0]!.toUpperCase()}${who.slice(1)} has ended, and its changes don't go together with yours in ${filesIn(JSON.parse(apart.files))}. ${o.with ? joined(db, chat, o.chat) ?? `Get them with repository and update, and merge ${o.branch}.` : `Whichever of you comes into ${base} second has to take in the other first.`}`] : []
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
 * `x`: undefined if nothing has to be compared, or nobody can now. `asked`: with whom it was compared. One of them that isn't in `x` has nothing that could be in the way.
 */
export function beforeEnd(db: Db, chat: string, base: string, x: Compared | undefined, asked: string[]): string | undefined {
  const all = new Map(others(db, chat).map((o) => [o.chat, o])), lines: string[] = []
  const save = (of: string, other: string, files: string[] | null, now: string): boolean => {
    const was = db.prepare("SELECT now, files FROM crossings WHERE chat = ? AND other = ? AND file = ''").get(of, other)
    if (was?.now === now && was.files === JSON.stringify(files ?? [])) return false
    db.prepare("INSERT OR REPLACE INTO crossings (chat, other, file, files, now, told) VALUES (?, ?, '', ?, ?, ?)").run(of, other, JSON.stringify(files ?? []), now, Number(of === chat))
    return true
  }
  transaction(db, () => {
    // What it has now can be something else than what others took from it, and it can have let go of what it took.
    db.prepare("DELETE FROM taken_changes WHERE chat = ?1 OR (other = ?1 AND now IS NOT ?2)").run({ 1: chat, 2: x?.now ?? null })
    if (x?.now) for (const c of x.all) if (c.inside) db.prepare("INSERT INTO taken_changes (chat, other, now, at) VALUES (?, ?, ?, ?)").run(chat, c.chat, c.now, x.now)
    lines.push(...unheard(db, chat, base, [...all.values()].filter((o) => !isSettled(db, chat, o.chat))))
    if (x) for (const o of all.values()) {
      // What was found before stays as it was for one that nobody looked at now, such as one that was stopped. What was brought in is no longer that task's.
      if (!asked.includes(o.chat) && o.ended === null) continue
      const c = x.all.find((y) => y.chat === o.chat)
      if (!c || c.came || (!c.files.length && c.inside)) { db.prepare("DELETE FROM crossings WHERE file = '' AND ((chat = ?1 AND other = ?2) OR (chat = ?2 AND other = ?1))").run({ 1: chat, 2: o.chat }); continue }
      const title = whose(db, o)
      if (c.files.length && o.open) save(o.chat, chat, c.files, x.now!)
      else if (c.files.length) { if (save(chat, o.chat, c.files, c.now) && !isSettled(db, chat, o.chat)) lines.push(`Your changes and those of ${title}, which has ended, don't go together in ${filesIn(c.files)}. Get them with repository and update, and merge ${o.branch}, if both are to be there. Else say in your last words that they don't go together. That alone leaves nothing of your task undone.`) }
      else {
        db.prepare("DELETE FROM crossings WHERE file = '' AND chat = ? AND other = ?").run(o.chat, chat)
        if (o.done && isHelperOf(db, o.chat, chat)) { if (save(chat, o.chat, null, c.now)) lines.push(`The changes of your helper ${title} aren't in yours. Get them with repository and update, and merge ${o.branch}. If you don't need them, say so in your last words.`) }
        else db.prepare("DELETE FROM crossings WHERE file = '' AND chat = ? AND other = ?").run(chat, o.chat)
      }
    }
  })
  return lines.length ? `Before you end:\n${lines.map((l) => `- ${l}`).join("\n")}` : undefined
}
/** Whether others had all that this one has, when they ended. */
export const isTaken = (db: Db, chat: string) => db.prepare("SELECT 1 FROM taken_changes WHERE other = ? LIMIT 1").get(chat) !== undefined
/** Who has all of both, each as it is now: the one that brought that to where it belongs, as `came` says, else the first, since whoever builds on that has it too. `group`: only of those. */
function bothIn(db: Db, one: string, other: string, group?: string): { task: string; at: string; came: boolean } | undefined {
  const all = db.prepare("SELECT a.chat AS task, a.at, c.ended IS NOT NULL AND c.now = a.at AS came FROM taken_changes a JOIN taken_changes b ON b.chat = a.chat JOIN tasks t ON t.chat = a.chat JOIN copies c ON c.chat = a.chat WHERE a.other = ?1 AND b.other = ?2 AND t.state IN ('done', 'partly') AND (?3 IS NULL OR t.together = ?3) ORDER BY came DESC, t.nr").all({ 1: one, 2: other, 3: group ?? null }) as { task: string; at: string; came: number }[]
  return all[0] && { task: all[0].task, at: all[0].at, came: all[0].came === 1 }
}
/** Whether it has nothing to do about what doesn't go together between it and another one: a later task did that, or will. */
const isSettled = (db: Db, chat: string, other: string) => joins(db, chat, other) !== undefined || bothIn(db, chat, other) !== undefined
type Apart = NonNullable<Extract<Card, { kind: "then" }>["apart"]>
/** Those of a group that ended with changes which don't go together, for the bot that began them, and those of earlier groups that one of this group brought together. `by`: who has done that since. */
export const apartIn = (db: Db, group: string): Apart => {
  const some = new Map<string, Apart[number]>()
  for (const r of db.prepare(`SELECT x.chat, x.other, x.files, a.together IS ?1 AND b.together IS ?1 AS own FROM crossings x JOIN tasks a ON a.chat = x.chat JOIN tasks b ON b.chat = x.other WHERE x.file = '' AND a.state IN ('done', 'partly') AND b.state IN ('done', 'partly')
    AND ((a.together = ?1 AND b.together = ?1) OR EXISTS (SELECT 1 FROM taken_changes y JOIN taken_changes z ON z.chat = y.chat JOIN tasks t ON t.chat = y.chat WHERE y.other = x.chat AND z.other = x.other AND t.together = ?1)) ORDER BY a.nr, b.nr`).all({ 1: group })) {
    const files = JSON.parse(r.files as string) as string[], tasks = [r.chat as string, r.other as string] as [string, string]
    // One that brought it into the branch says more than one of this group that has both too.
    const any = bothIn(db, ...tasks), here = r.own ? undefined : bothIn(db, ...tasks, group), by = r.own || (here && any?.came) ? any : here
    if (files.length && (by || r.own)) some.set([...tasks].sort().join(), { tasks, files, ...(by ? { by } : {}) })
  }
  return [...some.values()]
}
