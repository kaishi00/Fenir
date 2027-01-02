// How something stands at GitHub, read from GitHub itself without a model. Events tell of one check at a time, late, twice or never,
// so what counts for a commit is what GitHub says of all its checks. With the same questions Fenir can do without events altogether.
// The owner's questions go through GitHub's own program on Fenir's computer, where they signed in. Everyone else's, and the owner's if
// they didn't, go without a sign-in, so nobody sees anything with the rights of another person.
import { setTimeout } from "node:timers/promises"
import { Refused } from "../commands.ts"
import type { Access } from "../storage.ts"
import type { Look, Standing } from "./store.ts"

/** What GitHub answered. Names of headers are in lower case. */
export type Said = { status: number; headers: Record<string, string>; body: unknown }
/** Asks with what its person is signed in with. Undefined if they aren't. */
export type Signed = (a: Access, path: string, same: string | undefined, signal: AbortSignal) => Promise<Said | undefined>

/** There is no such thing, or this person can't see it, so waiting for it makes no sense. */
export class NotThere extends Refused {}
/** GitHub wants to be left alone until then. */
export class Later extends Error { at: number; constructor(at: number) { super("GitHub answers again later"); this.at = at } }

const hour = 3600_000, atOnce = 100
/** For so long nothing may have changed before checks count as finished. A push starts several workflows, and the first can be over before the next one is there. */
const settled = 20_000
type Json = Record<string, any>
const passed = ["success", "neutral", "skipped"]

export function openStanding(o: { signed: Signed; isOwner(a: Access): boolean; at?: string | undefined; now?: (() => number) | undefined; /** After how long without an answer to the one who is signed in Fenir also asks as nobody. */ besideMs?: number }): Look {
  const at = o.at ?? "https://api.github.com", now = o.now ?? Date.now, besideMs = o.besideMs ?? 15_000
  /** What it answered last, by person and path. If nothing changed GitHub says only that, which costs a signed-in person nothing of what they may ask for. */
  const known = new Map<string, { tag: string; body: unknown; used: number }>()

  async function plain(path: string, same: string | undefined, signal: AbortSignal): Promise<Said> {
    const r = await fetch(`${at}/${path}`, { signal, headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "Fenir", ...(same ? { "if-none-match": same } : {}) } }), text = await r.text()
    return { status: r.status, headers: Object.fromEntries(r.headers), body: text && r.headers.get("content-type")?.includes("json") ? JSON.parse(text) : null }
  }

  /** Everything that one look asks. `spare`: how long to wait until the next one, so that what GitHub allows lasts. `clock`: what time it is there, and `began`: what it was at the first answer. */
  function open(a: Access, signal: AbortSignal) {
    let down: { why: unknown } | undefined, slow = false, asked = 0, spare = 0, clock = now(), began: number | undefined
    async function get(path: string): Promise<Json> {
      const key = `${a.space} ${path}`, had = known.get(key)
      // While the part of Fenir that has the owner's sign-in isn't there, what is public can be read all the same.
      // While it takes long, that is tried beside it, and the one who is signed in is still waited for where it isn't public. It only reads, so asking twice does no harm.
      const own = down ? Promise.resolve(undefined) : o.signed(a, path, had?.tag, signal).catch((why: unknown) => { if (signal.aborted) throw why; down = { why }; return undefined })
      own.catch(() => {}) // heard of below, if it still matters by then
      if (!slow && !down) { const beside = new AbortController(); slow = await Promise.race([own.then(() => false), setTimeout(besideMs, true, { signal: beside.signal })]).finally(() => beside.abort()) }
      const open = slow ? await plain(path, had?.tag, signal).catch(() => undefined) : undefined, seen = open && (open.status === 200 || open.status === 304) ? open : undefined
      const mine = seen ? undefined : await own, said = seen ?? mine ?? await plain(path, had?.tag, signal), h = said.headers, left = Number(h["x-ratelimit-remaining"] ?? NaN), again = Number(h["x-ratelimit-reset"] ?? NaN) * 1000
      asked++
      clock = Date.parse(h.date ?? "") || now()
      began ??= clock
      if (left >= 0 && again > clock) spare = (again - clock) / Math.max(1, left / asked)
      if ((said.status === 403 || said.status === 429) && (left === 0 || h["retry-after"])) throw new Later(now() + Math.max(60_000, h["retry-after"] ? Number(h["retry-after"]) * 1000 || 0 : again - clock))
      if (said.status === 304 && had) { had.used = now(); return had.body as Json }
      if (down && said.status === 404) throw down.why
      if (said.status === 404 || said.status === 422) throw new NotThere(mine ? "GitHub knows nothing of that, or the account that is signed in on Fenir's computer can't see it."
        : o.isOwner(a) ? "GitHub knows nothing of that, or it isn't public. Fenir isn't signed in to GitHub: the command gh auth login on its computer does that." : "GitHub knows nothing of that, or it isn't public. Fenir can ask about public repositories only here.")
      if (said.status !== 200 || said.body === null || typeof said.body !== "object") throw new Error(`GitHub answered with ${said.status}`)
      if (h.etag) known.set(key, { tag: h.etag, body: said.body, used: now() })
      return said.body as Json
    }
    /** All pages of a list. `name`: where it is in the answer, if that isn't the list itself. */
    async function all(path: string, name?: string): Promise<Json[]> {
      const found: Json[] = []
      for (let page = 1; ; page++) {
        const x = await get(`${path}${path.includes("?") ? "&" : "?"}per_page=${atOnce}${page > 1 ? `&page=${page}` : ""}`), part = (name ? x[name] : x) as Json[]
        found.push(...part)
        if (part.length < atOnce) return found
      }
    }
    return { get, all, spare: () => spare, clock: () => clock, began: () => began ?? clock }
  }
  type Asking = ReturnType<typeof open>
  /** When something changed just now, more can still come that belongs to it. */
  const calm = (clock: number, last: number, ms: number): { next: number } | undefined => { const left = last + ms - clock; return left > 0 ? { next: Math.min(left, ms) } : undefined }
  const time = (x: unknown): number => Date.parse(String(x ?? "")) || 0

  async function checks(g: Asking, about: string): Promise<Standing> {
    const [repo, sha] = about.split("@") as [string, string], base = `repos/${repo}/commits/${sha}`
    // First what belongs together, so that what is over there is over in what is read after it. A workflow is at work also while none of its jobs is.
    const suites = await g.all(`${base}/check-suites`, "check_suites"), runs = await g.all(`${base}/check-runs?filter=latest`, "check_runs"), old = await g.all(`${base}/status`, "statuses")
    // Every app that could check something has a suite. Of most nothing ever comes, and only GitHub's own one begins without a check in it.
    const atWork = suites.filter((s) => s.status !== "completed" && (s.latest_check_runs_count > 0 || s.app?.slug === "github-actions"))
    const one = [...runs.map((r) => ({ name: r.name as string, over: r.status === "completed", how: r.conclusion as string | null, says: r.output?.title as string | null, where: r.html_url as string | null, at: time(r.completed_at) })),
      ...old.map((s) => ({ name: s.context as string, over: s.state !== "pending", how: s.state as string, says: s.description as string | null, where: s.target_url as string | null, at: time(s.updated_at) })),
      // One that was canceled, or couldn't start, before any of its jobs.
      ...suites.filter((s) => s.status === "completed" && !(s.latest_check_runs_count > 0) && s.conclusion && !passed.includes(s.conclusion)).map((s) => ({ name: (s.app?.name ?? "A workflow") as string, over: true, how: s.conclusion as string | null, says: "none of its jobs ran" as string | null, where: null, at: time(s.updated_at) }))]
    const ended = one.filter((c) => c.over), bad = ended.filter((c) => !passed.includes(c.how ?? "")), skipped = ended.filter((c) => c.how === "skipped").length
    if (!one.length && !atWork.length) return { over: false, text: "GitHub has no checks for this commit so far." }
    if (atWork.length || ended.length < one.length) return { over: false, text: `${ended.length} of ${one.length} checks have finished so far${bad.length ? `, and ${bad.length} of them didn't pass` : ""}. More can still begin.` }
    const wait = calm(g.clock(), Math.max(...one.map((c) => c.at), ...suites.filter((s) => s.status === "completed").map((s) => time(s.updated_at))), settled)
    if (wait) return { over: false, text: `All ${one.length} checks that there are have finished just now. More can still begin.`, ...wait }
    const good = ended.length - bad.length - skipped
    return { over: true, text: [`All checks of ${about} have finished: ${good} passed, ${bad.length} didn't${skipped ? `, ${skipped} ${skipped === 1 ? "was" : "were"} skipped` : ""}.`, ...bad.map((c) => `- ${c.name}: ${[c.how, c.says].filter(Boolean).join(", ")}${c.where ? ` ${c.where}` : ""}`)].join("\n") }
  }

  /** `newer`: what is as old as that, or older, was told before or came before anybody waited. `told`: what was told although it is newer, since GitHub sent it. */
  async function pull(g: Asking, kind: string, about: string, newer: number, told: string[], till: number): Promise<Standing> {
    const [repo, n] = about.split("#") as [string, string], base = `repos/${repo}`
    if (kind === "closed") {
      const p = await g.get(`${base}/pulls/${n}`)
      if (p.state === "closed" && (time(p.closed_at) <= till || told.includes(`closed ${p.closed_at}`))) return { over: false, text: "It is closed, as you were told. Only its next closing counts." }
      return p.state === "closed" ? { over: true, text: p.merged ? `${p.merged_by?.login ?? "Someone"} merged it.` : "It was closed without merging.", newest: time(p.closed_at) } : { over: false, text: "It is still open." }
    }
    const since = new Date(newer).toISOString().replace(/\.\d+/, "")
    const found = kind === "review" ? (await g.all(`${base}/pulls/${n}/reviews`)).filter((r) => r.state !== "PENDING").map((r) => ({ same: `review ${r.id}`, at: time(r.submitted_at), text: `${r.user?.login ?? "Someone"} reviewed it: ${String(r.state).toLowerCase()}\n\n${r.body ?? ""}`.trim() }))
      : [...(await g.all(`${base}/issues/${n}/comments?since=${since}`)).map((c) => ({ same: `comment ${c.id}`, at: time(c.created_at), text: `${c.user?.login ?? "Someone"} wrote:\n\n${c.body ?? ""}` })),
        ...(await g.all(`${base}/pulls/${n}/comments?since=${since}`)).map((c) => ({ same: `line ${c.id}`, at: time(c.created_at), text: `${c.user?.login ?? "Someone"} wrote about ${c.path}${typeof c.line === "number" ? `, line ${c.line}` : ""}:\n\n${c.body ?? ""}` }))]
    const fresh = found.filter((x) => x.at > newer && !told.includes(x.same)).sort((x, y) => x.at - y.at), newest = Math.max(...found.map((x) => x.at))
    if (!fresh.length) return { over: false, text: "Nothing new so far." }
    // GitHub's times are whole seconds, so until this one is over another could come that looks as old. And what came after the first answer can be missing in it.
    const wait = calm(g.began(), newest, 2000)
    return wait ? { over: false, text: "Something is just coming.", ...wait } : { over: true, text: fresh.map((x) => x.text).join("\n\n---\n\n"), newest }
  }

  return {
    can: () => true,
    async now(a, w, signal) {
      for (const [k, v] of known) if (v.used < now() - hour) known.delete(k)
      const g = open(a, signal), s = w.kind === "checks" ? await checks(g, w.about) : await pull(g, w.kind, w.about, w.newer, w.told, w.till)
      return { ...s, spare: g.spare() }
    },
  }
}
