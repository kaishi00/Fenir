// Takes the sound out of a recording, as numbers or as a small MP3, or stills out of a video, in a process of its own that hearing.ts starts. It is a stranger's file, and the
// decoder is large, so this process can read that one file, write that one result, and nothing else.
import fs from "node:fs"
import { pathToFileURL } from "node:url"

/** `decoder`: FFmpeg for WebAssembly, its two files. `to`: gets the sound, 16,000 numbers of two bytes for each second, or the stills, one JPEG after the other. `noRoom`: what it ends with when the disk is full. */
export type Opens = { noRoom: number; decoder: { code: string; program: string }; from: string; to: string } & ({ /** From here on, and no more than so much. */ start: number; seconds: number; /** As an MP3 with so many bytes for each second. */ small?: number } | { stills: { /** The longer side of one. */ side: number; /** How many points all of them have together. */ points: number; /** These moments and no others, in seconds. Several come side by side in one picture, each this large. */ at?: number[] } })
/** One of them. `at`: in seconds. `size`: its bytes. */
export type Still = { at: number; wide: number; high: number; size: number }

type Node = { stream_ops: object; usedBytes: number }
type Place = { position: number }
type Decoder = {
  FS: { createFile(folder: string, name: string, o: object, read: boolean, write: boolean): Node; readFile(name: string): Uint8Array; unlink(name: string): void }
  setLogger(f: (line: { message: string }) => void): void
  exec(...args: string[]): number
}
const o = JSON.parse(process.argv[2]!) as Opens
// While it loads, the decoder asks Node for the numbers of the file system by an old way that is closed in here.
Object.assign(process, { binding: () => ({ fs: fs.constants }) })
const { default: make } = await import(pathToFileURL(o.decoder.code).href) as { default(o: object): Promise<Decoder> }
const decoder = await make({ wasmBinary: fs.readFileSync(o.decoder.program), print: () => {}, printErr: () => {} })

let told = 0
/** So that whoever waits knows that this didn't hang. Written at once, since nothing else happens while the decoder works. */
function works(): void {
  if (Date.now() - told < 10_000) return
  told = Date.now()
  try { fs.writeSync(1, '{"works":true}\n') } catch { /* then the next time */ }
}
let ready = false
/** With its first piece it has all its memory. */
function loaded(): void {
  if (ready) return
  try { fs.writeSync(1, '{"ready":true}\n'); ready = true } catch { /* then the next time */ }
}
/** A full disk isn't the recording's fault, and the decoder wouldn't say which of the two it was. */
function write(file: number, from: Uint8Array, at = 0, length = from.length, to: number | null = null): number {
  try { const n = fs.writeSync(file, from, at, length, to); loaded(); return n } catch (e) {
    if (["ENOSPC", "EDQUOT"].includes((e as NodeJS.ErrnoException).code ?? "")) process.exit(o.noRoom)
    throw e
  }
}
/** A file of this computer as one of the decoder's. It is read and written as it goes, so a large one takes no memory. */
function lend(name: string, file: number): void {
  const n = decoder.FS.createFile("/", name, {}, true, true), size = () => fs.fstatSync(file).size
  Object.defineProperty(n, "usedBytes", { get: size, set: () => {} })
  n.stream_ops = {
    ...n.stream_ops,
    read: (_: Place, into: Uint8Array, at: number, length: number, from: number) => { works(); return fs.readSync(file, into, at, length, from) },
    write: (_: Place, from: Uint8Array, at: number, length: number, to: number) => { works(); return write(file, from, at, length, to) },
    llseek: (s: Place, by: number, whence: number) => (whence === 1 ? s.position : whence === 2 ? size() : 0) + by,
  }
}
let heard: (message: string) => void = () => {}
decoder.setLogger(({ message }) => heard(message))
const say = (x: object): void => { process.stdout.write(`${JSON.stringify(x)}\n`) }
const inside = fs.openSync(o.from, "r"), out = fs.openSync(o.to, "w", 0o600)
lend("in", inside)

function sound(start: number, seconds: number, small?: number): void {
  let silent = false, room = true, long: number | undefined
  heard = (m) => { if (/Cannot allocate memory/.test(m)) room = false; if (/does not contain any stream|matches no streams/.test(m)) silent = true; const t = /Duration: (\d+):(\d+):([\d.]+)/.exec(m); if (t) long ??= Number(t[1]) * 3600 + Number(t[2]) * 60 + Number(t[3]) }
  lend("out", out)
  // What a phone writes into a recording, such as where it was made, isn't for models.
  const as = small ? ["-map_metadata", "-1", "-map_chapters", "-1", "-ar", "24000", "-c:a", "libmp3lame", "-b:a", String(small * 8), "-write_xing", "0", "-id3v2_version", "0", "-f", "mp3"] : ["-ar", "16000", "-f", "s16le"]
  const status = decoder.exec("-nostdin", ...(start ? ["-ss", String(start)] : []), "-i", "/in", "-map", "0:a:0", "-t", String(seconds), "-ac", "1", ...as, "-y", "/out")
  if (status !== 0 && !room) process.exit(1) // which says nothing about the recording for sure
  // A video without sound isn't broken.
  say(status === 0 ? { ok: true, long } : silent ? { silent } : { ok: false })
}

/** One a second as far as there is room, and spread evenly over a longer one. */
function stills({ side, points, at: asked }: { side: number; points: number; at?: number[] }): void {
  const seconds = (m: string, of: RegExp) => { const t = of.exec(m); return t ? Number(t[1]) * 3600 + Number(t[2]) * 60 + Number(t[3]) : undefined }
  /** One picture of that moment. False: there is none. */
  function still(at: number, keep?: string): Still | false {
    let size: [number, number] | undefined
    heard = (m) => { const s = /Video: mjpeg.*?, (\d+)x(\d+)/.exec(m); if (s) size = [Number(s[1]), Number(s[2])] }
    const box = `scale='if(gte(iw,ih),min(${side},iw),-2)':'if(gte(iw,ih),-2,min(${side},ih))'`
    if (decoder.exec("-nostdin", "-ss", at.toFixed(2), "-i", "/in", "-map", "0:v:0", "-frames:v", "1", "-vf", box, "-pix_fmt", "yuvj420p", "-q:v", "5", "-f", "mjpeg", "-y", "/still") !== 0 || !size) return false
    const data = decoder.FS.readFile("/still")
    if (keep) { decoder.exec("-nostdin", "-f", "mjpeg", "-i", "/still", "-c", "copy", "-f", "mjpeg", "-y", keep); return { at, wide: size[0], high: size[1], size: 0 } }
    decoder.FS.unlink("/still")
    if (!data.length) return false
    write(out, data)
    return { at, wide: size[0], high: size[1], size: data.length }
  }
  let long: number | undefined
  heard = (m) => { long ??= seconds(m, /Duration: (\d+):(\d+):([\d.]+)/) }
  decoder.exec("-nostdin", "-i", "/in")
  if (!long) { // what a browser recorded doesn't say it
    heard = (m) => { long = seconds(m, /time=(\d+):(\d+):([\d.]+)/) ?? long }
    decoder.exec("-nostdin", "-i", "/in", "-map", "0:v:0", "-c", "copy", "-f", "null", "-")
  }
  if (asked) {
    const across = asked.length > 1 ? 3 : 1, there: Still[] = []
    for (const at of asked) { const s = at < (long || Infinity) && still(at, across > 1 ? `/s${there.length}` : undefined); if (s) there.push(s) }
    if (across === 1) for (const s of there) say(s)
    else if (there.length) {
      heard = () => {}
      const high = Math.ceil(there.length / across)
      decoder.exec("-nostdin", "-f", "image2", "-c:v", "mjpeg", "-i", "/s%d", "-vf", `tile=${across}x${high}:padding=4`, "-frames:v", "1", "-pix_fmt", "yuvj420p", "-q:v", "5", "-f", "mjpeg", "-y", "/all")
      const data = decoder.FS.readFile("/all"), { wide, high: tall } = there[0]!
      fs.writeSync(out, data)
      for (const [i, s] of there.entries()) say({ ...s, wide: wide * across + 4 * (across - 1), high: tall * high + 4 * (high - 1), size: i ? 0 : data.length })
    }
    say({ ok: true, long })
    return
  }
  const all = long || 1, first = still(Math.min(0.5, all / 2)) || still(0) // the only one of a short video can be its first
  if (!first) { say({ ok: false }); return }
  // The first says how large they are, and so how many fit.
  const most = Math.max(1, Math.floor(points / (first.wide * first.high))), n = Math.min(most, Math.max(1, Math.round(all)))
  say(first)
  for (let i = 1; i < n; i++) { const s = still(((i + 0.5) * all) / n); if (s) say(s) }
  say({ ok: true })
}
if ("stills" in o) stills(o.stills); else sound(o.start, o.seconds, o.small)
process.stdout.write("", () => process.exit(0))
