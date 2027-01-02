// A command on the clock, without a model and with nobody there. It has the walls of a command that its bot
// runs in a chat, and what would need the person's yes there doesn't run here: only what they always allow does.
// While its bot may use the web it reaches any public site. What it carries there is looked at when it is set, in the chat that it comes from.
// It belongs to the Bot Chat, so what is forgotten and deleted reaches it, and has a folder of its schedule's own.
import { createHash } from "node:crypto"
import type { Outcome } from "@fenir/protocol"
import type { Approvals } from "./approvals.ts"
import type { Chats } from "./chats.ts"
import { levelFor, reachOf } from "./command-tool.ts"
import { Refused, type Commands, type Whole } from "./commands.ts"
import { codeOf } from "./long/store.ts"
import type { Pairing } from "./pairing.ts"
import type { Access, Server } from "./storage.ts"
import { carriesIn } from "./web/carries.ts"

/** `id`: made of the time that it is due, so that a time runs it once, also when it is asked for again after a restart. */
export type Check = { id: string; bot: string; schedule: string; /** The person said yes to it with this command and these sites before their eyes, so it is allowed here, and only here. */ agreed?: Agreed | null } & What
/** How far a yes goes: what was agreed to in a box never runs without one by it. */
export type Agreed = "contained" | "ask"
export type What = { command: string; sites?: string[]; minutes?: number | null }
/** `printed` is from outside, whoever wrote the command. `whole`: whether that is all of it. Otherwise it says where something is missing. By `code` the bot can read the rest, if it was kept. `same`: is another for another output, none if nobody can tell. "person": it needs something of them, and didn't run. */
export type Checked =
  | { kind: "ended"; exitCode: number; printed: string; whole: boolean; code?: string; same?: string }
  | { kind: "stopped"; by: Extract<Outcome, { kind: "stopped" }>["by"] }
  | { kind: "refused" | "person"; why: string }
  | { kind: "unknown"; why: Extract<Outcome, { kind: "unknown" }>["why"] }

/** `sendsMs`: how long nothing new of an output may come before nobody waits for it any more. While it comes, it may take as long as it needs. */
const everyMs = 3600_000, sendMs = 2_000, sendsMs = 600_000

export function openChecks(server: Server, chats: Chats, commands: Commands, own: Pick<Pairing, "handed">, approvals: Pick<Approvals, "allowed">, o: { lookMs?: number; sendsMs?: number } = {}) {
  const isThere = (a: Access, id: string) => server.space(a).prepare("SELECT 1 FROM commands WHERE id = ?").get(id) !== undefined
  const levelOf = (a: Access, bot: string) => levelFor(server, own, a, chats.bot(a, bot).commands)
  const reach = (a: Access, bot: string, c: What) => reachOf(chats.bot(a, bot).web, levelOf(a, bot), c.sites ?? [])
  const chatOf = (a: Access, bot: string) => chats.open(a).prepare("SELECT id FROM chats WHERE bot = ? AND kind = 'bot-chat'").get(bot)!.id as string
  /** What it needs the person's yes for, if it does. `from`: the chat where a bot sets it, whose text can have come from a stranger. */
  function needs(a: Access, bot: string, c: What, from?: string): string | undefined {
    const level = levelOf(a, bot), chat = chatOf(a, bot), always = (of: "command" | "site", value: string) => approvals.allowed(a, chat, of, value, null, null) === "always"
    if (level === "ask" && !always("command", c.command)) return "Its bot asks before each command, and this one isn't always allowed."
    if (level === "contained" && from !== undefined && carriesIn(chats.open(a), from, c.command)) return "It has something from your memories or files in it, and its bot read something before that others wrote." // also with the web off, since that can be turned on later
    const open = reach(a, bot, c).hosts.filter((h) => !always("site", h))
    return open.length ? `It isn't always allowed to reach ${open.join(", ")}.` : undefined
  }
  /** What a yes of the person's that is given now covers. */
  const agrees = (a: Access, bot: string): Agreed | null => { const level = levelOf(a, bot); return level === "off" ? null : level === "contained" ? "contained" : "ask" }
  const levelIn = (level: string) => (level === "contained" ? "contained" as const : "trusted" as const), hoursOf = (a: Access): number | null => (server.db.prepare("SELECT role FROM people WHERE id = ?").get(a.person)?.role === "owner" ? null : commands.portion().hours)
  /** As long as it needs, unless someone said otherwise: whoever set it, or the owner for everyone's commands. */
  const timeOf = (a: Access, c: What): { timeoutMs?: number } => { const hours = hoursOf(a), ms = c.minutes ? c.minutes * 60_000 : hours === null ? undefined : hours * 3600_000; return ms === undefined ? {} : { timeoutMs: ms } }
  /** Why nobody can let it run here, if so. */
  function refuses(a: Access, bot: string, c: What): string | undefined { const level = levelOf(a, bot); return commands.refuses(a, { level: levelIn(level), hosts: reach(a, bot, c).hosts, ...timeOf(a, c) }) }
  /** What tells one output from another. All of it counts, also the middle that isn't shown. */
  function sameBy(a: Access, id: string, whole: Whole | undefined, printed: string): string | undefined {
    if (whole === "shown") return printed.trim()
    const db = chats.open(a), kept = whole === "saved" && db.prepare("SELECT 1 FROM long WHERE id = ? AND gap IS NULL").get(id)
    if (!kept) return undefined
    const h = createHash("sha256")
    for (const p of db.prepare("SELECT text FROM pieces WHERE long = ? ORDER BY at").iterate(id)) h.update(p.text as string)
    return h.digest("hex")
  }
  /** Why it doesn't start, if it doesn't. */
  function start(a: Access, c: Check): Extract<Checked, { why: string }> | undefined {
    const level = levelOf(a, c.bot)
    if (level === "off") return { kind: "person", why: "Its bot may not run commands." }
    const never = refuses(a, c.bot, c)
    if (never) return { kind: "refused", why: never } // no yes could change that
    const why = c.agreed === "ask" || c.agreed === level ? undefined : needs(a, c.bot, c)
    if (why) return { kind: "person", why }
    commands.queue(a, undefined, {
      job: c.schedule, command: c.command, shell: commands.platform(a) === "win32" ? "powershell" : "bash",
      level: levelIn(level), ...reach(a, c.bot, c), ...timeOf(a, c),
    }, chatOf(a, c.bot), { id: c.id })
    return undefined
  }
  return {
    needs,
    agrees,
    refuses,
    /** Whether it has begun, also if it is over. */
    begun: isThere,
    /** Whether a bot's schedules can have one now. */
    can: (a: Access, bot: string): boolean => commands.platform(a) !== undefined && levelOf(a, bot) !== "off",
    /** What its computer does meanwhile. `away`: why that can't be said now. */
    now(a: Access, id: string): { away: string | null } | undefined { if (!isThere(a, id)) return undefined; const v = commands.view(a, id); return { away: v.waiting ?? null } },
    /** What came of it, once it has ended. `says`: it runs now, or has ended, and only its output is still to come. `enough`: the person stopped it, so nobody wants the rest of that either. `signal`: nobody waits any more. Then it goes on, and the same call hears of its end later. Throws NotFound once its bot is deleted. */
    async run(a: Access, c: Check, signal: AbortSignal, says: (what: "began" | "ended") => void = () => {}, enough: () => boolean = () => false): Promise<Checked> {
      signal.throwIfAborted()
      if (!isThere(a, c.id)) try {
        const why = start(a, c)
        if (why) return why
      } catch (e) { if (e instanceof Refused) return { kind: "refused", why: e.message }; throw e }
      for (let runs = false; !runs; ) {
        const { state } = await commands.wait(a, c.id, (v) => v.state === "running" || v.state === "settled", o.lookMs ?? everyMs, [signal])
        signal.throwIfAborted()
        runs = state === "running" || state === "settled"
        if (state === "running") says("began")
      }
      for (let sends = false, since = 0; ; ) {
        signal.throwIfAborted()
        const { outcome: end, output, whole } = await commands.wait(a, c.id, (v) => v.state === "settled" && !(sends && v.whole === "coming"), sends ? sendMs : o.lookMs ?? everyMs, [signal])
        if (!end) continue
        if (!sends) says("ended")
        if (end.kind === "ended" && enough()) return { kind: "stopped", by: "person" }
        if (end.kind === "ended" && whole === "coming") { // its computer sends the whole right after. Nobody is told when it is given up on
          if (!sends) since = Date.now()
          sends = true
          if (Date.now() < Math.max(since, commands.heardAt(a, c.id)) + (o.sendsMs ?? sendsMs)) continue
        }
        if (end.kind !== "ended") return end.kind === "stopped" ? { kind: "stopped", by: end.by } : end.kind === "refused" ? { kind: "refused", why: end.why } : { kind: "unknown", why: end.why }
        const { head, tail, bytes } = output ?? { head: "", tail: "", bytes: -1 }, left = bytes - Buffer.byteLength(head + tail)
        const gap = tail !== "" && left !== 0 // what is kept whole has no tail, and bytes that are no text count as more than they were
        const lost = whole === "lost" && bytes !== 0, same = sameBy(a, c.id, whole, head + tail)
        return { kind: "ended", exitCode: end.exitCode, ...(lost ? {} : { code: codeOf(c.id) }), ...(same === undefined ? {} : { same }), printed: gap ? `${head}\n[… ${left > 0 ? left.toLocaleString("en-US") : "some"} bytes aren't shown here …]\n${tail}` : head + tail, whole: !lost && !gap && whole !== "coming" }
      }
    },
    /** Stops what still runs for a schedule that is gone. Nobody would see it or could stop it. */
    stopLeft(a: Access): void {
      for (const { id } of server.space(a).prepare("SELECT c.id FROM commands c JOIN chats h ON h.id = c.chat WHERE c.state <> 'settled' AND c.stop = 0 AND h.kind = 'bot-chat' AND c.command ->> 'job' <> c.chat AND NOT EXISTS (SELECT 1 FROM schedules WHERE id = c.command ->> 'job')").all()) commands.requestStop(a, id as string)
    },
    /** Stops it, if it still runs. */
    stop(a: Access, id: string): void { if (isThere(a, id)) commands.requestStop(a, id) },
  }
}
export type Checks = ReturnType<typeof openChecks>
