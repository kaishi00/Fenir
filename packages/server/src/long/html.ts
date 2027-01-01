// Reads a web page into text with Markdown's marks: headings, paragraphs, lists,
// tables, code and links. Without scripts, styles, menus and what the page hides.
// It runs in a process of its own, see apart.ts, and imports nothing.
import type { About, Read } from "./apart.ts"

type Element = { name: string; attributes: Map<string, string>; in: (Element | string)[] }
const set = (names: string) => new Set(names.split(" "))

const alone = set("area base br col embed hr img input link meta param source track wbr")
/** Their text is no HTML. In these two, entities still count. */
const raw = set("script style textarea title xmp iframe noembed noframes noscript"), withEntities = set("textarea title")
const blocks = set("address article aside blockquote body center dd details dialog dir div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr html legend li main menu nav ol p pre search section summary table tbody td tfoot th thead tr ul")
/** Never shown, or nothing to read. */
const never = set("script style noscript template svg iframe object embed canvas video audio noembed noframes head title button select textarea input datalist annotation annotation-xml")
/** Around the text, unless it is part of an article. */
const around = set("nav header footer aside search"), aroundRoles = set("navigation menu menubar search banner contentinfo complementary dialog alertdialog toolbar tablist")
/** As in browsers. What is nested deeper stays at that depth. */
const deepest = 500
const mostLinks = 5000, longestLink = 2000
/** What a bot is told of a picture, in letters. */
const longestWords = 100
/** With a side shorter than this it is a sign or a button. */
const smallest = 80, goodWide = 1000

// ---- Characters

const latin = "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml"
const others = "amp & lt < gt > quot \" apos ' OElig Œ oelig œ Scaron Š scaron š Yuml Ÿ fnof ƒ circ ˆ tilde ˜ Alpha Α Beta Β Gamma Γ Delta Δ Epsilon Ε Zeta Ζ Eta Η Theta Θ Iota Ι Kappa Κ Lambda Λ Mu Μ Nu Ν Xi Ξ Omicron Ο Pi Π Rho Ρ Sigma Σ Tau Τ Upsilon Υ Phi Φ Chi Χ Psi Ψ Omega Ω alpha α beta β gamma γ delta δ epsilon ε zeta ζ eta η theta θ iota ι kappa κ lambda λ mu μ nu ν xi ξ omicron ο pi π rho ρ sigmaf ς sigma σ tau τ upsilon υ phi φ chi χ psi ψ omega ω thetasym ϑ upsih ϒ piv ϖ ndash – mdash — lsquo ‘ rsquo ’ sbquo ‚ ldquo “ rdquo ” bdquo „ dagger † Dagger ‡ bull • hellip … permil ‰ prime ′ Prime ″ lsaquo ‹ rsaquo › oline ‾ frasl ⁄ euro € image ℑ weierp ℘ real ℜ trade ™ alefsym ℵ larr ← uarr ↑ rarr → darr ↓ harr ↔ crarr ↵ lArr ⇐ uArr ⇑ rArr ⇒ dArr ⇓ hArr ⇔ forall ∀ part ∂ exist ∃ empty ∅ nabla ∇ isin ∈ notin ∉ ni ∋ prod ∏ sum ∑ minus − lowast ∗ radic √ prop ∝ infin ∞ ang ∠ and ∧ or ∨ cap ∩ cup ∪ int ∫ there4 ∴ sim ∼ cong ≅ asymp ≈ ne ≠ equiv ≡ le ≤ ge ≥ sub ⊂ sup ⊃ nsub ⊄ sube ⊆ supe ⊇ oplus ⊕ otimes ⊗ perp ⊥ sdot ⋅ loz ◊ spades ♠ clubs ♣ hearts ♥ diams ♦ check ✓ star ☆ starf ★ num # excl ! dollar $ percnt % lpar ( rpar ) ast * plus + comma , period . sol / colon : semi ; equals = quest ? commat @ lsqb [ lbrack [ rsqb ] rbrack ] bsol \\ lowbar _ grave ` lcub { lbrace { rcub } rbrace } vert | verbar | hyphen ‐ dash ‐ horbar ― ccaron č Ccaron Č zcaron ž Zcaron Ž rcaron ř Rcaron Ř ecaron ě Ecaron Ě lstrok ł Lstrok Ł aogon ą eogon ę sacute ś zacute ź zdot ż cacute ć nacute ń gbreve ğ Gbreve Ğ inodot ı Idot İ scedil ş Scedil Ş odblac ő udblac ű"
const named = new Map(latin.split(" ").map((n, i) => [n, String.fromCharCode(160 + i)]))
{ const all = others.split(" "); for (let i = 0; i < all.length; i += 2) named.set(all[i]!, all[i + 1]!) }
for (const [n, c] of [["ensp", " "], ["emsp", " "], ["thinsp", " "], ["zwnj", "\u200c"], ["zwj", "\u200d"], ["lrm", ""], ["rlm", ""], ["Tab", "\t"], ["NewLine", "\n"], ["AMP", "&"], ["LT", "<"], ["GT", ">"], ["QUOT", '"'], ["COPY", "©"], ["REG", "®"]] as const) named.set(n, c)
/** Old pages write these numbers and mean Windows' characters. */
const windows = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ"

function decoded(text: string): string {
  if (!text.includes("&")) return text
  return text.replace(/&(?:#(?:[xX]([0-9a-fA-F]{1,8})|(\d{1,8}))|([A-Za-z][A-Za-z0-9]{1,30}));?/g, (all, hex?: string, number?: string, name?: string) => {
    // Without its `;`, a name can also be part of an address: `?a=1&copy=2`.
    if (name !== undefined) return all.endsWith(";") || /^(?:amp|lt|gt|quot|nbsp)$/.test(name) ? named.get(name) ?? all : all
    const n = hex === undefined ? Number(number) : parseInt(hex, 16)
    if (n >= 128 && n < 160) return windows[n - 128]!
    return !n || n > 0x10ffff || (n >= 0xd800 && n < 0xe000) ? "�" : String.fromCodePoint(n)
  })
}

function textOf(bytes: Uint8Array<ArrayBuffer>, charset?: string): string {
  const decode = (label: string, fatal = false) => { try { return new TextDecoder(label, { fatal }).decode(bytes) } catch { return undefined } }
  const mark = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? "utf-8" : bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : undefined
  const said = /<meta[^>]{0,500}?charset\s*=\s*["']?\s*([\w:.-]+)/i.exec(new TextDecoder("latin1").decode(bytes.subarray(0, 4096)))?.[1]
  return (mark && decode(mark)) ?? (charset ? decode(charset) : undefined) ?? (said && !/^utf-?16/i.test(said) ? decode(said) : undefined) ?? decode("utf-8", true) ?? decode("windows-1252")!
}

// ---- From tags to a tree

/** What an opening tag ends, and what it can't look past for it. */
const ends = new Map<string, [Set<string>, Set<string>]>(Object.entries({
  li: [set("li"), set("ul ol menu dir table")], dt: [set("dt dd"), set("dl table")], dd: [set("dt dd"), set("dl table")],
  td: [set("td th"), set("tr table")], th: [set("td th"), set("tr table")], tr: [set("tr"), set("table")],
  tbody: [set("tbody thead tfoot"), set("table")], thead: [set("tbody thead tfoot"), set("table")], tfoot: [set("tbody thead tfoot"), set("table")],
}))
/** What can be in the head of a page. Anything else begins its body, even if the head was never closed. */
const inHead = set("title meta link script style base noscript template basefont bgsound noframes")
const inP = [set("p"), set("table td th button object")] as [Set<string>, Set<string>], cells = set("td th table")

function treeOf(html: string): Element {
  const top: Element = { name: "", attributes: new Map(), in: [] }, open = [top], tooDeep = new Map<string, number>()
  const say = (text: string) => { if (!text) return; if (text.trim()) endHead(); open.at(-1)!.in.push(text) }
  const endHead = () => { if (open.at(-1)!.name === "head") open.pop() }
  const close = ([names, until]: [Set<string>, Set<string>]) => {
    for (let i = open.length - 1; i > 0 && !until.has(open[i]!.name); i--) if (names.has(open[i]!.name)) { open.length = i; return }
  }
  for (let at = 0; at < html.length;) {
    const lt = html.indexOf("<", at)
    if (lt < 0) { say(decoded(html.slice(at))); break }
    if (lt > at) say(decoded(html.slice(at, lt)))
    const next = html[lt + 1] ?? ""
    if (next === "!" || next === "?") {
      const [end, skip] = html.startsWith("<!--", lt) ? [html.startsWith("<!-->", lt) ? lt + 4 : html.indexOf("-->", lt + 4), 3] : [html.indexOf(">", lt), 1]
      at = end < 0 ? html.length : end + (html.startsWith("<!-->", lt) ? 1 : skip)
      continue
    }
    if (next === "/") {
      const end = html.indexOf(">", lt), name = /[^\s/>]*/y
      name.lastIndex = lt + 2
      const n = name.exec(html)![0].toLowerCase()
      at = end < 0 ? html.length : end + 1
      const deep = tooDeep.get(n) ?? 0
      if (deep) { tooDeep.set(n, deep - 1); continue }
      for (let i = open.length - 1; i > 0; i--) {
        if (open[i]!.name === n) { open.length = i; break }
        if (cells.has(open[i]!.name) && !/^(?:table|t[rdh]|tbody|thead|tfoot)$/.test(n)) break // one that is out of place in a cell doesn't end it
      }
      continue
    }
    if (!/[A-Za-z]/.test(next)) { say("<"); at = lt + 1; continue }

    // An opening tag. A quoted value can hold a `>`.
    const word = /[^\s/>]+/y, part = /[\s/]*([^\s/>=][^\s/>=]*)?(\s*=\s*)?/y
    word.lastIndex = lt + 1
    const name = word.exec(html)![0].toLowerCase(), attributes = new Map<string, string>()
    at = word.lastIndex
    while (at < html.length && html[at] !== ">") {
      part.lastIndex = at
      const [all, key, is] = part.exec(html)!
      at += all.length || 1
      if (!is) { if (key && !attributes.has(key.toLowerCase())) attributes.set(key.toLowerCase(), ""); continue }
      const quote = html[at] === '"' || html[at] === "'" ? html[at]! : undefined
      let value: string
      if (quote) {
        const end = html.indexOf(quote, at + 1)
        value = html.slice(at + 1, end < 0 ? html.length : end)
        at = end < 0 ? html.length : end + 1
      } else {
        const plain = /[^\s>]*/y
        plain.lastIndex = at
        value = plain.exec(html)![0]
        at += value.length
      }
      if (key && !attributes.has(key.toLowerCase())) attributes.set(key.toLowerCase(), decoded(value))
    }
    const closed = html[at - 1] === "/"
    at++

    if (blocks.has(name)) close(inP)
    const over = ends.get(name)
    if (over) close(over)
    if (!inHead.has(name)) endHead()
    const e: Element = { name, attributes, in: [] }
    open.at(-1)!.in.push(e)
    if (raw.has(name)) {
      const end = new RegExp(`</${name}(?=[\\s/>])`, "gi")
      end.lastIndex = at
      const till = end.exec(html)?.index ?? html.length, text = html.slice(at, till)
      e.in.push(withEntities.has(name) ? decoded(text) : text)
      const gt = html.indexOf(">", till)
      at = gt < 0 ? html.length : gt + 1
    } else if (!alone.has(name) && !(closed && /^(?:svg|path|g|use|math)$/.test(name))) {
      if (open.length < deepest) open.push(e)
      else tooDeep.set(name, (tooDeep.get(name) ?? 0) + 1)
    }
  }
  return top
}

// ---- From the tree to text

const hides = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?:px|em|rem|%)?\s*(?:;|!|$))/i
function hidden(e: Element): boolean {
  const a = e.attributes
  return never.has(e.name) || a.has("hidden") || a.get("aria-hidden")?.toLowerCase() === "true" || hides.test(a.get("style") ?? "") || (e.name === "dialog" && !a.has("open"))
}
const role = (e: Element) => e.attributes.get("role")?.toLowerCase().trim() ?? ""
const squeeze = (text: string) => text.replace(/[ \t\n\r\f\u00a0]+/g, " ")

/** All that can be seen in there, in order. A list of what is still to do, since what is nested deep makes calls in calls slow. */
function* within(e: Element): Generator<Element> {
  const next = [e]
  for (let i: Element | undefined; (i = next.pop());) {
    if (i !== e) yield i
    for (let k = i.in.length - 1; k >= 0; k--) { const c = i.in[k]!; if (typeof c !== "string" && !hidden(c)) next.push(c) }
  }
}
/** Whether something starts a new line in there. */
const holdsBlocks = (e: Element): boolean => within(e).some((c) => blocks.has(c.name))

/** `shows`: its pictures get a place in the text. `loose`: menus and what else is around the text too, for a page that has nothing without them. */
function writer(base: string | undefined, loose: boolean, shows: boolean) {
  const links = new Set<string>(), pictures: { address: string; words: string }[] = [], numbers = new Map<string, number>()
  /** What is written under the picture that is being read. */
  let under = ""
  /** All of a picture's sizes. An address can hold commas and be very long, so this goes through it only once. */
  function sizes(set: string, usual: number): { src: string; wide: number }[] {
    const all: { src: string; wide: number }[] = [], next = /[\s,]*([^\s,]\S*)/y, size = /[^,]*/y
    for (let m: RegExpExecArray | null; (m = next.exec(set));) {
      const src = m[1]!.replace(/,$/, "")
      let is = ""
      if (src === m[1]) { size.lastIndex = next.lastIndex; is = size.exec(set)![0].trim(); next.lastIndex = size.lastIndex }
      const n = /^(\d+(?:\.\d+)?)([wx])$/.exec(is)
      all.push({ src, wide: n?.[2] === "w" ? Number(n[1]) : Number(n?.[1] ?? 1) * usual })
    }
    return all.sort((x, y) => x.wide - y.wide)
  }
  /** The smallest that is large enough, or else the largest that can be shown. */
  function source(e: Element): string | undefined {
    const get = (key: string) => e.attributes.get(key)?.trim() || undefined
    const all = sizes(get("srcset") ?? get("data-srcset") ?? "", Number(get("width")) || 500), good = all.filter((s) => s.wide >= goodWide), rest = all.filter((s) => s.wide < goodWide).reverse()
    for (const src of [...good.map((s) => s.src), ...rest.map((s) => s.src), get("data-src"), get("src")]) {
      const u = src === undefined ? null : URL.parse(src, base)
      if (u && /^https?:$/.test(u.protocol) && u.href.length <= longestLink && !/\.svgz?$/i.test(u.pathname)) return u.href
    }
    return undefined
  }
  /** What stands for a picture in the text, on a page: those of a file can't be shown. One that says nothing of itself goes by the name of its file. An empty `alt` is the page saying that it only decorates. */
  function picture(e: Element): string {
    if (!shows) return ""
    const alt = e.attributes.get("alt")?.trim(), short = (key: string) => Number(e.attributes.get(key) || smallest) < smallest
    if ((alt === "" && !under) || short("width") || short("height")) return ""
    const from = source(e)
    if (from === undefined) return ""
    let words = alt || under
    if ((words.match(/\p{L}/gu)?.length ?? 0) < 2) {
      const file = /[^/]+\.(?:jpe?g|png|gif|webp)$/i.exec(new URL(from).pathname)?.[0]
      if (!file) return ""
      try { words = `file ${decodeURIComponent(file)}` } catch { words = `file ${file}` }
    }
    words = words.replace(/[[\]\s]+/g, " ").trim().slice(0, longestWords).trim().toWellFormed()
    let nr = numbers.get(from)
    if (nr === undefined) numbers.set(from, nr = pictures.push({ address: from, words }))
    return `[picture ${nr}: ${words}]`
  }
  function address(e: Element): string | undefined {
    const href = e.attributes.get("href")?.trim()
    if (!href || href.startsWith("#")) return
    const u = URL.parse(href, base)
    if (!u || !/^https?:$/.test(u.protocol) || u.href.length > longestLink) return
    const shown = u.href.replaceAll("(", "%28").replaceAll(")", "%29") // these would end it in Markdown
    if (links.size < mostLinks) links.add(shown)
    return shown
  }
  const left = (e: Element, inArticle: boolean) => hidden(e) || (!loose && !(inArticle && /^(?:header|footer|aside)$/.test(e.name) && !role(e)) && (around.has(e.name) || aroundRoles.has(role(e))))

  /** Text that goes on in its line. A `\n` in it is a real one. */
  function line(e: Element, inArticle: boolean): string {
    let text = ""
    for (const c of e.in) {
      if (typeof c === "string") { text += squeeze(c); continue }
      if (left(c, inArticle)) continue
      if (c.name === "br") { text += "\n"; continue }
      if (c.name === "img") { const it = picture(c); if (it) text += ` ${it} `; continue }
      const inner = c.name === "figure" ? captioned(c, () => line(c, inArticle)) : line(c, inArticle), bare = inner.trim()
      if (blocks.has(c.name)) text += ` ${inner} `
      else if (!bare) text += inner && " "
      else if (c.name === "a") {
        const to = said(c).trim() ? address(c) : undefined, whole = bare.replace(/\s+/g, " ") // around a picture alone it mostly leads to the same one, larger
        text += to === undefined ? inner : (inner.startsWith(" ") ? " " : "") + (whole === to ? to : `[${whole}](${to})`) + (inner.endsWith(" ") ? " " : "")
      } else if (/^(?:code|kbd|samp|tt)$/.test(c.name)) text += bare.includes("`") ? inner : `\`${bare}\``
      else if (c.name === "sup" && /^[\w+−-]+$/.test(bare)) text += `^${bare}` // 10⁶ isn't 106
      else text += inner
    }
    return text
  }
  const tidy = (text: string) => text.replace(/ {2,}/g, " ").replace(/ *\n */g, "\n").replace(/\n{2,}/g, "\n").trim()

  function exact(e: Element): string {
    return e.in.map((c) => (typeof c === "string" ? c.replace(/\r\n?/g, "\n") : hidden(c) ? "" : c.name === "br" ? "\n" : exact(c))).join("")
  }

  /** Its rows, if it is one with things to compare. Many old pages only place their text with one. */
  function table(e: Element, inArticle: boolean): string | undefined {
    const rows: string[][] = [], down: number[] = []
    if (within(e).some((c) => c.name === "table" || /^h[1-6]$/.test(c.name) || c.name === "pre")) return
    for (const tr of within(e)) {
      if (tr.name !== "tr") continue
      const row: string[] = []
      const skip = () => { while ((down[row.length] ?? 0) > 0) { down[row.length]!--; row.push("") } }
      for (const c of tr.in) {
        if (typeof c === "string" || !/^t[dh]$/.test(c.name) || hidden(c)) continue
        skip()
        const span = (key: string) => Math.min(Math.max(Number.parseInt(c.attributes.get(key) ?? "1", 10) || 1, 1), 50), text = tidy(line(c, inArticle)).replace(/\s+/g, " ").replaceAll("|", "\\|")
        for (let i = 0, wide = span("colspan"), high = span("rowspan"); i < wide; i++) { down[row.length] = high - 1; row.push(i ? "" : text) }
      }
      skip()
      if (row.some(Boolean)) rows.push(row)
    }
    const wide = rows.reduce((n, r) => Math.max(n, r.length), 0)
    if (rows.length < 2 || wide < 2) return
    const as = (r: string[]) => `| ${Array.from({ length: wide }, (_, i) => r[i] ?? "").join(" | ")} |`
    const name = e.in.find((c) => typeof c !== "string" && c.name === "caption") as Element | undefined
    return [...(name && !hidden(name) ? [tidy(line(name, inArticle)), ""] : []), as(rows[0]!), `|${" --- |".repeat(wide)}`, ...rows.slice(1).map(as)].join("\n")
  }

  /** Only its words, without where they lead. */
  const said = (e: Element): string => e.in.map((c) => (typeof c === "string" ? c : hidden(c) ? "" : c.name === "br" || blocks.has(c.name) ? ` ${said(c)} ` : said(c))).join("")
  /** The words under a figure, not those of another one in it. */
  const caption = (e: Element): Element | undefined => { for (const c of e.in) { if (typeof c === "string" || hidden(c) || c.name === "figure") continue; const it = c.name === "figcaption" ? c : caption(c); if (it) return it } return undefined }
  function captioned<T>(figure: Element, read: () => T): T {
    const words = caption(figure), before = under
    under = words ? squeeze(said(words)) : ""
    try { return read() } finally { under = before }
  }

  /** The parts of an element that stand below each other. */
  function parts(e: Element, inArticle: boolean): string[] {
    const out: string[] = []
    let going: Element["in"] = []
    const put = (text: string) => { if (text.trim()) out.push(text) }, all = (texts: string[]) => { for (const t of texts) out.push(t) } // too many for one call
    const flush = () => { if (going.length) put(tidy(line({ name: "", attributes: new Map(), in: going }, inArticle))); going = [] }
    for (const c of e.in) {
      if (typeof c === "string") { going.push(c); continue }
      if (left(c, inArticle)) continue
      if (!blocks.has(c.name) && !holdsBlocks(c)) { going.push(c); continue }
      flush()
      const inside = inArticle || c.name === "article" || c.name === "main" || role(c) === "main"
      if (/^h[1-6]$/.test(c.name)) { const text = tidy(line(c, inside)).replace(/\n/g, " "); if (text) put(`${"#".repeat(Number(c.name[1]))} ${text}`) }
      else if (c.name === "pre") {
        const text = exact(c).replace(/^\n/, "").trimEnd(), fence = "`".repeat((text.match(/`+/g) ?? []).reduce((n, x) => Math.max(n, x.length + 1), 3))
        if (text) put(`${fence}\n${text}\n${fence}`)
      } else if (/^(?:ul|ol|menu|dir)$/.test(c.name)) put(list(c, inside))
      else if (c.name === "blockquote") put(parts(c, inside).join("\n\n").replace(/^/gm, "> "))
      else if (c.name === "dl") put(parts(c, inside).join("\n"))
      else if (c.name === "dd") put(parts(c, inside).join("\n").replace(/^/gm, "  "))
      else if (c.name === "table") { const rows = table(c, inside); if (rows === undefined) all(parts(c, inside)); else put(rows) }
      else if (c.name === "a") {
        const card = parts(c, inside), to = card.length ? address(c) : undefined // one that leads somewhere, and shows it: each link that is kept is in the text
        all(card)
        if (to !== undefined) out.push(to)
      } else if (c.name === "figure") all(captioned(c, () => parts(c, inside)))
      else all(parts(c, inside))
    }
    flush()
    return out
  }
  /** The same page in other languages, as on Wikipedia. Most of its links say in which. */
  function isLanguages(e: Element): boolean {
    const items = e.in.filter((c) => typeof c !== "string" && c.name === "li") as Element[]
    return items.length >= 5 && items.filter((i) => within(i).some((c) => c.name === "a" && c.attributes.has("hreflang"))).length > items.length * 0.8
  }
  function list(e: Element, inArticle: boolean): string {
    if (!loose && isLanguages(e)) return ""
    const number = (x: Element, key: string) => { const n = Number.parseInt(x.attributes.get(key) ?? "", 10); return Number.isNaN(n) ? undefined : n }, items: string[] = [], down = e.attributes.has("reversed")
    let n = number(e, "start") ?? (down ? e.in.filter((c) => typeof c !== "string" && c.name === "li").length : 1)
    for (const c of e.in) {
      const one = typeof c === "string" ? { name: "li", attributes: new Map(), in: [c] } : c
      if (left(one, inArticle)) continue
      const text = (one.name === "li" ? parts(one, inArticle) : parts({ name: "", attributes: new Map(), in: [one] }, inArticle)).join("\n")
      if (!text) continue
      if (e.name === "ol") n = number(one, "value") ?? n
      const mark = e.name === "ol" ? `${n}. ` : "- "
      n += down ? -1 : 1
      items.push(mark + text.replace(/\n(?=.)/g, `\n${" ".repeat(mark.length)}`))
    }
    return items.join("\n")
  }
  return { parts, links, pictures }
}

/** What a page says besides its pictures. */
export const withoutPictures = (text: string): string => text.replace(/\[picture \d+: [^\]]*\]/g, "").trim()

export function read(bytes: Uint8Array<ArrayBuffer>, { address, charset }: About): Read {
  const top = treeOf(textOf(bytes, charset))
  let title = "", base = address
  // `head` can be missing, so both are looked for in all of it.
  const find = (e: Element, inSvg: boolean): void => {
    for (const c of e.in) {
      if (typeof c === "string") continue
      if (c.name === "title" && !title && !inSvg) title = squeeze(c.in.join("")).trim()
      if (c.name === "base" && base === address && c.attributes.get("href")) base = URL.parse(c.attributes.get("href")!, address)?.href ?? address
      find(c, inSvg || c.name === "svg")
    }
  }
  find(top, false)
  const get = (from: Element, loose: boolean, inArticle: boolean) => { const w = writer(base, loose, address !== undefined), text = w.parts(from, inArticle).join("\n\n"); return { text, size: w.pictures.length ? withoutPictures(text).length : text.length, links: [...w.links], pictures: w.pictures } }
  const main = [...within(top)].filter((e) => e.name === "main" || role(e) === "main"), whole = get(top, false, false)
  let best = main.length === 1 ? get(main[0]!, false, true) : whole
  if (best.size < whole.size / 4) best = whole // its text is somewhere else
  if (best.size < 200) { const all = get(top, true, false); if (all.size > best.size * 2) best = all }
  return { ...(title ? { title } : {}), texts: best.text ? [{ text: best.text }] : [], links: best.links, ...(best.pictures.length ? { pictures: best.pictures } : {}) }
}
