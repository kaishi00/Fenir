// Draws what a model writes. Nothing in it is ever taken for HTML, and no address in it is opened by itself:
// a picture is a link to it. While an answer comes in, only its last part is read and drawn again.
import { fence, item, splitter } from "./split.ts"
import { copy } from "../copy.ts"
import { memo, useRef, useState, type ReactNode } from "react"

const inline = /\\([\\`*_{}[\]()#+\-.!~|>])|(`+)([^`]|[^`][\s\S]*?[^`])\2(?!`)|!?\[((?:[^[\]\\]|\\.)*)\]\(\s*<?([^\s<>]*?)>?(?:\s+["'(][^\n]*?["')])?\s*\)|\*\*(?=\S)([\s\S]*?\S)\*\*(?!\*)|(?<!\w)__(?=\S)([\s\S]*?\S)__(?!\w)|\*(?=[^\s*])([^*]*?[^\s*])\*|(?<!\w)_(?=\S)([^_]*?\S)_(?!\w)|~~(?=\S)([\s\S]*?\S)~~|(https?:\/\/[^\s<>"'`]*[^\s<>"'`.,;:!?)\]*_])/g
/** Only addresses that open a page or a mail. */
const safe = (url: string) => (/^(https?:\/\/|mailto:)/i.test(url) ? url : undefined)
const link = (url: string, words: ReactNode, key: number) => { const to = safe(url); return to ? <a key={key} href={to} target="_blank" rel="noopener noreferrer">{words}</a> : <span key={key}>{words}</span> }

/** `live`: each word is a part of its own, so that only a new one fades in. `linked`: these are the words of a link, which holds no other. */
function words(text: string, live: boolean, depth = 0, linked = false): ReactNode[] {
  const all: ReactNode[] = []
  let at = 0
  const plain = (t: string) => { if (!t) return; if (live) for (const w of t.match(/\s*\S+\s*|\s+/g) ?? []) all.push(<span key={all.length} className="word-in">{w}</span>); else all.push(t) }
  if (depth < 6) for (const m of text.matchAll(inline)) {
    plain(text.slice(at, m.index))
    at = m.index + m[0].length
    const [whole, escaped, , code, label, url, bold, bold2, italic, italic2, struck, address] = m, key = all.length, inner = (t: string, link = linked) => words(t, live, depth + 1, link)
    if (escaped) plain(escaped)
    else if (code !== undefined) all.push(<code key={key}>{code.replace(/^ (.*) $/s, "$1")}</code>)
    else if (url !== undefined) all.push(link(url, whole.startsWith("!") ? `Picture: ${label || url}` : inner(label || url, true), key))
    else if (bold ?? bold2) all.push(<strong key={key}>{inner((bold ?? bold2)!)}</strong>)
    else if (italic ?? italic2) all.push(<em key={key}>{inner((italic ?? italic2)!)}</em>)
    else if (struck) all.push(<s key={key}>{inner(struck)}</s>)
    else if (address) { if (linked) plain(address); else all.push(link(address, address, key)) }
  }
  plain(text.slice(at))
  return all
}

const row = (line: string) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replaceAll("\\|", "|"))
const rule = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/

function draw(lines: string[], live: boolean, depth = 0): ReactNode[] {
  const all: ReactNode[] = []
  for (let i = 0; i < lines.length;) {
    const line = lines[i]!, key = all.length, f = fence.exec(line)
    if (!line.trim()) { i++; continue }
    if (f) {
      const end = lines.findIndex((l, j) => j > i && l.trim().startsWith(f[1]!) && /^[`~]+$/.test(l.trim())), stop = end < 0 ? lines.length : end
      all.push(<Code key={key} kind={f[2]!} text={lines.slice(i + 1, stop).join("\n")} />)
      i = stop + 1
      continue
    }
    const h = /^ {0,3}(#{1,6})\s+(.*?)\s*#*$/.exec(line)
    // The page has its own title above, so an answer's headings begin below it.
    if (h) { const H = `h${Math.min(6, h[1]!.length + 2)}` as "h3"; all.push(<H key={key}>{words(h[2]!, live)}</H>); i++; continue }
    if (/^ {0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { all.push(<hr key={key} />); i++; continue }
    const until = (goesOn: (l: string, j: number) => boolean) => { let j = i + 1; while (j < lines.length && goesOn(lines[j]!, j)) j++; return j }
    if (/^ {0,3}>/.test(line) && depth < 6) {
      const j = until((l) => /^ {0,3}>/.test(l))
      all.push(<blockquote key={key}>{draw(lines.slice(i, j).map((l) => l.replace(/^ {0,3}> ?/, "")), live, depth + 1)}</blockquote>)
      i = j
      continue
    }
    const first = item.exec(line)
    if (first && depth < 6) {
      const deep = first[1]!.length, ordered = /\d/.test(first[2]!), items: string[][] = []
      let j = i
      for (; j < lines.length; j++) {
        const l = lines[j]!, m = item.exec(l), indent = /^\s*/.exec(l)![0].length
        if (m && indent <= deep + 1 && /\d/.test(m[2]!) === ordered) items.push([m[3]!])
        else if (m && indent <= deep + 1) break
        else if (!l.trim() || indent > deep || lines[j - 1]!.trim() !== "") items.at(-1)!.push(l.slice(Math.min(indent, deep + first[2]!.length + 1)))
        else break
      }
      const each = items.map((x, k) => {
        const box = /^\[([ xX])\]\s+/.exec(x[0]!), inner = draw(box ? [x[0]!.slice(box[0].length), ...x.slice(1)] : x, live, depth + 1)
        return <li key={k}>{box && <input type="checkbox" checked={box[1] !== " "} disabled aria-label={box[1] === " " ? "Not done" : "Done"} />}{inner}</li>
      })
      all.push(ordered ? <ol key={key} start={parseInt(first[2]!)}>{each}</ol> : <ul key={key}>{each}</ul>)
      i = j
      continue
    }
    if (line.includes("|") && i + 1 < lines.length && lines[i + 1]!.includes("-") && rule.test(lines[i + 1]!)) {
      const j = until((l, k) => k === i + 1 || l.includes("|")), head = row(line)
      all.push(<div key={key} className="wide" tabIndex={0} role="region" aria-label="Table"><table><thead><tr>{head.map((c, k) => <th key={k}>{words(c, live)}</th>)}</tr></thead>
        <tbody>{lines.slice(i + 2, j).map((l, k) => <tr key={k}>{row(l).slice(0, head.length).map((c, n) => <td key={n}>{words(c, live)}</td>)}</tr>)}</tbody></table></div>)
      i = j
      continue
    }
    const j = until((l) => l.trim() !== "" && !fence.test(l) && !/^ {0,3}(#{1,6}\s|>)/.test(l) && !item.test(l))
    // A model that breaks a line means it, unlike a book that was typed on narrow pages.
    all.push(<p key={key}>{lines.slice(i, j).flatMap((l, k) => [...(k ? [<br key={`b${k}`} />] : []), <span key={k}>{words(l.trim(), live)}</span>])}</p>)
    i = j
  }
  return all
}

function Code({ kind, text }: { kind: string; text: string }) {
  const [copied, setCopied] = useState(false)
  const take = async () => { if (await copy(text)) { setCopied(true); setTimeout(() => setCopied(false), 1500) } }
  return <div className="code"><div className="code-top"><span>{kind}</span><button className="text-button small" onClick={() => void take()}>{copied ? "Copied" : "Copy"}<span className="unseen"> the code</span></button></div><pre tabIndex={0} role="region" aria-label={kind ? `Code, ${kind}` : "Code"}><code>{text}</code></pre></div>
}

const Part = memo(function Part({ text, live }: { text: string; live: boolean }) { return <>{draw(text.split("\n"), live)}</> })
export const Markdown = memo(function Markdown({ text, live = false }: { text: string; live?: boolean }) {
  const read = useRef<ReturnType<typeof splitter>>(undefined), parts = (read.current ??= splitter())(text)
  return <div className="written">{parts.map((p, i) => <Part key={i} text={p} live={live && i === parts.length - 1} />)}</div>
})
/** The words alone, for a preview and for a screen reader. */
export function plain(text: string): string {
  return text.replace(/^ {0,3}(#{1,6}\s+|>\s?|[-*+]\s+|(`{3,}|~{3,}).*$)/gm, "").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/(\*\*|__|~~|`)/g, "").replace(/\s+/g, " ").trim()
}
