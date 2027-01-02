// The accounts that the owner lets others use, how much each person may use, and
// how much they did. It counts tokens and holds nothing of what anyone said.
import type { Count, Limit, Share, Totals, Use } from "@fenir/protocol"
import { Later, Refused } from "./commands.ts"
import { transaction, type Access, type Server } from "./storage.ts"

export interface Shares {
  /** What the owner set for an account of theirs. Null: it isn't shared. */
  of(a: Access, account: string): Share | null
  /** `limits`: all there are from now on. Left out, they stay, and so do `fast` and `kept`. Off works at once, and ends what others are writing with it. Without `on`, it has to be shared already, so that a limit never shares it again. */
  set(a: Access, account: string, on: boolean | undefined, o?: { limits?: Limit[]; fast?: boolean; kept?: number }): void
  /** The account is gone. */
  forget(a: Access, account: string): void
  /** What someone else shares with the person of `a`, with the access it is used by. */
  others(a: Access): Shared[]
  /** Saves that a request is about to be sent. Throws if the person has reached their limit. The one that crosses it still goes. `beside`: which work it is for that nobody asked for, so it leaves alone what the owner keeps of a limit. `signal` ends when it isn't shared any more. */
  begin(s: Shared, person: string, request: string, estimate: number, beside?: string): { signal: AbortSignal; done: () => void }
  /** What a request came to, now or when it was looked up later. Without a count it cost nothing. */
  counted(request: string, count: Count | undefined): void
  /** `since`: or the last 30 days. `zone`: whose days, such as Europe/Berlin. */
  uses(a: Access, account: string, since: number | undefined, zone: string): Use[]
}
export type Shared = { account: string; owner: Access; from: string; fast: boolean }
type Row = { person: string; name: string; started: number; counted: string; estimate: number; input: number | null; output: number | null; cached: number | null }

const day = 86_400_000
/** What counts towards a limit. */
const spent = "CASE counted WHEN 'none' THEN 0 WHEN 'unknown' THEN estimate ELSE input + output END"

function wait(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000)), [n, unit] = minutes < 90 ? [minutes, "minute"] : minutes < 36 * 60 ? [Math.round(minutes / 60), "hour"] : [Math.round(minutes / 1440), "day"]
  return `${n} ${unit}${n === 1 ? "" : "s"}`
}

export function openShares(server: Server, now: () => number = Date.now): Shares {
  const { db } = server
  /** What others are being answered with now, by account. */
  const running = new Map<string, Set<AbortController>>()
  const key = (space: string, account: string) => `${space}/${account}`
  function end(a: Access, account: string): void {
    for (const stop of running.get(key(a.space, account)) ?? []) stop.abort()
  }

  return {
    of(a, account) {
      const row = db.prepare("SELECT shared, fast, kept FROM shares WHERE space = ? AND account = ?").get(a.space, account)
      if (!row?.shared) return null
      const stuck = db.prepare("SELECT l.person, max(s.needs) AS needs FROM stuck s JOIN limits l USING (space, account, person) WHERE space = ? AND account = ? AND s.needs * 100 > (100 - ?) * l.tokens AND s.at > ? GROUP BY l.person ORDER BY l.rowid").all(a.space, account, row.kept!, now() - 2 * day) as { person: string; needs: number }[]
      return { ...(row.kept && stuck.length ? { stuck } : {}), fast: !!row.fast, kept: row.kept as number, limits: db.prepare("SELECT person, tokens, days FROM limits WHERE space = ? AND account = ? ORDER BY rowid").all(a.space, account) as Limit[] }
    },
    set(a, account, on, { limits, fast, kept } = {}) {
      if (on === false && (limits || fast !== undefined || kept !== undefined)) throw new Refused("How others use it can only be set while it is shared.")
      if (db.prepare("SELECT role FROM people WHERE id = ?").get(a.person)?.role !== "owner") throw new Refused("Only the owner can share a model.")
      if (on === undefined && !this.of(a, account)) throw new Refused("It isn't shared any more.")
      // Never all of it: then no long chat could be shortened any more, however long it waits.
      if (kept !== undefined && (!Number.isInteger(kept) || kept < 0 || kept > 99)) throw new Refused("What is kept of a limit is 0 to 99 percent.")
      if (limits) {
        const known = db.prepare("SELECT 1 FROM people WHERE id = ? AND id <> ?")
        if (new Set(limits.map((l) => l.person)).size !== limits.length || limits.some((l) => !known.get(l.person, a.person))) throw new Refused("A limit is for one other person in the house.")
        if (limits.some((l) => l.tokens < 1 || l.days < 1 || l.days > 366)) throw new Refused("A limit is a number of tokens in 1 to 366 days.")
      }
      transaction(db, () => {
        if (on !== undefined) db.prepare("INSERT INTO shares (space, account, person, shared) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET shared = excluded.shared").run(a.space, account, a.person, Number(on))
        if (fast !== undefined) db.prepare("UPDATE shares SET fast = ? WHERE space = ? AND account = ?").run(Number(fast), a.space, account)
        if (kept !== undefined) db.prepare("UPDATE shares SET kept = ? WHERE space = ? AND account = ?").run(kept, a.space, account)
        if (!limits) return
        db.prepare("DELETE FROM limits WHERE space = ? AND account = ?").run(a.space, account)
        for (const l of limits) db.prepare("INSERT INTO limits (space, account, person, tokens, days) VALUES (?, ?, ?, ?, ?)").run(a.space, account, l.person, l.tokens, l.days)
      })
      if (on === false) end(a, account)
    },
    forget(a, account) {
      transaction(db, () => { for (const table of ["shares", "limits", "uses", "stuck"]) db.prepare(`DELETE FROM ${table} WHERE space = ? AND account = ?`).run(a.space, account) })
      end(a, account)
    },
    others(a) {
      const rows = db.prepare("SELECT s.account, s.space, s.person, s.fast, p.name FROM shares s JOIN people p ON p.id = s.person WHERE s.shared = 1 AND s.person <> ? AND p.role = 'owner' ORDER BY s.rowid").all(a.person)
      return rows.map((r) => ({ account: r.account as string, owner: server.access(r.person as string, r.space as string), from: r.name as string, fast: !!r.fast }))
    },
    begin({ owner, account, from }, person, request, estimate, beside) {
      const at = now()
      const no = transaction(db, () => {
        const limit = db.prepare("SELECT tokens, days FROM limits WHERE space = ? AND account = ? AND person = ?").get(owner.space, account, person) as Omit<Limit, "person"> | undefined
        if (limit) {
          const window = limit.days * day
          const uses = db.prepare(`SELECT started, ${spent} AS tokens FROM uses WHERE space = ? AND account = ? AND person = ? AND started > ? ORDER BY started`).all(owner.space, account, person, at - window) as { started: number; tokens: number }[]
          let left = uses.reduce((n, u) => n + u.tokens, 0)
          const kept = beside ? db.prepare("SELECT kept FROM shares WHERE space = ? AND account = ?").get(owner.space, account)!.kept as number : 0
          const most = (100 - kept) * limit.tokens
          // It is tried again later. One that no waiting helps is shown to the owner, who can change that.
          if (beside && kept && estimate * 100 > most) db.prepare("INSERT INTO stuck (space, account, person, work, needs, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET needs = excluded.needs, at = excluded.at").run(owner.space, account, person, beside, estimate, at)
          if (kept && (left + estimate) * 100 > most) return new Refused("Part of the limit on this model is kept for chats and tasks, and this would have used some of it.")
          if (left >= limit.tokens) {
            // It opens once enough of them are too long ago to count.
            const last = uses.find((u) => (left -= u.tokens) < limit.tokens)!
            throw new Later(`You have reached the limit that ${from} set for you on this model. It opens again in about ${wait(last.started + window - at)}.`, last.started + window)
          }
        }
        if (beside) db.prepare("DELETE FROM stuck WHERE space = ? AND account = ? AND person = ? AND (work = ? OR at < ?)").run(owner.space, account, person, beside, at - 2 * day)
        db.prepare("INSERT INTO uses (request, space, account, person, started, counted, estimate) VALUES (?, ?, ?, ?, ?, 'unknown', ?)").run(request, owner.space, account, person, at, Math.max(1, estimate))
        return undefined
      })
      if (no) throw no
      const stop = new AbortController(), where = key(owner.space, account), all = running.get(where) ?? new Set()
      running.set(where, all.add(stop))
      return { signal: stop.signal, done() { all.delete(stop); if (!all.size && running.get(where) === all) running.delete(where) } }
    },
    counted(request, count) {
      const t = count && count.kind !== "unknown" ? count.tokens : undefined
      db.prepare("UPDATE uses SET counted = ?, input = ?, output = ?, cached = ? WHERE request = ?").run(count?.kind ?? "none", t?.input ?? null, t?.output ?? null, t?.cached ?? null, request)
    },
    uses(a, account, since, zone) {
      const date = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: zone })
      const rows = db.prepare("SELECT u.person, p.name, u.started, u.counted, u.estimate, u.input, u.output, u.cached FROM uses u JOIN people p ON p.id = u.person WHERE u.space = ? AND u.account = ? AND u.started >= ? AND u.counted <> 'none' ORDER BY u.started, u.rowid").all(a.space, account, since ?? now() - 30 * day) as Row[]
      const all = new Map<string, Use>()
      for (const r of rows) {
        const on = date.format(r.started), at = `${on} ${r.person}`
        const use = all.get(at) ?? { person: r.person, name: r.name, day: on, totals: { final: { input: 0, output: 0, cached: null }, estimated: { input: 0, output: 0, cached: null }, unknown: { requests: 0, input: 0 } } satisfies Totals }
        all.set(at, use)
        if (r.counted === "unknown") { use.totals.unknown.requests++; use.totals.unknown.input += r.estimate; continue }
        const t = use.totals[r.counted as "final" | "estimated"]
        t.input += r.input!
        t.output += r.output!
        if (r.cached !== null) t.cached = (t.cached ?? 0) + r.cached
      }
      return [...all.values()]
    },
  }
}
