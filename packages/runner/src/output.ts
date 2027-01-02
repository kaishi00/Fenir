// All that a command printed, as the server keeps it.
import fs from "node:fs/promises"
import path from "node:path"
import type { Gap } from "@fenir/protocol"
import type { Records } from "./records.ts"

/** Of a longer one, this much of its beginning and of its end is kept. */
export const keptOfBeginning = 2 * 2 ** 20, keptOfEnd = 8 * 2 ** 20
/** It is cut between two lines if there is an end of one this near, and else between two characters. */
const near = 2 ** 16

/** Without colors, and of a line that was written over again and again, as progress is, only how it ended. */
export const plain = (text: string): string =>
  text.replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "").split("\n").map((line) => {
    let end = line.length // a pattern for this would take minutes for a line of some megabytes
    while (line[end - 1] === "\r") end--
    return line.slice(line.lastIndexOf("\r", end - 1) + 1, end)
  }).join("\n")

/** Where something is missing. What it is goes along as `gap`: in here, a search would find its words. */
const joined = (head: string, gap: Gap, tail: string) => ({ text: `${plain(head).replace(/\n$/, "")}\n[…]\n${plain(tail)}`, gap })
export const inCharacter = (byte: number | undefined) => byte !== undefined && (byte & 0xc0) === 0x80
/** How much of it there is before a character that isn't all in it. What follows in the file may be from further on. */
export function wholeCharacters(text: Buffer): number {
  let at = text.length - 1
  while (at > text.length - 4 && inCharacter(text[at])) at--
  const first = text[at]!, length = first >= 0xf0 ? 4 : first >= 0xe0 ? 3 : first >= 0xc0 ? 2 : 1
  return at + length > text.length ? at : text.length
}
/** How many lines end in this part of a file. It can be much longer than what fits in memory. */
async function linesIn(file: fs.FileHandle, from: number, to: number): Promise<number> {
  const some = Buffer.alloc(2 ** 20)
  let lines = 0
  for (let at = from; at < to;) {
    const { bytesRead } = await file.read(some, 0, Math.min(some.length, to - at), at)
    if (!bytesRead) break
    for (let i = some.indexOf(10); i >= 0 && i < bytesRead; i = some.indexOf(10, i + 1)) lines++
    at += bytesRead
  }
  return lines
}

export async function wholeOutput(records: Records, id: string): Promise<{ text: string; gap?: Gap }> {
  let file: fs.FileHandle
  try { file = await fs.open(path.join(records.folder(id), "output.log")) } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e
    // Only what came with the result is left on this computer.
    const { bytes, head, tail } = records.outcome(id)!.output!
    return joined(head, { bytes: Math.max(0, bytes - Buffer.byteLength(head + tail)) }, tail)
  }
  try {
    const { size } = await file.stat()
    const part = async (from: number, length: number) => {
      const all = Buffer.alloc(length)
      let at = 0
      for (let read = 1; at < length && read; at += read) read = (await file.read(all, at, length - at, from + at)).bytesRead
      return all.subarray(0, at)
    }
    // Of one from another machine, the middle may have stayed there, with the number of lines that end in it (far.ts).
    const left = await fs.readFile(path.join(records.folder(id), "cut.json"), "utf8").then((t) => JSON.parse(t) as { bytes: number; lines: number }, () => ({ bytes: 0, lines: 0 }))
    if (size <= keptOfBeginning + keptOfEnd && !left.bytes) return { text: plain((await part(0, size)).toString("utf8")) }
    const head = await part(0, keptOfBeginning), tail = await part(size - keptOfEnd, keptOfEnd)
    let to = head.lastIndexOf(10, keptOfBeginning - 1) + 1, skip = tail.indexOf(10) + 1
    const atLine = to > keptOfBeginning - near
    if (!atLine) to = wholeCharacters(head)
    if (!skip || skip > near) for (skip = 0; skip < 3 && inCharacter(tail[skip]);) skip++
    const from = size - tail.length + skip, before = await linesIn(file, 0, to), last = before + await linesIn(file, to, from) + left.lines
    const first = before + (atLine ? 1 : 2) // of the lines that are missing as a whole
    return joined(head.subarray(0, to).toString("utf8"), { ...(first <= last ? { from: first, to: last } : {}), bytes: from - to + left.bytes }, tail.subarray(skip).toString("utf8"))
  } finally { await file.close() }
}
