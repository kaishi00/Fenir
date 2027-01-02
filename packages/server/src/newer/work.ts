// What is going on in the whole household, as numbers only: whose it is and what it is about never leaves here. It reads the
// files as they are, so it says the same while the server runs and right after it was stopped, and it changes nothing.
import fs from "node:fs"
import path from "node:path"
import { look } from "../storage.ts"

/** `next`: when something comes by itself, in ms. */
export type Work = { tasks: number; answers: number; commands: number; browsers: number; next: number | null }

/** A request that is older than this was left by a server that ended suddenly. */
const oldMs = 30 * 60_000

export function workIn(dir: string, now = Date.now()): Work {
  const house = look(path.join(dir, "server.db")), sum: Work = { tasks: 0, answers: 0, commands: 0, browsers: 0, next: null }
  try {
    // A paired computer goes on without the server, and may be off for weeks.
    const here = JSON.stringify(house.prepare("SELECT id FROM runners WHERE kind <> 'remote'").all().map((r) => r.id))
    for (const { id } of house.prepare("SELECT id FROM spaces").all()) {
      const file = path.join(dir, "spaces", id as string, "space.db")
      if (!fs.existsSync(file)) continue // nobody has used it yet
      const db = look(file)
      try {
        // An answer that waits to ask its model again, or for the person's yes to what can also be done later, goes on after a start, so nothing waits for it. Both can take days.
        const r = db.prepare(`SELECT
          (SELECT count(*) FROM tasks WHERE state IN ('queued', 'running')) AS tasks,
          (SELECT count(*) FROM messages m WHERE state = 'writing' AND until IS NULL
            AND NOT EXISTS (SELECT 1 FROM approvals x JOIN parts p ON p.message = x.message AND p.nr = x.part WHERE x.message = m.id AND x.answer IS NULL AND x.later IS NOT NULL AND p.result IS NULL) AND chat NOT IN (SELECT chat FROM tasks WHERE state IN ('queued', 'running')))
            + (SELECT count(*) FROM (SELECT * FROM requests ORDER BY rowid DESC LIMIT 200) q WHERE state = 'sent' AND started > ?1 AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.id = q.message AND m.state = 'writing')) AS answers,
          (SELECT count(*) FROM commands WHERE (state <> 'settled' OR whole = 'coming') AND runner IN (SELECT value FROM json_each(?2))) AS commands,
          (SELECT count(*) FROM chats WHERE waits = 1) AS browsers,
          (SELECT min(at) FROM (SELECT min(next) AS at FROM schedules UNION ALL SELECT min(again) FROM schedules UNION ALL SELECT min(until) FROM tasks WHERE state = 'waiting')) AS next
        `).get({ 1: now - oldMs, 2: here }) as Work
        for (const k of ["tasks", "answers", "commands", "browsers"] as const) sum[k] += r[k]
        if (r.next !== null) sum.next = Math.min(sum.next ?? Infinity, r.next)
      } finally { db.close() }
    }
  } finally { house.close() }
  return sum
}
export const isIdle = (w: Work): boolean => w.tasks + w.answers + w.commands + w.browsers === 0
