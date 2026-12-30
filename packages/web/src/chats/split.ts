// Cuts an answer into the parts it is drawn in, so that a growing one only draws its last part again.
export const fence = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/, item = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/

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
