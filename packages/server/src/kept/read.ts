// Has the text of a person's file read, whatever its size. What can be read in
// parts is, each in a process of its own, so that neither its memory nor its
// time ends the work. What can't stays a file that the person has, and they and
// the bot are told what is missing and how to get it.
import fs from "node:fs"
import { Refused } from "../commands.ts"
import { isTooMuch, limitsFor, linesOf, readInto, type Limits } from "../long/apart.ts"
import { readers } from "./types.ts"

/** `text`: how many bytes of a text are read at once. `ms`, `letters`: after how much a PDF goes on in another process. */
export type Parts = { text: number; ms: number; letters: number }
const usual: Parts = { text: 32 * 2 ** 20, ms: 20_000, letters: 8 * 2 ** 20 }

/** How many bytes from `at` on make a part of a text: to the end of a line, or at least of a letter. */
async function partFrom(from: fs.promises.FileHandle, at: number, size: number, most: number): Promise<number> {
  if (size - at <= most) return size - at
  const look = Math.min(most, 1 << 20), b = Buffer.alloc(look)
  await from.read(b, 0, look, at + most - look)
  const line = b.lastIndexOf(10)
  if (line >= 0 && most - look + line + 1 > 0) return most - look + line + 1
  let end = look
  while (end > look - 4 && end > 1 && (b[end - 1]! & 0xc0) === 0x80) end-- // in the middle of a letter
  if (b[end - 1]! >= 0xc0) end--
  return most - look + end || most
}

/** Puts it into `to`, for `linesOf`. `left`: what wasn't read, and what can be done about it. `memory`: how many bytes reading may take, null for as many as it needs. */
export async function readFile(to: string, file: string, type: string, signal: AbortSignal, { memory, limits, parts = usual }: { memory: number | null; limits?: Limits | undefined; parts?: Parts | undefined }): Promise<{ type: string; left?: string }> {
  const { size } = await fs.promises.stat(file), next = `${to}.next`, go = limits ?? limitsFor(size, memory)
  const more = (texts: Iterable<{ text: string; page?: number }>) => { for (const t of texts) fs.appendFileSync(to, `\n${JSON.stringify(t)}`) }
  async function inParts(): Promise<void> {
    const from = await fs.promises.open(file), each = limits ?? limitsFor(parts.text, memory)
    try {
      await fs.promises.writeFile(to, "{}", { mode: 0o600 })
      let some = false
      for (let at = 0; at < size;) {
        const end = at + await partFrom(from, at, size, parts.text), { texts } = await readInto(next, readers["text/plain"]!, { file, start: at, end: end - 1 }, {}, signal, each)
        if (texts) { some = true; more(linesOf(next)) }
        at = end
      }
      if (!some) throw new Refused("There is no text in this file.")
    } finally { await from.close(); await fs.promises.rm(next, { force: true }) }
  }
  const head = Buffer.alloc(2), from = await fs.promises.open(file)
  try { await from.read(head, 0, 2, 0) } finally { await from.close() }
  const wide = (head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff)
  if (type === "text/plain" && size > parts.text && !wide) { await inParts(); return { type } }
  let page = 1
  try {
    const first = await readInto(to, readers[type]!, { file }, type === "application/pdf" ? { parts } : {}, signal, go)
    let some = first.texts
    for (page = first.next ?? 0; page;) {
      const part = await readInto(next, readers[type]!, { file }, { parts, page }, signal, go)
      some += part.texts
      more(linesOf(next))
      page = part.next ?? 0
    }
    if (!some && (first.type ?? type) !== "application/zip") throw new Refused(type === "application/pdf" ? "There is no text in this PDF, only pictures of pages. Fenir can't read those yet." : "There is no text in this file.")
    return { type: first.type ?? type }
  } catch (e) {
    if (!isTooMuch(e)) throw e
    if (type === "text/html" && !wide) { await inParts(); return { type } } // with its tags, which is better than nothing
    const left = `${page > 1 ? `Fenir couldn't read it from page ${page} on` : "Fenir couldn't read what is in it"}, because ${e.why}. The file itself is here and can be downloaded. To have all of it read, split it into smaller files, or have the owner of this Fenir allow more memory for reading and add it again.`
    if (page === 1) await fs.promises.writeFile(to, "{}", { mode: 0o600 })
    more([{ text: `[${left}]` }])
    return { type, left }
  } finally { await fs.promises.rm(next, { force: true }) }
}
