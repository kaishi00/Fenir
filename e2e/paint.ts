// A picture to try things with: a PNG that every browser can open, of any size.
import { crc32, deflateSync } from "node:zlib"

/** A bean above the ground, under an evening sky. */
export function painted(wide: number, high: number): Buffer {
  const rows = Buffer.alloc((wide * 3 + 1) * high)
  for (let y = 0, at = 0; y < high; y++) {
    at++ // how the row is written: as it is
    for (let x = 0; x < wide; x++) {
      const u = x / wide, v = y / high, bean = ((u - .5) * wide) ** 2 + ((v - .5) * high * .7) ** 2 < (Math.min(wide, high) * .2) ** 2, ground = v > .72 + .03 * Math.sin(u * 9)
      const [r, g, b] = bean ? [92, 150 + 60 * (1 - v), 70] : ground ? [84, 58, 44] : [250 - 120 * v, 170 - 40 * v, 120 + 110 * v]
      rows[at++] = r; rows[at++] = g; rows[at++] = b
    }
  }
  const part = (name: string, data: Buffer) => { const all = Buffer.concat([Buffer.from(name), data]), n = Buffer.alloc(4), sum = Buffer.alloc(4); n.writeUInt32BE(data.length); sum.writeUInt32BE(crc32(all)); return Buffer.concat([n, all, sum]) }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(wide, 0); head.writeUInt32BE(high, 4); head[8] = 8; head[9] = 2
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), part("IHDR", head), part("IDAT", deflateSync(rows)), part("IEND", Buffer.alloc(0))])
}
