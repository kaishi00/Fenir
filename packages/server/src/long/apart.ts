// Turns what a stranger made, a page or a file, into text in a process of its
// own. That process gets the bytes and nothing else: Node's permissions keep it
// from every file but its own code, from the network, and from starting
// anything, and it starts without the server's environment.
//
// These permissions hold against a reader that is led astray, not against
// someone who gets to run machine code in it. Node says so itself.
import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import { fileURLToPath, pathToFileURL } from "node:url"
import { Refused } from "../commands.ts"

/** `address`: where it is from, for links that are written without the whole address. `charset`: what the site says it is, or the server found out. `library`: the address of the folder that it may load from. */
export type About = { address?: string; charset?: string; library?: string; /** From which page or file on, and after how much it may stop and say where it goes on. */ page?: number; parts?: { ms: number; letters: number }; archive?: Archive }
/** For an archive. `most`: how many bytes what is read of it may have, unpacked. Null: any number. `only`: the path of the one file in it that is asked for. `failed`: those that took too much, by their place, and why. */
export type Archive = { name: string; type: string; most: number | null; only?: string; failed?: Record<number, string> }
/** One on a page: where it is, and what the page says it shows. In the text stands `[picture 1: …]` for the first. */
export type Picture = { address: string; words: string }
/** `links`: the addresses it leads to. `problem`: why it can't be read, for the person. `type`: what kind of file it turned out to be, where only its reader can tell. */
export type Read = { type?: string; title?: string; problem?: string; texts: { text: string; page?: number }[]; links?: string[]; pictures?: Picture[]; /** Where another go has to begin, if this one stopped before the end. */ next?: number }
/** What a reader's file exports as `read`. */
export type Reader = (bytes: Uint8Array<ArrayBuffer>, about: About) => Read | Promise<Read>
/** The file that has `read`. `with`: others that it loads. `library`: the folder of a library that it may load from. */
export type Source = URL | { file: URL; with?: URL | URL[]; library?: string }
export type Limits = { ms: number; megabytes: number; output: number }

const limits: Limits = { ms: 60_000, megabytes: 512, output: 32 * 2 ** 20 }
/** How much memory reading one file may take until the owner says otherwise: a quarter of what the computer has, since two can be read at once. */
export const firstMemory = (): number => Math.max(limits.megabytes * 2 ** 20, Math.floor(os.totalmem() / 4))
/** What the rest of the computer, and Fenir itself, needs stays. Without that the system ends programs by itself, and a file that is too much could never be told from a short shortage. */
export const mostMemory = Math.floor(os.totalmem() * 0.75)
/** For a person's file with this many bytes. `memory`: how many bytes of that it may take, null for `mostMemory`. `room`: how many its text may have on the disk. Its time only ends one that hangs, which would hold up other files. */
export const limitsFor = (size: number, memory: number | null, room: number): Limits => ({
  ms: Math.max(10 * limits.ms, size / (25 * 2 ** 20) * limits.ms), output: Math.max(room, 0), megabytes: Math.min(memory ?? Infinity, mostMemory) / 2 ** 20,
})
const inside = new URL("./inside.ts", import.meta.url)
/** How it ends when it took too much memory, and when its text is longer than one process can give. */
const tooMuch = 3, tooLong = 4
export const html = new URL("./html.ts", import.meta.url)

/** Without its texts, and how many there are. */
type Head = Omit<Read, "texts"> & { texts: number }
function asked(h: Head): Head { if (h.problem !== undefined) throw new Refused(h.problem); return h }

/** It is a good file, as far as anybody knows, and only needs more than reading it may take. */
export type TooMuch = Refused & { of: keyof typeof reasons }
export const reasons = { time: "it takes too long", memory: "it takes too much memory", ended: "Fenir's computer had too little memory", broke: "reading it broke off", text: "there is too much text in it", room: "there is too much text in it" }
const needsMore = (of: TooMuch["of"]): TooMuch => Object.assign(new Refused(`It couldn't be read: ${reasons[of]}.`), { of })
/** What may pass by itself: a shortage of memory, a crash, a full disk, or a computer so busy that it takes too long. */
export const canPass = (e: unknown): e is TooMuch => isTooMuch(e) && (e.of === "time" || e.of === "ended" || e.of === "broke" || e.of === "room")
export const isTooMuch = (e: unknown): e is TooMuch => e instanceof Refused && "of" in e
/** A file on the disk, or a part of it: its first and its last byte. */
export type OnDisk = { file: string; start?: number; end?: number }
const damaged = "It couldn't be read. It may be damaged."
/** A line that a reader gave. One that isn't what it should be is the reader's fault. */
function parsed(line: string): unknown { try { return JSON.parse(line) } catch { throw new Refused(damaged) } }

/** `reader`: it can load no other file. Stopping it ends the process. */
export async function readApart(reader: Source, bytes: Uint8Array | OnDisk, about: About, signal: AbortSignal, o: Limits = limits): Promise<Read> {
  const all: Buffer[] = []
  await run(reader, bytes, about, signal, o, (c) => { all.push(c) })
  const [head, ...texts] = Buffer.concat(all).toString().split("\n")
  return { ...asked(parsed(head!) as Head), texts: texts.map((t) => parsed(t) as Read["texts"][number]) }
}
/** The same for what can be long: the texts go into a file, for `linesOf`, and never through the server's own memory. `bytes`: if they are in a file, they don't either. `from`: after this many bytes of a file that has other texts already, so that none of them is there twice. */
export async function readInto(file: string, reader: Source, bytes: Uint8Array | OnDisk, about: About, signal: AbortSignal, o: Limits = limits, from = 0): Promise<Head> {
  const to = fs.createWriteStream(file, from ? { flags: "r+", start: from } : { mode: 0o600 }), saved = new Promise<void>((resolve, reject) => { to.on("close", resolve); to.on("error", reject) })
  let goOn = () => {}, broken = false
  to.on("drain", () => goOn())
  saved.catch(() => { broken = true; goOn() }) // it is waited for below
  if (from) to.write("\n")
  try { await run(reader, bytes, about, signal, o, (c) => broken || to.write(c) || new Promise<void>((r) => { goOn = r })) } finally { to.end(); await saved }
  const lines = jsonLines(file, from && from + 1)
  try { return asked(lines.next().value as Head) } finally { lines.return(undefined) }
}
/** The texts in a file from `readInto`, one after the other as they are asked for. What was put in by several goes has a line of each about itself between them. */
export function* linesOf(file: string): Generator<Read["texts"][number]> {
  for (const line of jsonLines(file)) if ("text" in (line as object)) yield line as Read["texts"][number]
}
function* jsonLines(file: string, start = 0): Generator<unknown, void, undefined> {
  const from = fs.openSync(file, "r"), some = Buffer.alloc(1 << 16)
  try {
    let line: Buffer[] = []
    for (let n; (n = fs.readSync(from, some, 0, some.length, start)); start += n) {
      let at = 0
      for (let end; (end = some.subarray(0, n).indexOf(10, at)) >= 0; at = end + 1) {
        yield parsed(Buffer.concat([...line, some.subarray(at, end)]).toString())
        line = []
      }
      line.push(Buffer.from(some.subarray(at, n)))
    }
    if (line.some((l) => l.length)) yield parsed(Buffer.concat(line).toString())
  } finally { fs.closeSync(from) }
}

/** `take`: gets what it gives, a line of JSON for its `Head` and one for each text. */
function run(from: Source, bytes: Uint8Array | OnDisk, about: About, signal: AbortSignal, { ms, megabytes, output }: Limits, take: (c: Buffer) => unknown): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>()
  if (signal.aborted) return Promise.reject(signal.reason)
  const code = fileURLToPath(inside), { file: reader, with: other, library }: Exclude<Source, URL> = from instanceof URL ? { file: from } : from
  const child = spawn(process.execPath, ["--permission", "--allow-worker", ...[code, fileURLToPath(reader), ...[other ?? []].flat().map((f) => fileURLToPath(f)), ...(library === undefined ? [] : [library])].map((f) => `--allow-fs-read=${f}`), "--disallow-code-generation-from-strings", code], { env: {}, stdio: ["pipe", "pipe", "ignore"], windowsHide: true })
  let size = 0, why: Error | undefined
  const source = "file" in bytes ? fs.createReadStream(bytes.file, bytes) : undefined
  const end = (e: Error) => { why ??= e; child.kill("SIGKILL") }
  const stop = () => end(signal.reason), late = setTimeout(() => end(needsMore("time")), ms)
  signal.addEventListener("abort", stop, { once: true })
  child.stdout.on("data", (c: Buffer) => {
    if ((size += c.length) > output) end(needsMore("room"))
    else {
      const taken = take(c)
      if (taken instanceof Promise) { child.stdout.pause(); void taken.then(() => child.stdout.resume()) }
    }
  })
  child.on("error", (e) => { why ??= e })
  child.on("close", (status, by) => {
    clearTimeout(late)
    source?.destroy() // it may have ended before it had everything
    signal.removeEventListener("abort", stop)
    if (why) return reject(why)
    if (status === tooMuch) return reject(needsMore("memory"))
    if (by === "SIGKILL") return reject(needsMore("ended")) // the system does that when memory is short
    if (status === null || status >= 128) return reject(needsMore("broke")) // it is no reader's own way to end: it crashed, or Node gave up because the computer had no more memory
    if (status === tooLong) return reject(needsMore("text"))
    if (status !== 0) return reject(new Refused(damaged))
    resolve()
  })
  child.stdin.on("error", () => {}) // it ended before it had everything, and `close` says why
  child.stdin.write(`${JSON.stringify({ reader: reader.href, about: { ...about, ...(library === undefined ? {} : { library: `${pathToFileURL(library).href}/` }) }, megabytes })}\n`)
  if (source) source.on("error", end).pipe(child.stdin)
  else child.stdin.end(bytes as Uint8Array)
  return promise
}
