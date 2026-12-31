// Formulas in a sheet that a bot made: which ones may stand in it, and what the
// simple ones come to. A program works them all out when the sheet is opened, but
// a phone that only shows it doesn't, so what is known here is saved beside them.
//
// Nothing that reaches out of the file gets in: only functions of this list, and
// only cells of its own sheets.

export type Value = number | string | boolean | { error: string }
export type Node =
  | { is: "value"; value: Value } | { is: "cells"; sheet: number; from: [number, number]; to: [number, number]; one: boolean }
  | { is: "does"; name: string; with: Node[] } | { is: "sign"; sign: string; with: Node[] }
/** `text`: as it is written into the file. */
export type Formula = { text: string; tree: Node }

/** How many things each takes, at least and at most. Excel calls a file broken in which one has fewer or more. */
const known = new Map(`ABS/1 AND/1- AVERAGE/1- AVERAGEIF/2-3 AVERAGEIFS/3- CEILING/2 CHOOSE/2- COLUMN/0-1 COLUMNS/1 CONCATENATE/1- COUNT/1- COUNTA/1- COUNTBLANK/1 COUNTIF/2 COUNTIFS/2- DATE/3 DATEDIF/3 DATEVALUE/1 DAY/1 EDATE/2 EOMONTH/2 EXACT/2 EXP/1 FALSE/0 FIND/2-3 FLOOR/2 FV/3-5
  HLOOKUP/3-4 HOUR/1 IF/2-3 IFERROR/2 INDEX/2-4 INT/1 IPMT/4-6 IRR/1-2 ISBLANK/1 ISERROR/1 ISNUMBER/1 ISTEXT/1 LARGE/2 LEFT/1-2 LEN/1 LN/1 LOG/1-2 LOG10/1 LOOKUP/2-3 LOWER/1 MATCH/2-3 MAX/1- MEDIAN/1- MID/3 MIN/1- MINUTE/1 MOD/2 MONTH/1 NETWORKDAYS/2-3 NOT/1 NOW/0 NPER/3-5 NPV/2- OR/1- PI/0 PMT/3-5 POWER/2 PPMT/4-6 PRODUCT/1- PROPER/1 PV/3-5
  QUARTILE/2 RANK/2-3 RATE/3-6 REPLACE/4 REPT/2 RIGHT/1-2 ROUND/2 ROUNDDOWN/2 ROUNDUP/2 ROW/0-1 ROWS/1 SEARCH/2-3 SECOND/1 SIGN/1 SMALL/2 SQRT/1 STDEV/1- SUBSTITUTE/3-4 SUBTOTAL/2- SUM/1- SUMIF/2-3 SUMIFS/3- SUMPRODUCT/1- TEXT/2 TIME/3 TODAY/0 TRANSPOSE/1 TRIM/1 TRUE/0 TRUNC/1-2 UPPER/1 VALUE/1 VAR/1- VLOOKUP/3-4 WEEKDAY/1-2 WEEKNUM/1-2 WORKDAY/2-3 YEAR/1 YEARFRAC/2-3
  CONCAT/1- DAYS/2 IFNA/2 IFS/2- ISOWEEKNUM/1 MAXIFS/3- MINIFS/3- SWITCH/3- TEXTJOIN/3- XOR/1- XLOOKUP/3-6 XMATCH/2-4`.split(/\s+/).map((x): [string, [number, number]] => { const [name, takes] = x.split("/") as [string, string], [least, most = least] = takes.split("-") as [string, string?]; return [name, [Number(least), Number(most || 255)]] }))
/** Newer ones, which Excel only knows by another name in a file. */
const newer = new Set("CONCAT DAYS IFNA IFS ISOWEEKNUM MAXIFS MINIFS SWITCH TEXTJOIN XOR XLOOKUP XMATCH".split(" "))

const token = /\s+|"((?:[^"]|"")*)"|(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\.\d+)|((?:'(?:[^']|'')+'|[\p{L}_][\p{L}\p{N}_.]*)!)?(\$?[A-Za-z]{1,3}\$?\d{1,7}(?::\$?[A-Za-z]{1,3}\$?\d{1,7})?|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3})(?![\p{L}\p{N}_(.!])|([A-Za-z][A-Za-z0-9.]*)(?=\s*\()|(TRUE|FALSE)\b|(<>|<=|>=|[-+*/^&=<>%(),;])/iuy
export const mostRows = 1_048_576, mostColumns = 16_384
const columnOf = (letters: string): number => [...letters.toUpperCase()].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1
export const lettersOf = (column: number): string => (column >= 26 ? lettersOf(Math.floor(column / 26) - 1) : "") + String.fromCharCode(65 + column % 26)
/** How tightly each holds, the loosest first. */
const holds = [["=", "<>", "<", ">", "<=", ">="], ["&"], ["+", "-"], ["*", "/"], ["^"]]
/** Formulas in one another. */
const deepest = 60
class Wrong extends Error {}
const wrong = (why: string): never => { throw new Wrong(why) }

/** `sheets`: what they are called. Gives why it can't stand there, if so. */
export function formula(written: string, sheets: string[], own: number): Formula | string {
  type Part = { kind: "value"; value: Value } | { kind: "cells"; node: Node & { is: "cells" } } | { kind: "name" | "sign"; text: string }
  const parts: Part[] = []
  let text = ""
  try {
    token.lastIndex = 1
    while (token.lastIndex < written.length) {
      const m = token.exec(written)
      if (!m) return "it isn't a formula that Fenir knows"
      const [all, string, number, sheet, cells, name, truth, sign] = m
      if (string !== undefined) { parts.push({ kind: "value", value: string.replaceAll('""', '"') }); text += all }
      else if (number !== undefined) { parts.push({ kind: "value", value: Number(number) }); text += all }
      else if (cells !== undefined) {
        const called = sheet?.slice(0, -1).replace(/^'|'$/g, "").replaceAll("''", "'").toLowerCase(), at = called === undefined ? own : sheets.findIndex((s) => s.toLowerCase() === called)
        if (at < 0) return "there is no sheet with that name here"
        const [a, b = a] = cells.replaceAll("$", "").split(":") as [string, string?], place = (x: string, end: number): [number, number] => { const [, l, n] = /^([A-Za-z]+)(\d*)$/.exec(x)!; return [n ? Number(n) - 1 : end, columnOf(l!)] }
        const from = place(a, 0), to = place(b!, mostRows - 1)
        if ([from, to].some(([r, c]) => r < 0 || r >= mostRows || c >= mostColumns)) return "it names a cell that no sheet has"
        const low: [number, number] = [Math.min(from[0], to[0]), Math.min(from[1], to[1])], high: [number, number] = [Math.max(from[0], to[0]), Math.max(from[1], to[1])]
        parts.push({ kind: "cells", node: { is: "cells", sheet: at, from: low, to: high, one: !cells.includes(":") } })
        text += (sheet === undefined ? "" : `'${sheets[at]!.replaceAll("'", "''")}'!`) + cells.toUpperCase()
      } else if (name !== undefined) {
        const up = name.toUpperCase()
        if (!known.has(up)) return `Fenir doesn't write ${up.slice(0, 30)} into a file`
        parts.push({ kind: "name", text: up })
        text += newer.has(up) ? `_xlfn.${up}` : up
      } else if (truth !== undefined) { parts.push({ kind: "value", value: truth.toUpperCase() === "TRUE" }); text += truth.toUpperCase() }
      else if (sign !== undefined) { const as = sign === ";" ? "," : sign; parts.push({ kind: "sign", text: as }); text += as } // where a comma is for decimals, people write them so
    }
    let at = 0
    const next = (...signs: string[]) => { const p = parts[at]; return p?.kind === "sign" && signs.includes(p.text) ? (at++, p.text) : undefined }
    function pair(level: number, deep: number): Node {
      if (deep > deepest) wrong("it is too deep")
      if (level === holds.length) return signed(deep + 1)
      let left = pair(level + 1, deep)
      for (let s; (s = next(...holds[level]!));) left = { is: "sign", sign: s, with: [left, pair(level + 1, deep)] }
      return left
    }
    function signed(deep: number): Node {
      if (deep > deepest) wrong("it is too deep")
      const s = next("-", "+")
      if (s) return { is: "sign", sign: s, with: [signed(deep + 1)] }
      let n = single(deep)
      while (next("%")) n = { is: "sign", sign: "%", with: [n] }
      return n
    }
    function single(deep: number): Node {
      const p = parts[at++]
      if (p?.kind === "value") return { is: "value", value: p.value }
      if (p?.kind === "cells") return p.node
      if (p?.kind === "name") {
        const inside: Node[] = []
        if (!next("(")) wrong("a bracket is missing")
        if (!next(")")) {
          do inside.push(parts[at]?.kind === "sign" && [",", ")"].includes((parts[at] as { text: string }).text) ? { is: "value", value: "" } : pair(0, deep + 1)); while (next(","))
          if (!next(")")) wrong("a bracket is missing")
        }
        const [least, most] = known.get(p.text)!
        if (inside.length < least || inside.length > most) wrong(`${p.text} takes ${least === most ? least : most === 255 ? `at least ${least}` : `${least} to ${most}`} in its brackets`)
        return { is: "does", name: p.text, with: inside }
      }
      if (p?.kind === "sign" && p.text === "(") { const n = pair(0, deep + 1); if (!next(")")) wrong("a bracket is missing"); return n }
      return wrong("it isn't a formula that Fenir knows")
    }
    const tree = pair(0, 0)
    return at < parts.length ? "it isn't a formula that Fenir knows" : { text, tree }
  } catch (e) { if (e instanceof Wrong) return e.message; throw e }
}

const isError = (v: Value | undefined): v is { error: string } => typeof v === "object" && "error" in v
/** What isn't known here: a function that only a program works out, or a cell with one. */
class Unknown extends Error {}
const compare = (a: Value, b: Value): number => {
  const rank = (v: Value) => (typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2), x = typeof a === "string" ? a.toLowerCase() : a, y = typeof b === "string" ? b.toLowerCase() : b
  return rank(a) - rank(b) || (x < y ? -1 : x > y ? 1 : 0)
}
/** The most cells that are looked at for one sheet's formulas together, so that no sheet takes forever. */
const mostLooks = 5_000_000

/** `get`: what is in a cell, undefined if nothing. `size`: how far a sheet goes. Gives undefined for what isn't known here. */
export function worksOut(get: (sheet: number, row: number, column: number) => { value: Value } | { formula: Formula } | undefined, size: (sheet: number) => { rows: number; columns: number }, most = mostLooks) {
  const done = new Map<string, Value | undefined>(), open = new Set<string>()
  let looks = 0
  function cell(sheet: number, row: number, column: number): Value | undefined {
    if (++looks > most) throw new Unknown()
    const c = get(sheet, row, column)
    if (!c || "value" in c) return c?.value
    const key = `${sheet} ${row} ${column}`
    if (!done.has(key)) {
      if (open.has(key) || open.size > 200) throw new Unknown() // it needs itself, or a very long way
      open.add(key)
      try { const v = single(c.formula.tree); done.set(key, typeof v === "number" && !Number.isFinite(v) ? { error: "#NUM!" } : v ?? 0) } catch (e) { if (!(e instanceof Unknown)) throw e; done.set(key, undefined) } finally { open.delete(key) }
    }
    const v = done.get(key)
    if (v === undefined) throw new Unknown()
    return v
  }
  function* cells(n: Node & { is: "cells" }): Generator<Value | undefined> {
    const { rows, columns } = size(n.sheet)
    for (let r = n.from[0]; r <= Math.min(n.to[0], rows - 1); r++) for (let c = n.from[1]; c <= Math.min(n.to[1], columns - 1); c++) yield cell(n.sheet, r, c)
  }
  const error = (e: string): Value => ({ error: e })
  function number(v: Value | undefined): number | { error: string } {
    if (isError(v)) return v
    if (typeof v !== "string") return Number(v ?? 0)
    return v.trim() && Number.isFinite(Number(v)) ? Number(v) : { error: "#VALUE!" }
  }
  const text = (v: Value | undefined): string => (v === undefined ? "" : typeof v === "boolean" ? String(v).toUpperCase() : typeof v === "number" ? String(Number(v.toPrecision(15))) : String(v))
  /** Undefined for an empty cell. */
  function single(n: Node): Value | undefined {
    if (n.is === "value") return n.value
    if (n.is === "cells") { if (!n.one) throw new Unknown(); return cell(n.sheet, ...n.from) }
    if (n.is === "does") return does(n.name, n.with)
    const [a, b] = n.with.map(single)
    if (isError(a)) return a
    if (isError(b)) return b
    if (n.sign === "&") return text(a) + text(b)
    if (holds[0]!.includes(n.sign)) { const c = compare(a ?? (typeof b === "string" ? "" : 0), b ?? (typeof a === "string" ? "" : 0)); return { "=": c === 0, "<>": c !== 0, "<": c < 0, ">": c > 0, "<=": c <= 0, ">=": c >= 0 }[n.sign]! }
    const x = number(a), y = n.with.length > 1 ? number(b) : 0
    if (isError(x)) return x
    if (isError(y)) return y
    if (n.with.length === 1) return n.sign === "%" ? x / 100 : n.sign === "-" ? -x : a
    if (n.sign === "/" && y === 0) return error("#DIV/0!")
    return Number((n.sign === "+" ? x + y : n.sign === "-" ? x - y : n.sign === "*" ? x * y : n.sign === "/" ? x / y : x ** y).toPrecision(15))
  }
  /** The numbers in there. In cells, text is passed over as Excel does. */
  function numbers(all: Node[]): number[] | { error: string } {
    const found: number[] = []
    for (const n of all) {
      if (n.is === "cells") { for (const v of cells(n)) { if (isError(v)) return v; if (typeof v === "number") found.push(v) } continue }
      const v = number(single(n))
      if (isError(v)) return v
      found.push(v)
    }
    return found
  }
  const count = (all: Node[], f: (v: Value | undefined) => boolean) => all.reduce((sum, n) => { if (n.is !== "cells") return sum + Number(f(single(n))); for (const v of cells(n)) sum += Number(f(v)); return sum }, 0)
  /** Such as ">5" or "Food". */
  function fits(want: Value | undefined): (v: Value | undefined) => boolean {
    // Empty cells: "" also finds empty text, "=" and "<>" go only by whether there is anything.
    if (want === "") return (v) => v === undefined || v === ""
    if (want === "=" || want === "<>") return (v) => (v === undefined) === (want === "=")
    const [, sign = "=", rest] = typeof want === "string" ? /^(<>|<=|>=|=|<|>)?([^]*)$/.exec(want)! : [, "=", want], than = typeof rest === "string" && rest.trim() && Number.isFinite(Number(rest)) ? Number(rest) : rest ?? 0
    if (typeof than === "string" && /[*?~]/.test(than)) throw new Unknown()
    return (v) => { const same = v !== undefined && !isError(v) && typeof v === typeof than, c = same ? compare(v, than!) : NaN; return sign === "<>" ? c !== 0 : sign === "=" ? c === 0 : sign === "<" ? c < 0 : sign === ">" ? c > 0 : sign === "<=" ? c <= 0 : c >= 0 }
  }
  const rounds = (x: number, digits: number, how: (n: number) => number) => { const by = 10 ** digits; return Math.sign(x) * how(Number((Math.abs(x) * by).toPrecision(15))) / by }
  function does(name: string, all: Node[]): Value | undefined {
    const sum = (n: number[]) => Number(n.reduce((x, y) => x + y, 0).toPrecision(15)), of = (f: (n: number[]) => Value): Value => { const n = numbers(all); return isError(n as never) ? n as never : f(n as number[]) }
    switch (name) {
      case "SUM": return of(sum)
      case "PRODUCT": return of((n) => n.reduce((x, y) => x * y, n.length ? 1 : 0))
      case "AVERAGE": return of((n) => (n.length ? Number((sum(n) / n.length).toPrecision(15)) : error("#DIV/0!")))
      case "MIN": return of((n) => n.reduce((x, y) => Math.min(x, y), n[0] ?? 0))
      case "MAX": return of((n) => n.reduce((x, y) => Math.max(x, y), n[0] ?? 0))
      case "COUNT": return all.reduce((sum, n) => sum + (n.is === "cells" ? count([n], (v) => typeof v === "number") : Number(!isError(number(single(n))))), 0) // "2" counts here, but not in a cell
      case "COUNTA": return count(all, (v) => v !== undefined)
      case "IF": {
        const is = single(all[0]!)
        if (isError(is)) return is
        if (typeof is === "string") return error("#VALUE!")
        const then = is ? all[1] : all[2]
        return then ? single(then) ?? 0 : Boolean(is)
      }
      case "IFERROR": { const v = single(all[0]!); return isError(v) ? all[1] && single(all[1]) : v }
      case "AND": case "OR": {
        const found: boolean[] = []
        for (const n of all) for (const v of n.is === "cells" ? cells(n) : [number(single(n))]) { if (isError(v)) return v; if (typeof v === "number" || typeof v === "boolean") found.push(Boolean(v)) }
        return !found.length ? error("#VALUE!") : name === "AND" ? found.every(Boolean) : found.some(Boolean)
      }
      case "NOT": case "ABS": return of(([n = 0]) => (name === "NOT" ? !n : Math.abs(n)))
      case "ROUND": case "ROUNDUP": case "ROUNDDOWN": return of(([x = 0, digits = 0]) => rounds(x, digits, name === "ROUND" ? Math.round : name === "ROUNDUP" ? Math.ceil : Math.floor))
      case "COUNTIF": case "SUMIF": case "AVERAGEIF": {
        const [where, want, from = where] = all
        if (where?.is !== "cells" || from?.is !== "cells" || !want) throw new Unknown()
        const is = fits(single(want)), values = [...cells(where)].map(is), { rows, columns } = size(where.sheet)
        // The cells after the last one that has anything are empty too.
        if (name === "COUNTIF") return values.filter(Boolean).length + (is(undefined) ? (where.to[0] - where.from[0] + 1) * (where.to[1] - where.from[1] + 1) - values.length : 0)
        if (is(undefined) && (where.sheet !== from.sheet || where.to[1] >= columns || from.from[0] < where.from[0])) throw new Unknown() // what belongs to those could have something
        const wide = Math.min(where.to[1], columns - 1) - where.from[1] + 1, tall = Math.min(where.to[0], rows - 1) - where.from[0] + 1, found: number[] = []
        for (let i = 0; i < wide * tall; i++) if (values[i]) { const v = cell(from.sheet, from.from[0] + Math.floor(i / wide), from.from[1] + i % wide); if (isError(v)) return v; if (typeof v === "number") found.push(v) }
        return name === "SUMIF" ? sum(found) : found.length ? sum(found) / found.length : error("#DIV/0!")
      }
    }
    throw new Unknown()
  }
  /** What a cell comes to. */
  return (sheet: number, row: number, column: number): Value | undefined => { looks = Math.min(looks, most); try { return cell(sheet, row, column) } catch (e) { if (e instanceof Unknown) return undefined; throw e } }
}
