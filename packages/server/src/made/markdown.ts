// Reads the Markdown that a bot wrote for a file into headings, paragraphs,
// lists and tables. It goes by the same rules as the app does when it shows an
// answer (packages/web/src/chats/markdown.tsx), so a file looks like its preview.

/** Words that look the same. `link`: where they lead, a page or a mail. `line`: a new line begins before them. */
export type Run = { text: string; bold?: true; italic?: true; struck?: true; code?: true; link?: string; line?: true }
export type Side = "left" | "center" | "right"
export type Block =
  | { kind: "heading"; level: number; runs: Run[] }
  | { kind: "text"; runs: Run[] }
  /** `start`: the number of the first one, or none if they have no numbers. `box`: whether it is ticked, if it has one. */
  | { kind: "list"; start?: number; items: { box?: boolean; blocks: Block[] }[] }
  /** Each row has as many cells as the first, which is the head. */
  | { kind: "table"; sides: Side[]; rows: Run[][][] }
  | { kind: "code"; text: string }
  | { kind: "quote"; blocks: Block[] }
  | { kind: "line" }

const fence = /^ {0,3}(`{3,}|~{3,})/, item = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/, headed = /^ {0,3}(#{1,6})\s+(.*?)\s*#*$/
export const rule = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/, across = /^ {0,3}([-*_])(\s*\1){2,}\s*$/
/** Lists and quotes in one another. What is deeper is only text. */
const deepest = 6
const inline = /\\([\\`*_{}[\]()#+\-.!~|>$])|(`+)([^`]|[^`][\s\S]*?[^`])\2(?!`)|!?\[((?:[^[\]\\]|\\.)*)\]\(\s*<?([^\s<>]*?)>?(?:\s+["'(][^\n]*?["')])?\s*\)|\*\*(?=\S)([\s\S]*?\S)\*\*(?!\*)|(?<!\w)__(?=\S)([\s\S]*?\S)__(?!\w)|\*(?=[^\s*])([^*]*?[^\s*])\*|(?<!\w)_(?=\S)([^_]*?\S)_(?!\w)|~~(?=\S)([\s\S]*?\S)~~|(https?:\/\/[^\s<>"'`。，、；：！？（）「」]*[^\s<>"'`。，、；：！？（）「」.,;:!?)\]*_])/g
/** Only addresses that open a page or a mail. */
const leads = (address: string) => /^(?:https?:\/\/|mailto:)/i.test(address) && URL.canParse(address)

/** Without what no file can hold, such as the bell. */
export const clean = (text: string): string => text.toWellFormed().replace(/\r\n?/g, "\n").replace(/[\0-\x08\x0b\x0c\x0e-\x1f\x7f\ufffe\uffff]/g, "")

type Look = Omit<Run, "text" | "line">
export function runs(text: string, look: Look = {}, depth = 0): Run[] {
  const all: Run[] = []
  let at = 0
  const plain = (t: string) => { if (t) all.push({ text: t, ...look }) }
  if (depth < deepest) for (const m of text.matchAll(inline)) {
    plain(text.slice(at, m.index))
    at = m.index + m[0].length
    const [whole, escaped, , code, label, url, bold, bold2, italic, italic2, struck, address] = m, inner = (t: string, more: Look) => all.push(...runs(t, { ...look, ...more }, depth + 1))
    if (escaped) plain(escaped)
    else if (code !== undefined) all.push({ text: code.replace(/^ (.*) $/s, "$1"), ...look, code: true })
    else if (url !== undefined) {
      const words = whole.startsWith("!") ? `Picture: ${label || url}` : label || url, to = look.link === undefined && leads(url) ? { link: url } : {}
      if (words === url) as(url, to); else inner(words, to)
    } else if (bold ?? bold2) inner((bold ?? bold2)!, { bold: true })
    else if (italic ?? italic2) inner((italic ?? italic2)!, { italic: true })
    else if (struck) inner(struck, { struck: true })
    else if (address) as(address, look.link === undefined && leads(address) ? { link: address } : {})
  }
  function as(t: string, more: Look): void { all.push({ text: t, ...look, ...more }) }
  plain(text.slice(at))
  // Words beside each other that look the same are one, so that a file isn't full of pieces.
  return all.reduce<Run[]>((sum, r) => {
    const last = sum.at(-1)
    if (last && (["bold", "italic", "struck", "code", "link"] as const).every((k) => last[k] === r[k])) last.text += r.text; else sum.push(r)
    return sum
  }, [])
}

export const cells = (line: string) => line.trim().replace(/^\||(?<!\\)\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replaceAll("\\|", "|"))
const sideOf = (c: string): Side => (/^:-*:$/.test(c) ? "center" : c.endsWith(":") ? "right" : "left")
/** Lines in a cell are written so, since a row is one line. */
const inCell = (c: string): Run[] => c.split(/<br\s*\/?>/i).flatMap((l, i) => runs(l.trim()).map((r, k): Run => (i && !k ? { ...r, line: true } : r)))

function read(lines: string[], depth: number): Block[] {
  const all: Block[] = []
  for (let i = 0; i < lines.length;) {
    const line = lines[i]!, f = fence.exec(line)
    if (!line.trim()) { i++; continue }
    if (f) {
      const end = lines.findIndex((l, j) => j > i && l.trim().startsWith(f[1]!) && /^(`+|~+)$/.test(l.trim())), stop = end < 0 ? lines.length : end
      all.push({ kind: "code", text: lines.slice(i + 1, stop).join("\n") })
      i = stop + 1
      continue
    }
    const h = headed.exec(line)
    if (h) { all.push({ kind: "heading", level: h[1]!.length, runs: runs(h[2]!) }); i++; continue }
    if (across.test(line)) { all.push({ kind: "line" }); i++; continue }
    const until = (goesOn: (l: string, j: number) => boolean) => { let j = i + 1; while (j < lines.length && goesOn(lines[j]!, j)) j++; return j }
    if (/^ {0,3}>/.test(line) && depth < deepest) {
      const j = until((l) => /^ {0,3}>/.test(l))
      all.push({ kind: "quote", blocks: read(lines.slice(i, j).map((l) => l.replace(/^ {0,3}> ?/, "")), depth + 1) })
      i = j
      continue
    }
    const first = item.exec(line)
    if (first && depth < deepest) {
      const deep = first[1]!.length, ordered = /\d/.test(first[2]!), items: string[][] = []
      let j = i
      for (; j < lines.length; j++) {
        const l = lines[j]!, m = across.test(l) ? null : item.exec(l), indent = /^\s*/.exec(l)![0].length
        if (m && indent <= deep + 1 && /\d/.test(m[2]!) === ordered) items.push([m[3]!])
        else if (m && indent <= deep + 1) break
        else if (!l.trim() || indent > deep || lines[j - 1]!.trim() !== "") items.at(-1)!.push(l.slice(Math.min(indent, deep + first[2]!.length + 1)))
        else break
      }
      all.push({ kind: "list", ...(ordered ? { start: parseInt(first[2]!) } : {}), items: items.map((x) => {
        const box = /^\[([ xX])\]\s+/.exec(x[0]!)
        return { ...(box ? { box: box[1] !== " " } : {}), blocks: read(box ? [x[0]!.slice(box[0].length), ...x.slice(1)] : x, depth + 1) }
      }) })
      i = j
      continue
    }
    if (line.includes("|") && i + 1 < lines.length && lines[i + 1]!.includes("-") && rule.test(lines[i + 1]!)) {
      const j = until((l, k) => k === i + 1 || l.includes("|")), head = cells(line), sides = cells(lines[i + 1]!).map(sideOf)
      all.push({ kind: "table", sides: head.map((_, k) => sides[k] ?? "left"), rows: [head, ...lines.slice(i + 2, j).map(cells)].map((r) => head.map((_, k) => inCell(r[k] ?? ""))) })
      i = j
      continue
    }
    const j = until((l) => l.trim() !== "" && !fence.test(l) && !/^ {0,3}(#{1,6}\s|>)/.test(l) && !item.test(l) && !across.test(l))
    // A model that breaks a line means it, unlike a book that was typed on narrow pages.
    all.push({ kind: "text", runs: lines.slice(i, j).flatMap((l, k) => runs(l.trim()).map((r, n): Run => (k && !n ? { ...r, line: true } : r))) })
    i = j
  }
  return all
}
export const markdown = (text: string): Block[] => read(clean(text).split("\n"), 0)
/** The words alone. */
export const wordsOf = (runs: Run[]): string => runs.map((r) => (r.line ? ` ${r.text}` : r.text)).join("")
/** What the text calls itself: its first heading. */
export const titleIn = (blocks: Block[]): string | undefined => { const h = blocks.find((b) => b.kind === "heading"); return h && (wordsOf(h.runs).trim() || undefined) }
