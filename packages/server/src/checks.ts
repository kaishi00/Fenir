// A command on the clock, without a model and with nobody there. It has the walls of a command that its bot
// runs in a chat, and what would need the person's yes there doesn't run here: only what they always allow does.
// Its person said yes to exactly this command, and whether its bot had read a stranger's text before isn't looked at again.
// So whoever asks for that yes says that it reaches any public site while the bot may use the web.
// It belongs to the Bot Chat, so what is forgotten and deleted reaches it, and has a folder of its schedule's own.
import type { Outcome } from "@fenir/protocol"
import type { Approvals } from "./approvals.ts"
import type { Chats } from "./chats.ts"
import { levelFor, reachOf } from "./command-tool.ts"
import { Refused, type Commands } from "./commands.ts"
import { codeOf } from "./long/store.ts"
import type { Pairing } from "./pairing.ts"
import type { Access, Server } from "./storage.ts"

/** `id`: made of the time that it is due, so that a time runs it once, also when it is asked for again after a restart. */
export type Check = { id: string; bot: string; schedule: string; command: string; sites?: string[]; minutes?: number }
/** `printed` is from outside, whoever wrote the command. `whole`: whether that is all of it. Otherwise it says where something is missing. By `code` the bot can read the rest, if it was kept. "person": it needs something of them, and didn't run. */
export type Checked =
  | { kind: "ended"; exitCode: number; printed: string; whole: boolean; code: string }
  | { kind: "stopped"; by: Extract<Outcome, { kind: "stopped" }>["by"] }
  | { kind: "refused" | "person"; why: string }
  | { kind: "unknown"; why: Extract<Outcome, { kind: "unknown" }>["why"] }

const usual = 10, everyMs = 3600_000

export function openChecks(server: Server, chats: Chats, commands: Commands, own: Pick<Pairing, "handed">, approvals: Pick<Approvals, "allowed">, o: { lookMs?: number } = {}) {
  const isThere = (a: Access, id: string) => server.space(a).prepare("SELECT 1 FROM commands WHERE id = ?").get(id) !== undefined
  /** Why it doesn't start, if it doesn't. */
  function start(a: Access, c: Check): Extract<Checked, { why: string }> | undefined {
    const db = chats.open(a), level = levelFor(server, own, a, chats.bot(a, c.bot).commands), to = reachOf(chats.bot(a, c.bot).web, level, c.sites ?? [])
    if (level === "off") return { kind: "person", why: "Its bot may not run commands." }
    const timeoutMs = (c.minutes ?? usual) * 60_000, never = commands.refuses(a, { level: level === "contained" ? "contained" : "trusted", hosts: to.hosts, timeoutMs })
    if (never) return { kind: "refused", why: never } // no yes could change that
    const chat = db.prepare("SELECT id FROM chats WHERE bot = ? AND kind = 'bot-chat'").get(c.bot)!.id as string, always = (of: "command" | "site", value: string) => approvals.allowed(a, chat, of, value) === "always"
    if (level === "ask" && !always("command", c.command)) return { kind: "person", why: "Its bot asks before each command, and this one isn't always allowed." }
    const open = to.hosts.filter((h) => !always("site", h))
    if (open.length) return { kind: "person", why: `It isn't always allowed to reach ${open.join(", ")}.` }
    commands.queue(a, undefined, {
      job: c.schedule, command: c.command, shell: commands.platform(a) === "win32" ? "powershell" : "bash",
      level: level === "contained" ? "contained" : "trusted", ...to, timeoutMs,
    }, chat, { id: c.id })
    return undefined
  }
  return {
    /** What came of it, once it has ended. `signal`: nobody waits any more. Then it goes on, and the same call hears of its end later. Throws NotFound once its bot is deleted. */
    async run(a: Access, c: Check, signal: AbortSignal): Promise<Checked> {
      signal.throwIfAborted()
      if (!isThere(a, c.id)) try {
        const why = start(a, c)
        if (why) return why
      } catch (e) { if (e instanceof Refused) return { kind: "refused", why: e.message }; throw e }
      for (;;) {
        signal.throwIfAborted()
        const { outcome: end, output, whole } = await commands.wait(a, c.id, (v) => v.state === "settled", o.lookMs ?? everyMs, [signal])
        if (!end) continue
        if (end.kind !== "ended") return end.kind === "stopped" ? { kind: "stopped", by: end.by } : end.kind === "refused" ? { kind: "refused", why: end.why } : { kind: "unknown", why: end.why }
        const { head, tail, bytes } = output ?? { head: "", tail: "", bytes: 0 }, left = bytes - Buffer.byteLength(head + tail)
        const gap = tail !== "" && left !== 0 // what is kept whole has no tail, and bytes that are no text count as more than they were
        return { kind: "ended", exitCode: end.exitCode, printed: gap ? `${head}\n[… ${left > 0 ? left.toLocaleString("en-US") : "some"} bytes aren't shown here …]\n${tail}` : head + tail, whole: whole !== "lost" && !gap, code: codeOf(c.id) }
      }
    },
    /** Stops it, if it still runs. */
    stop(a: Access, id: string): void { if (isThere(a, id)) commands.requestStop(a, id) },
  }
}
export type Checks = ReturnType<typeof openChecks>
