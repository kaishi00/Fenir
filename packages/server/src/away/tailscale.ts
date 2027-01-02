// Fenir over Tailscale, from installing it to the address on the phone. Once the owner said yes, this goes on by itself: it
// looks what is still missing, does that, and stops only where the owner has to say yes at Tailscale's own page. What needs
// an administrator is a job with a fixed name (jobs.ts).
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { object, type OverTailscale } from "@fenir/protocol"
import { Refused } from "../commands.ts"
import type { Server } from "../storage.ts"
import { command, serving, type Came, type Job, type Jobs } from "./jobs.ts"

const run = promisify(execFile)
export type Options = {
  jobs?: Jobs | undefined
  /** What its command answers, or nothing if it isn't here. */
  ask?: (...args: string[]) => Promise<string | undefined>
  everyMs?: number; againMs?: number; now?: () => number
}
/** `person`: the owner who wanted it. `done`: it worked once, so Tailscale isn't turned on again if someone turns it off. `leaving`: another way was chosen, and it may still pass Fenir on. */
type Saved = { person: string | null; address: string | null; /** The one before, which Fenir may still have after a crash. */ before: string | null; done: boolean; leaving: boolean }
type Seen = { state: string; link: string | null; name: string | null; https: boolean; port: number | null }

async function asks(...args: string[]): Promise<string | undefined> {
  const at = command()
  return at === undefined ? undefined : (await run(at, args, { timeout: 10_000, maxBuffer: 1 << 24 })).stdout
}

/** `use`: this is Fenir's address now. `leave`: it isn't any more, if it was, and `now` is the one that comes instead. */
export function openTailscale(server: Server, port: () => number | undefined, has: { use(person: string, address: string): Promise<unknown>; leave(person: string, address: string, now: string | null): Promise<unknown>; changed(): void }, o: Options = {}) {
  const { jobs, ask = asks, now = Date.now } = o, first = o.againMs ?? 5000
  const saved = (): Saved => ({ person: null, address: null, before: null, done: false, leaving: false, ...JSON.parse(server.setting("tailscale", () => "{}")) as Partial<Saved> })
  const save = (s: Partial<Saved>) => server.changeSetting("tailscale", JSON.stringify({ ...saved(), ...s }))
  const nothing = { step: null, link: null, trouble: null, problem: null }
  let is: Pick<OverTailscale, "step" | "link" | "trouble" | "problem"> = nothing
  /** The job that was asked for last, and when it is asked for again if that wasn't enough. */
  let asked: { job: Job; at: number; next: number; pause: number; came?: Came } | undefined, could = false
  let timer: NodeJS.Timeout | undefined, running = false, going: Promise<void> = Promise.resolve()

  function becomes(next: Partial<typeof is>): void {
    const all = { ...nothing, ...next }
    if (JSON.stringify(all) === JSON.stringify(is)) return
    is = all
    has.changed()
  }
  /** What came of a job since it was asked for. It counts until another try says something else. */
  const came = (job: Job) => { if (asked?.job !== job) return undefined; const c = jobs?.came(); if (c?.job === job && c.at >= asked.at) asked.came = c; return asked.came }
  function want(job: Job): void {
    const same = asked?.job === job ? asked : undefined
    if (same && now() < same.next) return
    const before = came(job), pause = same ? Math.min(300_000, same.pause * 2) : first
    asked = { job, at: now(), next: now() + pause, pause, ...(before ? { came: before } : {}) }
    jobs!.ask(job)
  }

  async function look(): Promise<Seen | undefined> {
    // Here, but not running: an install was cut off, or someone ended it.
    const said = await ask("status", "--json", "--peers=false").catch(() => null)
    if (said === undefined) return undefined
    if (said === null) return { state: "ended", link: null, name: null, https: false, port: null }
    const s = object(JSON.parse(said), "status") as { BackendState?: string; AuthURL?: string; Self?: { DNSName?: string }; CertDomains?: string[] | null }
    const mine = s.BackendState === "Running" ? serving(JSON.parse(await ask("serve", "status", "--json") || "{}"), port() ?? 0).find((x) => x.ours) : undefined
    return { state: s.BackendState ?? "", link: s.AuthURL || null, name: s.Self?.DNSName?.replace(/\.$/, "") || null, https: !!s.CertDomains?.length, port: mine?.port ?? null }
  }

  /** Until Tailscale itself says that it doesn't pass Fenir on any more. */
  async function leave(): Promise<void> {
    if (jobs!.waits()) return
    const said = await ask("serve", "status", "--json").catch(() => null)
    if (!saved().leaving) return
    if (said !== null && !serving(JSON.parse(said || "{}"), port() ?? 0).some((x) => x.ours)) { asked = undefined; return save({ leaving: false }) }
    want("stop")
  }

  async function step(): Promise<void> {
    const w = saved()
    if (!w.person && w.leaving && jobs) return leave()
    if (!w.person || !jobs) return becomes({})
    if (jobs.waits()) return
    const s = await look()
    if (!saved().person) return // turned off meanwhile
    const failed = (job: Job) => { const problem = came(job)?.problem; return problem === undefined ? {} : { trouble: "failed" as const, problem } }
    if (!s || (s.state === "ended" && !w.done)) { want("install"); return becomes({ step: "install", ...failed("install") }) }
    if (s.state === "NeedsMachineAuth") return becomes({ step: "approve", link: "https://login.tailscale.com/admin/machines" })
    if ((s.state === "Stopped" || s.state === "ended") && w.done) return becomes({ trouble: "stopped" })
    if (s.link && !s.link.startsWith("https://login.tailscale.com/")) return becomes({ step: "sign-in", trouble: "failed", problem: "The Tailscale on Fenir's computer signs in somewhere else than at Tailscale. Whoever set that up has to sign it in." })
    if (s.state !== "Running") {
      if (!s.link && s.state !== "Starting") want("join")
      return becomes({ step: "sign-in", link: s.link, ...(s.link ? {} : failed("join")) })
    }
    if (!s.port || !s.name) {
      if (s.https && !could) asked = undefined // they said yes there just now
      could = s.https
      want("pass-on")
      const link = came("pass-on")?.link ?? null
      return becomes({ step: "https", link: s.https ? null : link, ...(link ? {} : failed("pass-on")) })
    }
    const address = `https://${s.name}${s.port === 443 ? "" : `:${s.port}`}/`
    asked = undefined
    if (w.address !== address || !w.done) {
      save({ address, before: w.address === address ? w.before : w.address, done: false }) // first, so that it can be taken back after a crash
      await has.use(w.person, address)
      if (!saved().person) return void await has.leave(w.person, address, null) // turned off meanwhile
      save({ before: null, done: true })
    }
    becomes({})
  }
  /** One after the other. What goes wrong is said, and tried again. */
  const again = (): Promise<void> => (going = going.then(async () => {
    clearTimeout(timer)
    if (!running) return
    try { await step() } catch (e) { if (running) becomes({ step: is.step, link: is.link, trouble: "failed", problem: (e as Error).message }) }
    const { person, leaving } = saved(), often = o.everyMs ?? 3000
    if (running && (person || leaving)) timer = setTimeout(() => void again(), !person ? Math.max(often, (asked?.next ?? 0) - now()) : is.step || is.trouble ? often : often * 20).unref()
  }))
  const owns = (person: string) => { if (server.db.prepare("SELECT role FROM people WHERE id = ?").get(person)?.role !== "owner") throw new Refused("Only the owner can change how Fenir is reached.") }
  const state = (): OverTailscale => { const w = saved(); return { can: jobs !== undefined, on: w.person !== null, address: w.person !== null && w.done ? w.address : null, ...is } }

  return {
    start(): void { running = true; void again() },
    async close(): Promise<void> { running = false; clearTimeout(timer); await going },
    /** With a link where someone could sign this computer in, so only for the owner. */
    state(person: string): OverTailscale { owns(person); return state() },
    /** Also if it is on already: then Tailscale is turned on again. */
    async on(person: string): Promise<OverTailscale> {
      owns(person)
      if (!jobs) throw new Refused("Fenir can't set Tailscale up by itself on this computer. Install it from tailscale.com, sign in, let it pass on Fenir's port, and give Fenir the address.")
      save({ person, done: false, leaving: false })
      asked = undefined
      has.changed()
      await again()
      return state()
    },
    /** Tailscale itself stays as it is. Only Fenir isn't passed on any more. `now`: the address that was chosen instead, which can be the same one. */
    async off(person: string, now: string | null = null): Promise<void> {
      owns(person)
      const w = saved()
      if (!w.person || (w.address !== null && w.address === now)) return
      // First, so that after a crash it either still is the way or nothing leads to it. Another look can find a new address meanwhile.
      if (w.before) await has.leave(person, w.before, now)
      for (let at: string | null = null; saved().address !== at; ) { at = saved().address; if (at) await has.leave(person, at, now) }
      save({ person: null, address: null, before: null, done: false, leaving: true })
      asked = undefined
      if (jobs) want("stop")
      becomes({})
      has.changed()
      void again()
    },
  }
}
export type Tailscale = ReturnType<typeof openTailscale>
