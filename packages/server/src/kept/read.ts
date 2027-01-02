// Has the text of a person's file read, whatever its size. What can be read in
// parts is, each in a process of its own, so that neither its memory nor its
// time ends the work. What can't stays a file that the person has, and they and
// the bot are told what is missing and how to get it.
import fs from "node:fs"
import { Refused } from "../commands.ts"
import { canPass, isTooMuch, limitsFor, mostMemory, readInto, reasons, type About, type Limits, type TooMuch } from "../long/apart.ts"
import { readers } from "./types.ts"

/** `text`: how many bytes of a text are read at once. `ms`, `letters`: after how much a PDF goes on in another process. */
export type Parts = { text: number; ms: number; letters: number }
/** How far it was read into the same file before, by bytes of a text or by pages of a PDF, when it goes on after a wait. `some`: whether there was text. `bytes`: how long that file was then. `type`: what it turned out to be, where only its reader can tell. `stuck`: how often it ended at the same place. */
export type Place = { at: number; page: number; some: number; bytes: number; type?: string; stuck?: { at: string; times: number } }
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
/** After so many goes that ended at the same place, it is that place and not the computer. They take more than half an hour, since each waits longer than the one before (store.ts). */
const mostAt = 6
/** How much smaller a part of a text gets before it is given up. */
const smallest = 32

/** Puts it into `to`, for `linesOf`. `left`: what wasn't read, and what can be done about it. `memory`: how many bytes reading may take, null for as many as it needs. `room`: how many are free for its text. */
export async function readFile(to: string, file: string, type: string, signal: AbortSignal, { memory, room, again, limits, parts = usual }: { memory: number | null; room: () => number; /** It is tried again later if the reader was ended, broke off or took too long, or there is no space for more text, from there on. */ again?: Place | undefined; limits?: Limits | undefined; parts?: Parts | undefined }): Promise<{ type: string; left?: string }> {
  const place = again ?? beginning(), { size } = await fs.promises.stat(file)
  /** What was written and isn't part of it, as after a go that failed, takes no space from the next one. */
  const tidy = () => (place.bytes ? fs.promises.truncate(to, place.bytes) : fs.promises.rm(to, { force: true }))
  /** One more go, of `bytes` of the file, whose texts come behind those that are there. */
  async function go(from: { start?: number; end?: number }, about: About, reader: string, bytes = size): Promise<Awaited<ReturnType<typeof readInto>>> {
    await tidy()
    return readInto(to, readers[reader]!, { file, ...from }, about, signal, limits ?? limitsFor(bytes, memory, room()), place.bytes)
  }
  /** Whether it is tried again later. Once the same place ended it again and again, what was read before it is given, and what is missing is said. One that breaks off at its beginning has nothing to give, so it goes on waiting. */
  function waits(e: TooMuch): boolean {
    if (!again || !canPass(e)) return false
    if (e.of === "ended" || e.of === "room") return true
    const at = `${place.at} ${place.page}`, times = place.stuck?.at === at ? place.stuck.times + 1 : 1
    place.stuck = { at, times }
    return times < mostAt || (e.of === "broke" && !place.bytes)
  }
  const keep = () => { place.bytes = fs.statSync(to).size }
  /** `what`: as a sentence that goes on with why. */
  async function leave(what: string, { of }: TooMuch): Promise<string> {
    const left = `${what}, because ${of === "room" ? "there is no space for its text on Fenir's computer" : reasons[of]}. The file itself is here and can be downloaded. ${of === "room" ? "To have all of it read, add it again once there is more space." : of === "ended" || of === "broke" || of === "time" ? "To have all of it read, add it again when the computer has less to do, or split it into smaller files." : `To have all of it read, split it into smaller files${of === "memory" && memory !== null && memory < mostMemory ? ", or have the owner of this Fenir allow more memory for reading and add it again" : ""}.`}`
    await tidy()
    await fs.promises.appendFile(to, `${place.bytes ? "" : "{}"}\n${JSON.stringify({ text: `[${left}]` })}`, { mode: 0o600 })
    return left
  }
  async function inParts(): Promise<{ type: string; left?: string }> {
    const from = await fs.promises.open(file)
    try {
      const { charset, some } = await writtenIn(from, size)
      if (!some) throw new Refused("There is no text in this file.")
      for (let most = parts.text; place.at < size;) {
        const { at } = place
        const end = at + await partFrom(from, at, size, most, charset)
        try {
          await go({ start: at, end: end - 1 }, { charset }, "text/plain", end - at)
          place.at = end
          keep()
        } catch (e) {
          if (!isTooMuch(e)) throw e
          if (most <= parts.text / smallest && waits(e)) throw e
          if (most <= parts.text / smallest) return { type, left: await leave(at ? `Fenir could read only the first ${Math.floor(at / size * 100)}% of it` : "Fenir couldn't read what is in it", e) }
          most = Math.ceil(most / 2)
        }
      }
      return { type }
    } finally { await from.close() }
  }
  let each = parts
  /** All of it, or of a PDF some pages. If they are too much together, one after the other, so that only what can't be read is missing. */
  async function pages(): Promise<Awaited<ReturnType<typeof go>>> {
    const some = () => go({}, type === "application/pdf" ? { parts: each, page: place.page } : {}, type)
    try { return await some() } catch (e) {
      if (!isTooMuch(e) || type !== "application/pdf" || each !== parts) throw e
      each = { ...parts, letters: -1 }
      return await some()
    }
  }
  try {
    if ((type === "text/plain" && size > parts.text) || place.at) return await inParts()
    try {
      while (place.page) {
        const part = await pages()
        if (part.type) place.type = part.type
        place.some += part.texts
        place.page = part.next ?? 0
        keep()
      }
      type = place.type ?? type
      if (!place.some && type !== "application/zip") throw new Refused(type === "application/pdf" ? "There is no text in this PDF, only pictures of pages. Fenir can't read those yet." : "There is no text in this file.")
      return { type }
    } catch (e) {
      if (!isTooMuch(e) || (!((e.of === "broke" || e.of === "time") && type === "text/html") && waits(e))) throw e // a page that breaks its reader, or takes it too long, can be read as it is written
      if (type === "text/html") return await inParts() // with its tags, which is better than nothing
      return { type, left: await leave(place.page > 1 ? `Fenir couldn't read it from page ${place.page} on` : "Fenir couldn't read what is in it", e) }
    }
  } catch (e) {
    if (isTooMuch(e)) await tidy() // it goes on later, and until then others can have the space
    throw e
  }
}
