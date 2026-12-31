// Makes a PDF out of Markdown, with pdfkit. That draws words where it is told
// to; where they go is worked out here, since one line can need several fonts:
// no font has every letter, and a PDF has to bring all that it shows.
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { buffer } from "node:stream/consumers"
import { brotliDecompressSync } from "node:zlib"
import PDFDocument from "pdfkit"
import { titleIn, type Block, type Run } from "./markdown.ts"
import { CantMake, type Made, type Paper } from "./office.ts"

const liberation = createRequire(import.meta.url).resolve("pdfjs-dist/package.json").replace(/package\.json$/, "standard_fonts/LiberationSans-")
const sans = ["Regular", "Bold", "Italic", "BoldItalic"], packed = ["japanese", "chinese", "chinese-more", "korean", "signs", "emoji", "code"]
/** Words in one font, drawn in one go. `thick` and `slanted`: made so here, for a font that comes in one kind. */
type Bit = { text: string; font: string; size: number; wide: number; thick?: true; slanted?: true; struck?: true; link?: string }
type Line = { bits: Bit[]; wide: number }
type Part = PDFKit.PDFStructureElement
/** `size`: in points. `keep`: gaps are kept as they are, as code has them. */
type Look = { size: number; bold?: true; italic?: true; keep?: true }

const ink = "#1A1A22", pale = "#55555F", linked = "#4B3BB3", edge = "#BFBFC8", fill = "#F2F2F6"
const margin = 64, body = 10.5, tall = 1.42, indent = 20
const sizes = [20, 16, 13, 11.5, 10.5, 10.5]
const eastern = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\u3000-\u303f\uff00-\uffef"
/** Gaps, letters of East Asia, which a line can end after, and words. */
const pieces = new RegExp(`[^\\S\\u00a0\\u202f]+|[${eastern}]|[^\\s${eastern}]+|[\\u00a0\\u202f]+`, "gu"), east = new RegExp(`[${eastern}]`, "u")
/** No line begins with these, or ends with those. */
const closes = /^[、。，．・：；？！゛゜ヽヾゝゞ々ー」』）］｝〉》】〕ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ]/, opens = /[「『（［｛〈《【〔]$/
const signs = new Intl.Segmenter(undefined, { granularity: "grapheme" })
/** Say how the sign before looks, or join two. No font has them as signs. */
const unseen = /[\ufe0e\ufe0f\u200b-\u200d\u2060\u00ad]/g

export async function pdf(blocks: Block[], name: string, { wide, high }: Paper): Promise<Made> {
  const doc = new PDFDocument({ size: [wide, high], margin: 0, bufferPages: true, pdfVersion: "1.7", tagged: true, displayTitle: true, font: `${liberation}Regular.ttf`, info: { Title: titleIn(blocks) ?? name } } as PDFKit.PDFDocumentOptions)
  const done = buffer(doc), all = JSON.stringify(blocks), bottom = high - margin, room = wide - 2 * margin
  // What stands for one sign in Japan, China and Korea is often drawn differently in each.
  const order = [...(/\p{Script=Hangul}/u.test(all) ? ["korean"] : []), .../[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(all) ? ["japanese", "chinese"] : ["chinese", "japanese"], "chinese-more", "korean", "signs", "code", "emoji"]
  const loaded = new Set<string>(), has = new Map<string, boolean>(), found = new Map<string, string | undefined>(), widths = new Map<string, number>(), missing = new Set<string>()
  let y = margin

  function take(font: string, size = body): void {
    if (!loaded.has(font)) { doc.registerFont(font, packed.includes(font) ? brotliDecompressSync(readFileSync(new URL(`fonts/${font}.ttf.br`, import.meta.url))) : `${liberation}${font}.ttf`); loaded.add(font) }
    doc.font(font, size)
  }
  function covers(font: string, sign: string): boolean {
    return has.getOrInsertComputed(`${font} ${sign}`, () => { take(font); const f = (doc as unknown as { _font: { font: { hasGlyphForCodePoint(c: number): boolean } } })._font.font; return [...sign].every((c) => f.hasGlyphForCodePoint(c.codePointAt(0)!)) })
  }
  /** The first font that has it. */
  function fontOf(sign: string, first: string): string | undefined {
    return found.getOrInsertComputed(`${first} ${sign}`, () => {
      const bare = sign.replace(unseen, "")
      return (/^\p{Emoji_Presentation}/u.test(sign) || sign.includes("\ufe0f") ? ["signs", "emoji", first, ...order] : [first, ...order]).find((f) => covers(f, bare))
    })
  }
  function wideAs(text: string, font: string, size: number): number { return widths.getOrInsertComputed(`${font} ${size} ${text}`, () => { take(font, size); return doc.widthOfString(text) }) }

  function bitsOf(text: string, r: Run, look: Look): Bit[] {
    const bold = r.bold ?? look.bold, italic = r.italic ?? look.italic, first = r.code ? "code" : sans[(bold ? 1 : 0) + (italic ? 2 : 0)]!, size = r.code && !look.keep ? look.size * 0.92 : look.size, bits: Bit[] = []
    const add = (text: string, font: string) => {
      const last = bits.at(-1), own = sans.includes(font)
      if (last?.font === font) last.text += text; else bits.push({ text, font, size, wide: 0, ...(bold && !own ? { thick: true } : {}), ...(italic && !own ? { slanted: true } : {}), ...(r.struck ? { struck: true } : {}), ...(r.link ? { link: r.link } : {}) })
    }
    if (/^[\x20-\x7e]*$/.test(text)) add(text, first)
    else for (const { segment } of signs.segment(text.normalize("NFC"))) {
      if (!segment.replace(unseen, "")) continue
      const font = fontOf(segment, first)
      if (font) add(font === "emoji" ? segment.replace(/[\ufe0e\ufe0f]/g, "") : segment.replace(unseen, ""), font)
      else { missing.add(segment); add("□", fontOf("□", first)!) }
    }
    for (const b of bits) b.wide = wideAs(b.text, b.font, b.size)
    return bits
  }
  /** Breaks words into lines that are at most so wide. */
  function linesOf(runs: Run[], most: number, look: Look): Line[] {
    const lines: Line[] = []
    let line: Bit[] = [], at = 0, word: Bit[] = [], long = 0, before = ""
    const put = (b: Bit) => {
      const last = line.at(-1)
      if (last && last.font === b.font && last.size === b.size && last.link === b.link && last.thick === b.thick && last.slanted === b.slanted && last.struck === b.struck) { last.text += b.text; last.wide += b.wide } else line.push({ ...b })
      at += b.wide
    }
    const end = () => { const last = line.at(-1); if (last && !look.keep) { const t = last.text.trimEnd(); if (t !== last.text) { at -= last.wide; last.text = t; last.wide = wideAs(t, last.font, last.size); at += last.wide } } lines.push({ bits: line, wide: at }); line = []; at = 0 }
    const flush = () => {
      if (at && at + long > most) end()
      for (const b of word) {
        if (at + b.wide <= most || b.text.length === 1) { put(b); continue }
        for (const { segment } of signs.segment(b.text)) { const one = { ...b, text: segment, wide: wideAs(segment, b.font, b.size) }; if (at && at + one.wide > most) end(); put(one) }
      }
      word = []
      long = 0
    }
    for (const r of runs) for (const [i, text] of r.text.split("\n").entries()) {
      if (i || r.line) { flush(); end(); before = "" }
      for (const [piece] of text.replaceAll("\t", "    ").matchAll(pieces)) {
        const gap = !piece.trim() && !/[\u00a0\u202f]/.test(piece)
        if (gap || !before.trim() || (!closes.test(piece) && !opens.test(before) && (east.test(piece) || east.test(before)))) flush()
        const bits = bitsOf(piece, r, look)
        before = piece
        if (gap) { if (at || look.keep) { if (at + bits[0]!.wide > most && !look.keep) end(); else for (const b of bits) put(b) } continue }
        word.push(...bits)
        long += bits.reduce((n, b) => n + b.wide, 0)
      }
    }
    flush()
    end()
    return lines
  }
  function draw({ bits, wide }: Line, left: number, top: number, look: Look, color = ink, side: "left" | "center" | "right" = "left", most = 0): void {
    let x = left + (side === "right" ? most - wide : side === "center" ? (most - wide) / 2 : 0)
    const base = top + look.size * (tall / 2 + 0.34)
    for (const b of bits) {
      const shade = b.link ? linked : color, under = (up: number) => doc.moveTo(x, base + up).lineTo(x + b.wide, base + up).lineWidth(0.6).strokeColor(shade).stroke()
      take(b.font, b.size)
      doc.fillColor(shade).strokeColor(shade).lineWidth(b.size / 30).text(b.text, x, base, { lineBreak: false, baseline: "alphabetic", ...(b.thick ? { stroke: true, fill: true } : {}), ...(b.slanted ? { oblique: true } : {}) })
      if (b.struck) under(-b.size * 0.3)
      if (b.link) { under(1.5); doc.link(x, top, b.wide, look.size * tall, b.link) }
      x += b.wide
    }
  }
  const page = () => { doc.addPage(); y = margin }
  /** Goes to the next page if there isn't as much room as this, unless none has it. */
  const need = (height: number) => { if (y + height > bottom && y > margin) page() }
  const begin = (parent: Part, type: string): Part => { const p = doc.struct(type); parent.add(p); return p }
  /** Draws lines from here on, over as many pages as they take. `around`: how much room is above and below them. */
  function flow(part: Part, lines: Line[], left: number, look: Look, color?: string, behind = 0): void {
    const height = look.size * tall
    for (let i = 0; i < lines.length;) {
      need(height + 2 * behind)
      const n = Math.max(1, Math.floor((bottom - y - 2 * behind + 0.01) / height)), some = lines.slice(i, i + n), top = y
      if (behind) { doc.markContent("Artifact", { type: "Layout" }); doc.rect(left - behind, top, wide - margin - left + behind, some.length * height + 2 * behind).fill(fill); doc.endMarkedContent() }
      part.add(() => some.forEach((l, k) => draw(l, left, top + behind + k * height, look, color)))
      y += some.length * height + 2 * behind
      i += n
    }
    part.end()
  }

  function table({ sides, rows }: Block & { kind: "table" }, parent: Part, left: number): void {
    const space = wide - margin - left, pad = 5, gaps = sides.length * 2 * pad
    const look = (size: number, head: boolean): Look => ({ size, ...(head ? { bold: true } : {}) })
    // As wide as the longest word at least, and as all of it if there is room.
    const measure = (size: number) => sides.map((_, i) => rows.reduce((m, r, n) => {
      const lines = linesOf(r[i]!, 1e6, look(size, !n)), words = linesOf(r[i]!.flatMap((x) => x.text.split(/\s+/).map((text): Run => ({ ...x, text, line: true }))), 1e6, look(size, !n))
      return { least: Math.max(m.least, ...words.map((l) => l.wide)), most: Math.max(m.most, ...lines.map((l) => l.wide)) }
    }, { least: 12, most: 12 }))
    const total = (of: number[]) => of.reduce((x, n) => x + n, 0)
    let size = 9.5, columns = measure(size)
    if (total(columns.map((c) => c.least)) > space - gaps) columns = measure(size = 7.5)
    const least = total(columns.map((c) => c.least)), most = total(columns.map((c) => c.most)), free = space - gaps
    const wides = columns.map((c) => 2 * pad + (most <= free ? c.most : least >= free ? c.least * free / least : c.least + (free - least) * (c.most - c.least) / (most - least)))
    const height = size * tall, full = total(wides), part = begin(parent, "Table"), laid = rows.map((r, n) => r.map((c, i) => linesOf(c, wides[i]! - 2 * pad + 0.01, look(size, !n))))
    const tallAs = (r: Line[][]) => Math.max(...r.map((c) => c.length)) * height + 2 * pad
    function row(cells: Line[][], head: boolean, into?: Part): void {
      const top = y, h = tallAs(cells), tr = into && begin(into, "TR")
      doc.markContent("Artifact", { type: "Layout" })
      if (head) doc.rect(left, top, full, h).fill(fill)
      doc.lineWidth(0.5).strokeColor(edge)
      let x = left
      for (const w of wides) { doc.rect(x, top, w, h).stroke(); x += w }
      if (!tr) cells.forEach((c, i) => c.forEach((l, k) => draw(l, left + total(wides.slice(0, i)) + pad, top + pad + k * height, look(size, head), ink, sides[i], wides[i]! - 2 * pad)))
      doc.endMarkedContent()
      if (tr) cells.forEach((c, i) => {
        const td = doc.struct(head ? "TH" : "TD", head ? { scope: "Column" } as object : {})
        tr.add(td)
        td.add(() => c.forEach((l, k) => draw(l, left + total(wides.slice(0, i)) + pad, top + pad + k * height, look(size, head), ink, sides[i], wides[i]! - 2 * pad)))
        td.end()
      })
      tr?.end()
      y += h
    }
    const head = laid[0]!, again = tallAs(head) < high / 4 // the head stands on each page
    need(tallAs(head) + (laid[1] ? Math.min(tallAs(laid[1]), high / 4) : 0))
    laid.forEach((r, n) => {
      let rest = r
      const next = () => { page(); if (again && n) row(head, true) }
      if (y + tallAs(rest) > bottom && (tallAs(rest) < high / 3 || bottom - y < 3 * height + 2 * pad) && y > margin) next()
      while (y + tallAs(rest) > bottom) {
        const fits = Math.max(1, Math.floor((bottom - y - 2 * pad) / height))
        if (rest.every((c) => c.length <= fits)) break
        row(rest.map((c) => c.slice(0, fits)), !n, part)
        rest = rest.map((c) => c.slice(fits))
        next()
      }
      row(rest, !n, part)
    })
    part.end()
  }

  function put(blocks: Block[], parent: Part, left: number, quoted?: true, listed = false): void {
    const most = wide - margin - left, color = quoted ? pale : ink
    for (const b of blocks) switch (b.kind) {
      case "heading": {
        const look: Look = { size: sizes[b.level - 1]!, bold: true }, lines = linesOf(b.runs, most, look)
        if (y > margin) y += b.level < 3 ? 10 : 6
        need(lines.length * look.size * tall + 3 * body * tall) // not alone at the end of a page
        flow(begin(parent, `H${b.level}`), lines, left, look, color)
        y += 4
        break
      }
      case "text": { const look: Look = { size: body, ...(quoted ? { italic: true } : {}) }; flow(begin(parent, "P"), linesOf(b.runs, most, look), left, look, color); y += listed ? 3 : 7; break }
      case "code": { const look: Look = { size: 9, keep: true }; flow(begin(parent, "Code"), linesOf([{ text: b.text, code: true }], most - 16, look), left + 8, look, ink, 8); y += 8; break }
      case "line": need(16); doc.markContent("Artifact", { type: "Layout" }); doc.moveTo(left, y + 6).lineTo(wide - margin, y + 6).lineWidth(0.7).strokeColor(edge).stroke(); doc.endMarkedContent(); y += 16; break
      case "quote": { const q = begin(parent, "BlockQuote"); put(b.blocks, q, left + indent, true); q.end(); break }
      case "table": table(b, parent, left); y += 10; break
      case "list": {
        const list = begin(parent, "L"), look: Look = { size: body }, last = b.start === undefined ? "" : `${b.start + b.items.length - 1}.`, inside = Math.max(indent, linesOf([{ text: last }], 1e6, look)[0]!.wide + 7)
        b.items.forEach((item, i) => {
          const li = begin(list, "LI"), label = begin(li, "Lbl"), mark = linesOf([{ text: item.box === undefined ? (b.start === undefined ? "•" : `${b.start + i}.`) : item.box ? "☒" : "☐" }], 1e6, look)[0]!
          // Its sign stays with what begins it.
          const first = item.blocks[0], heads = first?.kind === "heading" ? sizes[first.level - 1]! : 0
          need(first?.kind === "code" ? 9 * tall + 16 : first?.kind === "table" ? 6 * body * tall : first?.kind === "heading" ? 10 + (linesOf(first.runs, wide - margin - left - inside, { size: heads, bold: true }).length * heads + 3 * body) * tall : body * tall)
          const top = y
          label.add(() => draw(mark, left + (b.start === undefined || item.box !== undefined ? 4 : inside - 6 - mark.wide), top, look, color))
          label.end()
          const inner = begin(li, "LBody")
          put(item.blocks, inner, left + inside, quoted, true)
          if (y === top) y += body * tall // it has nothing in it
          inner.end()
          li.end()
        })
        list.end()
        if (!listed) y += 4
      }
    }
  }

  const root = doc.struct("Document")
  doc.addStructure(root)
  put(blocks, root, margin)
  root.end()
  const letters = [...missing].filter((s) => /\p{L}/u.test(s)), sample = (of: string[]) => of.slice(0, 12).join(" ")
  if (letters.length) { doc.end(); await done; throw new CantMake(`Fenir's PDFs can't show these letters: ${sample(letters)}. A Word file (.docx) or a web page (.html) can.`) }
  const { count } = doc.bufferedPageRange()
  if (count > 1) for (let i = 0; i < count; i++) {
    doc.switchToPage(i)
    doc.markContent("Artifact", { type: "Pagination" })
    const look: Look = { size: 8 }
    draw(linesOf([{ text: `${i + 1} / ${count}` }], room, look)[0]!, margin, high - margin / 2 - 10, look, pale, "center", room)
    doc.endMarkedContent()
  }
  doc.end()
  return { data: await done, notes: [`It has ${count === 1 ? "1 page" : `${count} pages`}.`, ...(missing.size ? [`No font for PDFs has these signs, so a box stands for each: ${sample([...missing])}.`] : [])] }
}
