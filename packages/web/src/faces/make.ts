// Makes a bot's picture out of what a person picked: a photo, a GIF or another moving picture, or a part of a video.
// All of it happens in the browser, so the server only ever gets two small pictures, without where or when they were taken.
import { largestMoving } from "@fenir/protocol"
import { strongest } from "./color.ts"
import { gif } from "./gif.ts"
import { say } from "../words.ts"
import { png, webp, type Part } from "./files.ts"

/** How wide and high it is made. The largest face is 96 pixels of the page, so this is sharp on a phone too. */
export const edge = 256
/** How many pictures a second are enough for a face, and how many there can be. All of them are in memory at once while it is made, 256 KB each, and a
 *  phone ends a page that takes much more. A longer one has them further apart, so it can be as long as one likes. */
const often = 15, mostAtOnce = 300
/** From how many seconds on it moves less smoothly. */
export const smooth = mostAtOnce / often

export type Source = {
  kind: "still" | "moving" | "video"; file: Blob; url: string; wide: number; high: number
  /** Of a video. */
  seconds: number
  /** The first of a moving picture, for whoever wants no motion. */
  first?: string
  close(): void
}
/** Which part of it, in its own pixels. */
export type Crop = { x: number; y: number; size: number }
/** `color`: its strongest one. */
export type Made = { still: Blob; moving: Blob | null; color?: string }
/** It can't be used. The message is for the person. */
export class Unusable extends Error {}

const cant = () => say("This browser can’t open that. A JPEG, PNG, GIF or MP4 works everywhere.")
const old = () => say("Here the browser can’t take apart this kind of moving picture. A GIF or a video works.")

function canvas(wide: number, high = wide): CanvasRenderingContext2D {
  const c = document.createElement("canvas")
  c.width = wide
  c.height = high
  const d = c.getContext("2d", { willReadFrequently: true })
  if (!d) throw new Unusable(cant())
  d.imageSmoothingQuality = "high"
  return d
}
async function written(d: CanvasRenderingContext2D, type: string, quality?: number): Promise<Blob> {
  const b = await new Promise<Blob | null>((done) => d.canvas.toBlob(done, type, quality))
  if (!b) throw new Unusable(cant())
  return b
}
/** Once `e` says `what`. Rejects if it can't be opened, or nothing comes. */
const says = (e: HTMLElement, what: string, act?: () => void): Promise<void> => new Promise((done, fail) => {
  const end = (f: () => void) => { clearTimeout(timer); e.removeEventListener(what, yes); e.removeEventListener("error", no); f() }, yes = () => end(done), no = () => end(() => fail(new Unusable(cant())))
  const timer = setTimeout(no, 15_000)
  e.addEventListener(what, yes)
  e.addEventListener("error", no)
  act?.()
})
async function film(url: string): Promise<HTMLVideoElement> {
  const v = document.createElement("video")
  v.muted = true
  v.playsInline = true
  v.preload = "auto"
  // Not its first picture: a phone that saves data gives that only once one goes somewhere in it, as `make` does.
  await says(v, "loadedmetadata", () => { v.src = url; v.load() })
  // What a browser recorded itself doesn't say how long it is, until one has been at its end.
  if (!Number.isFinite(v.duration)) await says(v, "seeked", () => { v.currentTime = 1e9 })
  if (!v.videoWidth || !Number.isFinite(v.duration)) throw new Unusable(cant())
  return v
}
const seek = (v: HTMLVideoElement, to: number) => says(v, "seeked", () => { v.currentTime = to })

/** Its first bytes, a letter each. */
const begins = async (file: Blob) => { const b = String.fromCharCode(...new Uint8Array(await file.slice(0, 32).arrayBuffer())); return (from: number, to: number) => b.slice(from, to) }
/** Whether it is a video. Asked first, because Safari also opens an MP4 as a picture that stands still. */
async function isVideo(file: Blob): Promise<boolean> {
  const at = await begins(file)
  // An MP4 or MOV. HEIC and AVIF begin the same way, and are pictures.
  if (at(4, 8) === "ftyp") return !/^(avi[fs]|he[iv][cxms]|mif1|msf1)$/.test(at(8, 12))
  return /^(moov|mdat|wide)$/.test(at(4, 8)) || at(0, 4) === "\x1a\x45\xdf\xa3" // an old MOV, or WebM
}
/** What a picture is that can move, by its first bytes. */
async function movable(file: Blob): Promise<string | undefined> {
  const at = await begins(file)
  return /^GIF8[79]a/.test(at(0, 6)) ? "image/gif" : at(1, 4) === "PNG" ? "image/png" : at(8, 12) === "WEBP" ? "image/webp" : at(4, 12) === "ftypavis" ? "image/avif" : undefined
}
/** One after the other, with how long each shows, in milliseconds. Each is gone once the next is asked for. */
async function* pictures(file: Blob, type: string): AsyncGenerator<{ image: CanvasImageSource; ms: number }> {
  const data = await file.arrayBuffer()
  if (type === "image/gif") {
    const { wide, high, all } = gif(new Uint8Array(data)), d = canvas(wide, high)
    for (const f of all) {
      d.putImageData(new ImageData(f.data, wide, high), 0, 0)
      yield { image: d.canvas, ms: f.ms }
      await new Promise((r) => setTimeout(r)) // so that a click in between counts
    }
    return
  }
  const d = new ImageDecoder({ data, type })
  try {
    await Promise.all([d.completed, d.tracks.ready])
    for (let i = 0; i < d.tracks.selectedTrack!.frameCount; i++) {
      const { image } = await d.decode({ frameIndex: i }), ms = (image.duration ?? 0) / 1000
      try { yield { image, ms: ms > 10 ? ms : 100 } } finally { image.close() }
    }
  } finally { d.close() }
}
/** By what it says of itself: a WebP at its beginning, and a PNG in a block of its own before the first picture. */
export function saysItMoves(b: Uint8Array, type: string): boolean {
  const name = (at: number) => String.fromCharCode(...b.subarray(at, at + 4)), v = new DataView(b.buffer, b.byteOffset, b.length)
  if (type === "image/webp") return name(12) === "VP8X" && (b[20]! & 2) > 0
  for (let at = 8; at + 8 <= b.length && name(at + 4) !== "IDAT"; at += v.getUint32(at) + 12) if (name(at + 4) === "acTL") return true
  return false
}
async function moves(file: Blob, type: string): Promise<boolean> {
  if (type === "image/gif") { let n = 0; for (const _ of gif(new Uint8Array(await file.arrayBuffer())).all) if (++n > 1) return true; return false }
  if (!("ImageDecoder" in window)) {
    // A moving one would come out still, and nobody would know why.
    if (type === "image/avif" || saysItMoves(new Uint8Array(await file.arrayBuffer()), type)) throw new Unusable(old())
    return false
  }
  if (!await ImageDecoder.isTypeSupported(type)) return false
  const d = new ImageDecoder({ data: await file.arrayBuffer(), type })
  try { await Promise.all([d.completed, d.tracks.ready]); return d.tracks.selectedTrack!.frameCount > 1 } catch { return false } finally { d.close() }
}

/** Opens what was picked. Its bytes say what it is, not its name. */
export async function open(file: Blob): Promise<Source> {
  const url = URL.createObjectURL(file), all = [url], close = () => { for (const u of all) URL.revokeObjectURL(u) }
  try {
    const i = new Image(), video = await isVideo(file)
    if (!video) i.src = url
    if (!video && await i.decode().then(() => i.naturalWidth > 0, () => false)) {
      const size = { file, url, wide: i.naturalWidth, high: i.naturalHeight, seconds: 0, close }, type = await movable(file)
      if (!type || !await moves(file, type)) return { kind: "still", ...size }
      const by = Math.min(1, 1024 / Math.max(size.wide, size.high)), d = canvas(Math.max(1, Math.round(size.wide * by)), Math.max(1, Math.round(size.high * by)))
      for await (const { image } of pictures(file, type)) { d.drawImage(image, 0, 0, d.canvas.width, d.canvas.height); break }
      const first = URL.createObjectURL(await written(d, "image/png"))
      all.push(first)
      return { kind: "moving", ...size, first }
    }
    const v = await film(url)
    return { kind: "video", file, url, wide: v.videoWidth, high: v.videoHeight, seconds: v.duration, close }
  } catch (e) { close(); throw e instanceof Unusable ? e : new Unusable(cant(), { cause: e }) }
}

type Frame = { image: ImageBitmap; ms: number }
/** Fewer of them. What is left out adds its time to the one before, so that it takes as long as it did. */
export function fewer<T extends { ms: number }>(all: T[], perSecond: number): T[] {
  const least = 1000 / perSecond - 1, some: T[] = []
  for (const f of all) { const last = some.at(-1); if (last && last.ms < least) last.ms += f.ms; else some.push({ ...f }) }
  return some
}
/** Smaller before rougher, and tried in this order until one is small enough to send. `quality`: of a WebP. A PNG has none, and is far larger. */
const tries = {
  webp: [[256, 15, .82], [256, 10, .7], [192, 10, .65], [160, 8, .5], [128, 6, .4]],
  png: [[256, 12], [192, 12], [192, 8], [160, 8], [128, 8], [128, 6], [96, 6]],
} as const

/** `part`: of a video, from when and how long, in seconds. `far`: hears how far it is, from 0 to 1. `largest`: of what moves, in bytes. */
export async function make(s: Source, crop: Crop, part: { from: number; long: number }, far: (x: number) => void, signal: AbortSignal, largest = largestMoving): Promise<Made> {
  const d = canvas(edge), frames: Frame[] = []
  const draw = (from: CanvasImageSource) => { signal.throwIfAborted(); d.clearRect(0, 0, edge, edge); d.drawImage(from, crop.x, crop.y, crop.size, crop.size, 0, 0, edge, edge) }
  const keep = async (ms: number) => { frames.push({ image: await createImageBitmap(d.canvas), ms }) }
  try {
    if (s.kind === "still") { const i = new Image(); i.src = s.url; await i.decode(); draw(i); await keep(0) }
    else if (s.kind === "moving") {
      let all = 0, least = 1000 / often - 1
      for await (const { image, ms } of pictures(s.file, (await movable(s.file))!)) {
        const last = frames.at(-1)
        // Those that come faster than it will show them aren't even drawn.
        if (last && last.ms < least) { signal.throwIfAborted(); last.ms += ms } else { draw(image); await keep(ms) }
        // Nobody knows how many will come. Once there are too many, every second one goes, and its time to the one before.
        if (frames.length > mostAtOnce) {
          least = least * 2 + 1
          const all = frames.splice(0)
          for (const [i, f] of all.entries()) if (i % 2) { frames.at(-1)!.ms += f.ms; f.image.close() } else frames.push(f)
        }
        all += ms
        far(.6 * all / (all + 5000))
      }
    } else {
      const v = await film(s.url), n = Math.max(2, Math.min(mostAtOnce, Math.floor(part.long * often)))
      // The middle of each picture's time: right where one ends, a browser may show the one before again.
      try { for (let i = 0; i < n; i++) {
        const to = Math.min(part.from + ((i + .5) * part.long) / n, Math.max(0, v.duration - .02))
        if (!i || Math.abs(to - v.currentTime) > .001) await seek(v, to) // where it is already, a browser may say nothing
        draw(v); await keep((part.long * 1000) / n); far(((i + 1) / n) * .6)
      } } finally { v.removeAttribute("src"); v.load() }
    }
    const still = await stillOf(frames[0]!.image), color = colorIn(frames[0]!.image)
    if (frames.length < 2) return { still, moving: null, color }
    const type = (await written(canvas(1), "image/webp")).type === "image/webp" ? "webp" : "png"
    // If not even the smallest will do, half as many of those, until they do. So nothing is too long.
    const seconds = frames.reduce((n, f) => n + f.ms, 0) / 1000, all: (readonly [number, number, (number | undefined)?])[] = [...tries[type]], [size, perSecond, quality] = all.at(-1)!
    for (let n = Math.min(perSecond, frames.length / seconds) / 2; n * seconds > 1; n /= 2) all.push([size, n, quality])
    for (const [i, [size, perSecond, quality]] of all.entries()) {
      const c = canvas(size), parts: Part[] = [], some = fewer(frames, perSecond)
      let bytes = 0
      for (const [j, f] of some.entries()) {
        signal.throwIfAborted()
        c.clearRect(0, 0, size, size)
        c.drawImage(f.image, 0, 0, size, size)
        const b = new Uint8Array(await (await written(c, `image/${type}`, quality)).arrayBuffer())
        if ((bytes += b.length + 60) > largest) break
        parts.push({ bytes: b, ms: f.ms })
        far(1 - .4 / (i + 1) + (.4 / (i + 1) - .4 / (i + 2)) * (j / some.length))
      }
      const all = parts.length === some.length ? (type === "webp" ? webp : png)(parts, size) : undefined
      signal.throwIfAborted()
      if (all && all.size <= largest) return { still, moving: all, color }
    }
    throw new Error("too-large")
  } finally { for (const f of frames) f.image.close() }
}
function colorIn(image: ImageBitmap): string {
  const d = canvas(32)
  d.drawImage(image, 0, 0, 32, 32)
  return strongest(d.getImageData(0, 0, 32, 32).data)
}
async function stillOf(image: ImageBitmap): Promise<Blob> {
  const d = canvas(edge)
  d.drawImage(image, 0, 0)
  const b = await written(d, "image/webp", .86)
  if (b.type === "image/webp") return b
  return d.getImageData(0, 0, edge, edge).data.some((x, i) => i % 4 === 3 && x < 255) ? b : written(d, "image/jpeg", .88) // that was a PNG, which keeps what one can see through
}
