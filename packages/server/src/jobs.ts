// The files that commands left on the computers that ran them. A chat's go with
// the chat, and this tells those computers which ones are gone. One that can't
// be told now is told when it is next connected.
import { setTimeout as pause } from "node:timers/promises"
import { list, text } from "@fenir/protocol"
import type { Commands } from "./commands.ts"
import type { RunnerAsks } from "./runner-asks.ts"
import type { Access, Server } from "./storage.ts"

const startMs = 30_000

export function openJobs(server: Server, commands: Pick<Commands, "ready">, runnerAsks: Pick<RunnerAsks, "ask" | "connected">) {
  /** Nobody waits for this. What doesn't work now is done when that computer connects again. */
  async function tidy(runner: string, space: string): Promise<void> {
    const a = server.runnerAccess(runner, space), db = server.space(a), to = (what: object) => runnerAsks.ask(a, runner, "jobs", what, { most: 1 << 22 })
    for (const job of list(await to({ do: "kept" }), "kept", (x) => text(x, "job"))) {
      if (db.prepare("SELECT 1 FROM chats WHERE id = ?").get(job) || db.prepare("SELECT 1 FROM commands WHERE command ->> 'job' = ?").get(job)) continue
      await to({ do: "drop", job }).catch(() => {}) // the others still go
    }
  }
  return {
    /** Whether commands ran for this chat and its tasks, or for this bot. Asked before it is deleted. */
    ran: (a: Access, of: string): boolean => server.space(a).prepare("SELECT 1 FROM commands WHERE chat IN (SELECT id FROM chats WHERE id = ?1 OR parent = ?1 OR bot = ?1) LIMIT 1").get(of) !== undefined,
    /** Chats in which commands ran were deleted. The runner on Fenir's own computer is started for it if it has to be. */
    gone(a: Access): void {
      const all = server.db.prepare("SELECT id, kind FROM runners WHERE fingerprint IS NOT NULL").all().filter((r) => server.runnerSpaces(r.id as string).includes(a.space))
      for (const { id, kind } of all as { id: string; kind: string }[]) void (async () => {
        if (kind === "household") for (const end = Date.now() + startMs; !runnerAsks.connected(commands.ready(a)); await pause(100)) if (Date.now() > end) return
        if (runnerAsks.connected(id)) await tidy(id, a.space)
      })().catch(() => {})
    },
    /** A runner is connected, and may have been away while something was deleted. */
    came(runner: string): void {
      void (async () => { for (const space of server.runnerSpaces(runner)) await tidy(runner, space).catch(() => {}) })().catch(() => {})
    },
  }
}
export type Jobs = ReturnType<typeof openJobs>
