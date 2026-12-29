// Draws the moving marks away from the page, so that no click ever waits for them.
import { hex, lch } from "../look/color.ts"
import { forgetSizes, paint, tint } from "./drawing.js"
import type { Asked, Drawn, Sign } from "./mark.tsx"

type Mark = { sign: Sign; since: number; width: number; height: number; veil: boolean; lit: readonly [number, number]; from: readonly [number, number]; litSince: number; canvas: OffscreenCanvas; done: boolean }
const marks = new Map<number, Mark>()
const seconds = () => performance.now() / 1000
let timer: ReturnType<typeof setTimeout> | undefined, ink = ""

/** At rest there is nothing to draw again. */
const moves = (m: Mark, now: number) => m.sign === "think" || m.sign === "speak" || m.sign === "done" || now - m.litSince < 0.62

function draw(m: Mark, now: number): void {
  const { canvas, width, height, veil } = m, c = canvas.getContext("2d")!
  const x = now - m.since
  if (m.sign === "done" && x >= 0.85) { m.sign = "idle"; m.since = now }
  paint(canvas, m.sign === "need" || m.sign === "halt" ? "idle" : m.sign, m.sign === "speak" ? 0.55 + (x % 6.6) : x, veil)
  const k = 1 - (1 - Math.min(1, (now - m.litSince) / 0.6)) ** 3
  // Waiting for you: only the upper stroke is lit, the one in your color.
  const [upper, lower] = m.sign === "need" ? [1, 0.26] : [m.from[0] + (m.lit[0] - m.from[0]) * k, m.from[1] + (m.lit[1] - m.from[1]) * k]
  if (upper === 1 && lower === 1) return
  const between = height / 2 - (24 / 256) * (veil ? Math.min(width, height * 1.02) : height)
  c.save()
  c.setTransform(1, 0, 0, 1, 0, 0)
  c.globalCompositeOperation = "destination-out"
  c.globalAlpha = 1 - upper
  c.fillRect(0, 0, width, between)
  c.globalAlpha = 1 - lower
  c.fillRect(0, between, width, height - between)
  c.restore()
}

function frame(): void {
  timer = undefined
  const from = performance.now(), now = seconds()
  let more = false
  for (const [id, m] of marks) {
    if (m.done) continue
    draw(m, now)
    m.done = !moves(m, now)
    more ||= !m.done
    const picture = m.canvas.transferToImageBitmap()
    self.postMessage({ id, picture } satisfies Drawn, { transfer: [picture] })
  }
  // On a slow computer it moves in larger steps, and leaves half the time to others.
  if (more) timer = setTimeout(frame, Math.max(16, performance.now() - from))
}

self.onmessage = ({ data }: MessageEvent<Asked>) => {
  if (data.ask === "stop") { marks.delete(data.id); forgetSizes(); return }
  if (data.ask === "ink") {
    const next = JSON.stringify(data.ink ?? null)
    if (next === ink) return
    ink = next
    const to = data.ink
    tint((color, stroke) => {
      if (!to) return color
      const [l, s, h] = lch(color), was = lch(stroke ? "#55caff" : "#9982ff"), is = lch(stroke ? to.work : to.turn)
      return hex(l + (is[0] - was[0]) * Math.sin(Math.PI * l) * 0.8, s * Math.min(1.3, is[1] / was[1]), h + is[2] - was[2])
    })
    for (const m of marks.values()) m.done = false
  } else {
    const { id, sign, width, height, veil, lit } = data, had = marks.get(id), now = seconds()
    const same = had?.sign === sign, sameLit = had?.lit[0] === lit[0] && had.lit[1] === lit[1]
    if (had && (had.width !== width || had.height !== height)) forgetSizes()
    marks.set(id, {
      sign, since: same ? had.since : now, width, height, veil, lit, done: false,
      from: had && !data.still ? (sameLit ? had.from : had.lit) : lit, litSince: sameLit ? had!.litSince : now,
      canvas: had?.width === width && had.height === height ? had.canvas : new OffscreenCanvas(width, height),
    })
  }
  timer ??= setTimeout(frame)
}
