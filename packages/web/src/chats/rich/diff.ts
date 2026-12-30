// Reads changes as `diff` and git write them, and as models do, who often count wrong or leave the heads out.
export type Line = { is: "same" | "added" | "removed" | "place"; text: string }
export type File = { name: string; added: number; removed: number; lines: Line[] }

const nameIn = (line: string) => { const n = line.slice(4).split("\t")[0]!.trim().replace(/^"|"$/g, ""); return n === "/dev/null" ? "" : n.replace(/^[ab]\//, "") }
export function readChanges(text: string): File[] {
  const files: File[] = []
  let now: File | undefined, left = 0, right = 0
  const file = (name: string) => { files.push(now = { name, added: 0, removed: 0, lines: [] }) }, lines = text.split("\n")
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!, inside = (left > 0 || right > 0) && !l.startsWith("diff --git ")
    // Inside a counted place, a line such as "--- x" is one that was removed, unless all of a head is there.
    if (l.startsWith("--- ") && lines[i + 1]?.startsWith("+++ ") && (!inside || lines[i + 2]?.startsWith("@@"))) { file(nameIn(lines[i + 1]!) || nameIn(l)); i++; continue }
    if (!inside && /^(diff --git |index [0-9a-f]+\.\.|(new|deleted) file mode |similarity index |rename (from|to) |\\ No newline)/.test(l)) { left = right = 0; continue }
    if (!now) file("")
    const place = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@ ?(.*)$/.exec(l)
    if (place) { left = Number(place[1] ?? 1); right = Number(place[2] ?? 1); if (place[3] || now!.lines.length) now!.lines.push({ is: "place", text: place[3] || "…" }); continue }
    if (l.startsWith("@@")) { now!.lines.push({ is: "place", text: l.replace(/^@@\s*|\s*@@$/g, "") || "…" }); continue }
    if (l.startsWith("\\ ")) continue
    if (l.startsWith("+")) { now!.added++; right--; now!.lines.push({ is: "added", text: l.slice(1) }) }
    else if (l.startsWith("-")) { now!.removed++; left--; now!.lines.push({ is: "removed", text: l.slice(1) }) }
    else { left--; right--; now!.lines.push({ is: "same", text: l.replace(/^ /, "") }) }
  }
  return files
}
