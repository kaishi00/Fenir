// The moving mark, as Eric drew it (motion-states-from-eric.html). Two things are added: its colors follow the
// person's color scheme, and sending out can last as long as the work does. It runs in worker.ts, away from the page.

const { sin, cos, PI, abs, min, max, exp, floor, ceil, sqrt, round, pow } = Math,
  TAU = 2 * PI
const sat = (x) => Math.min(1, Math.max(0, x)),
  mix = (a, b, w) => a + (b - a) * w
function ease(x) {
  x = sat(x)
  return x * x * (3 - 2 * x)
}
function S(t, a, b) {
  return ease((t - a) / (b - a))
}
const pulse = (t, a, b, c, d) => S(t, a, b) - S(t, c, d),
  G = (x) => exp(-x * x)
function canvas(w, h = w) {
  return new OffscreenCanvas(w, h)
}
function linear(c, x, y, X, Y, stops) {
  let g = c.createLinearGradient(x, y, X, Y)
  stops.forEach((a, i) => g.addColorStop(i / (stops.length - 1), a))
  return g
}
function spot(c, x, y, r, color, a) {
  if (a <= 0) return
  let g = c.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, color)
  g.addColorStop(1, color + "00")
  c.save()
  c.globalAlpha *= a
  c.fillStyle = g
  c.fillRect(x - r, y - r, r * 2, r * 2)
  c.restore()
}
// Opposing rails, both addressed from the cut root to the scooped terminal.
// These control points alone define both the SVG perimeter and the textile UV grid.
function stroke(k) {
  const y = k ? -16 : -96,
    root = k ? 96 : -32,
    tip = k ? 50 : 64
  const P = (x, y) => [x - 0.375 * y, y]
  const a = [P(-50, root), P(-50, y + 48), P(-50, y + 15), P(-34, y), P(-3, y), P(tip, y)]
  const b = [P(-10, root), P(-10, y + 58), P(-10, y + 46), P(-4, y + 40), P(9, y + 40), P(tip - 29, y + 40)]
  const cap = [a[5], P(tip, y + 31), P(tip - 6, y + 40), b[5]]
  const d = `M${a[0]}L${a[1]}C${a[2]} ${a[3]} ${a[4]}L${a[5]}C${cap[1]} ${cap[2]} ${b[5]}L${b[4]}C${b[3]} ${b[2]} ${b[1]}L${b[0]}Z`
  const colors = k ? ["#4289fa", "#55caff", "#8cf0ff"] : ["#6c69fa", "#9982ff", "#c3acff"]
  const axis = k ? [-66, 93, 29, -22] : [-34, -32, 84, -97]
  return { a, b, cap, d, path: new Path2D(d), colors, axis }
}
const MASTER = [stroke(0), stroke(1)]
const cuts = [0, 1.25, 3.25, 5.65, 8.25, 10.35, 12]
function state(t, hero = false) {
  const stage = cuts.slice(1, 6).filter((x) => t >= x).length
  const voice = 0 // Overtone is layered onto the neutral drawing, never a whole-letter pulse.
  const think = pulse(t, 1.25, 1.7, 2.85, 3.25),
    job = pulse(t, 5.65, 6.1, 9.76, 10.33)
  const ack = pulse(t, 10.36, 10.57, 10.61, 11.12)
  // Corresponding events share a timebase but not movement amplitude.
  const h = hero ? t : t - 3.45
  return {
    t,
    stage,
    h,
    hero,
    voice: hero ? 0 : voice,
    think: hero ? 0 : think,
    job: hero ? 0 : job,
    ack: hero ? 0 : ack,
    open: pulse(h, 2.15, 3.85, 5.02, 7.04),
    split: pulse(h, 3.12, 4.26, 4.98, 6.25),
    fabric: hero ? pulse(t, 1, 2.04, 6.98, 7.96) : 1,
  }
}
function compact(c, m = null, mono = null) {
  MASTER.forEach(({ path, axis, colors }, k) => {
    c.save()
    if (m) {
      const { t, voice: v, think: q, job, ack } = m
      const bias = k ? 1 : -1,
        slide = bias * (job * 5 + v * 3) + q * (k ? -2 : 3)
      const sc = 1 + 0.035 * ack
      c.translate(slide, bias * (v * 2 + job * 1.7))
      c.scale(sc, sc)
    }
    c.fillStyle = mono || linear(c, ...axis, colors)
    c.fill(path)
    if (m && !mono) {
      c.clip(path)
      let { t, voice, think, job, ack } = m
      let sweep = S(t, 1.32 + k * 0.16, 2.94 + k * 0.16)
      spot(c, mix(-62, 93, sweep), k ? 12 : -68, 50, "#ffffff", 0.66 * think)
      spot(c, k ? 26 : 60, k ? 6 : -76, 70, "#ffffff", 0.56 * voice)
      let signal = S(t, 5.74 + 0.25 * k, 6.68 + 0.25 * k) - S(t, 8.29 + k * 0.34, 9.28 + k * 0.34)
      spot(c, mix(-45, 75, signal), k ? 12 : -70, 48, "#ffffff", 0.7 * job)
      spot(c, 0, -20, 185, "#ffffff", 0.8 * ack)
    }
    c.restore()
  })
}
function cubic(a, b, c, d, s) {
  let r = 1 - s
  return r * r * r * a + 3 * s * r * r * b + 3 * s * s * r * c + s * s * s * d
}
// Equal longitudinal spacing along the average of the two edges. The loft
// meets the actual cubic end cap, not an approximation by a diagonal chord.
function rail(k, u) {
  const { a, b, cap } = MASTER[k]
  let start = k ? 0.425 : 0.092,
    end = k ? 0.747 : 0.535
  let z = []
  for (const p of [a, b])
    for (let j = 0; j < 2; j++) {
      let f =
        u < start
          ? mix(p[0][j], p[1][j], u / start)
          : u < end
            ? cubic(p[1][j], p[2][j], p[3][j], p[4][j], (u - start) / (end - start))
            : mix(p[4][j], p[5][j], (u - end) / (1 - end))
      z.push(f)
    }
  return [...z, sat((u - end) / (1 - end))]
}
const fields = [
  ["#14144b", "#1c2375", "#3633a0", "#534acc", "#8175fd", "#b09bff", "#c4c5ff", "#e4f7ff", "#ffffff"],
  ["#071f65", "#153e9c", "#1554cb", "#167fed", "#32b2ff", "#62deff", "#99f6ff", "#d9ffff", "#ffffff"],
]
function lut(stops) {
  let arr = new Uint32Array(1024)
  const col = stops.map((x) => parseInt(x.slice(1), 16))
  for (let i = 0; i < 1024; i++) {
    let f = (i * (col.length - 1)) / 1023,
      j = min(col.length - 2, f | 0),
      x = 0
    for (let a = 0; a < 3; a++) {
      let s = 16 - 8 * a
      x |= round(mix((col[j] >> s) & 255, (col[j + 1] >> s) & 255, f - j)) << (8 * a)
    }
    arr[i] = x | 0xff000000
  }
  return arr
}
let PALETTES = fields.map(lut)
// Software mesh: shade in material space, project triangular spans into an
// oversampled RGBA surface. No WebGL, external maps, font or video dependencies.
function span(buf, W, H, colors, x0, y0, l0, x1, y1, l1, x2, y2, l2) {
  if (y1 < y0) {
    let a = x0
    x0 = x1
    x1 = a
    a = y0
    y0 = y1
    y1 = a
    a = l0
    l0 = l1
    l1 = a
  }
  if (y2 < y1) {
    let a = x1
    x1 = x2
    x2 = a
    a = y1
    y1 = y2
    y2 = a
    a = l1
    l1 = l2
    l2 = a
  }
  if (y1 < y0) {
    let a = x0
    x0 = x1
    x1 = a
    a = y0
    y0 = y1
    y1 = a
    a = l0
    l0 = l1
    l1 = a
  }
  let stop = min(H, ceil(y2)),
    start = max(0, ceil(y0))
  if (start >= stop) return
  let inv = 1 / (y2 - y0),
    dx = (x2 - x0) * inv,
    dl = (l2 - l0) * inv
  for (let y = start; y < stop; y++) {
    let left = x0 + dx * (y - y0),
      a = l0 + dl * (y - y0),
      right,
      b
    if (y < y1) {
      let f = (y - y0) / (y1 - y0)
      right = x0 + (x1 - x0) * f
      b = l0 + (l1 - l0) * f
    } else {
      let f = (y - y1) / (y2 - y1)
      right = x1 + (x2 - x1) * f
      b = l1 + (l2 - l1) * f
    }
    if (left > right) {
      let u = left
      left = right
      right = u
      u = a
      a = b
      b = u
    }
    let x = max(0, ceil(left)),
      end = min(W, ceil(right))
    if (x >= end) continue
    let step = (b - a) / (right - left),
      v = a + (x - left) * step,
      off = y * W
    for (; x < end; x++, v += step) buf[off + x] = colors[v <= 0 ? 0 : v >= 1023 ? 1023 : v | 0]
  }
}
function inkLayer(W, H) {
  let cv = canvas(W, H),
    ctx = cv.getContext("2d"),
    data = ctx.createImageData(W, H)
  return { W, H, cv, ctx, data, pix: new Uint32Array(data.data.buffer) }
}
const oldLofts = new Map()
function loom(W, H) {
  let key = W + "x" + H
  if (!oldLofts.has(key)) {
    if (oldLofts.size >= 3) oldLofts.delete(oldLofts.keys().next().value)
    oldLofts.set(key, inkLayer(W, H))
  }
  return oldLofts.get(key)
}
const fabricGrid = new Map()
function loft(k, U, V) {
  let key = [k, U, V].join()
  if (fabricGrid.has(key)) return fabricGrid.get(key)
  let { cap } = MASTER[k]
  const warp = Array.from({ length: U + 1 }, (_, i) => rail(k, i / U))
  let weft = Array.from({ length: V + 1 }, (_, i) => {
    let s = i / V
    let dx = cubic(...cap.map((pt) => pt[0]), s) - mix(cap[0][0], cap[3][0], s)
    let dy = cubic(...cap.map((pt) => pt[1]), s) - mix(cap[0][1], cap[3][1], s)
    return [s, dx, dy, 0.038 * sin(182.4 * s + 0.5) + 0.023 * sin(357.2 * s) + 0.023 * cos(982 * s), sin(PI * s)]
  })
  let grid = { warp, weft, rows: [new Float64Array((V + 1) * 3), new Float64Array((V + 1) * 3)] }
  fabricGrid.set(key, grid)
  return grid
}
function weave(layer, m, k, side, scale, high) {
  let { W, H, pix } = layer,
    { open, split, h, hero, t, voice, think, ack } = m
  let U = high ? 182 : 104,
    V = high ? 112 : 58
  let { warp, weft, rows } = loft(k, U, V),
    colors = PALETTES[k]
  const cut = V / 2,
    lo = side ? cut : 0,
    hi = side ? V : cut
  const sign = k ? 1 : -1,
    edge = side ? 1 : -1,
    clock = ((m.clock ?? h) - 4.3) * 1.22
  const pulseAt = hero ? (h < 4.5 ? (h - 1.15) * 0.65 : 1 - (h - 6.3) * 0.85) : (t - 1.18 - k * 0.25) * 0.51
  for (let i = 0; i <= U; i++) {
    const u = i / U,
      [X0, Y0, X1, Y1, cap] = warp[i],
      bow = sin(PI * u)
    // Lead with the tips. Hold the roots a fraction longer; the light returns first.
    const d = pulse(h, 2.15 + 0.34 * (1 - u) + 0.13 * k, 3.62 + 0.23 * (1 - u), 5.02 + 0.31 * u + 0.08 * k, 6.78 + 0.26 * u)
    const splitNow = split * ease(0.18 + 1.6 * bow),
      r = TAU * u
    const ph = r - 0.73 - clock + 0.56 * k + 0.46 * edge * split
    const X = (u - 0.5) * (530 + 27 * edge * split) + sign * 14 + 12 * bow * sin(ph + 0.2)
    const Y = sign * (41 + 57 * sin(ph) * bow) + 33 * (0.5 - u) + edge * splitNow * (29 + 14 * cos(5 * u + clock)) + 18 * sin(3.5 * u + clock * 0.7)
    const slope =
      (sign * 57 * (TAU * cos(ph) * bow + PI * cos(PI * u) * sin(ph)) - 33 - 70 * edge * splitNow * sin(5 * u + clock) + 63 * cos(3.5 * u + clock * 0.7)) / 540
    const tilt = 1.25 * sin(6 * u - 0.35 - clock * 0.71 + k * 1.8 + edge * 0.4 * split),
      ny = 1 / sqrt(1 + slope * slope)
    const width = (66 + 14 * sin(ph + 0.38)) * pow(max(0.00003, bow), 0.43) * (0.085 + 0.915 * abs(cos(1.22 * tilt)))
    const xoff = (voice * (k ? 12 : 8) + think * (k ? 6 : -4)) * u + ack * X0 * 0.027
    const yoff = sign * (voice * (6 + 3 * sin(3 * u + t * 6)) + think * 2.4) * u + ack * Y0 * 0.027
    const a = rows[i % 2],
      b = rows[(i + 1) % 2]
    const focal = k ? 0.57 : 0.27
    const flow = sin(4.8 * u + 0.45 * t + 2.2 * k),
      band = sin(6.6 * u - 0.64 * t + k * 2.8)
    const sweep = G((u - pulseAt) / 0.17) * (hero ? 0.34 : 0.39 * think)
    const crest = G((u - 0.81) / 0.27) * voice * 0.4
    const shine = sweep + crest + 0.21 * ack
    const curve = 0.44 + 0.32 * sin(4.9 * u - 1.12 + t * 0.54 + 2 * k),
      rim = 0.4 + 0.5 * sin(12 * u + k + t)
    for (let j = lo; j <= hi; j++) {
      const [v, dx, dy, grain, vbell] = weft[j],
        index = j * 3
      let x = mix(X0, X1, v) + dx * cap + xoff,
        y = mix(Y0, Y1, v) + dy * cap + yoff
      let f = mix(v - 0.5, (v * 2 - side - 0.5) * 0.66, split),
        off = width * f * ny
      a[index] = W * 0.5 - 0.5 + scale * mix(x, X - slope * off - tilt * f * 12 * bow, d)
      a[index + 1] = H * 0.5 - 0.5 + scale * mix(y, Y + off, d)
      // The light catches the turn, rolls under it, then glances off the free end.
      const bend = u - focal + 0.285 * (v - 0.5) - 0.08 * band
      let l = 0.31 + 0.12 * cos(9.6 * u - 2 * v - 0.46 * t) + 0.067 * flow + 0.086 * (1 - v)
      l += 0.405 * G(bend / 0.141) - 0.21 * G((bend + 0.17) / 0.085) + 0.19 * G((u - 0.92 + 0.13 * v) / 0.16)
      l += 0.22 * G((v - curve) / 0.145) + 0.16 * G((v - curve) / 0.029) - 0.13 * G((v - curve - 0.16) / 0.115)
      l += 0.15 * G((v - 0.86 - 0.11 * flow) / 0.075) + shine + grain * (0.54 + 0.45 * vbell)
      const e = mix(min(v, 1 - v), min(v, 1 - v, abs(v - 0.5)), split)
      l += 0.26 * G(e / 0.052) + 0.28 * G(e / 0.012) + 0.12 * rim * G(e / 0.1)
      const roll = sin(ph + 0.85 + 1.3 * f)
      let spec = G((u - (0.42 + 0.2 * clock) - edge * 0.075) / 0.123)
      const gleam = G((u - (h - 3.32 - k * 0.18 - side * 0.08) * 0.81 + v * 0.035) / 0.098) + G((u - (1 - (h - 4.95 - side * 0.13) * 0.98) + v * 0.035) / 0.113)
      l = mix(
        l,
        0.33 +
          0.176 * roll +
          0.18 * G((f - 0.22 * sin(ph * 1.3)) / 0.087) +
          0.14 * spec +
          0.18 * gleam +
          0.24 * (1 - abs(cos(tilt * 1.22))) +
          0.45 * G(e / 0.046) +
          0.29 * G(e / 0.012) +
          grain * 1.05 +
          0.14 * G((v - curve) / 0.063),
        d,
      )
      // Roll off the highlights; the weave must survive bright edges.
      if (l > 0.64) l = 0.64 + 0.36 * (1 - exp(-2.55 * (l - 0.64)))
      a[index + 2] = 1023 * (l + 0.31 * grain)
      if (i && j > lo) {
        let q = index - 3
        span(pix, W, H, colors, b[q], b[q + 1], b[q + 2], b[index], b[index + 1], b[index + 2], a[q], a[q + 1], a[q + 2])
        span(pix, W, H, colors, a[q], a[q + 1], a[q + 2], a[index], a[index + 1], a[index + 2], b[index], b[index + 1], b[index + 2])
      }
    }
  }
}
// Paint the two appearances onto one isolated layer. SOURCE-ATOP preserves
// the exact coverage of the master, including partially covered edge pixels.
function renderMark(cv, m, how, units = 256, high = false) {
  let c = cv.getContext("2d"),
    s = cv.width / units,
    W = cv.width,
    H = cv.height
  c.setTransform(1, 0, 0, 1, 0, 0)
  c.clearRect(0, 0, W, H)
  c.save()
  c.translate(W / 2, H / 2)
  c.scale(s, s)
  if (how === "B") {
    compact(c, m)
    c.restore()
    return cv
  }
  let fixed = m.open === 0 && m.think === 0 && m.voice < 1e-7 && m.ack === 0
  if (fixed) compact(c)
  c.restore()
  if (!m.fabric) return cv
  let oversample = high ? 2 : 1.32
  let w = ceil(((m.open ? min(units, 626) : 244) * s * oversample) / 2) * 2
  let z = ceil(((m.open ? 354 : 244) * s * oversample) / 2) * 2
  let l = loom(w, z)
  l.pix.fill(0)
  for (const [k, b] of [
    [0, 1],
    [1, 1],
    [1, 0],
    [0, 0],
  ])
    weave(l, m, k, b, s * oversample, high)
  l.ctx.putImageData(l.data, 0, 0)
  c.save()
  c.imageSmoothingQuality = "high"
  c.globalAlpha = m.fabric
  if (fixed) c.globalCompositeOperation = "source-atop"
  c.drawImage(l.cv, (W - w / oversample) / 2, (H - z / oversample) / 2, w / oversample, z / oversample)
  c.restore()
  return cv
}
const surfaces = new Map()
/** Drops what was kept for sizes that may never come again. */
export const forgetSizes = () => surfaces.clear()
function buffer(key, w, h = w) {
  let z = surfaces.get(key)
  if (!z || z.width !== w || z.height !== h) {
    z = canvas(w, h)
    surfaces.set(key, z)
  }
  return z
}
function ink(c, cv, x, y, w, h, glow = 0) {
  if (glow > 0) {
    let W = round(w * 0.32),
      H = round(h * 0.32),
      mini = buffer("mini", W, H),
      b = mini.getContext("2d")
    b.clearRect(0, 0, W, H)
    b.drawImage(cv, 0, 0, W, H)
    c.save()
    c.globalCompositeOperation = "lighter"
    c.globalAlpha = glow * 0.36
    c.filter = "blur(" + max(2, round(w * c.getTransform().a * 0.009)) + "px)"
    c.drawImage(mini, x, y, w, h)
    c.filter = "blur(" + max(2, round(w * c.getTransform().a * 0.034)) + "px)"
    c.globalAlpha = glow * 0.21
    c.drawImage(mini, x, y, w, h)
    c.restore()
  }
  c.drawImage(cv, x, y, w, h)
}

// phrase, word, start, peak, held until, fully released, weight, opening bias
const score = [
  [0, 0, 0.52, 0.645, 0.83, 1.11, 0.88, 0.1],
  [0, 1, 0.978, 1.066, 1.112, 1.29, 0.46, 0.85],
  [1, 0, 1.97, 2.074, 2.148, 2.33, 0.49, 0.33],
  [1, 1, 2.235, 2.36, 2.49, 2.725, 0.79, 0.88],
  [1, 2, 2.674, 2.812, 3.069, 3.35, 1, 0.2],
  [2, 0, 4.18, 4.304, 4.426, 4.64, 0.76, 0.79],
  [2, 1, 4.53, 4.619, 4.69, 4.87, 0.49, 0.38],
  [2, 2, 4.786, 4.855, 4.895, 5.045, 0.32, 0.68],
  [2, 3, 5.056, 5.204, 5.451, 5.683, 0.95, 0.13],
  [2, 4, 5.59, 5.69, 5.74, 5.92, 0.43, 0.6],
  [2, 5, 6.025, 6.196, 6.445, 6.79, 0.91, 1],
]
// Overtone · two edge envelopes travel with the simulated syllables.
function resonance(t) {
  const arms = [0, 1].map((k) => {
    let skin = 0,
      ring = 0
    for (let [g, w, a, b, h, d, n] of score) {
      if (t < a || t > d + 0.34) continue
      const q = t - (k ? 0.045 : 0),
        v = n * pulse(q, a + 0.027, b + 0.041, h + 0.071, d + 0.14)
      if (v > skin) {
        skin = v
        ring = sin((q - a) * 13.2 + 1.7 * k)
      }
    }
    return { skin, ring }
  })
  return { arms, power: max(arms[0].skin, arms[1].skin) }
}
let rimc = [
  ["#7a7aff", "#d2b9ff", "#eae6ff"],
  ["#75acff", "#abfaff", "#52d9ff"],
]
const rims = MASTER.map(({ cap }, k) => {
  let p = []
  for (let i = 0; i <= 150; i++) {
    let [x, y] = rail(k, i / 150)
    p.push([x, y])
  }
  for (let i = 1; i <= 90; i++) p.push([0, 1].map((j) => cubic(...cap.map((v) => v[j]), i / 90)))
  for (let i = 149; i >= 0; i--) {
    let [a, b, x, y] = rail(k, i / 150)
    p.push([x, y])
  }
  return p
})
function lifted(c, s, k, small) {
  // A bowed strip lifts clear of the uninterrupted core and rejoins at both ends.
  let { skin, ring } = s.arms[k]
  if (skin <= 0) return
  let sign = k ? 1 : -1,
    unit = small ? 1 : 0
  const strand = (height, width, opacity, colour) => {
    let a = [],
      b = []
    for (let i = 0; i <= 76; i++) {
      let u = i / 76,
        pt = rims[k][round(k ? u * 119 : u * 150)],
        x = pt[0],
        y = pt[1]
      let p = u,
        w = sin(PI * p)
      // Follow the outside of the stem so resonance never closes the F into a P.
      let f = pow(max(0, w), 0.88) * (1 + 0.062 * ring * sin(6 * p))
      let mag = f * height * skin,
        th = f * width * (0.55 + 0.45 * skin)
      let nx = k ? -0.95 : -0.69 * (1 - S(p, 0, 0.5))
      let ny = k ? -0.28 - 0.36 * S(p, 0.38, 0.85) : -1
      a.push([x + nx * mag, y + ny * mag])
      b.push([x + nx * (mag - th), y + ny * (mag - th)])
    }
    c.save()
    c.globalAlpha = opacity * sat(skin * 4.5)
    c.fillStyle = colour
    c.beginPath()
    for (const pt of a) c.lineTo(...pt)
    for (const pt of b.reverse()) c.lineTo(...pt)
    c.closePath()
    c.fill()
    c.restore()
  }
  let col = linear(c, -55, k ? 94 : -26, 70, k ? 16 : -90, rimc[k])
  if (small) strand(k ? 35 : 28, k ? 15 : 13, 1, col)
  else {
    strand(k ? 31 : 25, 6.3, 0.95, col)
    strand(k ? 34 : 27, 1.25, 0.9, "#e8faff")
    strand(k ? 20 : 15, 1.4, 0.65, k ? "#5cdcff" : "#a098ff")
  }
}

// Render to an isolated square: the strands go behind the exact R2 silhouette.
function overtone(cv, t, veil, hi = true) {
  const n = cv.width,
    c = cv.getContext("2d"),
    s = resonance(t)
  c.setTransform(1, 0, 0, 1, 0, 0)
  c.clearRect(0, 0, n, n)
  if (s.power > 0) {
    c.save()
    c.translate(n / 2, n / 2)
    c.scale(n / 256, n / 256)
    for (let k of [0, 1]) lifted(c, s, k, !veil)
    c.restore()
  }
  const key = "neutral:" + n + ":" + veil + ":" + hi
  if (!surfaces.has(key)) surfaces.set(key, renderMark(canvas(n), state(0), veil ? "A" : "B", 256, hi))
  c.drawImage(surfaces.get(key), 0, 0)
  return cv
}

const base = [MASTER.map((m) => m.colors), fields, rimc]
/* f(hex,stroke) gives the theme's version of one of the drawing's colors */
function tint(f) {
  MASTER.forEach((m, k) => (m.colors = base[0][k].map((x) => f(x, k))))
  PALETTES = base[1].map((p, k) => lut(p.map((x) => f(x, k))))
  rimc = base[2].map((p, k) => p.map((x) => f(x, k)))
  surfaces.clear()
}
/* ph: idle, think, speak, out, hold, back, done. x: seconds in it */
function pose(ph, x, veil) {
  let t = 0,
    clock
  if (ph === "think") t = 1.25 + (x % 2)
  else if (ph === "out") {
    t = 5.65 + x
  } else if (ph === "hold") {
    if (veil) {
      t = 8.15
      clock = 4.7 + x
    } else t = 5.65 + (x % 4.7)
  } else if (ph === "back") {
    t = 8.15 + x
  } else if (ph === "done") t = 10.35 + x
  return { t, clock }
}
function paint(cv, ph, x, veil, off = 0) {
  const W = cv.width,
    H = cv.height,
    c = cv.getContext("2d"),
    core = veil ? min(W, H * 1.02) : H
  let sheet = veil ? buffer("m" + W + "x" + H, W, H) : cv,
    b = sheet.getContext("2d")
  if (ph === "speak") {
    const n = round(core)
    b.setTransform(1, 0, 0, 1, 0, 0)
    b.clearRect(0, 0, W, H)
    b.drawImage(overtone(buffer("v" + n + veil, n), x, veil, n > 200), (W - n) / 2, (H - n) / 2)
  } else {
    const p = pose(ph, x, veil),
      m = state(p.t)
    if (p.clock != null) m.clock = p.clock
    else if (off && ph === "back") m.clock = m.h + off
    const u = veil ? mix((256 * W) / core, 640, pulse(m.t, 5.6, 7.15, 8.7, 10.51)) : 256
    renderMark(sheet, m, veil ? "A" : "B", u, false)
  }
  if (veil) {
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.clearRect(0, 0, W, H)
    ink(c, sheet, 0, 0, W, H, 0.6)
  }
}

export { paint, tint }
