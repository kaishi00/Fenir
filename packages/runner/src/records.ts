// What this computer knows about each command, as plain files that survive a
// crash or a power cut at any point:
//
//   record.json                 which record this is; made once
//   changes.json                how often it changed; none yet if it isn't there
//   <command id>/order.json     received
//   <command id>/claim.json     about to start; made once, so it starts once
//   <command id>/output.log     everything it printed, until that is confirmed
//   <command id>/end.json       how it ended
//   <command id>/confirmed.json the server has saved how it ended
//   <command id>/gone.json      in place of the rest once its chat is deleted: how it ended, so it never starts again
import { randomBytes, randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { isDeepStrictEqual } from "node:util"
import { isId, parseCommand, parseOutcome, parseOutput, type Command, type Outcome, type Output } from "@fenir/protocol"

export type Stage = "none" | "received" | "claimed" | "ended"

export interface Records {
  /** Random, made once. A different one means the old record is gone. */
  readonly id: string
  /** Only ever goes up, and only the runner moves it: a holder that opens the same record never does. A lower one means an older copy was put back. */
  readonly changes: number
  receive(c: Command): "new" | "known"
  /** Call before starting a holder. */
  noteStart(id: string): void
  stage(id: string): Stage
  command(id: string): Command
  folder(id: string): string
  /** False if it was settled before; the first outcome stays. */
  settle(id: string, outcome: Outcome, output?: Output): boolean
  outcome(id: string): { outcome: Outcome; output?: Output } | undefined
  /** Commands the server hasn't confirmed yet. */
  open(): string[]
  /** False for one that isn't noted here, or was forgotten. */
  known(id: string): boolean
  /** Every command that is noted here. */
  all(): string[]
  /** Removes what was asked and printed, of one that the server confirmed. */
  forget(id: string): void
  confirm(ids: string[]): void
}

function syncFolder(dir: string): void {
  if (process.platform === "win32") return // Windows can't, and NTFS journals the names itself
  const fd = fs.openSync(dir, "r")
  try { fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
}

/** On Windows a virus scanner can hold a new file for a moment. */
function retry(f: () => void): void {
  for (let left = 20; ; left--) {
    try { return f() } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (process.platform !== "win32" || left === 0 || !["EPERM", "EACCES", "EBUSY"].includes(code ?? "")) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25)
    }
  }
}

/**
 * Writes a whole file and returns once it is on the disk. Nobody ever sees part
 * of it. With `exclusive`, returns false and changes nothing if the file exists.
 * Never replace a file that was made with `exclusive`: Windows sometimes refuses
 * that for good, seen on a real computer for 1 in 50 files made with a link.
 */
export function writeDurable(file: string, data: string, o: { exclusive?: boolean } = {}): boolean {
  const temporary = `${file}.${process.pid}-${randomBytes(6).toString("hex")}.tmp`
  try {
    const fd = fs.openSync(temporary, "wx", 0o600)
    try {
      const bytes = Buffer.from(data)
      for (let at = 0; at < bytes.length;) at += fs.writeSync(fd, bytes, at)
      fs.fsyncSync(fd)
    } finally { fs.closeSync(fd) }
    if (o.exclusive) {
      // Unlike a rename, a link fails if the name is taken.
      try { retry(() => fs.linkSync(temporary, file)) } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "EEXIST") return false
        throw e
      }
    } else retry(() => fs.renameSync(temporary, file))
    syncFolder(path.dirname(file))
    return true
  } finally { fs.rmSync(temporary, { force: true, maxRetries: 5 }) }
}

function read(file: string): unknown {
  let text: string
  try { text = fs.readFileSync(file, "utf8") } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined
    throw e
  }
  try { return JSON.parse(text) } catch { throw new Error(`${file} is damaged`) }
}

export function openRecords(dir: string): Records {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  syncFolder(path.dirname(path.resolve(dir)))
  const recordFile = path.join(dir, "record.json")
  writeDurable(recordFile, JSON.stringify({ id: randomUUID() }), { exclusive: true })
  const recordId = (read(recordFile) as { id: string } | null)?.id as string
  if (!isId(recordId)) throw new Error(`${recordFile} is damaged`)
  const changesFile = path.join(dir, "changes.json")
  const counted = read(changesFile) as { changes: number } | null | undefined
  let changes = counted === undefined ? 0 : counted?.changes as number
  if (!Number.isSafeInteger(changes)) throw new Error(`${changesFile} is damaged`)

  const folder = (id: string) => (isId(id) ? path.join(dir, id) : (() => { throw new Error("Not a command id") })())
  const has = (id: string, name: string) => fs.existsSync(path.join(folder(id), name))
  const change = () => {
    writeDurable(changesFile, JSON.stringify({ changes: changes + 1 }))
    changes++
  }

  return {
    get id() { return recordId },
    get changes() { return changes },
    folder,
    stage: (id) => has(id, "end.json") || has(id, "gone.json") ? "ended" : has(id, "claim.json") ? "claimed" : has(id, "order.json") ? "received" : "none",
    receive(c) {
      if (has(c.id, "order.json")) {
        // Which networks are home, where Fenir is and what its person may take can have changed since. What it may reach at home can have become less, never more. The command is the same, and if it hasn't begun it goes by the new ones. Its key, if it has one, is the same each time. Whether it gets one can have changed too, but one that may not be used any more opens nothing.
        const had = read(path.join(folder(c.id), "order.json")) as Command
        if (!isDeepStrictEqual({ ...had, ...(had.near && c.near?.hosts.every((h) => had.near!.hosts.includes(h)) ? { near: c.near } : {}), home: c.home, portion: c.portion, key: c.key }, { ...c, home: c.home, portion: c.portion, key: c.key })) throw new Error("This id already belongs to another command")
        if (!isDeepStrictEqual({ ...had, key: c.key }, { ...c, key: c.key }) && !["claim.json", "end.json", "gone.json"].some((name) => has(c.id, name))) writeDurable(path.join(folder(c.id), "order.json"), JSON.stringify(c))
        // The server asks again after it lost what it had saved: tell it again.
        fs.rmSync(path.join(folder(c.id), "confirmed.json"), { force: true })
        return "known"
      }
      if (has(c.id, "gone.json")) { // a server that was put back to an older state asks. It ended here once
        writeDurable(path.join(folder(c.id), "order.json"), JSON.stringify(c), { exclusive: true })
        fs.rmSync(path.join(folder(c.id), "confirmed.json"), { force: true })
        return "known"
      }
      change()
      fs.mkdirSync(folder(c.id), { recursive: true, mode: 0o700 })
      syncFolder(dir)
      return writeDurable(path.join(folder(c.id), "order.json"), JSON.stringify(c), { exclusive: true }) ? "new" : "known"
    },
    noteStart(id) {
      if (!has(id, "order.json")) throw new Error("This command was never received")
      change()
    },
    command: (id) => parseCommand(read(path.join(folder(id), "order.json"))),
    settle: (id, outcome, output) =>
      writeDurable(path.join(folder(id), "end.json"), JSON.stringify({ outcome, output }), { exclusive: true }),
    outcome(id) {
      const end = (read(path.join(folder(id), "end.json")) ?? read(path.join(folder(id), "gone.json"))) as { outcome: unknown; output?: unknown } | undefined
      if (!end) return undefined
      return { outcome: parseOutcome(end.outcome), ...(end.output === undefined ? {} : { output: parseOutput(end.output) }) }
    },
    open: () => fs.readdirSync(dir).filter((name) => isId(name) && has(name, "order.json") && !has(name, "confirmed.json")),
    known: (id) => has(id, "order.json"),
    all: () => fs.readdirSync(dir).filter((name) => isId(name) && has(name, "order.json")),
    forget(id) {
      if (!has(id, "confirmed.json")) throw new Error("The server hasn't confirmed this command")
      writeDurable(path.join(folder(id), "gone.json"), JSON.stringify({ outcome: this.outcome(id)!.outcome }), { exclusive: true })
      // The order last, so that one which was only half removed is still listed.
      for (const name of ["output.log", "cut.json", "end.json", "claim.json", "order.json"]) fs.rmSync(path.join(folder(id), name), { force: true, maxRetries: 5 })
    },
    confirm(ids) {
      for (const id of ids) if (has(id, "end.json") || has(id, "gone.json")) {
        writeDurable(path.join(folder(id), "confirmed.json"), "{}", { exclusive: true })
        // The server has what it wants of it. Something that the command left running can still have it open.
        try { fs.rmSync(path.join(folder(id), "output.log"), { force: true }) } catch { /* then it stays */ }
      }
    },
  }
}
