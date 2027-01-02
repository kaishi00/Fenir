// A page as a bot reads it: its parts, one on a line, with a short name for
// each that it can act on. Secrets go before anything is cut or searched.
import type { Secrets } from "./secrets.ts"

export type Part = string | { role: string; name?: string; text?: string; ref?: string; cursor?: string; children?: Part[]; checked?: unknown; disabled?: unknown; expanded?: unknown; selected?: unknown; pressed?: unknown; invalid?: unknown; level?: number; placeholder?: string }

/** About 2,000 tokens. */
const most = 7000
const longest = 1500
const states = ["checked", "disabled", "expanded", "selected", "pressed", "invalid"] as const
const fields = new Set(["textbox", "searchbox", "combobox", "spinbutton"])
/** They say nothing by themselves. What is in them is shown in their place. */
const wrappers = new Set(["generic", "group", "paragraph", "list", "listitem", "row", "rowgroup", "presentation", "none", "strong", "emphasis", "table", "cell", "banner", "main", "contentinfo", "complementary", "navigation", "region", "article", "figure", "code", "superscript", "subscript", "time"])
/** What can be acted on. The rest needs no reference, unless the page shows a hand over it. */
const usable = /^(link|button|textbox|searchbox|combobox|listbox|checkbox|radio|switch|slider|spinbutton|option|tab|treeitem|gridcell|menuitem\w*)$/
/** As long as a line of words and links gets before a new one begins. */
const wide = 240

/** `blind`: some of the page couldn't be asked for its secrets, so nothing that is in a field is shown. */
export function linesOf(parts: Part[], secrets: Pick<Secrets, "hide">, blind = false): string[] {
  const lines: string[] = []
  const add = (depth: number, line: string) => {
    const pad = " ".repeat(Math.min(depth, 12))
    for (let at = 0; at < line.length || at === 0; at += longest) lines.push(pad + line.slice(at, at + longest))
  }
  function walk(parts: Part[], depth: number, said = ""): void {
    // Words and the links between them stay on one line, as on the page.
    let line = ""
    const flush = () => { if (/[\p{L}\p{N}]/u.test(line)) add(depth, line); line = "" }
    const flow = (words: string) => { if (line && line.length + words.length > wide) flush(); line += `${line ? " " : ""}${words}` }
    for (const [i, p] of parts.entries()) {
      if (typeof p === "string") {
        const next = parts[i + 1]
        // A label is the name of the field after it, and a link's words are its name.
        if (p.trim() && !said.includes(p) && !(typeof next === "object" && next.name === p)) flow(secrets.hide(p))
        continue
      }
      const { role, name = "", text = "", children = [] } = p, hand = p.cursor === "pointer"
      if (!hand && !name && wrappers.has(role)) {
        flush()
        if (text) add(depth, secrets.hide(text))
        walk(children, depth, said)
        continue
      }
      const inside = text && text !== name ? `: ${blind && fields.has(role) ? "[hidden]" : secrets.hide(text)}` : ""
      const is = states.flatMap((s) => p[s] === undefined || p[s] === false ? [] : p[s] === true ? [`[${s}]`] : [`[${s}=${p[s]}]`])
      const hint = p.placeholder && p.placeholder !== name && !text ? ` (${secrets.hide(p.placeholder)})` : ""
      const words = [role === "heading" && p.level ? `heading${p.level}` : role === "generic" ? "part" : role, ...(name ? [JSON.stringify(secrets.hide(name))] : []), ...is, ...(p.ref && (hand || usable.test(role)) ? [`[${p.ref}]`] : [])].join(" ") + hint + inside
      if (role === "link" && !children.some((x) => typeof x === "object")) { flow(words); continue }
      flush()
      add(depth, words)
      walk(children, depth + 1, name)
    }
    flush()
  }
  walk(parts, 0)
  return lines
}

/** From one line on, as much as a result has room for. */
export function piece(lines: string[], from = 1): string {
  const start = Math.max(1, Math.min(from, lines.length))
  let end = start - 1, size = 0
  while (end < lines.length && (size += lines[end]!.length + 1) <= most) end++
  if (!lines.length) return "(The page is empty.)"
  return [
    ...(start > 1 ? [`(From line ${start} of ${lines.length}.)`] : []), ...lines.slice(start - 1, end),
    ...(end < lines.length ? [`(${lines.length - end} more lines. Read on from line ${end + 1}, or find words in the page.)`] : []),
  ].join("\n")
}

/** The lines that have these words, each with its number and the ones around it. */
export function found(lines: string[], words: string): string {
  const want = words.toLowerCase().split(/\s+/).filter(Boolean)
  const hits = lines.flatMap((l, i) => want.length && want.every((w) => l.toLowerCase().includes(w)) ? [i] : [])
  if (!hits.length) return `(Nothing in the ${lines.length} lines of this page has these words.)`
  const near = new Set(hits.flatMap((i) => [i - 1, i, i + 1, i + 2]).filter((i) => i >= 0 && i < lines.length))
  const shown: string[] = []
  let size = 0, last = -1
  for (const i of [...near].sort((a, b) => a - b)) {
    const line = `${i + 1}: ${lines[i]}`
    if ((size += line.length + 5) > most) { shown.push("(There are more. Use more exact words.)"); break }
    if (last >= 0 && i > last + 1) shown.push("...")
    shown.push(line)
    last = i
  }
  return shown.join("\n")
}

/** What is different since the bot last read this page. Nothing if so much is that it should read the whole again. */
export function changed(before: string[], now: string[]): string | undefined {
  const old = new Map<string, number>()
  for (const l of before) old.set(l, (old.get(l) ?? 0) + 1)
  const fresh: string[] = [], stayed: string[] = []
  for (const [i, l] of now.entries()) {
    const n = old.get(l) ?? 0
    old.set(l, n - 1)
    if (n > 0) stayed.push(l)
    else fresh.push(`${i + 1}: ${l}`)
  }
  const gone = [...old].flatMap(([l, n]) => Array<string>(Math.max(0, n)).fill(l))
  if (fresh.length + gone.length > Math.max(10, now.length / 2) || [...fresh, ...gone].join("\n").length > most / 2) return
  // The same lines in another order are another page to read.
  const left = new Map<string, number>()
  for (const l of gone) left.set(l, (left.get(l) ?? 0) + 1)
  const were = before.filter((l) => { const n = left.get(l) ?? 0; left.set(l, n - 1); return n <= 0 })
  if (were.some((l, i) => l !== stayed[i])) return
  if (!fresh.length && !gone.length) return "(Nothing looks different since you read it last.)"
  return [...(fresh.length ? ["New or different:", ...fresh] : []), ...(gone.length ? ["Gone:", ...gone] : []), "(The rest is as you read it.)"].join("\n")
}
