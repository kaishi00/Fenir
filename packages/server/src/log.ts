// What the server says while it runs, kept in its folder so that it can be read later, also after a crash. By the rule
// for every line in it, it names what went wrong and never what someone wrote, sent or is called.
import fs from "node:fs"
import path from "node:path"

/** No file gets larger than this. Before it would, it becomes the older one, and the one before that goes. */
const mostBytes = 1_000_000

export function openLog(dir: string, o: { now?: () => number; most?: number } = {}) {
  const now = o.now ?? Date.now, most = o.most ?? mostBytes, file = path.join(dir, "said.log"), older = path.join(dir, "said-before.log")
  function add(text: string): void {
    // A full disk stops nobody's work.
    try {
      const all = Buffer.from(text.split("\n").map((l) => `${new Date(now()).toISOString()} ${l}\n`).join(""))
      let end = most - 1
      while (all.length > most && (all[end]! & 0xc0) === 0x80) end-- // not within a letter
      const said = all.length > most ? Buffer.concat([all.subarray(0, end), Buffer.from("\n")]) : all
      const has = fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0
      if (has && has + said.length > most) fs.renameSync(file, older)
      fs.appendFileSync(file, said, { mode: 0o600 })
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
    /** All lines, or the last ones, the oldest first. `words`: only those that have them. */
    read({ lines, words }: { lines?: number; words?: string | undefined }): string[] {
      const all = [older, file].flatMap((f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n") : [])).filter((l) => l && (!words || l.toLowerCase().includes(words.toLowerCase())))
      return lines === undefined ? all : all.slice(-lines)
    },
  }
}
export type Log = ReturnType<typeof openLog>
