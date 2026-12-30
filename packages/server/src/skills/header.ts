// The header of a SKILL.md, as far as Fenir needs it. It is YAML, of which only
// what skills use for a text is read here. The file itself is never changed, so
// whatever this doesn't know is still in it.

/** `also`: the names of what else it says. `body`: what comes after it, which are the instructions. */
export type Header = { name?: string; description?: string; compatibility?: string; "allowed-tools"?: string; also: string[]; body: string }
const texts = ["name", "description", "compatibility", "allowed-tools"] as const

const escapes: Record<string, string> = { a: "\x07", b: "\b", e: "\x1b", f: "\f", v: "\v", N: "\x85", _: "\xa0", L: "\u2028", P: "\u2029", n: "\n", t: "\t", r: "\r", "0": "\0", '"': '"', "\\": "\\", "/": "/", " ": " " }
/** A text in quotes, and undefined if it doesn't end. */
function inQuotes(x: string): string | undefined {
  if (x[0] === "'") { const m = /^'((?:[^']|'')*)'\s*(?:#.*)?$/.exec(x); return m?.[1]!.replaceAll("''", "'") }
  const m = /^"((?:[^"\\]|\\[^])*)"\s*(?:#.*)?$/.exec(x)
  return m?.[1]!.replace(/\\(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|U(0010[0-9a-fA-F]{4}|000[0-9a-fA-F]{5})|([^]))/g, (all, x2: string | undefined, u: string | undefined, long: string | undefined, c: string | undefined) => (c === undefined ? String.fromCodePoint(parseInt((x2 ?? u ?? long)!, 16)) : escapes[c] ?? all))
}
/** Lines that belong together, as YAML folds them: a line break is a space, and an empty line is a line break. */
const folded = (lines: string[]): string => lines.map((l) => l.trim()).join("\n").replace(/\n(\n*)/g, (_, more: string) => more || " ").trim()

/** `>` or `|`, with what can stand behind it: how far in the text begins, if it says so. Lines that are further in keep their own line in a folded one. */
function block(style: string, lines: string[]): string {
  const first = lines.find((l) => l.trim()), said = /[1-9]/.exec(style)?.[0], deep = said ? Number(said) : first === undefined ? 0 : /^ */.exec(first)![0].length, own = lines.map((l) => l.slice(Math.min(deep, /^ */.exec(l)![0].length)))
  if (style[0] === "|") return own.join("\n").trim()
  let out = ""
  for (const [i, l] of own.entries()) out += i && !/^\s/.test(l) && !/^\s/.test(own[i - 1]!) && l && own[i - 1] ? ` ${l}` : i && !(own[i - 1] === "" && l) ? `\n${l}` : l
  return out.trim()
}

function valueOf(first: string, more: string[]): string {
  if (/^[>|][-+0-9]*\s*(?:#.*)?$/.test(first)) return block(first, more)
  if (/^["']/.test(first)) return inQuotes(folded([first, ...more])) ?? folded([first, ...more])
  const list = first === "" && more.some((l) => l.trim()) && more.every((l) => !l.trim() || /^\s*- /.test(l))
  if (list) return more.filter((l) => l.trim()).map((l) => { const x = l.trim().slice(2).trim(); return inQuotes(x) ?? x }).join(" ")
  const all = folded([first, ...more].map((l) => l.replace(/(?:^|\s)#.*$/, "")))
  return /^\[.*\]$/s.test(all) ? all.slice(1, -1).split(",").map((x) => inQuotes(x.trim()) ?? x.trim()).filter((x) => x).join(" ") : all
}

/** Undefined if the file has none. */
export function headerOf(file: string): Header | undefined {
  const text = file.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n"), m = /^---[ \t]*\n(?:([^]*?)\n)?---[ \t]*(?:\n|$)/.exec(text)
  if (!m) return undefined
  const header: Header = { also: [], body: text.slice(m[0].length).trim() }, lines = (m[1] ?? "").split("\n")
  for (let i = 0; i < lines.length; i++) {
    const [, , key, first] = /^(["']?)([A-Za-z_][\w-]*)\1[ \t]*:(?:[ \t]+(.*)|[ \t]*)$/.exec(lines[i]!) ?? []
    if (key === undefined) continue
    const more: string[] = []
    while (i + 1 < lines.length && (/^[ \t]/.test(lines[i + 1]!) || !lines[i + 1]!.trim() || /^- /.test(lines[i + 1]!))) more.push(lines[++i]!)
    const known = texts.find((t) => t === key)
    if (known === undefined) header.also.push(key)
    else { const value = valueOf((first ?? "").trim(), more); if (value) header[known] = value }
  }
  return header
}

/** The same file with other instructions, and with another name and description if there are any. What else its header says stays. */
export function rewritten(file: string, now: { name?: string | undefined; description?: string | undefined }, body: string): string {
  const text = file.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n"), [head, inner = ""] = /^---[ \t]*\n(?:([^]*?)\n)?---[ \t]*(?:\n|$)/.exec(text) ?? [""]
  let own = false
  const lines = inner.split("\n").flatMap((l) => {
    const key = /^(["']?)([A-Za-z_][\w-]*)\1[ \t]*:(?:\s|$)/.exec(l)?.[2], to = key === "name" || key === "description" ? now[key] : undefined
    if (key !== undefined) own = to !== undefined
    return to !== undefined ? [`${key}: ${key === "name" && /^[\p{L}\p{N}-]+$/u.test(to) ? to : JSON.stringify(to)}`] : own ? [] : [l]
  })
  return head ? `---\n${lines.join("\n")}\n---\n\n${body.trim()}\n` : file
}

/** A SKILL.md for something that was written in Fenir. */
export const written = (name: string, description: string, body: string): string => `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n${body.trim()}\n`
