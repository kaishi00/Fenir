// Reads zip files, and .tar, .gz and .tar.gz: a list of what is in one, and then
// the text of each file in it that has some, also in archives inside it. Runs in
// the process that long/apart.ts starts, and loads only the readers beside it.
//
// An archive is made by somebody else. Its paths are only ever text here, and
// nothing is unpacked before it is its turn, so that one that would unpack to
// endless data gives its list and no more than there is room for.
import { createHash } from "node:crypto"
import { gunzipSync } from "node:zlib"
import type { About, Archive, Read } from "../long/apart.ts"
import { BadZip, entriesIn, type Entry } from "../zip.ts"
import { isArchive, lookOf, oldOffice, unknown } from "./look.ts"

/** Enough of a file to tell what it is. */
const toTell = 4096
/** The longest path that is shown whole. */
const longest = 400
const sizeOf = (n: number) => (n === 1 ? "1 byte" : n < 1000 ? `${n} bytes` : n < 1e6 ? `${Math.round(n / 1000)} KB` : `${(n / 1e6).toFixed(1)} MB`)
/** On one line, the same however it was written. */
export const pathOf = (path: string): string => path.toWellFormed().normalize("NFC").replaceAll("\\", "/").replace(/[\p{Cc}\u2028\u2029]+/gu, " ").replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, longest).toWellFormed()
/** What the text of a file in an archive begins with. */
export const headOf = (path: string): string => `# ${path}\n\n`
/** What Macs put into every zip beside the person's files. */
const ofMacs = (path: string) => /(?:^|\/)(?:__MACOSX\/|\.DS_Store$)/.test(path)

const text = (b: Buffer) => { const end = b.indexOf(0); return b.toString("utf8", 0, end < 0 ? b.length : end) }
/** The files in a .tar, as most programs write it, with long names in either way that there is. */
function filesInTar(tar: Buffer): Entry[] {
  const all: Entry[] = []
  let longName: string | undefined
  for (let at = 0; at + 512 <= tar.length;) {
    const head = tar.subarray(at, at + 512)
    if (!head[0]) { at += 512; continue } // the end, or room that is left
    const number = head[124]! & 0x80 ? Number(head.readBigUInt64BE(128)) : parseInt(text(head.subarray(124, 136)).trim() || "0", 8), kind = String.fromCharCode(head[156]!), from = at + 512
    if (!Number.isSafeInteger(number) || number < 0 || from + number > tar.length) throw new BadZip("damaged")
    const data = tar.subarray(from, from + number), before = text(head.subarray(345, 500))
    at = from + Math.ceil(number / 512) * 512
    if (kind === "L") { longName = text(data); continue }
    if (kind === "x") { longName = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(data.toString())?.[1] ?? longName; continue }
    if (kind === "g" || kind === "K") continue
    const path = longName ?? (before && text(head.subarray(257, 262)) === "ustar" && head[262] === 0 ? `${before}/` : "") + text(head.subarray(0, 100))
    longName = undefined
    if (kind === "5" || path.endsWith("/")) continue
    const file = kind === "0" || kind === "\0" || kind === "7"
    all.push({ path, size: number, read: () => data, head: (n) => data.subarray(0, n), ...(file ? {} : { problem: "it is a link or something else that isn't a file" }) })
  }
  return all
}
/** `name`: of the archive, since a .gz may hold one file without a name of its own. */
function filesIn(bytes: Buffer, type: string, name: string): Entry[] {
  if (type === "application/zip") return entriesIn(bytes, Infinity, true)
  if (type === "application/x-tar") return filesInTar(bytes)
  const data = gunzipSync(bytes)
  if (lookOf(data.subarray(0, toTell), false) === "application/x-tar") return filesInTar(data)
  return [{ path: name.replace(/^.*\//s, "").replace(/\.gz$/i, "") || "file", size: data.length, read: () => data, head: (n) => data.subarray(0, n) }]
}

type One = { entry: Entry; path: string; type: string; problem?: string | undefined; /** Its text comes, or what is in it. */ comes: boolean }
/** One that is read in its turn. `text`: what there is to say of it, once that is asked for. */
type Turn = { path: string | undefined; text(): Promise<string | undefined> }
const problemOf: Record<string, string> = { [unknown]: "Fenir can't read this kind", [oldOffice]: "an old Word or Excel file, or one with a password, which Fenir can't read" }
const said = (e: unknown) => (e instanceof BadZip || (e as NodeJS.ErrnoException).code?.startsWith("Z_") ? "it is damaged" : undefined)

async function textOf(bytes: Buffer, type: string, library: string | undefined): Promise<{ text?: string; problem?: string }> {
  const { read } = await import(type === "application/pdf" ? "./pdf.ts" : type === "application/zip" ? "./office.ts" : type === "text/html" ? "../long/html.ts" : "./text.ts") as { read(bytes: Uint8Array<ArrayBuffer>, about: About): Read | Promise<Read> }
  // A reader may keep what it gets, and the library for PDFs takes it away.
  const got = await read(new Uint8Array(bytes), library === undefined ? {} : { library })
  if (got.problem !== undefined) return { problem: got.problem }
  if (!got.texts.length) return {}
  return { text: got.texts.map((t) => (t.page === undefined ? t.text : `[page ${t.page}]\n${t.text}`)).join("") }
}

export async function read(bytes: Uint8Array<ArrayBuffer>, { library, page: first = 0, parts, archive }: About): Promise<Read> {
  const { name, type: outer, most, only, failed = {} }: Archive = archive ?? { name: "file", type: "application/zip", most: null }, began = Date.now(), from = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let n = 0, room = most ?? Infinity

  /** All that is in one, in its order: its list, and then each file that has text. `inside`: the archives that it is in, so that one that holds itself ends. */
  async function* turns(bytes: Buffer, type: string, name: string, base: string, inside: string[]): AsyncGenerator<Turn> {
    const mine = n++, sum = createHash("sha256").update(bytes).digest("hex"), called = base ? base.slice(0, -1) : undefined
    const gone = failed[mine] ?? (inside.includes(sum) ? "it holds itself" : undefined)
    let all: One[] = [], macs = 0, wrong = gone
    if (!gone) try {
      for (const entry of filesIn(bytes, type, name)) {
        const path = pathOf(`${base}${entry.path}`)
        if (ofMacs(path)) { macs++; continue }
        const one: One = { entry, path, type: unknown, problem: entry.problem, comes: false }
        if (!entry.problem) try { one.type = lookOf(entry.head(toTell), entry.size <= toTell) } catch (e) { one.problem = said(e) ?? (() => { throw e })() }
        const reads = isArchive(one.type) || one.type === "application/pdf" || one.type.startsWith("text/")
        // What is unpacked is never more than it says here.
        if (!one.problem && reads && entry.size && entry.size <= room) { one.comes = true; room -= entry.size }
        one.problem ??= reads || one.type.startsWith("image/") ? undefined : problemOf[one.type]
        all.push(one)
      }
    } catch (e) { if (!called || !said(e)) throw e; all = []; wrong = "it is damaged" }
    const line = (o: One) => `- ${o.path} (${sizeOf(o.entry.size)})${o.problem ? `: ${o.problem}` : o.comes ? "" : !o.entry.size ? "" : o.type.startsWith("image/") ? ": a picture" : ": not read yet"}`
    const list = () => [
      `An archive with ${all.length === 1 ? "one file" : `${all.length} files`}.${all.some((o) => o.comes) ? " Their text comes after this list, each under its path." : ""}${all.length ? " To get one by itself, `read` the code of the archive with a slash and its path, such as f-1a2b3c4d/notes/a.txt. That also shows a picture, and reads what isn't read yet." : ""}${all.some((o) => !o.comes && !o.problem && o.entry.size && !o.type.startsWith("image/")) ? " Not all of it was read by itself, since it unpacks to so much. What says \"not read yet\" is only in this list until you get it that way." : ""}`,
      ...all.map(line), ...(macs ? [`(Without ${macs === 1 ? "one file" : `${macs} files`} that a Mac adds by itself.)`] : []),
    ].join("\n")
    yield { path: called, text: async () => (wrong ? `[It couldn't be read: ${wrong}.]` : list()) }
    for (const o of all) if (o.comes) {
      const why = failed[n]
      if (why !== undefined || !isArchive(o.type)) {
        n++
        yield { path: o.path, text: async () => {
          if (why !== undefined) return `[It couldn't be read: ${why}.]`
          try { const got = await textOf(o.entry.read(), o.type, library); return got.text ?? `[${got.problem ?? "There is no text in it."}]` } catch (e) { return `[It couldn't be read: ${said(e) ?? "it may be damaged"}.]` }
        } }
        continue
      }
      let data: Buffer
      try { data = o.entry.read() } catch (e) { const no = said(e); if (!no) throw e; n++; yield { path: o.path, text: async () => `[It couldn't be read: ${no}.]` }; continue }
      const office = o.type === "application/zip" && isOffice(data) ? await textOf(data, o.type, library).catch(() => undefined) : undefined
      if (office?.text !== undefined || office?.problem !== undefined) { n++; yield { path: o.path, text: async () => office.text ?? `[${office.problem}]` } } else yield* turns(data, o.type, o.path, `${o.path}/`, [...inside, sum])
    }
  }
  /** The one with this path, through the archives that it is in. */
  function find(bytes: Buffer, type: string, name: string, base: string): { entry: Entry; path: string } | undefined {
    const all = filesIn(bytes, type, name).map((entry) => ({ entry, path: pathOf(`${base}${entry.path}`) })), it = all.find((x) => x.path === only)
    if (it) return it
    for (const { entry, path } of all) if (only!.startsWith(`${path}/`) && !entry.problem) {
      const data = entry.read(), type = lookOf(data.subarray(0, toTell), false), inner = isArchive(type) ? find(data, type, path, `${path}/`) : undefined
      if (inner) return inner
    }
    return undefined
  }

  let go: AsyncGenerator<Turn>
  try {
    if (only !== undefined) {
      const it = find(from, outer, name, "")
      if (!it) return { texts: [], problem: "There is no file with this path in it. `read` with its code alone gives the list." }
      if (it.entry.problem) return { texts: [], problem: `This file can't be read: ${it.entry.problem}.` }
      const data = it.entry.read(), type = lookOf(data)
      if (type.startsWith("image/")) return { type, texts: [{ text: data.toString("base64") }] }
      const inner = isArchive(type) && !(type === "application/zip" && isOffice(data))
      if (!inner) {
        if (problemOf[type]) return { texts: [], problem: `This file can't be read: ${problemOf[type]}.` }
        const got = await textOf(data, type, library)
        if (got.text === undefined) return { texts: [], problem: got.problem ?? "There is no text in this file." }
        return { type, texts: [{ text: `${headOf(it.path)}${got.text}\n\n` }] }
      }
      go = turns(data, type, it.path, `${it.path}/`, [])
    } else {
      if (outer === "application/zip" && isOffice(from)) { const got = await office(bytes); if (got.type !== undefined || got.problem !== undefined) return got }
      go = turns(from, outer, name, "", [])
    }
    const texts: Read["texts"] = []
    let letters = 0, at = 0
    for await (const t of go) {
      if (at++ < first) continue
      const all = `${t.path === undefined ? "" : headOf(t.path)}${await t.text()}\n\n`
      letters += all.length
      // Nobody has to take in a long one at once.
      for (let i = 0, end; i < all.length; i = end) { end = Math.min(all.length, i + (1 << 18)); if (end < all.length && /[\ud800-\udbff]/.test(all[end - 1]!)) end--; texts.push({ text: all.slice(i, end), ...(t.path === undefined ? {} : { page: at - 1 }) }) }
      // Before the next one is looked for, which can be what takes too much.
      if (parts && (Date.now() - began > parts.ms || letters > parts.letters)) return { type: outer, texts, next: at }
    }
    return { type: outer, texts }
  } catch (e) {
    if (said(e)) return { texts: [], problem: "This file is damaged, or is packed in a way that Fenir can't read." }
    throw e
  }
}
/** Word, Excel and the like are zip files too, and say there what they hold. */
function isOffice(zip: Buffer): boolean { try { return entriesIn(zip, Infinity, true).some((e) => e.path === "_rels/.rels") } catch { return false } }
const office = async (bytes: Uint8Array<ArrayBuffer>): Promise<Read> => (await import("./office.ts")).read(bytes)
