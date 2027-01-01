// Draws what a model writes. Nothing in it is ever taken for HTML, and no address in it is opened by itself:
// a picture is a link to it, unless it is one of a page that the bot read. While an answer comes in, only its last part is read and drawn again.
import { isValidElement, memo, useRef, type ReactNode } from "react"
import { ByCode, isCode } from "./codes.tsx"
import { Changes } from "./rich/changes.tsx"
import { Chart } from "./rich/chart.tsx"
import { Code, Coming } from "./rich/code.tsx"
import { Diagram } from "./rich/diagram.tsx"
import { Formula } from "./rich/formula.tsx"
import { ofPage, Shown } from "./rich/picture.tsx"
import { Table, type Cell } from "./rich/table.tsx"
import { cells, fence, formula, item, rule, sides, splitter, written } from "./split.ts"

// The first four groups are formulas, so the marks of code are the sixth. An address ends before the punctuation of Chinese and Japanese, which has no space after it.
const inline = new RegExp(`${written.source}|${/\\([\\`*_{}[\]()#+\-.!~|>$])|(`+)([^`]|[^`][\s\S]*?[^`])\6(?!`)|!?\[((?:[^[\]\\]|\\.)*)\]\(\s*<?([^\s<>]*?)>?(?:\s+["'(][^\n]*?["')])?\s*\)|\*\*(?=\S)([\s\S]*?\S)\*\*(?!\*)|(?<!\w)__(?=\S)([\s\S]*?\S)__(?!\w)|\*(?=[^\s*])([^*]*?[^\s*])\*|(?<!\w)_(?=\S)([^_]*?\S)_(?!\w)|~~(?=\S)([\s\S]*?\S)~~|(https?:\/\/[^\s<>"'`。，、；：！？（）「」『』【】〔〕《》〈〉“”‘’…｡､｢｣]*[^\s<>"'`。，、；：！？（）「」『』【】〔〕《》〈〉“”‘’…｡､｢｣.,;:!?)\]*_])/.source}`, "g")
/** Only addresses that open a page or a mail. */
const safe = (url: string) => (/^(https?:\/\/|mailto:)/i.test(url) ? url : undefined)
const link = (url: string, words: ReactNode, key: number) => { const to = safe(url); return isCode(url) ? <ByCode key={key} code={url}>{words}</ByCode> : to ? <a key={key} href={to} target="_blank" rel="noopener noreferrer">{words}</a> : <span key={key}>{words}</span> }

/** `live`: each word is a part of its own, so that only a new one fades in. `linked`: these are the words of a link, which holds no other. */
function words(text: string, live: boolean, depth = 0, linked = false): ReactNode[] {
  const all: ReactNode[] = []
  let at = 0
  const plain = (t: string) => { if (!t) return; if (live) for (const w of t.match(/\s*\S+\s*|\s+/g) ?? []) all.push(<span key={all.length} className="word-in">{w}</span>); else all.push(t) }
  if (depth < 6) for (const m of text.matchAll(inline)) {
    plain(text.slice(at, m.index))
    at = m.index + m[0].length
    const [whole, f1, f2, f3, f4, escaped, , code, label, url, bold, bold2, italic, italic2, struck, address] = m, key = all.length, inner = (t: string, link = linked) => words(t, live, depth + 1, link)
    if (f1 ?? f2 ?? f3 ?? f4) all.push(<Formula key={key} text={(f1 ?? f2 ?? f3 ?? f4)!.trim()} written={whole} />)
    else if (escaped) plain(escaped)
    else if (code !== undefined) all.push(<code key={key}>{code.replace(/^ (.*) $/s, "$1")}</code>)
    else if (url !== undefined && whole.startsWith("!") && ofPage.test(url)) all.push(<Shown key={key} at={url} words={label!} written={label!} />)
    else if (url !== undefined) all.push(link(url, whole.startsWith("!") ? `Picture: ${label || url}` : inner(label || url, true), key))
    else if (bold ?? bold2) all.push(<strong key={key}>{inner((bold ?? bold2)!)}</strong>)
    else if (italic ?? italic2) all.push(<em key={key}>{inner((italic ?? italic2)!)}</em>)
    else if (struck) all.push(<s key={key}>{inner(struck)}</s>)
    else if (address) { if (linked) plain(address); else all.push(link(address, address, key)) }
  }
  plain(text.slice(at))
  return all
}

/** While it "comes", what it is may not be known yet. While it "settles", only its last words are still on their way in. */
export type Live = "comes" | "settles" | ""
/** What one reads there. */
const read = (n: ReactNode): string => (typeof n === "string" ? n : Array.isArray(n) ? n.map(read).join("") : isValidElement<{ children?: ReactNode; written?: string }>(n) ? n.props.written ?? read(n.props.children) : "")
const cell = (text: string, live: Live): Cell => { const drawn = words(text, live !== ""); return { words: read(drawn).trim(), drawn, linked: drawn.some(leads) } }
const leads = (n: ReactNode): boolean => (Array.isArray(n) ? n.some(leads) : isValidElement<{ children?: ReactNode }>(n) && (n.type === "a" || n.type === ByCode || leads(n.props.children)))
/** A block of code, or what its name says it is. `ended`: its end is there. One that was stopped before it stays as it was written. */
function block(kind: string, text: string, ended: boolean, live: Live, key: number): ReactNode {
  const is = kind.toLowerCase(), open = !ended && live === "comes"
  if (is === "chart" && (ended || open)) return open ? <Coming key={key} what="a chart" /> : <Chart key={key} text={text} />
  if (is === "mermaid" && (ended || open)) return open ? <Coming key={key} what="a diagram" /> : <Diagram key={key} text={text} />
  if (!open && (is === "diff" || is === "patch")) return <Changes key={key} text={text} />
  return <Code key={key} kind={kind} text={text} open={open} />
}

function draw(lines: string[], live: Live, depth = 0): ReactNode[] {
  const all: ReactNode[] = [], stops = (f: ReturnType<typeof formula>) => !!f && (f.whole || live === "comes")
  for (let i = 0; i < lines.length;) {
    const line = lines[i]!, key = all.length, f = fence.exec(line)
    if (!line.trim()) { i++; continue }
    if (f) {
      const end = lines.findIndex((l, j) => j > i && l.trim().startsWith(f[1]!) && /^[`~]+$/.test(l.trim())), stop = end < 0 ? lines.length : end
      all.push(block(f[2]!, lines.slice(i + 1, stop).join("\n"), end >= 0, live, key))
      i = stop + 1
      continue
    }
    const sum = formula(lines, i)
    if (sum && stops(sum)) { all.push(sum.whole ? <Formula key={key} text={sum.text} written={lines.slice(i, sum.next).join("\n")} alone /> : <Coming key={key} what="a formula" />); i = sum.next; continue }
    if (pictures.test(line)) {
      const end = lines.findIndex((l, k) => k > i && !pictures.test(l)), j = end < 0 ? lines.length : end
      all.push(<div key={key} className="pictures">{words(lines.slice(i, j).join(" "), false).filter((w) => typeof w !== "string")}</div>)
      i = j
      continue
    }
    const h = /^ {0,3}(#{1,6})\s+(.*?)\s*#*$/.exec(line)
    // The page has its own title above, so an answer's headings begin below it.
    if (h) { const H = `h${Math.min(6, h[1]!.length + 2)}` as "h3"; all.push(<H key={key}>{words(h[2]!, live !== "")}</H>); i++; continue }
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
      const j = until((l, k) => k === i + 1 || l.includes("|")), head = cells(line)
      all.push(<Table key={key} live={live === "comes"} sides={sides(lines[i + 1]!)} head={head.map((c) => cell(c, live))} rows={lines.slice(i + 2, j).map((l) => cells(l).slice(0, head.length).map((c) => cell(c, live)))} />)
      i = j
      continue
    }
    const j = until((l, k) => l.trim() !== "" && !pictures.test(l) && !fence.test(l) && !stops(formula(lines, k)) && !/^ {0,3}(#{1,6}\s|>)/.test(l) && !item.test(l))
    // A model that breaks a line means it, unlike a book that was typed on narrow pages.
    all.push(<p key={key}>{lines.slice(i, j).flatMap((l, k) => [...(k ? [<br key={`b${k}`} />] : []), <span key={k}>{words(l.trim(), live !== "")}</span>])}</p>)
    i = j
  }
  return all
}

/** Nothing but pictures of pages. */
const pictures = /^\s*(?:!\[[^[\]\\\n]*\]\(f-[a-f0-9]{8}\/\d{1,6}\)\s*)+$/
const Part = memo(function Part({ text, live }: { text: string; live: Live }) { return <>{draw(text.split("\n"), live)}</> })
export const Markdown = memo(function Markdown({ text, live = "" }: { text: string; live?: Live }) {
  const read = useRef<ReturnType<typeof splitter>>(undefined), parts = (read.current ??= splitter())(text)
  return <div className="written">{parts.map((p, i) => <Part key={i} text={p} live={!live || i < parts.length - 2 ? "" : i < parts.length - 1 ? "settles" : live} />)}</div>
})
