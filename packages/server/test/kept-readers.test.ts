// What comes out of PDF, Word and Excel files, and what those that were made to
// do harm get to do: nothing.
import assert from "node:assert/strict"
import fs from "node:fs"
import http from "node:http"
import type { AddressInfo } from "node:net"
import { describe, test } from "node:test"
import zlib from "node:zlib"
import { Refused } from "../src/commands.ts"
import { readers, typeOf } from "../src/kept/types.ts"
import { readApart, type Limits } from "../src/long/apart.ts"
import { zipped } from "../src/zip.ts"
import { docx, links, office, p, page, pdf } from "./made.ts"

const read = (bytes: Buffer, o?: Limits) => readApart(readers[typeOf(bytes)]!, bytes, {}, new AbortController().signal, o)
const text = async (bytes: Buffer) => (await read(bytes)).texts.map((t) => t.text).join("")
const why = async (bytes: Buffer, o?: Limits) => read(bytes, o).then(() => "read", (e) => { assert.ok(e instanceof Refused, String(e)); return e.message })

describe("a PDF", { tags: ["file.read"] }, () => {
  test("its pages come with their numbers, lines and paragraphs", async () => {
    const [one, two] = (await read(pdf([page("The first line", "goes on (here)", "", "", "A new paragraph"), "", page("Third")]))).texts
    assert.deepEqual(one, { text: "The first line\ngoes on (here)\n\nA new paragraph\n\n", page: 1 })
    assert.deepEqual(two, { text: "Third\n\n", page: 3 })
  })
  test("words that are placed one by one on a line, and columns, stay apart", async () => {
    const at = (x: number, y: number, words: string) => `BT /F1 11 Tf ${x} ${y} Td (${words}) Tj ET`
    assert.equal(await text(pdf([[at(60, 780, "Hello"), at(120, 780, "world"), at(60, 766, "Tea"), at(320, 766, "3.50")].join(" ")])), "Hello world\nTea 3.50\n\n")
  })
  test("letters that only the library's own tables know", async () => {
    const font = "<</Type/Font/Subtype/Type0/BaseFont/Ryumin-Light/Encoding/90ms-RKSJ-H/DescendantFonts[<</Type/Font/Subtype/CIDFontType0/BaseFont/Ryumin-Light/CIDSystemInfo<</Registry(Adobe)/Ordering(Japan1)/Supplement 2>>/FontDescriptor<</Type/FontDescriptor/FontName/Ryumin-Light/Flags 4/FontBBox[0 0 1000 1000]/ItalicAngle 0/Ascent 800/Descent -200/CapHeight 700/StemV 80>>>>]>>"
    assert.equal(await text(pdf(["BT /F1 11 Tf 60 780 Td <89C692C0> Tj ET"], { font })), "家賃\n\n")
  })
  test("one with a password, a scan, a damaged one and one that takes too long say so", async () => {
    assert.equal(await why(fs.readFileSync(new URL("./files/password.pdf", import.meta.url))), "This PDF has a password. Save it without one and add it again.")
    assert.match(await why(pdf(["0 0 200 300 re f"])), /There is no text in this PDF, only pictures/)
    assert.equal(await why(Buffer.from("%PDF-1.7\nnothing of one follows")), "This PDF is damaged and can't be read.")
    assert.equal(await why(pdf([page("x")]), { ms: 1, megabytes: 512, output: 2 ** 20 }), "It couldn't be read: it takes too long.")
  })
  test("its scripts aren't run, and what it points to isn't opened", async (t) => {
    let came = 0
    const server = http.createServer((_, r) => { r.end("x") }).on("connection", () => { came++ })
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
    t.after(() => server.close())
    const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const bytes = pdf([page("Only this")], { more: [`<</S/JavaScript/JS(app.launchURL\\("${at}/script"\\); this.submitForm\\("${at}/form"\\))>>`], catalog: `/OpenAction 7 0 R/AA<</WC 7 0 R>>/Names<</JavaScript<</Names[(a) 7 0 R]>>>>/URI<</Base(${at})>>` })
    assert.equal(await text(bytes), "Only this\n\n")
    assert.equal(came, 0)
  })
})

describe("a Word file", { tags: ["file.read"] }, () => {
  const style = (id: string, name: string, rules = "", on = "") => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${on && `<w:basedOn w:val="${on}"/>`}<w:pPr>${rules}</w:pPr></w:style>`
  const styled = (id: string) => `<w:pStyle w:val="${id}"/>`, item = (list: number, level: number) => `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${list}"/></w:numPr>`
  const level = (n: number, as: string, says: string, more = "") => `<w:lvl w:ilvl="${n}"><w:start w:val="1"/><w:numFmt w:val="${as}"/>${more}<w:lvlText w:val="${says}"/></w:lvl>`
  test("headings in any language, numbers as Word shows them, lists and tables", async () => {
    const cell = (x: string, rules = "") => `<w:tc><w:tcPr>${rules}</w:tcPr>${x}</w:tc>`, row = (...cells: string[]) => `<w:tr>${cells.join("")}</w:tr>`
    const body = [
      p("Mietvertrag", styled("Titel")), p("Miete", styled("b1")), p("Höhe", styled("b2")), p("Frist", styled("b2")), p("Kaution", styled("b1")), p("Sonstiges", styled("b2")),
      p("One", item(2, 0)), p("Deeper", item(2, 1)), p("Two", item(2, 0)), p("Dot", item(3, 0)), p("Anew", item(4, 0)),
      `<w:tbl>${row(cell(p("Item")), cell(p("Price")))}${row(cell(p("Tea") + p("green | black")), cell(p("3")))}${row(cell(p("Both"), '<w:gridSpan w:val="2"/>'))}</w:tbl>`,
      `<w:tbl>${row(cell(p("Only places its text")))}</w:tbl>`,
    ].join("")
    const files = {
      "word/styles.xml": `<w:styles>${style("Titel", "Title")}${style("b1", "heading 1", `<w:outlineLvl w:val="0"/><w:numPr><w:numId w:val="1"/></w:numPr><w:pPrChange><w:pPr><w:outlineLvl w:val="5"/></w:pPr></w:pPrChange>`)}${style("b2", "heading 2", '<w:outlineLvl w:val="1"/>', "b1")}</w:styles>`,
      "word/numbering.xml": `<w:numbering><w:abstractNum w:abstractNumId="7">${level(0, "decimal", "§ %1", '<w:pStyle w:val="b1"/>')}${level(1, "decimal", "%1.%2", '<w:pStyle w:val="b2"/>')}</w:abstractNum><w:abstractNum w:abstractNumId="8">${level(0, "decimal", "%1.")}${level(1, "lowerLetter", "%2)")}</w:abstractNum><w:abstractNum w:abstractNumId="9">${level(0, "bullet", "\uf0b7")}</w:abstractNum>
        <w:num w:numId="1"><w:abstractNumId w:val="7"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="8"/></w:num><w:num w:numId="3"><w:abstractNumId w:val="9"/></w:num><w:num w:numId="4"><w:abstractNumId w:val="8"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/></w:lvlOverride></w:num></w:numbering>`,
    }
    const { type, texts } = await read(docx(body, files, [{ id: "a", kind: "styles", to: "styles.xml" }, { id: "b", kind: "numbering", to: "/word/numbering.xml" }]))
    assert.match(type!, /wordprocessingml/)
    assert.equal(texts.map((x) => x.text).join(""), `# Mietvertrag

# § 1 Miete

## 1.1 Höhe

## 1.2 Frist

# § 2 Kaution

## 2.1 Sonstiges

1. One
  a) Deeper
2. Two
- Dot
5. Anew

| Item | Price |
| --- | --- |
| Tea green \\| black | 3 |
| Both |  |

Only places its text`)
  })
  test("notes, comments, changes, links and what is hidden", async () => {
    const run = (x: string, rules = "") => `<w:r><w:rPr>${rules}</w:rPr>${x}</w:r>`, says = (x: string) => `<w:t xml:space="preserve">${x}</w:t>`
    const body = `<w:p>${run(says("The rent &amp; more&#8364;"))}${run('<w:footnoteReference w:id="2"/>')}${run(says(" secret"), "<w:vanish/>")}${run(says(" shown"), '<w:vanish w:val="0"/>')}<w:del>${run("<w:delText>old</w:delText>")}</w:del><w:ins>${run(says(" new"))}</w:ins><w:moveFrom>${run(says("moved"))}</w:moveFrom>${run("<w:tab/>" + says("after"))}</w:p>
      <w:p><w:hyperlink r:id="l">${run(says("the site"))}</w:hyperlink><mc:AlternateContent><mc:Choice>${run(`<w:txbxContent>${p("In a box")}</w:txbxContent>`)}</mc:Choice><mc:Fallback>${run(`<w:txbxContent>${p("In a box")}</w:txbxContent>`)}</mc:Fallback></mc:AlternateContent>${run('<w:commentReference w:id="0"/>')}</w:p>`
    const got = await text(docx(body, { "word/f.xml": `<w:footnotes><w:footnote w:id="0"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:id="2">${p("Without heating")}</w:footnote></w:footnotes>`, "word/c.xml": `<w:comments><w:comment w:id="0" w:author="Ben">${p("Really?")}</w:comment></w:comments>`, "word/h.xml": `<w:hdr>${p("Garden Street 5")}</w:hdr>`, "word/n.xml": `<w:ftr>${p("3")}</w:ftr>` },
      [{ id: "f", kind: "footnotes", to: "f.xml" }, { id: "c", kind: "comments", to: "c.xml" }, { id: "h", kind: "header", to: "h.xml" }, { id: "n", kind: "footer", to: "n.xml" }, { id: "l", kind: "hyperlink", to: "https://example.org/a(b)", outside: true }]))
    assert.equal(got, `The rent & more€[footnote 2] shown new\tafter

In a box

[the site](https://example.org/a%28b%29)[comment 0]

[footnote 2] Without heating

[comment 0, Ben] Really?

[header of the pages] Garden Street 5`)
  })
  test("what a style hides, and links in the notes, which have codes of their own", async () => {
    const style = (kind: string, id: string, rest: string) => `<w:style w:type="${kind}" w:styleId="${id}">${rest}</w:style>`, vanish = "<w:rPr><w:vanish/></w:rPr>", run = (x: string, rules = "") => `<w:r><w:rPr>${rules}</w:rPr><w:t xml:space="preserve">${x}</w:t></w:r>`, link = (x: string) => `<w:p><w:hyperlink r:id="l">${run(x)}</w:hyperlink></w:p>`
    const body = `<w:p>${run("Seen")}${run(" by its own style", '<w:rStyle w:val="Under"/>')}${run(" again")}</w:p><w:p><w:pPr><w:pStyle w:val="Note"/></w:pPr>${run("all of it")}${run("But this", '<w:vanish w:val="0"/>')}</w:p>${link("body")}`
    assert.equal(await text(docx(body, {
      "word/s.xml": `<w:styles>${style("character", "Gone", vanish)}${style("character", "Under", '<w:basedOn w:val="Gone"/>')}${style("paragraph", "Note", vanish)}</w:styles>`,
      "word/f.xml": `<w:footnotes><w:footnote w:id="1">${link("note")}</w:footnote></w:footnotes>`, "word/_rels/f.xml.rels": links([{ id: "l", kind: "hyperlink", to: "https://example.org/note", outside: true }]),
      "word/h.xml": `<w:hdr>${link("top")}</w:hdr>`,
    }, [{ id: "s", kind: "styles", to: "s.xml" }, { id: "f", kind: "footnotes", to: "f.xml" }, { id: "h", kind: "header", to: "h.xml" }, { id: "l", kind: "hyperlink", to: "https://example.org/body", outside: true }])), `Seen again

But this

[body](https://example.org/body)

[footnote 1] [note](https://example.org/note)

[header of the pages] top`)
  })
  test("one that unpacks to 10 GB, says that it does, or points to a file or an address: nothing is opened", async (t) => {
    // 16 MB of zeros, 640 times. It says that it is small.
    const some = zlib.deflateRawSync(Buffer.alloc(16 * 2 ** 20), { finishFlush: zlib.constants.Z_FULL_FLUSH }), bomb = Buffer.concat([...Array<Buffer>(640).fill(some), Buffer.from([3, 0])])
    const small = docx(p("x")), name = Buffer.from("word/document.xml"), at = small.indexOf(name) - 30, from = at + 30 + name.length, packed = small.readUInt32LE(at + 18), end = small.length - 22, list = small.readUInt32LE(end + 16)
    const swap = (size: number) => {
      const b = Buffer.concat([small.subarray(0, from), bomb, small.subarray(from + packed)]), more = bomb.length - packed
      b.writeUInt32LE(list + more, b.length - 22 + 16)
      for (let e = list + more; e < b.length - 22; e += 46 + b.readUInt16LE(e + 28) + b.readUInt16LE(e + 30) + b.readUInt16LE(e + 32)) {
        const where = b.readUInt32LE(e + 42)
        if (where > at) b.writeUInt32LE(where + more, e + 42)
        if (where === at) { b.writeUInt16LE(8, e + 10); b.writeUInt32LE(bomb.length, e + 20); b.writeUInt32LE(size, e + 24) }
      }
      return b
    }
    assert.match(await why(swap(1000)), /damaged/)
    assert.match(await why(swap(4 * 2 ** 30 - 2)), /unpacks to more than Fenir can take/)

    let came = 0
    const server = http.createServer((_, r) => { r.end("x") }).on("connection", () => { came++ })
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
    t.after(() => server.close())
    const there = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, file = new URL("./made.ts", import.meta.url).href
    const xml = `<?xml version="1.0"?><!DOCTYPE w:document [<!ENTITY a SYSTEM "${file}"><!ENTITY b SYSTEM "${there}">]><w:document><w:body>${p("Before &a;&b; after")}</w:body></w:document>`
    const uses = [{ id: "a", kind: "footnotes", to: file, outside: true }, { id: "b", kind: "header", to: there, outside: true }, { id: "c", kind: "endnotes", to: "../../../../../../etc/passwd" }, { id: "d", kind: "attachedTemplate", to: there, outside: true }]
    assert.equal(await text(docx("", { "word/document.xml": xml }, uses)), "Before &a;&b; after")
    assert.equal(came, 0)
  })
  test("other files that are zip files too are told apart, and a damaged one says so", async () => {
    for (const other of [zipped([{ path: "a.txt", data: Buffer.from("a") }]), office("ppt/p.xml", { "ppt/p.xml": "<p:presentation/>" }), office("xl/workbook.bin", { "xl/workbook.bin": "\0" })]) assert.match(await text(other), /^An archive with /)
    assert.match(await why(docx(p("x")).subarray(0, 200)), /damaged/)
    for (const odd of ["<w:p", "<w:p a='", "<w:p><w:t>x", "</w:p></w:tc></w:tbl>", "<!--", "<w:tc></w:tr></w:tbl>"]) await why(docx(odd)) // it ends, whatever comes of it
  })
})

describe("an Excel file", { tags: ["file.read"] }, () => {
  test("its sheets, cells and what its formulas came to, with days as days", async () => {
    const sheet = (rows: string) => `<worksheet><sheetData>${rows}</sheetData></worksheet>`
    const got = await read(office("xl/workbook.xml", {
      "xl/workbook.xml": `<workbook><sheets><sheet name="Costs &amp; more" sheetId="1" r:id="s1"/><sheet name="Old" sheetId="2" state="hidden" r:id="s2"/><sheet name="Out" sheetId="3" r:id="s3"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": links([{ id: "s1", kind: "worksheet", to: "worksheets/a.xml" }, { id: "s2", kind: "worksheet", to: "/xl/worksheets/b.xml" }, { id: "s3", kind: "worksheet", to: "file:///etc/passwd", outside: true }, { id: "t", kind: "sharedStrings", to: "s.xml" }, { id: "y", kind: "styles", to: "y.xml" }]),
      "xl/s.xml": `<sst><si><t>Item</t></si><si><r><t>Pr</t></r><r><t>ice |</t></r><rPh><t>no</t></rPh></si></sst>`,
      "xl/y.xml": `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="[$-407]d\\.\\ mmm\\ yyyy;@"/><numFmt numFmtId="165" formatCode="0.0&quot;days&quot;"/><numFmt numFmtId="166" formatCode="[h]:mm"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/><xf numFmtId="10"/><xf numFmtId="22"/><xf numFmtId="20"/></cellXfs></styleSheet>`,
      "xl/worksheets/a.xml": sheet(`<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>Tea\ngreen</t></is></c><c r="B3"><f>B1+1</f><v>0.30000000000000004</v></c><c r="C3" s="1"><v>46085</v></c><c r="D3" s="2"><v>3</v></c><c r="E3" s="3"><v>1.25</v></c><c r="F3" s="4"><v>0.125</v></c><c r="G3" s="5"><v>46085.604166666664</v></c><c r="H3" s="6"><v>0.5</v></c></row>
        <row r="4"><c r="B4"><f>SUM(B1:B3)</f></c><c r="C4" t="b"><v>1</v></c><c r="D4" t="e"><v>#DIV/0!</v></c><c r="E4" t="str"><f>A1</f><v>Item</v></c></row><row r="5"/><row r="6"><c r="A6"/><c r="XFC6"><v>7</v></c><c r="XFD6"><v>8</v></c></row>
        <row r="7"><c r="A7" s="6"><v>1.5</v></c><c r="B7" t="b"><f>A1=1</f><v></v></c><c r="C7" t="s"><f>A1</f></c></row>`),
      "xl/worksheets/b.xml": sheet(`<row><c><v>1</v></c><c><v>2</v></c></row>`),
    }))
    assert.match(got.type!, /spreadsheetml/)
    assert.equal(got.texts.map((t) => t.text).join(""), `## Sheet: Costs & more

| Row | A | B | C | D | E | F | G | H |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Item | Price \\| |
| 3 | Tea green | 0.3 | 2026-03-04 | 3 | 30:00:00 | 12.5% | 2026-03-04 14:30 | 12:00 |
| 4 |  | =SUM(B1:B3) | TRUE | #DIV/0! | Item |
| 6 | XFC: 7 | XFD: 8 |
| 7 | 12:00 | =A1=1 | =A1 |

## Sheet: Old (hidden)

| Row | A | B |
| --- | --- | --- |
| 1 | 1 | 2 |

## Sheet: Out

Nothing is in its cells.`)
  })
  test("a long text that is in very many cells is stopped", async () => {
    const cells = Array.from({ length: 3000 }, (_, i) => `<row r="${i + 1}"><c t="s"><v>0</v></c></row>`).join("")
    assert.match(await why(office("xl/workbook.xml", { "xl/workbook.xml": `<workbook><sheets><sheet name="a" r:id="s"/></sheets></workbook>`, "xl/_rels/workbook.xml.rels": links([{ id: "s", kind: "worksheet", to: "a.xml" }, { id: "t", kind: "sharedStrings", to: "s.xml" }]), "xl/s.xml": `<sst><si><t>${"x".repeat(32_000)}</t></si></sst>`, "xl/a.xml": `<worksheet><sheetData>${cells}</sheetData></worksheet>` })), /too much text/)
  })
})
