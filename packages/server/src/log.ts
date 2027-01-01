// What the server says while it runs, kept in its folder so that it can be read later, also after a crash. A bot that
// administers Fenir reads it for the owner, and it has lines about everyone. So by the rule for every line in it, it
// names what went wrong, and never what someone wrote, sent, uses or is called. `whatFailed` keeps to that.
import fs from "node:fs"
import path from "node:path"
import type { Server } from "./storage.ts"

/** No file gets larger than this. Before it would, it becomes an older one. */
const partBytes = 1_000_000
/** How many MB all of them may take, unless the owner set another number, or null for no limit. */
const usualMb = 2, setting = "log-mb"
export const logMb = (server: Server): number | null => { const s = server.setting(setting, () => String(usualMb)); return s === "none" ? null : Number(s) }
export const setLogMb = (server: Server, mb: number | null): void => server.changeSetting(setting, mb === null ? "none" : String(mb))

/** What went wrong with something of a person's, without what it was. An error's own words can have their file's name, an address or a piece of a text in them, unless Fenir wrote them. */
export const whatFailed = (e: unknown): string => { const { name, code, message, constructor } = e as NodeJS.ErrnoException; return code !== undefined ? `${name} ${code}` : constructor === Error ? `${name} ${message}` : String(name) }

/** `mb`: how many MB the files may take together. */
export function openLog(dir: string, o: { now?: () => number; part?: number; mb?: () => number | null } = {}) {
  const now = o.now ?? Date.now, most = o.part ?? partBytes, file = path.join(dir, "said.log")
  let parts = usualMb
  /** The older ones, the oldest first. */
  const older = (): string[] => fs.readdirSync(dir).filter((f) => /^said-\d+\.log$/.test(f)).sort((a, b) => parseInt(a.slice(5)) - parseInt(b.slice(5)))
  /** Those that there is no room for go. */
  function tidy(): void {
    try { parts = o.mb ? o.mb() ?? Infinity : parts } catch {} // while it closes, what counted last counts
    const all = older()
    for (const f of all.slice(0, Math.max(0, all.length + 1 - parts))) fs.rmSync(path.join(dir, f), { force: true })
  }
  function add(text: string): void {
    // A full disk stops nobody's work.
    try {
      const all = Buffer.from(text.split("\n").map((l) => `${new Date(now()).toISOString()} ${l}\n`).join(""))
      let end = most - 1
      while (all.length > most && (all[end]! & 0xc0) === 0x80) end-- // not within a letter
      const said = all.length > most ? Buffer.concat([all.subarray(0, end), Buffer.from("\n")]) : all
      const has = fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0
      if (has && has + said.length > most) fs.renameSync(file, path.join(dir, `said-${parseInt(older().at(-1)?.slice(5) ?? "0") + 1}.log`))
      fs.appendFileSync(file, said, { mode: 0o600 })
      tidy()
    } catch {}
  }
  return {
    add,
    /** From now on, all that this program says goes there too. */
    follow(): void {
      for (const kind of ["log", "warn", "error"] as const) {
        const say = console[kind].bind(console)
        console[kind] = (...all: unknown[]) => { say(...all); add(all.map(String).join(" ")) }
      }
      // Its message can hold what someone wrote, so only its name and the places in the code.
      process.on("uncaughtExceptionMonitor", (e) => add(`Fenir crashed: ${e?.name} ${(e as NodeJS.ErrnoException)?.code ?? ""}\n${String(e?.stack).split("\n").filter((l) => /^\s+at /.test(l)).join("\n")}`))
    },
    /** Its lines, one file after the other, the newest first, each with the oldest line first. So a large log never has to be in memory at once, and others get their turn in between. `words`: only lines that have them. */
    async *read(words?: string): AsyncGenerator<string[]> {
      const has = words?.toLowerCase(), newest = () => parseInt((fs.existsSync(dir) && older().at(-1)?.slice(5)) || "0")
      const linesOf = async (f: string): Promise<string[]> => {
        try { return (await fs.promises.readFile(path.join(dir, f), "utf8")).split("\n").filter((l) => l && (!has || l.toLowerCase().includes(has))) }
        catch (e) { return (e as NodeJS.ErrnoException).code === "ENOENT" ? [] : [`(A part of the log couldn't be read: ${whatFailed(e)})`] } // the oldest can be gone by now
      }
      // While the newest is read, it can become an older one. Then once more, so that none is missed.
      let last: number, lines: string[]
      do { last = newest(); lines = await linesOf("said.log") } while (newest() !== last)
      const rest = fs.existsSync(dir) ? older().filter((f) => parseInt(f.slice(5)) <= last).reverse() : []
      yield lines
      for (const f of rest) yield await linesOf(f)
    },
    /** Whether something older was taken away, because there was no more room for it. */
    gone: (): boolean => fs.existsSync(dir) && parseInt(older()[0]?.slice(5) ?? "1") > 1,
  }
}
export type Log = ReturnType<typeof openLog>
