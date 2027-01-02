// Repositories that bots work on, and what a task changed in one.
import { id, integer, list, object, oneOf, text } from "./parse.ts"

/** `folder`: on Fenir's own computer, or `address`. `base`: the branch that work begins from and goes back to. `remote`: where it is from, if anywhere. `setup`: the command that makes a fresh copy ready. `sites`: those that commands in it may reach. `files`: those that aren't in Git and are copied too. `keeps`: for how many days a copy stays that nobody uses, null for as long as its task. */
export type Repository = { id: string; name: string; folder: string | null; address: string | null; base: string; remote: string | null; setup: string; sites: string[]; files: string[]; keeps: number | null; created: number }
const hows = ["added", "changed", "deleted", "renamed"] as const, ends = ["brought", "merged"] as const, handings = ["bring", "push", "pull", "merge"] as const
/** `was`: its path before. No numbers: it isn't text. */
export type ChangedFile = { path: string; was?: string; how: (typeof hows)[number]; added: number | null; removed: number | null }
/** What there is to look at. `now`: names exactly this state. `more`: files that aren't listed. `loose`: some of it wasn't committed. `end`: how all of it came to where it belongs. `can`: what the person can do with it. `also`: the other tasks whose changes are in it and didn't come in yet, so they come along. Null: nobody can say that now. `apart`: what didn't go together when it began, so it began without that, and in which files. `title`: of the task whose changes those are, or null for the newest state of `base`. `elsewhere`: that state is what the folder's address has, and what didn't go together with it is the folder's own. */
export type Changes = { now: string | null; files: ChangedFile[]; more: number; commits: { id: string; words: string }[]; loose: boolean; url: string | null; end: (typeof ends)[number] | null; can: (typeof handings)[number][]; also: { chat: string; title: string }[] | null; apart: { title: string | null; files: string[]; elsewhere?: true }[] }
export type Handing = (typeof handings)[number]
export const parseHanding = (x: unknown): Handing => oneOf(x, "how", handings)
/** What came of it. `into`: the branch in the person's folder. `url`: of the pull request, or `by`: where they can open one. `why`: what is left to do. */
export type Handed = { into?: string; to?: string; branch?: string; url?: string | null; by?: string; why?: string }

const orNull = (x: unknown, what: string) => (x === null || x === undefined ? null : text(x, what))
export function parseRepository(x: unknown): Repository {
  const r = object(x, "repository"), texts = (v: unknown, what: string) => list(v, what, (y) => text(y, what))
  return { id: id(r.id), name: text(r.name, "name"), folder: orNull(r.folder, "folder"), address: orNull(r.address, "address"), base: text(r.base, "base"), remote: orNull(r.remote, "remote"), setup: text(r.setup, "setup"), sites: texts(r.sites, "sites"), files: texts(r.files, "files"), keeps: r.keeps === null ? null : integer(r.keeps, "keeps"), created: integer(r.created, "created") }
}
export const parseRepositories = (x: unknown): Repository[] => list(object(x, "answer").repositories, "repositories", parseRepository)
const parseFile = (x: unknown): ChangedFile => {
  const f = object(x, "file"), n = (v: unknown) => (v === null || v === undefined ? null : integer(v, "lines"))
  return { path: text(f.path, "path"), ...(f.was === undefined ? {} : { was: text(f.was, "was") }), how: oneOf(f.how, "how", hows), added: n(f.added), removed: n(f.removed) }
}
/** What a computer says of them, too. */
export function parseChanges(x: unknown): Changes {
  const c = object(x, "changes")
  return {
    now: orNull(c.now, "now"), files: list(c.files, "files", parseFile), more: integer(c.more, "more"), loose: c.loose === true,
    commits: list(c.commits, "commits", (y) => { const k = object(y, "commit"); return { id: text(k.id, "id"), words: text(k.words, "words") } }),
    url: orNull(c.url, "url"), end: ends.find((e) => e === c.end) ?? null, can: list(c.can ?? [], "can", (y) => text(y, "can")).filter((y): y is Handing => (handings as readonly string[]).includes(y)),
    also: c.also === null ? null : list(c.also ?? [], "also", (y) => { const o = object(y, "task"); return { chat: id(o.chat), title: text(o.title, "title") } }), // an older server doesn't say
    apart: list(c.apart ?? [], "apart", (y) => { const o = object(y, "apart"); return { title: orNull(o.title, "title"), files: list(o.files, "files", (z) => text(z, "file")), ...(o.elsewhere === true ? { elsewhere: true } : {}) } }),
  }
}
export function parseHanded(x: unknown): Handed {
  const h = object(x, "handed"), some = (k: "into" | "to" | "branch" | "by" | "why") => (h[k] === undefined ? {} : { [k]: text(h[k], k) })
  return { ...some("into"), ...some("to"), ...some("branch"), ...some("by"), ...some("why"), ...(h.url === undefined ? {} : { url: orNull(h.url, "url") }) }
}
/** Of one file, as Git shows it. `cut`: it goes on. */
export const parsePatch = (x: unknown): { patch: string; cut: boolean } => { const p = object(x, "patch"); return { patch: text(p.patch, "patch"), cut: p.cut === true } }
