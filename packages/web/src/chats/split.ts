// Cuts an answer into the parts it is drawn in, so that a growing one only draws its last part again.
export const fence = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/, item = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/

/** The four ways to write a formula in a line. "$5 and $10" is none: one starts and ends right at its words, and no digit follows. */
export const written = /\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]|\$\$([^$\n]+?)\$\$|(?<![\w$\\])\$(?![\s$])((?:[^$\\\n`]|\\.)*?(?:[^\s$\\`]|\\.))\$(?![\w$])/
/** A formula on lines of its own that starts here. Not `whole` if its end isn't there. */
export function formula(lines: string[], i: number): { text: string; next: number; whole: boolean } | undefined {
  const start = /^\s*(\$\$|\\\[)/.exec(lines[i]!)
  if (!start) return undefined
  const end = start[1] === "$$" ? "$$" : "\\]", text: string[] = []
  for (let j = i; j < lines.length && lines[j]!.trim(); j++) {
    const l = j === i ? lines[j]!.slice(start[0].length) : lines[j]!, at = l.indexOf(end)
    // With more behind it, it is a part of a sentence.
    if (at >= 0) return l.slice(at + end.length).trim() || !(text.join("") + l.slice(0, at)).trim() ? undefined : { text: [...text, l.slice(0, at)].join("\n").trim(), next: j + 1, whole: true }
    text.push(l)
  }
  return { text: "", next: lines.length, whole: false }
}

/** What stands between the lines of a table's row. A line in code or behind a backslash is a part of the cell. */
export const cells = (line: string) => line.trim().replace(/^\||(?<!\\)\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replaceAll("\\|", "|"))
export const rule = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
export const sides = (line: string) => cells(line).map((c) => (c.endsWith(":") ? (c.startsWith(":") ? "center" as const : "right" as const) : c.startsWith(":") ? "left" as const : undefined))

/** The words alone, for a preview and for a screen reader. */
export function plain(text: string): string {
  return text.replace(/^ {0,3}```(chart|mermaid)\b[^]*?(^ {0,3}```|$(?![^]))/gm, (_, k) => (k === "chart" ? "Chart" : "Diagram")).replace(/^ {0,3}(#{1,6}\s+|>\s?|[-*+]\s+|(`{3,}|~{3,}).*$)/gm, "").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/(\*\*|__|~~|`)/g, "").replace(/\s+/g, " ").trim()
}

/** Parts with an empty line between them. What belongs to one list or one piece of code stays together. */
export function split(text: string): string[] {
  const parts: string[] = []
  let now: string[] = [], open: string | undefined, empty = false
  for (const line of text.split("\n")) {
    const f = fence.exec(line)
    if (open === undefined && !line.trim()) { empty = now.length > 0; if (empty) now.push(line); continue }
    if (empty) {
      const goesOn = item.test(now[0]!) && (item.test(line) || /^\s{2,}/.test(line))
      if (!goesOn) { parts.push(now.join("\n").trimEnd()); now = [] }
      empty = false
    }
    now.push(line)
    if (f) { if (open === undefined) open = f[1]!; else if (f[1]!.startsWith(open) && line.trim() === f[1]) open = undefined }
  }
  if (now.length) parts.push(open === undefined ? now.join("\n").trimEnd() : now.join("\n"))
  return parts
}
/** What may still become an item of the list before it. */
const begun = /^\s*([-*+]|\d{1,9}[.)]?)\s*$/
/** The same for a text that grows. Only its last part is read again, or the last two while the last has only begun. */
export function splitter(): (text: string) => string[] {
  let had = "", parts: string[] = [], from = 0, again = 1
  return (text) => {
    if (text === had) return parts
    if (!text.startsWith(had) || !parts.length) { parts = []; from = 0; again = 1 }
    const fresh = split(text.slice(from))
    parts = [...parts.slice(0, -again), ...fresh]
    if (!parts.length) { had = ""; return parts }
    from = text.lastIndexOf(parts.at(-1)!)
    again = parts.length > 1 && begun.test(parts.at(-1)!) ? 2 : 1
    if (again === 2) from = text.lastIndexOf(parts.at(-2)!, from - 1)
    had = text
    return parts
  }
}
