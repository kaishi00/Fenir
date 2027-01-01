// What each request to a model took, as far as anybody knows. The provider's own
// count is final. Without one there is an estimate, or it isn't known at all, and
// the three are never added up. Some providers can be asked for a count later.
import { EngineError } from "@fenir/engine"
import type { Asked, Count, Part, Spent, Tokens } from "@fenir/protocol"
import { nextN, type Chats } from "./chats.ts"
import type { Models } from "./models.ts"
import { NotFound, transaction, type Access, type Db, type Server } from "./storage.ts"

/** Ours: one token for 4 bytes. */
export const estimate = (...texts: string[]) => Math.ceil(texts.reduce((n, t) => n + Buffer.byteLength(t), 0) / 4)

/** For a little of what the model says and calls itself. */
export const aside = 600
/** What one answer can take in with its tools: this part of its model's room, which the rest of the chat needs too. And the room of a model that nobody knows it of. */
export const partOfAnswer = 2 / 3, roomUnknown = 100_000
/** What an answer took in with its tools, about, in tokens. The text of a skill isn't saved with the step that opened it, only how long it is. */
export const takenIn = (db: Db, message: string): number => Number(db.prepare("SELECT total(octet_length(text) + coalesce(octet_length(input), 0) + coalesce(octet_length(result), 0) + 4 * coalesce(skill ->> 'size', 0)) AS bytes FROM parts WHERE message = ?").get(message)!.bytes) / 4

/** When a provider is asked for a count, from the end of the request on. */
const minute = 60_000, lookAfter = [minute, 10 * minute, 60 * minute, 24 * 60 * minute]
const page = 100

type Request = { estimate: number; input: number | null; output: number | null; cached: number | null; provider_id: string | null }
export type How = { state: "done" | "stopped" | "failed" | "interrupted" | "lost"; ended: number; tokens?: Tokens & { thought?: number } | null; refused?: boolean }

/** Closes a request's row, and says what it took. `text`: what came of it. */
export function settle(db: Db, id: string, text: string, { state, ended, tokens, refused }: How): Count | undefined {
  const r = db.prepare("SELECT estimate, input, output, cached, provider_id FROM requests WHERE id = ?").get(id) as Request
  const arrived = text !== "" || r.provider_id !== null || r.input !== null || r.output !== null || state === "done"
  const count: Count | undefined = tokens ? { kind: "final", tokens: { input: tokens.input, output: tokens.output, cached: tokens.cached } }
    : refused ? undefined
    // At least one, because a count that never came isn't zero.
    : arrived ? { kind: "estimated", tokens: { input: r.input ?? Math.max(1, r.estimate), output: Math.max(r.output ?? 1, estimate(text)), cached: r.cached } }
    : { kind: "unknown", input: r.estimate }
  const said = count && count.kind !== "unknown" ? count.tokens : r
  const later = count && count.kind !== "final" && r.provider_id !== null ? ended + lookAfter[0]! : null
  db.prepare("UPDATE requests SET state = ?, counted = ?, input = ?, output = ?, cached = ?, thought = ?, ended = ?, look_at = ? WHERE id = ?")
    .run(state, count?.kind ?? "none", said.input, said.output, said.cached, tokens?.thought ?? null, ended, later, id)
  return count
}

/** What a chat's requests took, for a limit. What a provider had kept counts a tenth, which is about what it costs. What nobody knows counts as we estimated it. `until`: only what began by then. */
export const usedIn = (db: Db, chat: string, until: number | null = null): number => Math.round(Number(db.prepare("SELECT total(CASE counted WHEN 'none' THEN 0 WHEN 'unknown' THEN estimate ELSE input + output - 0.9 * min(input, coalesce(cached, 0)) END) AS n FROM requests WHERE chat = ?1 AND started <= coalesce(?2, started)").get({ 1: chat, 2: until })!.n))

/** What a task used, with its helpers, also those that were deleted. */
export const usedByTask = (db: Db, chat: string): number => usedIn(db, chat) + db.prepare("SELECT id FROM chats WHERE parent = ?").all(chat).reduce((n, h) => n + usedIn(db, h.id as string), 0) + Number(db.prepare("SELECT gone FROM tasks WHERE chat = ?").get(chat)?.gone ?? 0)

/** The same of all tasks of a group that there are, in one look. */
export const usedByGroup = (db: Db, group: string): number => Number(db.prepare("SELECT total(n) AS n FROM (SELECT round(total(CASE counted WHEN 'none' THEN 0 WHEN 'unknown' THEN estimate ELSE input + output - 0.9 * min(input, coalesce(cached, 0)) END)) AS n FROM requests WHERE chat IN (SELECT chat FROM tasks WHERE together = ?) GROUP BY chat)").get(group)!.n)

/** What all of an answer's requests took. The least certain of them says how sure the sum is, and one that nobody knows doesn't make it smaller. What was cached is known only if all of them said so. */
export function sumOf(db: Db, message: string): Count | undefined {
  const all = db.prepare("SELECT counted, estimate, input, output, cached FROM requests WHERE message = ? AND ended IS NOT NULL AND counted <> 'none'").all(message) as Pick<Row, "counted" | "estimate" | "input" | "output" | "cached">[]
  const has = (kind: Count["kind"]) => all.some((r) => r.counted === kind), sum = (n: (r: typeof all[number]) => number) => all.reduce((x, r) => x + n(r), 0)
  if (!all.length) return undefined
  if (has("unknown")) return { kind: "unknown", input: sum((r) => (r.counted === "unknown" ? r.estimate : r.input!)) }
  return { kind: has("estimated") ? "estimated" : "final", tokens: { input: sum((r) => r.input!), output: sum((r) => r.output!), cached: all.every((r) => r.cached !== null) ? sum((r) => r.cached!) : null } }
}

type Row = { id: string; message: string | null; account: string; model: string; purpose: string; counted: Count["kind"] | "none"; estimate: number; input: number | null; output: number | null; cached: number | null; started: number; ended: number | null }
const countOf = (r: Row): Count | null => (r.counted === "none" || r.ended === null ? null
  : r.counted === "unknown" ? { kind: "unknown", input: r.estimate }
  : { kind: r.counted, tokens: { input: r.input!, output: r.output!, cached: r.cached } })

/** The requests of one chat, the last one first, a page of them. */
export function requestsOf(db: Db, chat: string, before?: string): { requests: Asked[]; next: string | null } {
  const from = before === undefined ? undefined : db.prepare("SELECT started, rowid AS row FROM requests WHERE id = ? AND chat = ?").get(before, chat)
  if (before !== undefined && !from) throw new NotFound()
  const rows = db.prepare("SELECT * FROM requests WHERE chat = ?1 AND (?2 IS NULL OR (started, rowid) < (?2, ?3)) ORDER BY started DESC, rowid DESC LIMIT ?4")
    .all({ 1: chat, 2: from?.started ?? null, 3: from?.row ?? null, 4: page + 1 }) as Row[]
  const requests = rows.slice(0, page).map((r): Asked => ({ id: r.id, message: r.message, model: { account: r.account, model: r.model }, purpose: r.purpose, count: countOf(r), started: r.started, ended: r.ended }))
  return { requests, next: rows.length > page ? requests.at(-1)!.id : null }
}

/** What it was for. A task answers in a chat of its own. */
const whyOf = "CASE WHEN task AND purpose = 'chat' THEN 'task' ELSE purpose END"
/** How much time is added up in one go. Three years of someone who asks 180 times a day take about two seconds, and nobody may wait for that. */
const atOnce = 7 * 24 * 60 * minute
/** What a person's requests took by day or month, account and purpose, the last one first. `zone`: whose days, such as Europe/Berlin. Everything else goes on meanwhile. `gone`: nobody waits for it any more. */
export async function spent(db: Db, since: number, zone: string, by: "day" | "month" = "day", gone?: AbortSignal): Promise<Spent[]> {
  // Every time zone is off by whole quarters of an hour, so the database does nearly all of the adding up. The number stands in the query, because one that is given to it counts as a fraction, and so would each quarter.
  const quarter = 15 * minute, format = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" })
  const sums = db.prepare(`
    SELECT started / ${quarter} AS quarter, account, ${whyOf} AS why, counted, count(*) AS requests, sum(estimate) AS estimate, sum(input) AS input, sum(output) AS output, sum(cached) AS cached,
      total(iif(cached IS NULL, 0, input)) AS told, total(thought) AS thought, total(iif(parts IS NULL, 0, input)) AS split
    FROM requests WHERE started >= ? AND started < ? AND ended IS NOT NULL AND counted <> 'none' GROUP BY 1, 2, 3, 4 ORDER BY 1 DESC, 2, 3`)
  const days = new Map<number, string>(), all = new Map<string, Spent>(), none = (): Tokens => ({ input: 0, output: 0, cached: null })
  const at = (r: { quarter: number; account: string; why: string }): Spent => {
    if (!days.has(r.quarter)) days.set(r.quarter, format.format(r.quarter * quarter).slice(0, by === "month" ? 7 : 10))
    const day = days.get(r.quarter)!, key = JSON.stringify([day, r.account, r.why])
    if (!all.has(key)) all.set(key, { day, account: r.account, purpose: r.why, totals: { final: none(), estimated: none(), unknown: { requests: 0, input: 0 } }, made: { parts: {}, split: 0, told: 0, thought: 0 } })
    return all.get(key)!
  }
  // Each part has the share of the provider's count that it has of our estimate. Read here, since the database takes 20 times as long to look into JSON.
  const split = db.prepare(`SELECT started / ${quarter} AS quarter, account, ${whyOf} AS why, input, parts FROM requests WHERE started >= ? AND started < ? AND ended IS NOT NULL AND counted = 'final' AND parts IS NOT NULL`)
  const { first, last } = db.prepare("SELECT (SELECT min(started) FROM requests WHERE started >= ?) AS first, (SELECT max(started) FROM requests) AS last").get(since) as { first: number | null; last: number | null }
  for (let to = (last ?? 0) + 1; first !== null && to > first; to -= atOnce) {
    if (to <= last!) await new Promise((r) => setImmediate(r))
    gone?.throwIfAborted()
    const from = Math.max(first, to - atOnce)
    for (const r of sums.iterate(from, to) as Iterable<{ quarter: number; account: string; why: string; counted: Count["kind"]; requests: number; estimate: number; input: number; output: number; cached: number | null; told: number; thought: number; split: number }>) {
      const { totals, made } = at(r)
      if (r.counted === "unknown") { totals.unknown.requests += r.requests; totals.unknown.input += r.estimate; continue }
      const t = totals[r.counted]
      t.input += r.input
      t.output += r.output
      if (r.cached !== null) t.cached = (t.cached ?? 0) + r.cached
      if (r.counted === "final") { made.told += r.told; made.thought += r.thought; made.split += r.split }
    }
    for (const r of split.iterate(from, to) as Iterable<{ quarter: number; account: string; why: string; input: number; parts: string }>) {
      const of = JSON.parse(r.parts) as Record<Part, number>, { parts } = at(r).made
      let all = 0
      for (const part in of) all += of[part as Part]
      for (const part in of) parts[part as Part] = (parts[part as Part] ?? 0) + of[part as Part] * r.input / (all || 1)
    }
  }
  for (const { made: { parts } } of all.values()) for (const p of Object.keys(parts) as Part[]) parts[p] = Math.round(parts[p]!)
  return [...all.values()]
}

/** Asks providers for counts that never came, each with its own person's account. It never sends a request again. `counted`: what to do once one came. */
export function openLookUps(server: Server, chats: Chats, models: Models, o: { now?: () => number; lookUpEveryMs?: number; counted?: (a: Access) => void } = {}) {
  const { now = Date.now, lookUpEveryMs = 30_000 } = o
  const stop = new AbortController()
  let timer: NodeJS.Timeout | undefined
  const everyone = (): Access[] => server.db.prepare("SELECT id, space FROM people").all().map((p) => server.access(p.id as string, p.space as string))

  async function look(a: Access, r: { id: string; message: string | null; account: string; provider_id: string; looks: number; ended: number }): Promise<void> {
    const db = chats.open(a)
    let tokens: Tokens | undefined, able = true
    try {
      const ask = models.looksUp(a, r.account)
      if (ask) tokens = await ask(r.provider_id, stop.signal)
      else able = false
    } catch (e) {
      if (!stop.signal.aborted && !(e instanceof EngineError)) console.error(`A look-up failed: ${(e as Error).name}`)
    }
    if (stop.signal.aborted) return // the next start does it
    if (!tokens) {
      const next = able ? lookAfter[r.looks + 1] : undefined
      db.prepare("UPDATE requests SET looks = looks + 1, look_at = ? WHERE id = ?").run(next === undefined ? null : Math.max(r.ended + next, now() + minute), r.id)
      return
    }
    models.counted(r.id, { kind: "final", tokens }) // first, so that a stop in between leaves it to be asked again
    const found = tokens, changed = transaction(db, () => {
      db.prepare("UPDATE requests SET counted = 'final', input = ?, output = ?, cached = ?, looks = looks + 1, look_at = NULL WHERE id = ?").run(found.input, found.output, found.cached, r.id)
      // An answer that goes on adds them up when it ends.
      return r.message === null ? 0 : db.prepare("UPDATE messages SET count = ?, n = ? WHERE id = ? AND state <> 'writing'").run(JSON.stringify(sumOf(db, r.message)), nextN(db), r.message).changes
    })
    if (changed) chats.saved(a.space)
    o.counted?.(a)
  }

  async function lookAll(): Promise<void> {
    const failed = (e: unknown) => { if (!stop.signal.aborted) console.error(`Look-ups stopped: ${(e as Error).name} ${(e as NodeJS.ErrnoException).code ?? ""}`) }
    try {
      await Promise.all(everyone().map(async (a) => { // a slow provider, or trouble in one person's space, doesn't hold up the others
        const due = chats.open(a).prepare("SELECT id, message, account, provider_id, looks, ended FROM requests WHERE look_at <= ? ORDER BY look_at LIMIT 20").all(now()) as Parameters<typeof look>[1][]
        await Promise.all(due.map((r) => look(a, r)))
      }).map((one) => one.catch(failed)))
    } catch (e) { failed(e) }
  }
  /** Every half minute is close enough for what is asked after a minute, ten, and so on. */
  function wait(): void {
    timer = setTimeout(() => void lookAll().then(() => { if (!stop.signal.aborted) wait() }), lookUpEveryMs)
    timer.unref()
  }
  wait()

  return { close(): void { clearTimeout(timer); stop.abort() } }
}
