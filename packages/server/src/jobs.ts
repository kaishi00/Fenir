// The files that a chat's commands left on the computers that ran them. They go
// with the chat. What is still to be removed is saved when the chat is deleted,
// and that computer is told until it has done it.
import { setTimeout as pause } from "node:timers/promises"
import { Refused, type Commands } from "./commands.ts"
import type { Chats } from "./chats.ts"
import type { RunnerAsks } from "./runner-asks.ts"
import type { Access, Server } from "./storage.ts"

const againMs = 60_000, longestMs = 3_600_000, startsMs = 20_000

export function openJobs(server: Server, chats: Pick<Chats, "onRemove">, commands: Pick<Commands, "ready" | "gone">, runnerAsks: Pick<RunnerAsks, "ask" | "connected">, o: { jobsAgainMs?: number } = {}) {
  const isHousehold = (runner: string) => server.db.prepare("SELECT 1 FROM runners WHERE id = ? AND kind = 'household'").get(runner) !== undefined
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
    // A job has its chat's ID, also if a command was asked for without naming the chat, or that of a schedule of the bot.
    const jobs = `WITH RECURSIVE its (id) AS (SELECT id FROM chats WHERE ${of.bot !== undefined ? "bot = ?1 UNION SELECT id FROM schedules WHERE bot = ?1" : "id = ?1 UNION SELECT c.id FROM chats c JOIN its p ON c.parent = p.id"})`
    const open = db.prepare(`${jobs} SELECT id FROM commands WHERE state <> 'settled' AND command ->> 'job' IN its`).all((of.bot ?? of.chat)!).map((r) => r.id as string)
    const its = db.prepare(`${jobs}
      INSERT OR IGNORE INTO gone_jobs (job, runner) SELECT DISTINCT command ->> 'job', runner FROM commands
      WHERE state <> 'queued' AND command ->> 'job' IN its RETURNING runner`).all((of.bot ?? of.chat)!)
    return () => {
      commands.gone(open)
      for (const runner of new Set(its.map((r) => r.runner as string))) {
        if (runnerAsks.connected(runner)) clear(runner, a.space)
        else if (isHousehold(runner))
          try { commands.ready(a) } catch (e) { if (!(e instanceof Refused)) throw e } // it runs only when it is needed, as now
      }
    }
  })

  /** Where this chat's commands ran, on computers that are still this person's to use. One that was refused or stopped before it started
   *  never had an output. `whole` stays where one was forgotten. */
  const where = (a: Access, chat: string): string[] => {
    const all = server.space(a).prepare(`SELECT DISTINCT runner FROM commands WHERE state <> 'queued' AND command ->> 'job' = ?
      AND (state = 'settled' AND output IS NULL AND whole IS NULL AND outcome ->> 'kind' IN ('refused', 'stopped')) IS NOT TRUE`).all(chat).map((r) => r.runner as string)
    return all.filter((r) => server.runnerSpaces(r).includes(a.space))
  }
  return {
    /** Whether there can be files of its commands. */
    ran: (a: Access, chat: string): boolean => where(a, chat).length > 0,
    /** Removes the files of its commands, and nothing else. Done when it answers: nothing is removed later, when the chat may have new ones. */
    async empty(a: Access, chat: string): Promise<void> {
      if (server.space(a).prepare("SELECT 1 FROM commands WHERE state <> 'settled' AND command ->> 'job' = ?").get(chat)) throw new Refused("A command of this chat still runs. Stop it first")
      const all = where(a, chat)
      let some = false
      // All of them first, so that nothing goes if one isn't there.
      for (const runner of all) {
        if (!runnerAsks.connected(runner) && isHousehold(runner)) {
          commands.ready(a)
          for (const end = Date.now() + startsMs; !runnerAsks.connected(runner) && Date.now() < end;) await pause(100)
        }
        if (!runnerAsks.connected(runner)) throw new Refused("The computer that has them isn't connected, so they are still there")
      }
      for (const runner of all) try {
        await runnerAsks.ask(a, runner, "jobs", { do: "clear", job: chat })
        some = true
      } catch (e) { throw some && e instanceof Refused ? new Refused(`${e.message}. What another computer had of this chat is cleared`) : e }
    },
    /** A runner is connected, and may have been away while something was deleted. */
    came(runner: string): void { for (const space of server.runnerSpaces(runner)) clear(runner, space) },
  }
}
export type Jobs = ReturnType<typeof openJobs>
