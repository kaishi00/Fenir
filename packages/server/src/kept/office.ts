// Reads Word and Excel files (.docx and .xlsx) into text with Markdown's marks:
// headings, lists with their numbers, tables, notes; and for a sheet its name,
// its cells and what its formulas came to. Runs in the process that long/apart.ts
// starts, and loads only the zip reader.
//
// Such a file can point to others, on the computer or at an address. Nothing
// here follows that: only what is in the zip is read.
import type { Read } from "../long/apart.ts"
import { BadZip, entriesIn, type Entry } from "../zip.ts"

/** Files in one, mostly pictures, and how much of one part is unpacked. */
const mostFiles = 10_000, largestPart = 100 * 2 ** 20
/** As much as apart.ts takes, in letters. */
const mostText = 32 * 2 ** 20
/** The text is given on in parts of about this many letters. */
const part = 1 << 18
const word = "application/vnd.openxmlformats-officedocument.wordprocessingml.document", excel = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

class Problem extends Error {}
const set = (names: string) => new Set(names.split(" "))

// ---- XML

const characters: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }
/** Only what every XML has. One that a file makes up itself, perhaps out of a billion others, stays as it is written. */
const decoded = (text: string): string => !text.includes("&") ? text : text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w{2,4}));/gi, (all, hex?: string, number?: string, name?: string) => {
  if (name !== undefined) return characters[name] ?? all
  const n = hex === undefined ? Number(number) : parseInt(hex, 16)
  return !n || n > 0x10ffff || (n >= 0xd800 && n < 0xe000) ? "\ufffd" : String.fromCodePoint(n)
})
const looks = new Map<string, RegExp>()
/** What a tag says under a name, whatever stands before its colon. */
function said(tag: string, name: string): string | undefined {
  let look = looks.get(name)
  if (!look) looks.set(name, look = new RegExp(`\\s(?:\\w+:)?${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`))
  const m = look.exec(tag)
  return m ? decoded(m[1] ?? m[2]!) : undefined
}
/** On unless it says that it is off. */
const isOn = (tag: string) => !/^(?:0|false|off)$/.test(said(tag, "val") ?? "")

type Heard = { open(name: string, tag: string): void; close(name: string): void; text?(text: string): void }
/** Goes through it from its beginning to its end. Names come without what stands before their colon. `skip`: elements that are left out with all in them. */
function walk(xml: string, { open, close, text }: Heard, skip = new Set<string>()): void {
  let out: string | undefined, deep = 0 // the element that is being left out, and how many of its name are open in it
  for (let at = 0; at < xml.length;) {
    const lt = xml.indexOf("<", at)
    if (text && !out && (lt < 0 ? xml.length : lt) > at) text(decoded(xml.slice(at, lt < 0 ? undefined : lt)))
    if (lt < 0) return
    const next = xml[lt + 1]
    if (next === "!" || next === "?") {
      const [start, end] = xml.startsWith("<!--", lt) ? [4, "-->"] : xml.startsWith("<![CDATA[", lt) ? [9, "]]>"] : [2, ">"], till = xml.indexOf(end, lt + start)
      if (till < 0) return
      if (start === 9 && !out) text?.(xml.slice(lt + 9, till))
      at = till + end.length
      continue
    }
    // A quoted value can hold a `>`.
    let gt = lt + 1
    for (; gt < xml.length && xml[gt] !== ">"; gt++) if (xml[gt] === '"' || xml[gt] === "'") { gt = xml.indexOf(xml[gt]!, gt + 1); if (gt < 0) return }
    const closes = next === "/", alone = xml[gt - 1] === "/", tag = xml.slice(lt + (closes ? 2 : 1), alone ? gt - 1 : gt), space = tag.search(/\s/), whole = space < 0 ? tag : tag.slice(0, space), name = whole.slice(whole.indexOf(":") + 1)
    at = gt + 1
    if (out) { if (name === out && !alone && !(deep += closes ? -1 : 1)) out = undefined; continue }
    if (closes) { close(name); continue }
    if (skip.has(name)) { if (!alone) { out = name; deep = 1 } continue }
    open(name, tag)
    if (alone) close(name)
  }
}

// ---- The parts of a file

type To = { kind: string; to: string; outside: boolean }
function partsOf(zip: Buffer) {
  const all = new Map<string, Entry>(entriesIn(zip, mostFiles).map((e) => [e.path.toLowerCase(), e]))
  function get(path: string): string | undefined {
    const e = all.get(path.toLowerCase())
    if (!e) return
    if (e.size > largestPart) throw new Problem("It couldn't be read: it unpacks to more than Fenir can take.")
    const bytes = e.read()
    return new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8").decode(bytes)
  }
  /** What a part names, by the code it has for it. */
  function from(path: string): Map<string, To> {
    const cut = path.lastIndexOf("/") + 1, found = new Map<string, To>()
    walk(get(`${path.slice(0, cut)}_rels/${path.slice(cut)}.rels`) ?? "", {
      open(name, tag) {
        const id = said(tag, "Id"), to = said(tag, "Target"), kind = said(tag, "Type")
        if (name !== "Relationship" || id === undefined || to === undefined || kind === undefined) return
        const outside = said(tag, "TargetMode") === "External", steps: string[] = []
        if (!outside) for (const s of (to.startsWith("/") ? to : path.slice(0, cut) + to).split("/")) { if (s === "..") steps.pop(); else if (s && s !== ".") steps.push(s) }
        found.set(id, { kind: kind.slice(kind.lastIndexOf("/") + 1), to: outside ? to : steps.join("/"), outside })
      }, close() {},
    })
    return found
  }
  return { get, from }
}
type Parts = ReturnType<typeof partsOf>

/** Takes the text as it comes, and refuses once it is too much. */
function writer() {
  const texts: Read["texts"] = []
  let now: string[] = [], size = 0, all = 0
  const flush = () => { if (now.length) texts.push({ text: now.join("") }); now = []; size = 0 }
  return {
    put(text: string): void {
      if ((all += text.length) > mostText) throw new Problem("It couldn't be read: there is too much text in it.")
      now.push(text)
      if ((size += text.length) > part) flush()
    },
    done(): Read["texts"] { flush(); return texts },
  }
}
const inCell = (text: string) => text.replace(/\s+/g, " ").trim().replaceAll("|", "\\|")
const rowOf = (cells: string[], wide = cells.length) => `| ${Array.from({ length: wide }, (_, i) => cells[i] ?? "").join(" | ")} |`

// ---- Word

type Level = { start: number; as: string; text: string; style: string | undefined }
type Style = { name: string; hidden: boolean | undefined; on: string | undefined; outline: number | undefined; list: string | undefined; level: number | undefined }

function roman(n: number): string {
  let text = ""
  for (const [value, letters] of [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]] as const) for (; n >= value; n -= value) text += letters
  return text
}
function numbered(n: number, as: string): string {
  const letters = () => String.fromCharCode(97 + (n - 1) % 26).repeat(Math.ceil(n / 26))
  if (n < 1 || n > 700) return String(n)
  switch (as) {
    case "lowerLetter": return letters()
    case "upperLetter": return letters().toUpperCase()
    case "lowerRoman": return roman(n)
    case "upperRoman": return roman(n).toUpperCase()
    case "decimalZero": return String(n).padStart(2, "0")
    default: return String(n)
  }
}

/** The numbers that Word shows before headings and in lists. The file has only the rules for them. */
function numbersOf(xml: string) {
  const lists = new Map<string, Map<number, Level>>(), uses = new Map<string, { list: string; starts: Map<number, number> }>(), counts = new Map<string, (number | undefined)[]>()
  let list: Map<number, Level> | undefined, level: Level | undefined, use: { list: string; starts: Map<number, number> } | undefined, at = 0
  walk(xml, {
    open(name, tag) {
      const val = () => said(tag, "val")
      if (name === "abstractNum") lists.set(said(tag, "abstractNumId") ?? "", list = new Map())
      else if (name === "lvl" && list) list.set(Number(said(tag, "ilvl")), level = { start: 1, as: "decimal", text: "", style: undefined })
      else if (name === "start" && level) level.start = Number(val()) || 0
      else if (name === "numFmt" && level) level.as = val() ?? "decimal"
      else if (name === "lvlText" && level) level.text = val() ?? ""
      else if (name === "pStyle" && level) level.style = val()
      else if (name === "num") uses.set(said(tag, "numId") ?? "", use = { list: "", starts: new Map() })
      else if (name === "abstractNumId" && use) use.list = val() ?? ""
      else if (name === "lvlOverride") at = Number(said(tag, "ilvl"))
      else if (name === "startOverride" && use) use.starts.set(at, Number(val()) || 0)
    },
    close(name) { if (name === "lvl") level = undefined; else if (name === "abstractNum") list = undefined; else if (name === "num") use = undefined },
  })
  return {
    /** The level that a list has for a style. */
    levelFor: (id: string, style: string | undefined): number | undefined => style === undefined ? undefined : lists.get(uses.get(id)?.list ?? "")?.entries().find(([, l]) => l.style === style)?.[0],
    /** What stands before the next one. */
    next(id: string, deep: number): string {
      const u = uses.get(id), levels = lists.get(u?.list ?? ""), l = levels?.get(deep)
      if (!u || !l) return "-"
      const key = u.starts.size ? `one ${id}` : u.list, count = counts.getOrInsertComputed(key, () => []), first = (i: number) => u.starts.get(i) ?? levels!.get(i)?.start ?? 1
      count.length = deep + 1 // those below begin anew
      count[deep] = count[deep] === undefined ? first(deep) : count[deep] + 1
      if (l.as === "bullet") return "-"
      return l.as === "none" && !/%\d/.test(l.text) ? l.text : l.text.replace(/%([1-9])/g, (_, i: string) => numbered(count[Number(i) - 1] ?? first(Number(i) - 1), levels!.get(Number(i) - 1)?.as ?? "decimal"))
    },
  }
}
function stylesOf(xml: string): Map<string, Style> {
  const all = new Map<string, Style>()
  let s: Style | undefined
  walk(xml, {
    open(name, tag) {
      if (name === "style") all.set(said(tag, "styleId") ?? "", s = { name: "", hidden: undefined, on: undefined, outline: undefined, list: undefined, level: undefined })
      if (!s) return
      const val = said(tag, "val")
      if (name === "vanish") s.hidden = isOn(tag)
      else if (name === "name") s.name = val?.toLowerCase() ?? ""
      else if (name === "basedOn") s.on = val
      else if (name === "outlineLvl") s.outline = Number(val)
      else if (name === "numId") s.list = val
      else if (name === "ilvl") s.level = Number(val)
    },
    close(name) { if (name === "style") s = undefined },
  }, set("pPrChange rPrChange"))
  return all
}

type Paragraph = { text: string; run: string; hidden: boolean; rules: boolean; style: string | undefined; outline: number | undefined; list: string | undefined; level: number | undefined; links: { at: number; to: string | undefined }[] }
/** What was there before a change, what a newer program shows in another way, and how a page is laid out. */
const past = set("moveFrom Fallback pPrChange rPrChange tblPrChange tcPrChange trPrChange sectPrChange sectPr delText delInstrText instrText")

function readWord(parts: Parts, main: string): Read {
  const uses = parts.from(main), named = (kind: string) => [...uses.values()].filter((u) => u.kind === kind && !u.outside).map((u) => ({ xml: parts.get(u.to) ?? "", path: u.to }))
  const styles = stylesOf(named("styles")[0]?.xml ?? ""), numbers = numbersOf(named("numbering")[0]?.xml ?? ""), out = writer()
  /** What a style says, or else the one it is based on. */
  function of<K extends keyof Style>(style: string | undefined, key: K): Style[K] | undefined {
    for (let i = 0, s = styles.get(style ?? ""); s && i < 20; i++, s = styles.get(s.on ?? "")) if (s[key] !== undefined) return s[key]
    return undefined
  }
  function headingOf(p: Paragraph): number {
    const outline = p.outline ?? of(p.style, "outline")
    if (outline !== undefined) return outline < 9 ? Math.min(outline + 1, 6) : 0
    const name = styles.get(p.style ?? "")?.name ?? "", n = /^heading ([1-9])$/.exec(name)
    return n ? Math.min(Number(n[1]), 6) : name === "title" ? 1 : 0
  }

  /** `uses`: what this part names. Each has codes of its own. */
  function text(xml: string, uses: Map<string, To>, put: (block: string, item: boolean) => void): void {
    const open_: Paragraph[] = [], tables: { rows: string[][]; blocks: string[]; row: string[]; cell: string[]; wide: number }[] = []
    let reads = false, note = ""
    const block = (b: string, item = false) => { const t = tables.at(-1); if (t) { t.cell.push(b); t.blocks.push(b) } else put(b, item) }
    walk(xml, {
      open(name, tag) {
        const p = open_.at(-1), val = () => said(tag, "val"), t = tables.at(-1)
        if (name === "p") open_.push({ text: "", run: "", hidden: false, rules: false, style: undefined, outline: undefined, list: undefined, level: undefined, links: [] })
        else if (name === "tbl") tables.push({ rows: [], blocks: [], row: [], cell: [], wide: 1 })
        else if (name === "tr" && t) t.row = []
        else if (name === "tc" && t) { t.cell = []; t.wide = 1 }
        else if (name === "gridSpan" && t) t.wide = Math.min(Math.max(Number(val()) || 1, 1), 50)
        else if (/^(?:footnote|endnote|comment)$/.test(name)) note = `[${name} ${said(tag, "id")}${name === "comment" ? `, ${said(tag, "author") ?? ""}` : ""}] `
        if (!p) return
        if (name === "pPr") p.rules = true
        else if (p.rules) {
          if (name === "pStyle") p.style = val()
          else if (name === "outlineLvl") p.outline = Number(val())
          else if (name === "numId") p.list = val()
          else if (name === "ilvl") p.level = Number(val())
        } else if (name === "r") { p.run = ""; p.hidden = of(p.style, "hidden") ?? false }
        else if (name === "rStyle") p.hidden = of(val(), "hidden") ?? p.hidden
        else if (name === "vanish") p.hidden = isOn(tag)
        else if (name === "t") reads = true
        else if (name === "tab") p.run += "\t"
        else if (name === "br" || name === "cr") p.run += "\n"
        else if (name === "noBreakHyphen") p.run += "-"
        else if (/^(?:footnote|endnote|comment)Reference$/.test(name)) p.run += `[${name.slice(0, -9)} ${said(tag, "id")}]`
        else if (name === "hyperlink") { const u = uses.get(said(tag, "id") ?? ""); p.links.push({ at: p.text.length, to: u?.outside && /^(?:https?|mailto):/i.test(u.to) ? u.to.replaceAll("(", "%28").replaceAll(")", "%29") : undefined }) }
      },
      text(x) { if (reads) open_.at(-1)!.run += x },
      close(name) {
        const p = open_.at(-1), t = tables.at(-1)
        if (name === "t") reads = false
        else if (name === "pPr" && p) p.rules = false
        else if (name === "r" && p) { if (!p.hidden) p.text += p.run; p.run = "" }
        else if (name === "hyperlink" && p) {
          const link = p.links.pop(), inner = p.text.slice(link?.at).trim()
          if (link?.to !== undefined && inner && inner !== link.to) p.text = `${p.text.slice(0, link.at)}[${inner}](${link.to})`
        } else if (name === "p" && p) {
          open_.pop()
          const inner = p.text.trim(), list = p.list ?? of(p.style, "list")
          if (!inner) return
          const deep = Math.min(Math.max(p.level ?? of(p.style, "level") ?? (list === undefined ? 0 : numbers.levelFor(list, p.style)) ?? 0, 0), 8)
          const mark = list === undefined || list === "0" ? "" : `${numbers.next(list, deep)} `.trimStart(), heading = headingOf(p)
          block(heading ? `${"#".repeat(heading)} ${mark.replace(/^- /, "")}${inner.replace(/\s*\n\s*/g, " ")}` : `${note}${mark && "  ".repeat(deep)}${mark}${inner}`, mark !== "" && !heading)
          note = ""
        } else if (name === "tc" && t) t.row.push(inCell(t.cell.join(" ")), ...Array<string>(t.wide - 1).fill(""))
        else if (name === "tr" && t) { if (t.row.some(Boolean)) t.rows.push(t.row) }
        else if (name === "tbl" && t) {
          tables.pop()
          const wide = t.rows.reduce((n, r) => Math.max(n, r.length), 0)
          // Many only place their text with one.
          if (t.rows.length < 2 || wide < 2) for (const b of t.blocks) block(b)
          else block([rowOf(t.rows[0]!, wide), `|${" --- |".repeat(wide)}`, ...t.rows.slice(1).map((r) => rowOf(r, wide))].join("\n"))
        }
      },
    }, past)
  }

  let before: boolean | undefined
  const put = (block: string, item = false) => { out.put(`${before === undefined ? "" : before && item ? "\n" : "\n\n"}${block}`); before = item }
  text(parts.get(main)!, uses, put)
  for (const kind of ["footnotes", "endnotes", "comments"]) for (const { xml, path } of named(kind)) text(xml, parts.from(path), put)
  const around = new Set<string>()
  for (const kind of ["header", "footer"]) for (const { xml, path } of named(kind)) {
    const all: string[] = []
    text(xml, parts.from(path), (b) => all.push(b))
    if (all.some((b) => /\p{L}/u.test(b))) around.add(`[${kind} of the pages] ${all.join(" ")}`) // not only a page's number
  }
  for (const a of around) put(a)
  return { type: word, texts: out.done() }
}

// ---- Excel

type Shape = "date" | "time" | "both" | "long" | "percent" | undefined
/** What a number is, by the way it is shown. */
function shapeOf(id: number, code: string | undefined): Shape {
  if (code === undefined) return (id >= 14 && id <= 17) || (id >= 27 && id <= 36) || (id >= 50 && id <= 58) ? "date" : id >= 18 && id <= 21 ? "time" : id === 22 ? "both" : id >= 45 && id <= 47 ? "long" : id === 9 || id === 10 ? "percent" : undefined
  const bare = code.replace(/"[^"]*"|\\.|[_*]./g, "").split(";")[0]!
  if (/\[[hms]+\]/i.test(bare)) return "long"
  const letters = bare.replace(/\[[^\]]*\]/g, "").replace(/general|am\/pm|a\/p/gi, "")
  if (letters.includes("%")) return "percent"
  const day = /[yd]/i.test(letters), hour = /[hs]/i.test(letters)
  return day ? (hour ? "both" : "date") : hour ? "time" : /m/i.test(letters) ? "date" : undefined
}
function shown(value: string, shape: Shape, from1904: boolean): string {
  const n = Number(value)
  if (!value.trim() || !Number.isFinite(n)) return value
  const two = (x: number) => String(x).padStart(2, "0")
  if (shape === "percent") return `${Number((n * 100).toPrecision(12))}%`
  if (shape === "long") { const s = Math.round(Math.abs(n) * 86400); return `${n < 0 ? "-" : ""}${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` }
  if (shape && n >= 0 && n < 2958466) {
    // Excel counts a 29 February 1900 that never was.
    const at = new Date(Date.UTC(1899, 11, 30) + Math.round((n + (from1904 ? 1462 : n < 60 ? 1 : 0)) * 86400) * 1000).toISOString(), day = at.slice(0, 10), time = at.slice(11, 19).replace(/:00$/, "")
    return shape === "time" ? time : shape === "date" && time === "00:00" ? day : `${day} ${time}`
  }
  return String(Number(n.toPrecision(15)))
}
const lettersOf = (n: number): string => (n > 26 ? lettersOf(Math.floor((n - 1) / 26)) : "") + String.fromCharCode(65 + (n - 1) % 26)
/** Empty cells that are written out. After more of them, each says which column it is in. */
const mostEmpty = 10
/** A sheet can't have more. */
const mostColumns = 16_384

function readExcel(parts: Parts, main: string): Read {
  const uses = parts.from(main), named = (kind: string) => parts.get(uses.values().find((u) => u.kind === kind && !u.outside)?.to ?? "") ?? "", out = writer()
  const strings: string[] = [], codes = new Map<number, string>(), shapes: Shape[] = [], sheets: { name: string; hidden: boolean; id: string }[] = []
  let from1904 = false, reads = false, inFormats = false, any = false
  walk(named("sharedStrings"), {
    open(name) { if (name === "si") strings.push(""); else if (name === "t") reads = true },
    text(x) { if (reads && strings.length) strings[strings.length - 1] += x },
    close(name) { if (name === "t") reads = false },
  }, set("rPh"))
  walk(named("styles"), {
    open(name, tag) {
      if (name === "numFmt") codes.set(Number(said(tag, "numFmtId")), said(tag, "formatCode") ?? "")
      else if (name === "cellXfs") inFormats = true
      else if (name === "xf" && inFormats) { const id = Number(said(tag, "numFmtId") ?? 0); shapes.push(shapeOf(id, codes.get(id))) }
    },
    close(name) { if (name === "cellXfs") inFormats = false },
  }, set("dxfs"))
  walk(parts.get(main)!, {
    open(name, tag) {
      if (name === "workbookPr") from1904 = /^(?:1|true)$/.test(said(tag, "date1904") ?? "")
      else if (name === "sheet") sheets.push({ name: said(tag, "name") ?? "", hidden: (said(tag, "state") ?? "visible") !== "visible", id: /\s\w+:id\s*=\s*["']([^"']*)/.exec(tag)?.[1] ?? "" })
    }, close() {},
  })
  for (const s of sheets) {
    const u = uses.get(s.id), rows: string[] = []
    let row = 0, column = 0, cells: string[] = [], last = 0, widest = 0, kind = "", shape: Shape, value = "", formula = "", into: "value" | "formula" | undefined, size = 0
    walk((u && !u.outside && parts.get(u.to)) || "", {
      open(name, tag) {
        if (name === "row") { row = Number(said(tag, "r")) || row + 1; column = last = 0; cells = [] }
        else if (name === "c") {
          let n = 0
          for (const l of /^[A-Z]{1,3}/.exec(said(tag, "r") ?? "")?.[0] ?? "") n = n * 26 + l.charCodeAt(0) - 64
          column = Math.min(n || column + 1, mostColumns)
          kind = said(tag, "t") ?? "n"; shape = shapes[Number(said(tag, "s") ?? 0)]; value = formula = ""
        } else if (name === "v" || name === "t") into = "value"
        else if (name === "f") into = "formula"
      },
      text(x) { if (into === "value") value += x; else if (into === "formula") formula += x },
      close(name) {
        if (name === "v" || name === "t" || name === "f") into = undefined
        else if (name === "c") {
          const text = inCell(!value.trim() ? "" : kind === "s" ? strings[Number(value)] ?? "" : kind === "b" ? (value === "1" ? "TRUE" : "FALSE") : kind === "n" ? shown(value, shape, from1904) : value) || (formula && inCell(`=${formula}`)) // one that no program has worked out yet
          if (!text) return
          const empty = column - last - 1
          if (empty > mostEmpty || cells.length < last) cells.push(`${lettersOf(column)}: ${text}`)
          else { for (let i = 0; i < empty; i++) cells.push(""); cells.push(text); if (cells.length === column) widest = Math.max(widest, column) }
          last = column
        } else if (name === "row" && cells.length) {
          const line = rowOf([String(row), ...cells])
          if ((size += line.length) > mostText) throw new Problem("It couldn't be read: there is too much text in it.")
          rows.push(line)
        }
      },
    }, set("rPh"))
    any ||= rows.length > 0
    out.put(`${s === sheets[0] ? "" : "\n\n"}## Sheet: ${s.name.replace(/\s+/g, " ")}${s.hidden ? " (hidden)" : ""}\n\n`)
    if (!rows.length) { out.put("Nothing is in its cells."); continue }
    const heads = ["Row", ...Array.from({ length: widest }, (_, i) => lettersOf(i + 1))]
    out.put(`${rowOf(heads)}\n|${" --- |".repeat(heads.length)}`)
    for (const r of rows) out.put(`\n${r}`)
  }
  return { type: excel, texts: any ? out.done() : [] }
}

/** Without a `type` if it is another kind of file. */
export function read(bytes: Uint8Array<ArrayBuffer>): Read {
  try {
    const parts = partsOf(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)), main = parts.from("").values().find((u) => u.kind === "officeDocument" && !u.outside)?.to, xml = main === undefined || !main.toLowerCase().endsWith(".xml") ? undefined : parts.get(main)
    const top = /<(?:\w+:)?(document|workbook)[\s>]/.exec(xml?.slice(0, 20_000) ?? "")?.[1]
    return top === "document" ? readWord(parts, main!) : top === "workbook" ? readExcel(parts, main!) : { texts: [] }
  } catch (e) {
    if (e instanceof Problem) return { texts: [], problem: e.message }
    if (e instanceof BadZip) return { texts: [], problem: "This file is damaged, or is packed in a way that Fenir can't read." }
    throw e
  }
}
