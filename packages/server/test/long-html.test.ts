import assert from "node:assert/strict"
import fs from "node:fs"
import { test } from "node:test"
import { gunzipSync } from "node:zlib"
import { read } from "../src/long/html.ts"

const bytes = (x: string) => new TextEncoder().encode(x)
const text = (x: string, address = "https://example.org/a/b") => read(bytes(x), { address }).texts[0]?.text ?? ""
function same(cases: Record<string, string>) { for (const [page, want] of Object.entries(cases)) assert.equal(text(page), want, page) }

test("headings, paragraphs, lists, tables, code and links", () => same({
  "<h2>One\n two</h2><p>A  b<br>c<p>d": "## One two\n\nA b\nc\n\nd",
  "<ul><li>a<li>b<ol start=3><li>c<li><p>d<p>e</ol></ul>": "- a\n- b\n  3. c\n  4. d\n     e",
  "<ol reversed><li>a<li>b<li value=7>c<li>d</ol>": "4. a\n3. b\n7. c\n6. d",
  "<dl><dt>Bean<dd>A plant<dt>Pea<dd>Another</dl>": "Bean\n  A plant\nPea\n  Another",
  "<blockquote><p>a<p>b</blockquote>": "> a\n> \n> b",
  "<table><caption>Prices</caption><tr><th>What<th>Cost<tr><td>a|b<td>1<br>2</table>": "Prices\n\n| What | Cost |\n| --- | --- |\n| a\\|b | 1 2 |",
  "<table><tr><th>a<th colspan=2>b<tr><td rowspan=2>c<td>1<td>2<tr><td>3<td>4</table>": "| a | b |  |\n| --- | --- | --- |\n| c | 1 | 2 |\n|  | 3 | 4 |",
  "<table><tr><td><h2>Only</h2><td><p>places</table>": "## Only\n\nplaces",
  "<pre>\nif (a &lt; b) {\n    <b>go</b>()\n}\n</pre>": "```\nif (a < b) {\n    go()\n}\n```",
  "<pre>a ``` b</pre>": "````\na ``` b\n````",
  "<p>Use <code>a</code> at 10<sup>6</sup>, H<sub>2</sub>O": "Use `a` at 10^6, H2O",
  "<p>See <a href='../c?x=1&amp;y=2#z'>this </a>and <a href=https://example.org/>https://example.org/</a>": "See [this](https://example.org/c?x=1&y=2#z) and https://example.org/",
  "<p><a href=/f(1)>x</a> <a href='#top'>up</a> <a href='javascript:go()'>run</a> <a href='mailto:a@example.org'>mail</a>": "[x](https://example.org/f%281%29) up run mail",
  "<a href=/card><h3>Card</h3><div>Its text</div></a>": "### Card\n\nIts text\n\nhttps://example.org/card",
  "<div>a<div>b</div>c</div><span>d</span> <i>e</i>": "a\n\nb\n\nc\n\nd e",
}))

test("the pictures of a page get a number, and signs, buttons and decorations are left out", { tags: ["web.picture"] }, () => {
  const page = `<p>Beans <img src=/a.jpg alt="A [red] bean"> grow.</p><a href=/large><img src=b.png srcset="b-1.png 400w, b-2.png 1200w, b-3.png 3000w" alt="The garden"></a>
    <figure><img data-src=/c.webp src="data:image/gif;base64,AA"><figcaption>In May <a href=/x>there</a></figcaption></figure><img src=/a.jpg alt="Again">
    <img src=/garden%20plan.jpg><img src=/line.jpg alt=""><img src=/count?id=7><img src=/icon.png alt="Search" width=16><img src=/logo.svg alt="Our logo"><img src="javascript:go()" alt="Nothing here"><p>End`
  const got = read(bytes(page), { address: "https://example.org/a/b" })
  assert.equal(got.texts[0]!.text, "Beans [picture 1: A red bean] grow.\n\n[picture 2: The garden]\n\n[picture 3: In May there]\n\nIn May [there](https://example.org/x)\n\n[picture 1: Again] [picture 4: file garden plan.jpg]\n\nEnd")
  assert.deepEqual(got.pictures!.map((p) => p.address), ["https://example.org/a.jpg", "https://example.org/a/b-2.png", "https://example.org/c.webp", "https://example.org/garden%20plan.jpg"])
  assert.equal(read(bytes(Array.from({ length: 40 }, (_, i) => `<img src=/${i}.jpg alt="Number ${i}">`).join("")), { address: "https://example.org/" }).pictures!.length, 40)
})

test("unusual pictures: their sizes, captions, links and places", { tags: ["web.picture"] }, () => {
  const of = (page: string) => { const r = read(bytes(page), { address: "https://example.org/" }); return { text: r.texts[0]?.text ?? "", at: r.pictures?.map((p) => p.address.replace("https://example.org/", "")), links: r.links } }
  // Sizes without a number, one that can't be shown, and a very long one, which takes no time.
  assert.deepEqual(of('<img alt="A bean" srcset="a.jpg, b.jpg 3x">').at, ["b.jpg"])
  assert.deepEqual(of('<img alt="A bean" srcset="a.jpg">').at, ["a.jpg"])
  assert.deepEqual(of('<img alt="A bean" srcset="a,1.jpg 500w,b.svg 1200w" src=c.jpg>').at, ["a,1.jpg"])
  const began = performance.now()
  assert.deepEqual(of(`<img alt="A bean" srcset="data:image/png;base64,${"A".repeat(400_000)}" src=c.jpg>`).at, ["c.jpg"])
  assert.ok(performance.now() - began < 2000)
  assert.equal(of("<figure><img src=a.jpg><figcaption>Red<br>bean</figcaption></figure>").text, "[picture 1: Red bean]\n\nRed\nbean")
  assert.match(of("<figure><figure><img src=in.jpg><figcaption>The inner one</figcaption></figure><img src=out.jpg><figcaption>The outer one</figcaption></figure>").text, /1: The inner one\][^]*2: The outer one\]/)
  assert.match(of("<table><tr><th>Kind<th>Look<tr><td>Red<td><figure><img src=a.jpg><figcaption>A red bean</figcaption></figure></table>").text, /\[picture 1: A red bean\]/)
  // A link that isn't in the text can't be followed either.
  assert.deepEqual(of('<p><a href=/x><img src=a.jpg alt="A bean"></a> <a href=/y>[picture 7: words]</a>').links, ["https://example.org/y"])
  // What is said of pictures is no text of the page, and a file's can't be shown.
  const shots = Array.from({ length: 9 }, (_, i) => `<img src=${i}.jpg alt="A long name of a picture, number ${i}">`).join("")
  assert.match(of(`<main>${shots}</main><div>${"What it is about. ".repeat(30)}</div>`).text, /What it is about/)
  assert.deepEqual(read(bytes('<base href="https://example.org/"><p>Beans<img src=a.jpg alt="A bean">'), {}), { texts: [{ text: "Beans" }], links: [] })
})

test("no scripts, styles, menus or hidden parts", () => {
  const long = "<p>What the page is about, in a sentence that is long enough. ".repeat(6)
  for (const gone of ["<script>if (a<b) '</p>gone'</script>", "<style>gone{}</style>", "<nav>gone</nav>", "<div role=navigation>gone</div>", "<header>gone</header>", "<footer>gone</footer>", "<aside>gone</aside>", "<p hidden>gone</p>", "<p style='color:red; display: none'>gone</p>",
    "<p style=visibility:hidden>gone</p>", "<p style='font-size:0'>gone</p>", "<div aria-hidden=true>gone</div>", "<template>gone</template>", "<noscript>gone</noscript>", "<!-- gone -->", "<!-- > gone -->", "<svg><title>gone</title><text>gone</text></svg>", "<button>gone</button>", "<select><option>gone</select>", "<textarea><p>gone</textarea>", "<dialog>gone</dialog>", "<iframe><p>gone</iframe>"])
    assert.equal(text(long + gone + "<p>end").includes("gone"), false, gone)
  // What is around an article isn't the article's own.
  assert.equal(text(`<div>gone</div><main><header><h1>Title</h1></header>${long}<footer>Written in May</footer><nav>gone</nav></main>`).replace(/What.*\n\n/g, ""), "# Title\n\nWritten in May")
  // A page of nothing but links still says something, and what is hidden stays hidden.
  assert.equal(text("<nav><a href=/x>One</a></nav><p hidden>gone"), "[One](https://example.org/x)")
})

test("characters", () => {
  same({
    "<p>&amp;lt; &eacute;&#233;&#xE9; &#150; &hellip; &nosuch; &#0; a&nbsp;b & c < d": "&lt; ééé – … &nosuch; � a b & c < d",
    "<p><a href='?a=1&copy=2'>x</a>": "[x](https://example.org/a/b?a=1&copy=2)",
  })
  const latin = Uint8Array.from("<p>caf\xe9 \x96", (c) => c.charCodeAt(0)), said = Uint8Array.from('<meta charset="iso-8859-2"><p>\xb1', (c) => c.charCodeAt(0))
  assert.equal(read(latin, {}).texts[0]?.text, "café –")
  assert.equal(read(said, {}).texts[0]?.text, "ą")
  assert.equal(read(said, { charset: "iso-8859-1" }).texts[0]?.text, "±")
  assert.equal(read(Uint8Array.from([0xff, 0xfe, 0x3c, 0, 0x70, 0, 0x3e, 0, 0x42, 0x30]), { charset: "nosuch" }).texts[0]?.text, "あ")
})

test("the title, the base address and each address it leads to, once", () => {
  assert.deepEqual(read(bytes("<title> A &amp;\n B </title><base href='https://other.example/x/'><p><a href=y>1</a><a href=y>2</a>"), { address: "https://example.org/" }), { title: "A & B", texts: [{ text: "[1](https://other.example/x/y)[2](https://other.example/x/y)" }], links: ["https://other.example/x/y"] })
  assert.deepEqual(read(bytes("<p><a href=y>1</a>"), {}), { texts: [{ text: "1" }], links: [] })
  // A link that shows nothing isn't kept: each address that is has to be in the text, where a forget looks.
  assert.deepEqual(read(bytes("<p>Beans</p><a href=y><div><img src=x></div></a><p><a href=z><img src=x></a>"), { address: "https://example.org/" }), { texts: [{ text: "Beans" }], links: [] })
  assert.deepEqual(read(bytes(""), {}), { texts: [], links: [] })
})

test("a page may leave out its head, its body or their ends", () => same({
  "<html><head><title>x</title><meta name=a><p>a": "a",
  "<head><title>x</title><body><h1>a</h1>b": "# a\n\nb",
  "<head><title>x</title>a": "a",
  "<head><noscript><p>gone</noscript><link rel=x></head><p>a": "a",
}))

test("a link's address is the same in the text and in the list", () => {
  const { texts, links } = read(bytes("<p><a href='/f(1)'>x</a>"), { address: "https://example.org/" })
  assert.equal(texts[0]!.text, `[x](${links![0]})`)
})

test("broken and hostile pages are read in a moment", () => {
  same({ "<p>a<b": "a", "<p>a</b></div>b": "ab", "<p a='": "", "<!-- <p>a": "", "<script>": "", "<p x=\"a>b\" y>c": "c", "<p>1 <2": "1 <2", "<table><tr><td>a</div>b<td>c<tr><td>d<td>e</table>f": "| ab | c |\n| --- | --- |\n| d | e |\n\nf" })
  same({ "<constructor>a</constructor><tostring>b<valueOf x=1>c": "abc" })
  const n = 200_000, began = performance.now()
  for (const page of ["<div>".repeat(n), "<b>".repeat(n) + "x", "<table><tr><td>".repeat(n / 10), "<ul><li>".repeat(n / 10) + "x", "<a b='".repeat(n), "<!--".repeat(n), "<script>".repeat(n), "&".repeat(n), "<".repeat(n), "<p " + " ".repeat(n) + "a", "</b>".repeat(n), "<p>a".repeat(n), `<pre>${"` ".repeat(n)}`, `<table>${"<tr><td>a<td>b".repeat(n)}`, `<table><tr><td><h1>a</h1>${"<p>a".repeat(n)}`]) text(page)
  assert.ok(performance.now() - began < 20_000, `${performance.now() - began} ms`)
})

test("the list of a page's other languages is left out", () => {
  const long = "<p>What the page is about, in a sentence that is long enough. ".repeat(6), list = (n: number, more: string) => `<ul>${Array.from({ length: n }, (_, i) => `<li><a href=/${i} ${more}>Word ${i}</a>`).join("")}</ul>`
  const page = (rest: string) => read(bytes(long + rest), { address: "https://example.org/" })
  assert.deepEqual([page(list(20, "hreflang=de")).links, page(list(20, "")).links!.length, page(list(3, "hreflang=de")).links!.length], [[], 20, 3])
})

/** Real pages, see pages/README.md: what has to be there, and what is around it. */
const real: Record<string, { at: string; has: string[]; not: string[] }> = {
  "wikipedia-de": { at: "https://de.wikipedia.org/wiki/Gartenbohne", has: ["# Gartenbohne", "Phaseolus vulgaris", "## "], not: ["Žemaitėška", "Quelltext anzeigen\n", "Spezialseiten"] },
  govuk: { at: "https://www.gov.uk/renew-adult-passport", has: ["# Renew or replace your adult passport", "You must be aged 16 or over"], not: ["Accept additional cookies", "Crown copyright"] },
  usa: { at: "https://www.usa.gov/passport", has: ["# U.S. passports", "## Apply for a new adult passport"], not: ["Here's how you know"] },
}
test("real pages give their main text without what is around it", () => {
  for (const [name, { at, has, not }] of Object.entries(real)) {
    const got = read(new Uint8Array(gunzipSync(fs.readFileSync(new URL(`./pages/${name}.html.gz`, import.meta.url)))), { address: at }).texts[0]!.text
    for (const x of has) assert.ok(got.includes(x), `${name} has no "${x}"`)
    for (const x of not) assert.ok(!got.includes(x), `${name} has "${x}"`)
  }
})
