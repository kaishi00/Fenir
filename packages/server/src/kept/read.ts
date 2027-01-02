// Has the text of a person's file read, whatever its size. What can be read in
// parts is, each in a process of its own, so that neither its memory nor its
// time ends the work. What can't stays a file that the person has, and they and
// the bot are told what is missing and how to get it.
import fs from "node:fs"
import { Refused } from "../commands.ts"
import { canPass, isTooMuch, limitsFor, linesOf, mostMemory, readInto, reasons, type Limits, type TooMuch } from "../long/apart.ts"
import { readers } from "./types.ts"

/** `text`: how many bytes of a text are read at once. `ms`, `letters`: after how much a PDF goes on in another process. */
export type Parts = { text: number; ms: number; letters: number }
/** How far it was read into the same file before, by bytes of a text or by pages of a PDF, when it goes on after a wait. `some`: whether there was text. `bytes`: how long that file was then. `type`: what it turned out to be, where only its reader can tell. */
export type Place = { at: number; page: number; some: number; bytes: number; type?: string }
export const beginning = (): Place => ({ at: 0, page: 1, some: 0, bytes: 0 })
const usual: Parts = { text: 32 * 2 ** 20, ms: 20_000, letters: 8 * 2 ** 20 }

/** How the letters of a text are written, and whether it has any. Told once for all of it, since a part can look like something else. */
async function writtenIn(from: fs.promises.FileHandle, size: number): Promise<{ charset: string; some: boolean }> {
  const b = Buffer.alloc(Math.min(size, 1 << 20))
  let letters: TextDecoder | undefined, charset = "utf-8", some = false
  for (let at = 0, n; at < size && (n = (await from.read(b, 0, b.length, at)).bytesRead); at += n) {
    if (!letters) {
      if (b[0] === 0xff && b[1] === 0xfe) charset = "utf-16le"; else if (b[0] === 0xfe && b[1] === 0xff) charset = "utf-16be"
      letters = new TextDecoder(charset, { fatal: charset === "utf-8" })
    }
    try { const text = letters.decode(b.subarray(0, n), { stream: at + n < size }); some ||= /\S/.test(text) } catch { return { charset: "windows-1252", some: true } }
    if (some && charset !== "utf-8") break
  }
  return { charset, some }
}
/** How many bytes from `at` on make a part of a text: to the end of a line, or at least of a letter. */
async function partFrom(from: fs.promises.FileHandle, at: number, size: number, most: number, charset: string): Promise<number> {
  if (size - at <= most) return size - at
  if (charset.startsWith("utf-16")) {
    const end = most - most % 2, b = Buffer.alloc(2)
    await from.read(b, 0, 2, at + end - 2)
    const last = charset === "utf-16le" ? b.readUInt16LE() : b.readUInt16BE()
    return end > 2 && ((last & 0xfc00) === 0xd800 || last === 13) ? end - 2 : end // half a letter, or half of the end of a line
  }
  const look = Math.min(most, 1 << 20), b = Buffer.alloc(look)
  await from.read(b, 0, look, at + most - look)
  const line = b.lastIndexOf(10)
  if (line >= 0) return most - look + line + 1
  let end = look
  while (end > look - 4 && end > 1 && (b[end - 1]! & 0xc0) === 0x80) end-- // in the middle of a letter
  if (b[end - 1]! >= 0xc0) end--
  return most - look + end || most
}
/** How much smaller a part of a text gets before it is given up. */
const smallest = 32

/** What is missing, and what can be done about it. `what`: as a sentence that goes on with why. */
export const leftOut = (what: string, { of }: TooMuch, memory: number | null): string => `${what}, because ${of === "room" ? "there is no space for its text on Fenir's computer" : reasons[of]}. The file itself is here and can be downloaded. ${of === "room" ? "To have all of it read, add it again once there is more space." : of === "ended" || of === "broke" ? "To have all of it read, add it again when the computer has less to do, or split it into smaller files." : `To have all of it read, split it into smaller files${of === "memory" && memory !== null && memory < mostMemory ? ", or have the owner of this Fenir allow more memory for reading and add it again" : ""}.`}`

/** Puts it into `to`, for `linesOf`. `left`: what wasn't read, and what can be done about it. `memory`: how many bytes reading may take, null for as many as it needs. `room`: how many are free for its text. */
export async function readFile(to: string, file: string, type: string, signal: AbortSignal, { memory, room, again, limits, parts = usual }: { memory: number | null; room: () => number; /** It is tried again later if the reader was ended or broke off, or there is no space for more text, from there on. */ again?: Place | undefined; limits?: Limits | undefined; parts?: Parts | undefined }): Promise<{ type: string; left?: string }> {
  const place = again ?? beginning(), { size } = await fs.promises.stat(file), next = `${to}.next`
  /** What was written and isn't part of it, as after a go that failed, takes no space from the next one. */
  const tidy = async () => { await fs.promises.rm(next, { force: true }); if (place.bytes) await fs.promises.truncate(to, place.bytes); else await fs.promises.rm(to, { force: true }) }
  /** For a go that writes into `into`. What goes into `next` is there twice for a moment. */
  const go = (into: string, bytes = size) => limits ?? limitsFor(bytes, memory, into === next ? room() / 2 : room())
  const more = (texts: Iterable<{ text: string; page?: number }>) => { for (const t of texts) fs.appendFileSync(to, `\n${JSON.stringify(t)}`) }
  const keep = () => { place.bytes = fs.statSync(to).size }
  await tidy() // a full disk may have left half a line
  const leave = (what: string, e: TooMuch): string => { const left = leftOut(what, e, memory); more([{ text: `[${left}]` }]); return left }
  async function inParts(): Promise<{ type: string; left?: string }> {
    const from = await fs.promises.open(file)
    try {
      const { charset, some } = await writtenIn(from, size)
      if (!some) throw new Refused("There is no text in this file.")
      if (!place.at) await fs.promises.writeFile(to, "{}", { mode: 0o600 })
      for (let most = parts.text; place.at < size;) {
        const { at } = place
        const end = at + await partFrom(from, at, size, most, charset)
        try {
          await readInto(next, readers["text/plain"]!, { file, start: at, end: end - 1 }, { charset }, signal, go(next, end - at))
          more(linesOf(next))
          place.at = end
          keep()
        } catch (e) {
          if (!isTooMuch(e)) throw e
          await fs.promises.rm(next, { force: true })
          if (canPass(e) && again && most <= parts.text / smallest) throw e
          if (most <= parts.text / smallest) return { type, left: leave(at ? `Fenir could read only the first ${Math.floor(at / size * 100)}% of it` : "Fenir couldn't read what is in it", e) }
          most = Math.ceil(most / 2)
        }
      }
      return { type }
    } finally { await from.close(); await fs.promises.rm(next, { force: true }) }
  }
  if ((type === "text/plain" && size > parts.text) || place.at) return await inParts()
  let each = parts
  try {
    /** All of it, or of a PDF some pages. If they are too much together, one after the other, so that only what can't be read is missing. */
    const pages = async (into: string) => {
      const some = () => readInto(into, readers[type]!, { file }, type === "application/pdf" ? { parts: each, page: place.page } : {}, signal, go(into))
      try { return await some() } catch (e) {
        if (!isTooMuch(e) || type !== "application/pdf" || each !== parts) throw e
        each = { ...parts, letters: -1 }
        await tidy()
        return await some()
      }
    }
    while (place.page) {
      const from = place.page, part = await pages(from === 1 ? to : next)
      if (from !== 1) more(linesOf(next))
      if (part.type) place.type = part.type
      place.some += part.texts
      place.page = part.next ?? 0
      keep()
    }
    type = place.type ?? type
    if (!place.some && type !== "application/zip") throw new Refused(type === "application/pdf" ? "There is no text in this PDF, only pictures of pages. Fenir can't read those yet." : "There is no text in this file.")
    return { type }
  } catch (e) {
    if (!isTooMuch(e) || (canPass(e) && again && !(e.of === "broke" && type === "text/html"))) { await tidy(); throw e } // a page that breaks its reader can be read as it is written
    if (type === "text/html") return await inParts() // with its tags, which is better than nothing
    if (place.page === 1) await fs.promises.writeFile(to, "{}", { mode: 0o600 })
    return { type, left: leave(place.page > 1 ? `Fenir couldn't read it from page ${place.page} on` : "Fenir couldn't read what is in it", e) }
  } finally { await fs.promises.rm(next, { force: true }) }
}
