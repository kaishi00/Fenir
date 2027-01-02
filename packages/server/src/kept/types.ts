// What a file is, told by what is in it. Its name says nothing: anybody can call
// anything "photo.jpg".
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { isMedia, mediaOf } from "@fenir/protocol"
import { Refused } from "../commands.ts"
import { html, type Source } from "../long/apart.ts"
import { lookOf, oldOffice, starts, unknown } from "./look.ts"

/** Where the package really is: pnpm only links to it, and Node's permissions are for the folder itself. */
const pdfjs = fs.realpathSync(path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")))
const archive: Source = { file: new URL("./archive.ts", import.meta.url), with: ["./look.ts", "./office.ts", "./pdf.ts", "./text.ts", "../long/html.ts", "../zip.ts"].map((f) => new URL(f, import.meta.url)), library: pdfjs }
/** What reads each kind that there is. Of a zip file, its reader tells whether it is from Word or Excel, or an archive of any files. */
export const readers: Record<string, Source> = {
  "text/plain": new URL("./text.ts", import.meta.url), "text/html": html,
  "application/pdf": { file: new URL("./pdf.ts", import.meta.url), library: pdfjs },
  "application/zip": archive, "application/x-tar": archive, "application/gzip": archive,
}
/** `f`: a file that has text for bots to read. A recording has once it is heard, unless the person spoke in it themselves. */
export const withText = "(f.heard IS 'done' OR (f.type NOT LIKE 'image/%' AND f.type NOT LIKE 'audio/%' AND f.type NOT LIKE 'video/%'))"
export const isPicture = (type: string) => type.startsWith("image/")
/** Where the lines of a picture end that begin at `at`: at the next mark that isn't part of them. */
function linesEnd(jpeg: Buffer, at: number): number {
  for (;;) {
    at = jpeg.indexOf(0xff, at)
    const next = at < 0 ? undefined : jpeg[at + 1]
    if (next === undefined) return jpeg.length
    if (next !== 0 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)) return at
    at += next === 0xff ? 1 : 2
  }
}
/** Whether a part that programs may put anything into only says how the picture is to be shown. The first can have a small picture in it, and then it goes. */
const colors = (mark: number, part: Buffer): boolean => [[0xe0, "JFIF\0", 14], [0xe2, "ICC_PROFILE\0", Infinity], [0xee, "Adobe", 12]].some(([m, name, most]) => mark === m && part.length <= Number(most) && part.toString("latin1", 0, String(name).length) === name)
/** A JPEG without what is written beside the picture, such as where it was taken, and how large it is. Undefined if it doesn't say, or if its end is missing, as in a damaged one. */
export function bare(jpeg: Buffer): { bytes: Buffer; wide: number; high: number } | undefined {
  const parts = [jpeg.subarray(0, 2)]
  let size: { wide: number; high: number } | undefined
  for (let at = 2, lines = false; at + 1 < jpeg.length && jpeg[at] === 0xff;) {
    const mark = jpeg[at + 1]!
    if (mark === 0xd9) return size && lines ? { bytes: Buffer.concat([...parts, jpeg.subarray(at, at + 2)]), ...size } : undefined // what is behind the end isn't the picture
    if (at + 9 >= jpeg.length) break
    if (mark === 0xff) { at++; continue }
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) { const high = jpeg.readUInt16BE(at + 5), wide = jpeg.readUInt16BE(at + 7); if (wide && high) size = { wide, high } }
    let end = at + 2 + jpeg.readUInt16BE(at + 2)
    if (mark === 0xda) { end = linesEnd(jpeg, end); lines = true } // the picture itself, which can come in several goes
    if (mark !== 0xfe && (mark < 0xe0 || mark > 0xef || colors(mark, jpeg.subarray(at + 4, end)))) parts.push(jpeg.subarray(at, end))
    at = end
  }
  return undefined
}
/** With more points than this, a picture takes too much of a phone to be shown by itself. */
const mostPoints = 50e6
/** How large a picture is, for those that browsers show. Undefined if it doesn't say. */
export function sizeIn(b: Buffer, type: string): { wide: number; high: number } | undefined {
  const word = (at: number) => b.toString("latin1", at, at + 4)
  const [wide, high] = type === "image/jpeg" ? Object.values(bare(b) ?? {}).slice(1) as number[]
    : b.length < 30 ? [] : type === "image/png" ? [b.readUInt32BE(16), b.readUInt32BE(20)] : type === "image/gif" ? [b.readUInt16LE(6), b.readUInt16LE(8)] : type !== "image/webp" ? []
    : word(12) === "VP8X" ? [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1] : word(12) === "VP8L" ? [(b.readUInt32LE(21) & 0x3fff) + 1, (b.readUInt32LE(21) >>> 14 & 0x3fff) + 1] : word(12) === "VP8 " ? [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff] : []
  return wide && high && wide * high <= mostPoints ? { wide, high } : undefined
}
/** Kinds that a browser may be told of. Any other is only bytes to it. */
const known = new Set(["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp"])
export const harmless = (type: string) => known.has(type) || isMedia(type)
/** Why a bot can't read one that it gets all the same. */
export const unreadable = (type: string): string => type === oldOffice ? "Fenir can't read old Word and Excel files, or ones with a password. Saved as .docx or .xlsx without a password, it can." : "Fenir can't read this kind of file."

/** The same for one on the disk, which can be too large to have all of it in memory. */
export async function typeIn(file: string): Promise<string> {
  const from = await fs.promises.open(file)
  try {
    const some = Buffer.alloc(1 << 20), { size } = await from.stat(), next = async () => some.subarray(0, (await from.read(some, 0, some.length, null)).bytesRead)
    let b = await next()
    const type = typeOf(b, b.length === size)
    if (type.startsWith("text/") && !starts(b, 0xff, 0xfe) && !starts(b, 0xfe, 0xff)) while ((b = await next()).length) if (b.includes(0)) return unknown
    return type
  } finally { await from.close() }
}

/** With fewer bytes than this, even a kind that Fenir knows can't be told. */
export const enoughToTell = 262
/** `bytes`: all of it, or its beginning. `whole`: which of them. */
export function typeOf(bytes: Buffer, whole = true): string {
  const type = lookOf(bytes, whole)
  return type === unknown || type.startsWith("text/") ? mediaOf(bytes) ?? type : type
}

/** What sound or video really is, once all of it is here. Of a large one, only a little is read. `looks`: by its first bytes. */
export async function played(file: string, looks: string): Promise<string> {
  const from = await fs.promises.open(file), most = 4 * 2 ** 20
  try {
    const read = async (at: number, size: number) => { const b = Buffer.alloc(size); return b.subarray(0, (await from.read(b, 0, size, at)).bytesRead) }
    async function* boxes(at: number, end: number) {
      for (let n = 0; n < 10_000 && at < end; n++) {
        const box = await read(at, 16)
        if (box.length < 8) return
        const small = box.readUInt32BE(0), long = small === 1 && box.length === 16, size = long ? Number(box.readBigUInt64BE(8)) : small || end - at // 0: up to the end
        if (size < 8) return
        yield { name: box.toString("latin1", 4, 8), at, head: long ? 16 : 8, end: Math.min(at + size, end) }
        at += size
      }
    }
    if (looks === "audio/ogg") return /\x80theora|\x01video\0/.test((await read(0, 65_536)).toString("latin1")) ? "video/ogg" : looks
    if (looks === "video/webm") {
      const begins = (await read(0, most)).toString("latin1"), kind = begins.slice(0, 100).includes("matroska") ? "x-matroska" : "webm" // the two begin alike
      return `${/V_(?:VP|AV1|MPEG|THEORA|MS)/.test(begins) ? "video" : "audio"}/${kind}`
    }
    if (looks !== "video/mp4" && looks !== "video/quicktime") return looks
    // Such a file is made of boxes, and the one called "moov" says what is in it. It can be the last. In it, each track says what it is in a box of its own, beside tables that can be long.
    for await (const moov of boxes(0, Infinity)) if (moov.name === "moov") {
      for await (const track of boxes(moov.at + moov.head, moov.end)) if (track.name === "trak")
        for await (const media of boxes(track.at + track.head, track.end)) if (media.name === "mdia")
          for await (const says of boxes(media.at + media.head, media.end)) if (says.name === "hdlr" && (await read(says.at + says.head + 8, 4)).toString("latin1") === "vide") return looks
      return "audio/mp4"
    }
    throw new Refused("This recording isn't whole, so nothing can play it.")
  } finally { await from.close() }
}
