// What a command has printed while it still runs. Its computer is asked when a bot looks,
// and nothing of it is saved here but what the bot was told, as with any tool.
import { setTimeout as pause } from "node:timers/promises"
import { parseSoFar, type SoFar } from "@fenir/protocol"
import type { Commands } from "./commands.ts"
import { forgotIn } from "./memory/readable.ts"
import type { RunnerAsks } from "./runner-asks.ts"
import type { Access, Server } from "./storage.ts"

/** Another machine is asked over a connection that has to be made first. */
const answerMs = 20_000, againMs = 500
/** A letter can take six bytes on the way. */
const most = 1 << 17

/** "forgotten": something was forgotten since it began, which could be in it. Nothing: its computer doesn't say. */
export type Printed = SoFar | "forgotten" | undefined

export function openSoFar(server: Server, commands: Pick<Commands, "wait">, asks: Pick<RunnerAsks, "ask">) {
  const find = (a: Access, id: string) => {
    const s = server.space(a), r = s.prepare("SELECT runner, chat, forgot FROM commands WHERE id = ?").get(id) as { runner: string; chat: string | null; forgot: number | null } | undefined
    return r && { runner: r.runner, forgotten: r.chat === null || forgotIn(s, r.chat) !== r.forgot }
  }
  async function ask(a: Access, id: string, after: number, wait: boolean, signal: AbortSignal): Promise<Printed> {
    const c = find(a, id)
    if (!c || c.forgotten) return c && "forgotten"
    const given = Promise.withResolvers<undefined>(), up = () => given.resolve(undefined)
    signal.addEventListener("abort", up, { once: true })
    const x = await Promise.race([given.promise, asks.ask(a, c.runner, "output", { id, after, ...(wait ? { wait } : {}) }, { signal, most }).then((r) => (r === null ? undefined : parseSoFar(r)), () => undefined)]).finally(() => signal.removeEventListener("abort", up)) // away, or older than this
    return find(a, id)?.forgotten ? "forgotten" : x // also if that was just now
  }
  return {
    /** After the first `after` bytes, at once. */
    now: (a: Access, id: string, after: number, signal: AbortSignal): Promise<Printed> => ask(a, id, after, false, AbortSignal.any([signal, AbortSignal.timeout(answerMs)])),
    /** True once it printed something after that. False if it ended first, or `over` says that nobody waits. A lost connection is waited out. */
    async more(a: Access, id: string, after: number, over: AbortSignal): Promise<boolean> {
      while (!over.aborted) {
        const v = await commands.wait(a, id, (v) => v.state === "running" || v.state === "settled", 2 ** 31 - 1, [over])
        if (over.aborted || v.state === "settled") return false
        const x = await ask(a, id, after, true, over)
        if (x === "forgotten" || (x && x.bytes > after)) return true
        await pause(againMs, undefined, { signal: over }).catch(() => {})
      }
      return false
    },
  }
}
export type SoFars = ReturnType<typeof openSoFar>
