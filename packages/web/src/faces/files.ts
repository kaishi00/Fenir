// Writes a moving picture out of single ones that a browser made: an animated WebP, or an animated PNG where the
// browser writes no WebP, which is Safari. Every browser plays both, in an <img>.
export type Part = { bytes: Uint8Array; ms: number }

const text = (b: Uint8Array, at: number) => String.fromCharCode(...b.subarray(at, at + 4))
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)
const letters = (x: string) => Uint8Array.from(x, (c) => c.charCodeAt(0))
function join(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { all.set(p, at); at += p.length }
  return all
}

// WebP: https://developers.google.com/speed/webp/docs/riff_container
const three = (n: number) => Uint8Array.of(n & 255, (n >> 8) & 255, (n >> 16) & 255)
function chunk(name: string, ...data: Uint8Array[]): Uint8Array {
  const body = join(...data), size = new Uint8Array(4)
  view(size).setUint32(0, body.length, true)
  return join(letters(name), size, body, new Uint8Array(body.length % 2))
}
/** `edge`: how wide and high each is. */
export function webp(parts: Part[], edge: number): Blob {
  let clear = false
  const frames = parts.map(({ bytes, ms }) => {
    const own: Uint8Array[] = []
    for (let at = 12; at + 8 <= bytes.length;) {
      const name = text(bytes, at), size = view(bytes).getUint32(at + 4, true), end = at + 8 + size + (size % 2)
      if (name === "ALPH" || name === "VP8 " || name === "VP8L") own.push(bytes.subarray(at, end))
      if (name === "ALPH" || (name === "VP8L" && bytes[at + 12]! & 16)) clear = true
      at = end
    }
    if (!own.length) throw new Error("not a WebP")
    return chunk("ANMF", three(0), three(0), three(edge - 1), three(edge - 1), three(Math.round(ms)), Uint8Array.of(2) /* each stands for itself */, ...own)
  })
  const body = join(letters("WEBP"), chunk("VP8X", Uint8Array.of(2 | (clear ? 16 : 0), 0, 0, 0), three(edge - 1), three(edge - 1)), chunk("ANIM", new Uint8Array(6)) /* again and again */, ...frames), size = new Uint8Array(4)
  view(size).setUint32(0, body.length, true)
  return new Blob([letters("RIFF"), size, body], { type: "image/webp" })
}

// PNG: https://www.w3.org/TR/png-3/
const sums = Uint32Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n })
function block(name: string, ...data: Uint8Array[]): Uint8Array {
  const body = join(letters(name), ...data), ends = new Uint8Array(8)
  let sum = 0xffffffff
  for (const b of body) sum = sums[(sum ^ b) & 255]! ^ (sum >>> 8)
  view(ends).setUint32(0, body.length - 4)
  view(ends).setUint32(4, ~sum >>> 0)
  return join(ends.subarray(0, 4), body, ends.subarray(4))
}
const numbers = (...all: number[]) => { const b = new Uint8Array(all.length * 4); for (const [i, n] of all.entries()) view(b).setUint32(i * 4, n); return b }
export function png(parts: Part[], edge: number): Blob {
  let head: Uint8Array | undefined, nr = 0
  const frames = parts.flatMap(({ bytes, ms }, i) => {
    const data: Uint8Array[] = []
    for (let at = 8; at + 12 <= bytes.length;) {
      const size = view(bytes).getUint32(at), name = text(bytes, at + 4), body = bytes.subarray(at + 8, at + 8 + size)
      if (name === "IHDR") { if (head && String(head) !== String(body)) throw new Error("not alike"); head = body }
      if (name === "IDAT") data.push(body)
      at += size + 12
    }
    const time = new Uint8Array(6)
    let parts = 1000 // of a second, and larger ones for what stands for more than a minute
    while (ms * parts / 1000 > 65535 && parts > 1) parts /= 10
    view(time).setUint16(0, Math.min(65535, Math.round(ms * parts / 1000)))
    view(time).setUint16(2, parts)
    const control = block("fcTL", numbers(nr++, edge, edge, 0, 0), time)
    return [control, i ? block("fdAT", numbers(nr++), ...data) : block("IDAT", ...data)]
  })
  if (!head) throw new Error("not a PNG")
  return new Blob([Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10), join(block("IHDR", head), block("acTL", numbers(parts.length, 0)), ...frames, block("IEND"))], { type: "image/png" })
}
