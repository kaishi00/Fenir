// What a command has printed while it still runs, for a bot that looks. It is read from
// where the command writes it, here or on the other machine, and written nowhere else.
import { randomBytes } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { setTimeout as pause } from "node:timers/promises"
import { integer, isId, object, type SoFar } from "@fenir/protocol"
import { CantDo, type Doing } from "./asks.ts"
import { seenThere, soFarThere } from "./far.ts"
import { inCharacter, plain, wholeCharacters } from "./output.ts"
import type { Records } from "./records.ts"
import { sshTo, startSsh } from "./ssh.ts"

/** Up to this many bytes at once. Of more, half is from the beginning and half from the end. */
export const mostAtOnce = 8000
const half = mostAtOnce / 2
/** It has printed something once nothing more came for the first, or it went on for the second. */
const quietMs = 500, longestMs = 3000
/** Another machine that doesn't say anything for this long is away. */
const silentMs = 15_000

/** `size`: of all of it. `head`: from `from` on, all of it if there is no `tail`, which is the end then. */
export type Raw = { size: number; from: number; head: Buffer; tail?: Buffer }

/** A color, a link or a character that is only half there comes the next time. */
function done(text: Buffer): Buffer {
  const whole = text.subarray(0, wholeCharacters(text)), at = whole.lastIndexOf(0x1b)
  return at >= 0 && whole.length - at < half / 2 && /^\x1b(?:\[[0-?]*[ -/]*|\][^\x07\x1b]*)?$/.test(whole.subarray(at).toString("latin1")) ? whole.subarray(0, at) : whole
}
/** Not from the middle of a character. */
function begun(text: Buffer): Buffer {
  let at = 0
  while (at < 3 && inCharacter(text[at])) at++
  return text.subarray(at)
}
export function soFarOf({ size, from, head, tail }: Raw): SoFar {
  if (!tail) { const all = done(head); return { bytes: from + all.length, head: plain(begun(all).toString("utf8")) } }
  // Between two lines, if one ends near enough.
  const first = done(head), line = first.lastIndexOf(10) + 1, top = line > half / 2 ? first.subarray(0, line) : first
  const last = done(tail), next = last.indexOf(10) + 1, end = next && next < half / 2 ? last.subarray(next) : begun(last), bytes = size - tail.length + last.length
  return { bytes, head: plain(begun(top).toString("utf8")), left: { from: from + top.length, bytes: bytes - end.length - from - top.length }, tail: plain(end.toString("utf8")) }
}

function readHere(file: string, after: number): Raw | undefined {
  let fd: number
  try { fd = fs.openSync(file, "r") } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw e }
  try {
    const { size } = fs.fstatSync(fd), from = Math.min(after, size), part = (at: number, length: number) => { const b = Buffer.alloc(length); return b.subarray(0, fs.readSync(fd, b, 0, length, at)) }
    return size - from <= mostAtOnce ? { size, from, head: part(from, size - from) } : { size, from, head: part(from, half), tail: part(size - half, half) }
  } finally { fs.closeSync(fd) }
}
const sizeOf = (file: string): number => { try { return fs.statSync(file).size } catch { return 0 } }

/** `dir`: the runner's folder. */
export function openSoFar({ dir, records }: { dir: string; records: Records }): Doing {
  return async (space, what, { signal }): Promise<SoFar | null> => {
    const w = object(what, "what"), id = w.id, after = integer(w.after, "after"), waits = w.wait === true
    // Also one of another space isn't here, for whoever asks.
    if (!isId(id) || !records.known(id) || records.command(id).space !== space) throw new CantDo("This computer doesn't have this command")
    const at = records.folder(id), file = path.join(at, "output.log"), { machine } = records.command(id), over = () => records.stage(id) === "ended"
    if (machine && !machine.plain && !over()) {
      if (waits) while (!seenThere(at) && !over()) { if (signal.aborted) return null; await pause(200) }
      if (!seenThere(at)) return { bytes: 0, head: "" } // it is on its way there
      const raw = await readThere(dir, at, id, machine, after, waits, signal)
      return raw ? soFarOf(raw) : null
    }
    if (waits) {
      while (sizeOf(file) <= after) { if (signal.aborted || over()) return null; await pause(100) }
      for (let size = sizeOf(file), quiet = Date.now(), end = quiet + longestMs; Date.now() < end && Date.now() - quiet < quietMs && !over();) {
        if (signal.aborted) return null
        await pause(100)
        const now = sizeOf(file)
        if (now !== size) { size = now; quiet = Date.now() }
      }
    }
    const raw = readHere(file, after)
    return raw ? soFarOf(raw) : { bytes: 0, head: "" }
  }
}

/** Over a connection of its own, so that the one which holds the command isn't touched. Nothing: it was given up on. */
async function readThere(dir: string, recordDir: string, id: string, machine: Parameters<typeof sshTo>[0], after: number, waits: boolean, signal: AbortSignal): Promise<Raw | null> {
  if (signal.aborted) return null
  const mark = `fenir-${randomBytes(12).toString("hex")}`, child = startSsh([...sshTo(machine, { runner: dir, known: path.join(recordDir, "known") }), "sh -s"]), all: Buffer[] = []
  const end = () => { child.kill() }
  let silent = setTimeout(end, silentMs)
  signal.addEventListener("abort", end, { once: true })
  child.stdin!.on("error", () => {})
  child.stderr!.resume()
  child.stdout!.on("data", (d: Buffer) => { clearTimeout(silent); silent = setTimeout(end, silentMs); all.push(d) })
  child.stdin!.end(soFarThere(id, mark, after, waits, mostAtOnce))
  await new Promise((r) => { child.on("close", r); child.on("error", r) })
  clearTimeout(silent)
  signal.removeEventListener("abort", end)
  if (signal.aborted) return null
  const text = Buffer.concat(all), at = text.indexOf(`${mark} at `), line = at < 0 ? -1 : text.indexOf(10, at), last = text.lastIndexOf(`${mark} over`)
  if (line < 0 || last < line) throw new CantDo("That machine can't be reached now")
  const [size, from] = text.subarray(at, line).toString("utf8").split(" ").slice(2).map(Number) as [number, number], got = text.subarray(line + 1, last)
  return size - from <= mostAtOnce ? { size, from, head: got } : { size, from, head: got.subarray(0, half), tail: got.subarray(half) }
}
