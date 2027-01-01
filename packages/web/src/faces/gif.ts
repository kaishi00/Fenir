// Reads a GIF, picture by picture. Browsers have a reader of their own for this, but not on a page without HTTPS, which
// a Fenir at home often is, and not in an older Safari. https://www.w3.org/Graphics/GIF/spec-gif89a.txt
export type Shown = { data: Uint8ClampedArray<ArrayBuffer>; ms: number }

/** The end of the blocks that begin at `at`. */
function after(b: Uint8Array, at: number): number { while (b[at]) at += b[at]! + 1; return at + 1 }

/** The numbers that were packed into the blocks at `at`, `n` of them. What is missing stays 0. */
function unpacked(b: Uint8Array, at: number, n: number): Uint8Array {
  const least = b[at++]!, clear = 1 << least, out = new Uint8Array(n), before = new Uint16Array(4096), last = new Uint8Array(4096), back = new Uint8Array(4097)
  let left = 0, bits = 0, have = 0, size = least + 1, next = clear + 2, old = -1, first = 0, to = 0
  if (least < 1 || least > 11) return out
  for (let i = 0; i < clear; i++) last[i] = i
  while (to < n) {
    while (have < size) {
      if (!left) { left = b[at++] ?? 0; if (!left) return out }
      bits |= (b[at++] ?? 0) << have
      have += 8
      left--
    }
    const code = bits & ((1 << size) - 1)
    bits >>>= size
    have -= size
    if (code === clear) { size = least + 1; next = clear + 2; old = -1; continue }
    if (code === clear + 1 || code > next || (old < 0 && code >= clear)) return out
    let c = code, long = 0
    if (code === next) { back[long++] = first; c = old } // one that this very step makes
    while (c > clear) { back[long++] = last[c]!; c = before[c]! }
    first = last[c]!
    back[long++] = first
    while (long && to < n) out[to++] = back[--long]!
    if (old >= 0 && next < 4096) { before[next] = old; last[next] = first; if (++next === 1 << size && size < 12) size++ }
    old = code
  }
  return out
}

/** How large it is, and each picture as it is seen, in RGBA. The same `data` each time, so it has to be used before the next. */
export function gif(b: Uint8Array): { wide: number; high: number; all: Generator<Shown> } {
  const two = (at: number) => b[at]! | (b[at + 1]! << 8), wide = two(6), high = two(8), flags = b[10]!
  const table = (f: number) => (f & 128 ? 3 * (2 << (f & 7)) : 0)
  function* all(): Generator<Shown> {
    const data = new Uint8ClampedArray(wide * high * 4), shared = b.subarray(13, 13 + table(flags))
    let at = 13 + shared.length, ms = 100, through = -1, leaves = 0
    while (at < b.length) {
      const what = b[at++]
      if (what === 0x21) {
        if (b[at] === 0xf9) { const f = b[at + 2]!, d = two(at + 3); leaves = (f >> 2) & 7; ms = d > 1 ? d * 10 : 100 /* as browsers show them */; through = f & 1 ? b[at + 5]! : -1 }
        at = after(b, at + 1)
      } else if (what === 0x2c) {
        const x = two(at), y = two(at + 2), w = two(at + 4), h = two(at + 6), f = b[at + 8]!, own = b.subarray(at + 9, at + 9 + table(f)), colors = own.length ? own : shared
        at += 9 + own.length
        const was = leaves === 3 ? data.slice() : undefined, dots = unpacked(b, at, w * h)
        at = after(b, at + 1)
        // Some come in four rounds: every eighth line, those between them, and so on.
        const rounds = f & 64 ? [[0, 8], [4, 8], [2, 4], [1, 2]] as const : [[0, 1]] as const
        let from = 0
        for (const [start, step] of rounds) for (let line = start; line < h; line += step, from += w) {
          if (y + line >= high) continue
          for (let i = 0; i < w && x + i < wide; i++) {
            const c = dots[from + i]!, to = ((y + line) * wide + x + i) * 4
            if (c === through) continue
            data[to] = colors[c * 3]!; data[to + 1] = colors[c * 3 + 1]!; data[to + 2] = colors[c * 3 + 2]!; data[to + 3] = 255
          }
        }
        yield { data, ms }
        if (was) data.set(was)
        else if (leaves === 2) for (let line = y; line < Math.min(y + h, high); line++) data.fill(0, (line * wide + x) * 4, (line * wide + Math.min(x + w, wide)) * 4)
        ms = 100; through = -1; leaves = 0
      } else return // its end, or nothing that can be read
    }
  }
  return { wide, high, all: all() }
}
