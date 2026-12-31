// Reads changes as `diff` and git write them, and as models do, who often count wrong or leave the heads out.
export type Line = { is: "same" | "added" | "removed" | "place"; text: string }
export type File = { name: string; added: number; removed: number; lines: Line[] }

const nameIn = (path: string) => { const n = path.split("\t")[0]!.trim().replace(/^"|"$/g, ""); return n === "/dev/null" ? "" : n.replace(/^[ab]\//, "") }
/** What a file's head says beside its name, in words. */
const heads: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^new file mode /, () => "New file"], [/^deleted file mode /, () => "Deleted"], [/^(?:rename|copy) from (.+)$/, (m) => `Was ${m[1]}`], [/^new mode (\d+)$/, (m) => `Its rights are now ${m[1]}`], [/^(?:Binary files .* differ|GIT binary patch)$/, () => "Not text, so its changes can’t be shown"],
  [/^(?:index [0-9a-f]+\.\.|old mode |(?:dis)?similarity index |(?:rename|copy) to )/, () => ""],
]
export function readChanges(text: string): File[] {
  const files: File[] = []
  let now: File | undefined, left = 0, right = 0, head = false
  const file = (name: string) => { files.push(now = { name, added: 0, removed: 0, lines: [] }) }, lines = text.split("\n")
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!, git = /^diff --git (.+)$/.exec(l), inside = !git && (left > 0 || right > 0)
    if (git) { left = right = 0; head = true; file(nameIn(/ "?(b\/.+)$/.exec(git[1]!)?.[1] ?? git[1]!)); continue }
    // Inside a counted place, a line such as "--- x" is one that was removed, unless all of a head is there and the place doesn't end with it.
    if (l.startsWith("--- ") && lines[i + 1]?.startsWith("+++ ") && (!inside || (lines[i + 2]?.startsWith("@@") && !(left === 1 && right === 1)))) {
      const name = nameIn(lines[++i]!.slice(4)) || nameIn(l.slice(4))
      if (head) now!.name = name || now!.name; else file(name)
      left = right = 0
      head = false
      continue
    }
    const said = head ? heads.map(([is, says]) => { const m = is.exec(l); return m && says(m) }).find((x) => x !== null) : undefined
    if (said !== undefined) { if (said) now!.lines.push({ is: "place", text: said }); continue }
    if (!now) file("")
    const place = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(l)
    if (place) { left = Number(place[2] ?? 1); right = Number(place[4] ?? 1); head = false; now!.lines.push({ is: "place", text: `Line ${Number(place[3]) || place[1]}${place[5] ? `, ${place[5]}` : ""}` }); continue }
    if (l.startsWith("@@")) { head = false; now!.lines.push({ is: "place", text: l.replace(/^@@\s*|\s*@@$/g, "") || "…" }); continue }
    if (l.startsWith("\\ ")) { now!.lines.push({ is: "place", text: "No line break at the end" }); continue }
    if (l.startsWith("+")) { now!.added++; right--; now!.lines.push({ is: "added", text: l.slice(1) }) }
    else if (l.startsWith("-")) { now!.removed++; left--; now!.lines.push({ is: "removed", text: l.slice(1) }) }
    else if (l || inside) { left--; right--; now!.lines.push({ is: "same", text: l.replace(/^ /, "") }) }
  }
  return files
}
