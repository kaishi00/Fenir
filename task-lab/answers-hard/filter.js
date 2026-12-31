import { isDay, readAmount } from "./money.js"
const fields = new Set(["amount", "payee", "category", "kind", "date"])
class Bad { constructor(at) { this.at = at } }
export function compile(text) {
  try { return { ok: true, value: parse(String(text)) } } catch (e) { if (e instanceof Bad) return { ok: false, error: { code: "syntax", at: e.at } }; throw e }
}
function parse(s) {
  const t = []; let i = 0
  while (i < s.length) {
    if (/\s/.test(s[i])) { i++; continue }
    const at = i, op = /^(!=|<=|>=|=|<|>|~)/.exec(s.slice(i))
    if (op) { t.push({ k: "op", v: op[0], at }); i += op[0].length }
    else if (s[i] === "(" || s[i] === ")") t.push({ k: s[i++], at })
    else if (s[i] === '"') { let v = ""; for (i++; ; i++) { if (i >= s.length) { t.push({ k: "open", at }); break } if (s[i] === '"') { i++; t.push({ k: "text", v, at }); break } if (s[i] === "\\" && (s[i + 1] === '"' || s[i + 1] === "\\")) i++; v += s[i] } }
    else { const w = /^[^\s()"=<>~!]+/.exec(s.slice(i)) ?? [s[i]]; t.push({ k: /^[^\s()"=<>~!]/.test(w[0]) ? "word" : "odd", v: w[0], at }); i += w[0].length }
  }
  let p = 0
  const end = { k: "end", at: s.length }, now = () => t[p] ?? end, is = (w) => now().k === "word" && now().v.toLowerCase() === w
  function or() { let a = and(); while (is("or")) { p++; const x = a, b = and(); a = (y) => x(y) || b(y) } return a }
  function and() { let a = not(); for (;;) { if (is("and")) p++; else if (!(now().k === "(" || is("not") || (now().k === "word" && fields.has(now().v.toLowerCase())))) return a; const x = a, b = not(); a = (y) => x(y) && b(y) } }
  function not() { if (is("not")) { p++; const a = not(); return (y) => !a(y) } if (now().k === "(") { p++; const a = or(); if (now().k !== ")") throw new Bad(now().at); p++; return a } return one() }
  function one() {
    const f = now(), name = f.k === "word" ? f.v.toLowerCase() : ""
    if (!fields.has(name)) throw new Bad(f.at)
    p++
    const o = now(), num = name === "amount" || name === "date"
    if (o.k !== "op" || (num ? o.v === "~" : !["=", "!=", "~"].includes(o.v))) throw new Bad(o.at)
    p++
    const v = now()
    if (v.k !== "word" && !(v.k === "text" && !num)) throw new Bad(v.at)
    p++
    const cmp = (lo, hi) => ({ "=": (x) => x >= lo && x <= hi, "!=": (x) => x < lo || x > hi, "<": (x) => x < lo, "<=": (x) => x <= hi, ">": (x) => x > hi, ">=": (x) => x >= lo })[o.v]
    if (name === "amount") { const c = readAmount(/,/.test(v.v) ? v.v : `${v.v},00`); if (c === undefined) throw new Bad(v.at); const f = cmp(c, c); return (y) => f(y.cents) }
    if (name === "date") {
      const d = v.v, lo = /^\d{4}$/.test(d) ? `${d}-01-01` : /^\d{4}-\d{2}$/.test(d) ? `${d}-01` : d, hi = /^\d{4}$/.test(d) ? `${d}-12-31` : /^\d{4}-\d{2}$/.test(d) ? `${d}-31` : d
      if (!isDay(lo)) throw new Bad(v.at)
      const f = cmp(lo, hi); return (y) => f(y.date)
    }
    const w = v.v.toLowerCase(), none = name === "category" && v.k === "word" && w === "none" && o.v !== "~"
    if (none) return (y) => (y.category == null) === (o.v === "=")
    return (y) => { const x = y[name] == null ? undefined : y[name].toLowerCase(); return o.v === "=" ? x === w : o.v === "!=" ? x !== w : x !== undefined && x.includes(w) }
  }
  if (!t.length) return () => true
  const f = or()
  if (p < t.length) throw new Bad(now().at)
  return f
}
