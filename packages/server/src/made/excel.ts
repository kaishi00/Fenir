// Makes an Excel file (.xlsx) out of rows of cells. Numbers, dates and formulas
// are real ones, so that they can be sorted and worked with.
import type { MadeSheet } from "@fenir/protocol"
import { zipped } from "../zip.ts"
import { rowsIn } from "./csv.ts"
import { formula, lettersOf, mostColumns, mostRows, worksOut, type Formula, type Node, type Value } from "./formula.ts"
import { cells as cellsOf, rule } from "./markdown.ts"
import { attribute, CantMake, contents, head, package_, properties, related, words, type Made } from "./office.ts"

/** What a number is shown as. `money`: with this sign, in front or behind. */
type Shown = "date" | "time" | "moment" | `percent ${number}` | `money ${string}`
type Cell = { value: Value; shown?: Shown } | { formula: Formula; written: string }
type Sheet = { name: string; own: boolean; rows: (Cell | undefined)[][]; columns: number }

const day = 86_400_000, zero = Date.UTC(1899, 11, 30)
function read(text: string): { value: Value; shown?: Shown } {
  const t = text.trim(), plain = /^[-+]?(?:0|[1-9]\d*)(?:\.\d+)?$/
  if (plain.test(t) && t.replace(/\D/g, "").length <= 15) return { value: Number(t) }
  const percent = /^(.+?)\s?%$/.exec(t)
  if (percent && plain.test(percent[1]!)) return { value: Number((Number(percent[1]) / 100).toPrecision(15)), shown: `percent ${percent[1]!.split(".")[1]?.length ?? 0}` }
  const money = /^([-+]?)(\p{Sc})\s?([\d.,]+)$/u.exec(t) ?? /^([-+]?)()([\d.,]+)(\s?\p{Sc})$/u.exec(t)
  if (money) { const n = money[3]!.replace(/,(?=\d{3}(?:[,.]|$))/g, ""); if (plain.test(n) && !/,\d{3}$/.test(money[3]!.replace(/^\d{1,3}(,\d{3})+$/, ""))) return { value: Number(money[1] + n), shown: `money ${money[2] || money[4]}` } }
  const date = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d))?)?$/.exec(t)
  if (date) {
    const [y, m, d, h = 0, min = 0, s = 0] = date.slice(1).map((x) => (x === undefined ? undefined : Number(x))) as [number, number, number, number?, number?, number?], at = Date.UTC(y, m - 1, d, h, min, s)
    // Excel takes 1900 to have had a 29 February, so days before March of that year would be off by one.
    if (new Date(at).toISOString().startsWith(`${date[1]}-${date[2]}-${date[3]}T${date[4] ?? "00"}:${date[5] ?? "00"}`) && y >= 1901) return { value: (at - zero) / day, shown: date[4] ? "moment" : "date" }
  }
  const time = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(t)
  if (time) return { value: (Number(time[1]) * 60 + Number(time[2])) / 1440, shown: "time" }
  return /^(?:true|false)$/i.test(t) ? { value: t.toLowerCase() === "true" } : { value: text }
}

/** A line such as "## Costs" begins a sheet. Rows can also be a table in Markdown, since models write those too. */
function sheetsIn(text: string): { name: string | undefined; rows: string[][] }[] {
  const lines = text.split("\n")
  const sheets: { name: string | undefined; lines: string[] }[] = [{ name: undefined, lines: [] }]
  let quoted = false
  for (const l of lines) {
    const name = quoted ? undefined : /^#{1,3}\s+([^,;\t|]+?)[,;\s]*$/.exec(l)?.[1]
    if (name) { sheets.push({ name, lines: [] }); continue }
    if ((l.split('"').length - 1) % 2) quoted = !quoted
    sheets.at(-1)!.lines.push(l)
  }
  return sheets.map((s) => {
    const first = s.lines.findIndex((l) => l.trim()), last = s.lines.findLastIndex((l) => l.trim()), its = first < 0 ? [] : s.lines.slice(first, last + 1), table = its.some((l) => l.includes("|") && rule.test(l) && l.includes("-"))
    return { name: s.name, rows: !its.length ? [] : table ? its.filter((l) => l.includes("|") && !rule.test(l)).map(cellsOf) : rowsIn(its.join("\n")) }
  }).filter((s) => s.rows.length || s.name)
}
/** Excel wants short names, each its own, without some signs. */
function named(names: (string | undefined)[]): string[] {
  const used = new Set<string>(["history"])
  return names.map((n, i) => {
    const base = (n ?? `Sheet${i + 1}`).replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31).toWellFormed().replace(/^['\s]+|['\s]+$/g, "") || `Sheet${i + 1}`
    let name = base
    for (let k = 2; used.has(name.toLowerCase()); k++) name = `${base.slice(0, 27)} ${k}`
    used.add(name.toLowerCase())
    return name
  })
}

const dates = new Set(["DATE", "DATEVALUE", "EDATE", "EOMONTH", "TODAY", "WORKDAY"]), alike = new Set(["ABS", "AVERAGE", "AVERAGEIFS", "IFERROR", "IFNA", "LARGE", "MAX", "MAXIFS", "MEDIAN", "MIN", "MINIFS", "PRODUCT", "ROUND", "ROUNDDOWN", "ROUNDUP", "SMALL", "SUM", "SUMIFS"])
/** How the result of a formula is shown: like what it is made of, where that makes sense. */
function shownBy(n: Node, of: (sheet: number, row: number, column: number) => Shown | undefined): Shown | undefined {
  const by = (i: number) => { const x = n.is === "does" || n.is === "sign" ? n.with[i] : undefined; return x && shownBy(x, of) }
  if (n.is === "cells") { for (let r = n.from[0]; r <= Math.min(n.to[0], n.from[0] + 5); r++) { const s = of(n.sheet, r, n.from[1]); if (s) return s } return undefined }
  if (n.is === "does") return dates.has(n.name) ? "date" : n.name === "NOW" ? "moment" : alike.has(n.name) ? by(0) : n.name === "IF" ? by(1) ?? by(2) : n.name === "SUMIF" || n.name === "AVERAGEIF" ? by(n.with.length > 2 ? 2 : 0) : undefined
  if (n.is !== "sign") return undefined
  const a = by(0), b = by(1), money = (s: Shown | undefined) => s?.startsWith("money")
  if (n.with.length === 1) return n.sign === "%" ? "percent 0" : a
  if (n.sign === "+") return a?.startsWith("percent") && b !== a ? undefined : a ?? b
  if (n.sign === "-") return a === b && !money(a) && !a?.startsWith("percent") ? undefined : a ?? (money(b) ? b : undefined)
  if (n.sign === "*") return money(a) && money(b) ? undefined : money(a) ? a : money(b) ? b : undefined
  return n.sign === "/" && money(a) && !money(b) ? a : undefined
}
const quoted = (text: string) => `"${text.replaceAll('"', "")}"`
const format = (s: Shown): string => {
  const [kind, more = ""] = [s.split(" ", 1)[0], s.slice(s.indexOf(" ") + 1)]
  return kind === "date" ? "yyyy-mm-dd" : kind === "time" ? "h:mm" : kind === "moment" ? "yyyy-mm-dd hh:mm" : kind === "percent" ? `0${Number(more) ? `.${"0".repeat(Math.min(Number(more), 10))}` : ""}%` : /^\p{Sc}/u.test(more) ? `${quoted(more)}#,##0.00` : `#,##0.00${quoted(more)}`
}
const escaped = (text: string) => words(text.replace(/_x[0-9a-f]{4}_/gi, "_x005F$&"))
/** Letters of East Asia take two places. */
const wide = (text: string) => Math.max(...text.split("\n").map((l) => l.length + (l.match(/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60]/g)?.length ?? 0)))

/** The sheets of what a bot wrote, with what their formulas come to, as far as that is known here. `most`: how many cells may be looked at for that. */
function open(text: string, most?: number) {
  const written = sheetsIn(text), refused: string[] = [], loose: string[] = []
  if (!written.length) written.push({ name: undefined, rows: [] })
  const names = named(written.map((s) => s.name)), place = (sheet: number, row: number, column: number) => `${names.length > 1 ? `${names[sheet]}!` : ""}${lettersOf(column)}${row + 1}`
  if (written.some((s) => s.rows.length > mostRows || s.rows.some((r) => r.length > mostColumns))) throw new CantMake(`An Excel sheet holds at most ${mostRows} rows and ${mostColumns} columns.`)
  const sheets = written.map((s, at): Sheet => ({
    name: names[at]!, own: s.name !== undefined, columns: s.rows.reduce((n, r) => Math.max(n, r.length), 0),
    rows: s.rows.map((r, row) => r.map((c, column): Cell | undefined => {
      if (!c.trim()) return undefined
      if (/^\s*=./s.test(c)) {
        const f = formula(c.trim(), names, at)
        if (typeof f !== "string") return { formula: f, written: c.trim() }
        refused.push(`${place(at, row, column)} (${f})`)
        return { value: c }
      }
      if (/^[-+]?\d{1,3}(?:[.,]\d{3})*,\d+$|^[-+]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(c.trim())) loose.push(place(at, row, column))
      return read(c)
    })),
  }))
  const at = (sheet: number, row: number, column: number) => sheets[sheet]?.rows[row]?.[column], result = worksOut(at, (s) => ({ rows: sheets[s]!.rows.length, columns: sheets[s]!.columns }), most)
  const shown = new Map<Cell, Shown | undefined>()
  function shownAt(sheet: number, row: number, column: number): Shown | undefined {
    const c = at(sheet, row, column)
    if (!c || "value" in c) return c?.shown
    if (!shown.has(c)) { shown.set(c, undefined); if (shown.size % 500) shown.set(c, shownBy(c.formula.tree, shownAt)) } // now and then none, so that a long chain ends
    return shown.get(c)
  }
  const headed = (s: Sheet): boolean => { const first = s.rows[0] ?? []; return s.rows.length > 1 && first.length > 0 && first.every((c) => c && "value" in c && typeof c.value === "string") }
  return { sheets, result, shownAt, headed, place, refused, loose }
}

const mostToShow = 1000
const digits = (n: number, least = 0, most = 10) => n.toLocaleString("en-US", { minimumFractionDigits: least, maximumFractionDigits: most })
function written(v: Value, as: Shown | undefined): string {
  if (typeof v === "object") return v.error
  if (typeof v !== "number") return typeof v === "boolean" ? String(v).toUpperCase() : v
  const [kind, more = ""] = [as?.split(" ", 1)[0], as?.slice(as.indexOf(" ") + 1)], at = () => new Date(Math.round((zero + v * day) / 60_000) * 60_000).toISOString()
  try {
    return kind === "date" ? at().slice(0, 10) : kind === "time" ? at().slice(11, 16) : kind === "moment" ? at().slice(0, 16).replace("T", " ") : kind === "percent" ? `${digits(v * 100, Number(more), Number(more))}%`
      : kind === "money" ? (/^\p{Sc}/u.test(more) ? `${v < 0 ? "-" : ""}${more}${digits(Math.abs(v), 2, 2)}` : `${digits(v, 2, 2)}${more}`) : String(Number(v.toPrecision(12)))
  } catch { return String(v) } // no date is that far
}
/** How a table looks, for the app to show it before anyone downloads it. `formulas`: it is for Excel. Otherwise the cells are shown as they are. */
export function showsTable(text: string, formulas: boolean): MadeSheet[] {
  if (!formulas) {
    const rows = rowsIn(text.replace(/\n+$/, ""))
    return [{ name: null, head: rows.length > 1, more: Math.max(0, rows.length - mostToShow), rows: rows.slice(0, mostToShow).map((r) => r.map((c) => ({ text: c, ...(/^[-+]?[\d.,]*\d%?$/.test(c.trim()) ? { right: true } : {}) }))) }]
  }
  const { sheets, result, shownAt, headed } = open(text, 300_000)
  return sheets.map((s, n) => ({ name: sheets.length > 1 || s.own ? s.name : null, head: headed(s), more: Math.max(0, s.rows.length - mostToShow), rows: s.rows.slice(0, mostToShow).map((r, row) => r.map((c, column) => {
    if (!c) return { text: "" }
    const v = "value" in c ? c.value : result(n, row, column)
    return v === undefined ? { text: "written" in c ? c.written : "" } : { text: written(v, shownAt(n, row, column)), ...(typeof v === "number" ? { right: true } : {}) }
  })) }))
}

export function excel(text: string, title: string): Made {
  const { sheets, result, shownAt, headed: isHeaded, place, refused, loose } = open(text), failed: string[] = [], notes: string[] = []
  const strings = new Map<string, number>(), looks = new Map<string, number>([["", 0]]), formats = new Map<string, number>()
  const lookOf = (s: Shown | undefined, more: "" | "head" | "wrap") => { const f = s ? formats.getOrInsertComputed(format(s), () => formats.size + 164) : 0; return looks.getOrInsertComputed(s || more ? `${f} ${more}` : "", () => looks.size) }
  const pages = sheets.map((s, n) => {
    const first = s.rows[0] ?? [], headed = isHeaded(s), widths = Array<number>(s.columns).fill(4)
    const rows = s.rows.map((r, row) => {
      const inside = r.map((c, column) => {
        if (!c) return ""
        const v = "value" in c ? c.value : result(n, row, column), as = shownAt(n, row, column), size = typeof v === "string" ? wide(v) : as?.startsWith("money") ? 13 : as === "moment" ? 16 : as ? 10 : v === undefined ? 12 : Math.min(12, String(v).length)
        widths[column] = Math.max(widths[column]!, Math.min(size + (headed && !row ? 1 : 0), 60))
        const ref = `r="${lettersOf(column)}${row + 1}"`, look = lookOf(as, headed && !row ? "head" : typeof v === "string" && (size > 60 || v.includes("\n")) ? "wrap" : ""), style = look ? ` s="${look}"` : ""
        if (typeof v === "object") failed.push(`${place(n, row, column)} (${v.error})`)
        const type = typeof v === "string" ? ("formula" in c ? "str" : "s") : typeof v === "boolean" ? "b" : typeof v === "object" ? "e" : "", kind = type && ` t="${type}"`
        const value = v === undefined ? "" : `<v>${type === "s" ? strings.getOrInsertComputed(v as string, () => strings.size) : typeof v === "string" ? escaped(v) : typeof v === "object" ? v.error : Number(v)}</v>`
        return `<c ${ref}${style}${kind}>${"formula" in c ? `<f>${words(c.formula.text)}</f>` : ""}${value}</c>`
      }).join("")
      return inside && `<row r="${row + 1}">${inside}</row>`
    }).join("")
    const right = /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(first.map((c) => (c && "value" in c ? c.value : "")).join("")) ? ' rightToLeft="1"' : ""
    return `${head}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView${right}${n ? "" : ' tabSelected="1"'} workbookViewId="0">${headed ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>' : ""}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w + 2}" customWidth="1"/>`).join("")}</cols>` : ""}<sheetData>${rows}</sheetData></worksheet>`
  })

  const some = (all: string[]) => all.slice(0, 8).join(", ") + (all.length > 8 ? ` and ${all.length - 8} more` : "")
  if (refused.length) notes.push(`These formulas stand in it as text: ${some(refused)}.`)
  if (failed.length) notes.push(`These formulas come to an error: ${some(failed)}.`)
  if (loose.length) notes.push(`These numbers stayed text, because of their commas: ${some(loose)}. Write 1234.5 for a number.`)
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main", kind = "application/vnd.openxmlformats-officedocument.spreadsheetml"
  const styles = `${head}<styleSheet xmlns="${main}">${formats.size ? `<numFmts count="${formats.size}">${[...formats].map(([f, id]) => `<numFmt numFmtId="${id}" formatCode="${attribute(f)}"/>`).join("")}</numFmts>` : ""}<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF0F0F5"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${looks.size}">${[...looks.keys()].map((k) => {
    const [f = "0", more] = k.split(" ")
    return `<xf numFmtId="${f || 0}" fontId="${more === "head" ? 1 : 0}" fillId="${more === "head" ? 2 : 0}" borderId="0" xfId="0"${f && f !== "0" ? ' applyNumberFormat="1"' : ""}${more === "head" ? ' applyFont="1" applyFill="1"' : ""}${more === "wrap" ? ' applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' : "/>"}`
  }).join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
  const files = sheets.map((_, i) => `sheet${i + 1}.xml`)
  return { notes, data: zipped([
    contents({ "/xl/workbook.xml": `${kind}.sheet.main+xml`, "/xl/styles.xml": `${kind}.styles+xml`, "/xl/sharedStrings.xml": `${kind}.sharedStrings+xml`, ...Object.fromEntries(files.map((f) => [`/xl/worksheets/${f}`, `${kind}.worksheet+xml`])) }),
    package_("xl/workbook.xml"), properties(title),
    // Asks the program to work out every formula again when it opens the file.
    { path: "xl/workbook.xml", data: Buffer.from(`${head}<workbook xmlns="${main}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${attribute(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`) },
    related("xl/_rels/workbook.xml.rels", [...files.map((f, i): [string, string, string] => [`rId${i + 1}`, "worksheet", `worksheets/${f}`]), [`rId${files.length + 1}`, "styles", "styles.xml"], [`rId${files.length + 2}`, "sharedStrings", "sharedStrings.xml"]]),
    ...pages.map((p, i) => ({ path: `xl/worksheets/${files[i]}`, data: Buffer.from(p) })),
    { path: "xl/styles.xml", data: Buffer.from(styles) },
    { path: "xl/sharedStrings.xml", data: Buffer.from(`${head}<sst xmlns="${main}" uniqueCount="${strings.size}">${[...strings.keys()].map((t) => `<si><t xml:space="preserve">${escaped(t)}</t></si>`).join("")}</sst>`) },
  ]) }
}
