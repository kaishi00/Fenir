// Reads and writes zip files. What is in one was made by somebody else, so
// nothing it says about itself is believed: not a size, not a path. It uses
// nothing but Node, so that long/apart.ts can run it closed off.
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib"

/** Its message is for the person. */
export class BadZip extends Error {}
export type File = { path: string; data: Buffer }
/** `files`: how many it may hold. `bytes`: how much they may come to, unpacked. */
export type Most = { files: number; bytes: number }

const no = (why: string): never => { throw new BadZip(`This zip file can't be used: ${why}`) }
const broken = "it is damaged, or isn't a zip file."
const endMark = 0x06054b50, entryMark = 0x02014b50, fileMark = 0x04034b50
const utf8 = 0x800, unixMade = 3, macMade = 19, dos1980 = 0x21
/** What names are in that don't say what they are in: the first PCs' own letters, from 128 on. */
const oldLetters = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0"
/** Macs write UTF-8 without saying so. */
function nameIn(raw: Buffer): string {
  try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw) } catch { return Array.from(raw, (b) => (b < 128 ? String.fromCharCode(b) : oldLetters[b - 128])).join("") }
}

/** Names that Windows keeps for devices, whatever stands after the dot. */
const devices = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i
/** A path inside a skill, as `a/b.md`. Refused if it leads anywhere else, or can't be a file on some system. */
export function safePath(path: string): string {
  const parts = path.split("/")
  if (!path.isWellFormed() || /[\p{Cc}\\:<>"|?*]/u.test(path) || path.length > 400 || parts.some((p) => !p || p === "." || p === ".." || /[. ]$/.test(p) || devices.test(p))) throw new BadZip(`This file's path can't be used: ${JSON.stringify(path.slice(0, 80))}.`)
  return path
}
/** Two that are one file on a Mac or on Windows. */
export const samePath = (path: string): string => path.normalize("NFC").toUpperCase().toLowerCase().normalize("NFC")
/** The first of these paths that is there twice, or is a file and a folder at once. */
export function clash(paths: string[]): string | undefined {
  const files = new Set<string>(), folders = new Set<string>()
  for (const path of paths) {
    const parts = samePath(path).split("/"), over = parts.slice(1).map((_, i) => parts.slice(0, i + 1).join("/"))
    if (files.has(parts.join("/")) || folders.has(parts.join("/")) || over.some((f) => files.has(f))) return path
    files.add(parts.join("/"))
    for (const f of over) folders.add(f)
  }
  return undefined
}

/** One file in a zip, not unpacked yet. `size`: what it says it is. */
export type Entry = { path: string; size: number; read(): Buffer }
const damaged = (e: unknown): never => { throw e instanceof BadZip ? e : new BadZip(`This zip file can't be used: ${(e as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE" ? "a file in it unpacks to more than it says." : broken}`) }

/** What a zip holds. Nothing is unpacked before it is read, one at a time, and `size` is the most that this gives. */
export function entriesIn(zip: Buffer, mostFiles: number): Entry[] {
  // The end of the file says where its list is. A comment of up to 65,535 bytes can follow.
  let end = zip.length - 22
  while (end >= 0 && end >= zip.length - 22 - 0xffff && !(zip.readUInt32LE(end) === endMark && end + 22 + zip.readUInt16LE(end + 20) === zip.length)) end--
  if (end < 0 || end < zip.length - 22 - 0xffff) no(broken)
  const count = zip.readUInt16LE(end + 10), size = zip.readUInt32LE(end + 12), start = zip.readUInt32LE(end + 16)
  if (zip.readUInt16LE(end + 4) || zip.readUInt16LE(end + 8) !== count) no("it is in several parts.")
  if (count === 0xffff || start === 0xffffffff) no("it is too large.")
  if (start + size > end) no(broken)
  const all: Entry[] = []
  let at = start
  try {
    for (let i = 0; i < count; i++) {
      if (at + 46 > end || zip.readUInt32LE(at) !== entryMark) no(broken)
      const made = zip.readUInt8(at + 5), flags = zip.readUInt16LE(at + 8), method = zip.readUInt16LE(at + 10), crc = zip.readUInt32LE(at + 16), packed = zip.readUInt32LE(at + 20), whole = zip.readUInt32LE(at + 24)
      const name = zip.readUInt16LE(at + 28), outer = zip.readUInt32LE(at + 38), where = zip.readUInt32LE(at + 42), path = nameIn(zip.subarray(at + 46, at + 46 + name))
      at += 46 + name + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
      const kind = made === unixMade || made === macMade ? (outer >>> 16) & 0xf000 : 0
      if (path.endsWith("/") && (!kind || kind === 0x4000)) continue // a folder. Those that matter are in the paths of their files
      if (flags & 1) no("it is encrypted.")
      if (kind && kind !== 0x8000) no("it holds a link or something else that isn't a file.")
      if (method !== 0 && method !== 8) no("it is packed in a way that Fenir doesn't know.")
      if (all.length === mostFiles) no(`it holds more than ${mostFiles} files.`)
      safePath(path)
      if (where + 30 > start || zip.readUInt32LE(where) !== fileMark) no(broken)
      const from = where + 30 + zip.readUInt16LE(where + 26) + zip.readUInt16LE(where + 28)
      if (from + packed > start) no(broken)
      all.push({
        path, size: whole,
        read() {
          try {
            const raw = zip.subarray(from, from + packed), data = method === 0 ? Buffer.from(raw) : inflateRawSync(raw, { maxOutputLength: Math.max(1, whole) })
            return data.length === whole && crc32(data) === crc ? data : no(broken)
          } catch (e) { return damaged(e) }
        },
      })
    }
  } catch (e) { damaged(e) }
  const twice = clash(all.map((e) => e.path))
  if (twice !== undefined) no(`it holds ${JSON.stringify(twice.slice(0, 80))} twice.`)
  return all
}
/** All of it at once. */
export function unzip(zip: Buffer, most: Most): File[] {
  const all = entriesIn(zip, most.files)
  if (all.reduce((n, e) => n + e.size, 0) > most.bytes) no(`its files are larger than ${Math.floor(most.bytes / 2 ** 20)} MB together.`)
  return all.map((e) => ({ path: e.path, data: e.read() }))
}

/** The same files always give the same zip. */
export function zipped(files: File[]): Buffer {
  const bodies: Buffer[] = [], list: Buffer[] = []
  let at = 0
  for (const { path, data } of files) {
    const name = Buffer.from(path), small = deflateRawSync(data), packed = small.length < data.length ? small : data
    const head = Buffer.alloc(26) // what a file's own head and its place in the list have in common
    head.writeUInt16LE(20, 0); head.writeUInt16LE(utf8, 2); head.writeUInt16LE(packed === data ? 0 : 8, 4); head.writeUInt16LE(dos1980, 8)
    head.writeUInt32LE(crc32(data), 10); head.writeUInt32LE(packed.length, 14); head.writeUInt32LE(data.length, 18); head.writeUInt16LE(name.length, 22)
    const mark = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b }
    const rest = Buffer.alloc(14)
    rest.writeUInt32LE((0o100644 << 16) >>> 0, 6); rest.writeUInt32LE(at, 10)
    list.push(mark(entryMark), Buffer.from([20, unixMade]), head, rest, name)
    bodies.push(mark(fileMark), head, name, packed)
    at += 30 + name.length + packed.length
  }
  const all = Buffer.concat(list), end = Buffer.alloc(22)
  end.writeUInt32LE(endMark, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(all.length, 12); end.writeUInt32LE(at, 16)
  return Buffer.concat([...bodies, all, end])
}
