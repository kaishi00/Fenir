// The files that a chat's commands left on the computers that ran them. They go
// with the chat. What is still to be removed is saved when the chat is deleted,
// and that computer is told until it has done it.
import { Refused, type Commands } from "./commands.ts"
import type { Chats } from "./chats.ts"
import type { RunnerAsks } from "./runner-asks.ts"
import type { Server } from "./storage.ts"

const againMs = 60_000, longestMs = 3_600_000

export function openJobs(server: Server, chats: Pick<Chats, "onRemove">, commands: Pick<Commands, "ready">, runnerAsks: Pick<RunnerAsks, "ask" | "connected">, o: { jobsAgainMs?: number } = {}) {
  const line = new Map<string, Promise<void>>(), later = new Map<string, NodeJS.Timeout>()

  /** Whether something is left to do. */
  async function once(runner: string, space: string): Promise<boolean> {
    const a = server.runnerAccess(runner, space), db = server.space(a)
    let left = false
    for (const { job } of db.prepare("SELECT job FROM gone_jobs WHERE runner = ?").all(runner)) try {
      await runnerAsks.ask(a, runner, "jobs", { do: "drop", job })
      db.prepare("DELETE FROM gone_jobs WHERE runner = ? AND job = ?").run(runner, job!)
    } catch { left = true }
    return left
  }
  /** One at a time for each person and computer. Nobody waits for it. */
  function clear(runner: string, space: string, waitMs = o.jobsAgainMs ?? againMs): void {
    const key = `${runner} ${space}`
    clearTimeout(later.get(key))
    line.set(key, (line.get(key) ?? Promise.resolve()).then(async () => {
      if (!await once(runner, space) || !runnerAsks.connected(runner)) return // or it goes on when that computer is back
      clearTimeout(later.get(key))
      later.set(key, setTimeout(() => clear(runner, space, Math.min(2 * waitMs, longestMs)), waitMs).unref())
    }).catch(() => {}))
  }

  chats.onRemove((db, a, of) => {
    // A job has its chat's ID, also if a command was asked for without naming the chat.
    const its = db.prepare(`WITH its AS (SELECT id FROM chats WHERE ${of.bot !== undefined ? "bot = ?1" : "id = ?1 OR parent = ?1"})
      INSERT OR IGNORE INTO gone_jobs (job, runner) SELECT DISTINCT command ->> 'job', runner FROM commands
      WHERE state <> 'queued' AND command ->> 'job' IN its RETURNING runner`).all((of.bot ?? of.chat)!)
    return () => {
      for (const runner of new Set(its.map((r) => r.runner as string))) {
        if (runnerAsks.connected(runner)) clear(runner, a.space)
        else if (server.db.prepare("SELECT 1 FROM runners WHERE id = ? AND kind = 'household'").get(runner))
          try { commands.ready(a) } catch (e) { if (!(e instanceof Refused)) throw e } // it runs only when it is needed, as now
      }
    }
  })

  return {
    /** A runner is connected, and may have been away while something was deleted. */
    came(runner: string): void { for (const space of server.runnerSpaces(runner)) clear(runner, space) },
  }
}
export type Jobs = ReturnType<typeof openJobs>
