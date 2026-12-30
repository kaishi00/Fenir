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
/** The same for a text that grows. Only its last part is read again. */
export function splitter(): (text: string) => string[] {
  let had = "", parts: string[] = [], from = 0
  return (text) => {
    if (text === had) return parts
    if (!text.startsWith(had) || !parts.length) { parts = []; from = 0 }
    const fresh = split(text.slice(from))
    parts = [...parts.slice(0, -1), ...fresh]
    if (!parts.length) { had = ""; return parts }
    from = text.lastIndexOf(parts.at(-1)!)
    had = text
    return parts
  }
}
