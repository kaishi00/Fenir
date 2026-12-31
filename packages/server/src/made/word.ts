// Makes a Word file (.docx) out of Markdown. A small writer of our own: only
// what Markdown has, with Word's own styles, so that it can be changed there.
import { zipped } from "../zip.ts"
import { titleIn, wordsOf, type Block, type Run } from "./markdown.ts"
import { attribute, contents, head, package_, properties, related, words, type Paper } from "./office.ts"

const w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
/** A twentieth of a point, which Word counts in. */
const point = 20, inch = 1440, margin = inch, step = 360
const rightToLeft = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u
/** By the first letter that says so. */
const fromRight = (text: string) => { const first = /\p{L}/u.exec(text)?.[0]; return first !== undefined && rightToLeft.test(first) }
/** Word asks for a font of its own for these, and the letters of one look wrong in the language of another. */
const eastern = (text: string) => (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) ? "Yu Gothic" : /\p{Script=Hangul}/u.test(text) ? "Malgun Gothic" : "Microsoft YaHei")

const style = (id: string, name: string, paragraph: string, run: string, more = "") => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/>${more}<w:qFormat/><w:pPr>${paragraph}</w:pPr><w:rPr>${run}</w:rPr></w:style>`
const sizes = [20, 16, 13, 12, 11, 11]
const styles = (east: string) => `${head}<w:styles ${w}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="${east}" w:cs="Arial"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="${7 * point}" w:line="269" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
${sizes.map((size, i) => style(`Heading${i + 1}`, `heading ${i + 1}`, `<w:keepNext/><w:keepLines/><w:spacing w:before="${(i ? 14 : 6) * point}" w:after="${5 * point}"/><w:outlineLvl w:val="${i}"/>`, `<w:b/><w:bCs/><w:sz w:val="${size * 2}"/><w:szCs w:val="${size * 2}"/>`, '<w:next w:val="Normal"/>')).join("\n")}
${style("ListParagraph", "List Paragraph", `<w:spacing w:after="${3 * point}"/>`, "")}
${style("Quote", "Quote", "", '<w:i/><w:iCs/><w:color w:val="555555"/>')}
${style("Code", "Code", '<w:keepLines/><w:shd w:val="clear" w:color="auto" w:fill="F3F3F6"/><w:spacing w:line="240" w:lineRule="auto"/>', '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/><w:szCs w:val="19"/>')}
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="4B3BB3"/><w:u w:val="single"/></w:rPr></w:style>
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:tblPr><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="BFBFC8"/>`).join("")}</w:tblBorders><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
</w:styles>`

/** Word gives nine levels. */
const levels = Array.from({ length: 9 }, (_, i) => i), bullets = ["•", "◦", "▪"]
const listOf = (id: number, level: (i: number) => string) => `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${levels.map((i) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/>${level(i)}<w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${(i + 1) * step}" w:hanging="${step}"/></w:pPr></w:lvl>`).join("")}</w:abstractNum>`

export function word(blocks: Block[], name: string, { wide, high }: Paper): Buffer {
  const links = new Map<string, string>(), starts: { level: number; start: number }[] = [], text = JSON.stringify(blocks), room = Math.round((wide - 144) * point)
  const linkTo = (address: string) => links.getOrInsertComputed(address, () => `rId${links.size + 10}`)

  function run(r: Run, right: boolean, bold = false): string {
    const looks = `${r.link ? '<w:rStyle w:val="Hyperlink"/>' : ""}${r.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>' : ""}${r.bold || bold ? "<w:b/><w:bCs/>" : ""}${r.italic ? "<w:i/><w:iCs/>" : ""}${r.struck ? "<w:strike/>" : ""}${right && rightToLeft.test(r.text) ? "<w:rtl/>" : ""}`
    const inner = `<w:r>${looks && `<w:rPr>${looks}</w:rPr>`}${r.line ? "<w:br/>" : ""}${r.text.split("\n").map((line) => line.split("\t").map((t) => (t ? `<w:t xml:space="preserve">${words(t)}</w:t>` : "")).join("<w:tab/>")).join("<w:br/>")}</w:r>`
    return r.link ? `<w:hyperlink r:id="${linkTo(r.link)}">${inner}</w:hyperlink>` : inner
  }
  /** `rules`: how it stands, in the order that Word wants. `after`: what has to come later than its direction. */
  function paragraph(runs: Run[], o: { style?: string; rules?: string; after?: string; bold?: boolean } = {}): string {
    const right = fromRight(wordsOf(runs)), rules = `${o.style ? `<w:pStyle w:val="${o.style}"/>` : ""}${o.rules ?? ""}${right ? "<w:bidi/>" : ""}${o.after ?? ""}`
    return `<w:p>${rules && `<w:pPr>${rules}</w:pPr>`}${runs.map((r) => run(r, right, o.bold)).join("")}</w:p>`
  }
  /** `level`: how many lists it is in. `left`: how far in it stands. */
  function put(all: Block[], level = 0, left = 0, style?: string): string {
    const after = left ? { after: `<w:ind w:left="${left}"/>` } : {}
    return all.map((b): string => {
      switch (b.kind) {
        case "heading": return paragraph(b.runs, { style: `Heading${b.level}`, ...after })
        case "text": return paragraph(b.runs, { ...(style ? { style } : level ? { style: "ListParagraph" } : {}), ...after })
        case "code": return paragraph([{ text: b.text }], { style: "Code", ...after })
        case "line": return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BFBFC8"/></w:pBdr></w:pPr></w:p>'
        case "quote": return put(b.blocks, level, left + step, "Quote")
        case "table": {
          // By how much is in each column, within what looks right. Word makes them fit from there.
          const most = b.sides.map((_, i) => Math.min(60, Math.max(6, ...b.rows.map((r) => wordsOf(r[i]!).length)))), sum = most.reduce((x, y) => x + y, 0), widths = most.map((n) => Math.floor((room - left) * n / sum))
          return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/>${fromRight(wordsOf(b.rows[0]!.flat())) ? "<w:bidiVisual/>" : ""}<w:tblW w:w="${room - left}" w:type="dxa"/>${left ? `<w:tblInd w:w="${left}" w:type="dxa"/>` : ""}</w:tblPr><w:tblGrid>${widths.map((x) => `<w:gridCol w:w="${x}"/>`).join("")}</w:tblGrid>${b.rows.map((r, n) =>
            `<w:tr><w:trPr><w:cantSplit/>${n ? "" : "<w:tblHeader/>"}</w:trPr>${r.map((c, i) => `<w:tc><w:tcPr><w:tcW w:w="${widths[i]}" w:type="dxa"/>${n ? "" : '<w:shd w:val="clear" w:color="auto" w:fill="F0F0F5"/>'}</w:tcPr>${paragraph(c, { bold: !n, ...(b.sides[i] === "left" ? {} : { after: `<w:jc w:val="${b.sides[i]}"/>` }) })}</w:tc>`).join("")}</w:tr>`).join("")}</w:tbl><w:p><w:pPr><w:spacing w:after="0" w:line="${7 * point}" w:lineRule="exact"/></w:pPr></w:p>`
        }
        case "list": {
          const at = Math.min(level, 8), number = b.start === undefined ? 1 : starts.push({ level: at, start: b.start }) + 1, inside = left + step
          return b.items.map(({ box, blocks: [first, ...rest] }) => {
            const own = first?.kind === "text" ? first.runs : [], more = first && first.kind !== "text" ? [first, ...rest] : rest
            return paragraph(box === undefined ? own : [{ text: `${box ? "☒" : "☐"}${b.start === undefined ? "\t" : " "}` }, ...own], { style: style ?? "ListParagraph", ...(box === undefined || b.start !== undefined ? { rules: `<w:numPr><w:ilvl w:val="${at}"/><w:numId w:val="${number}"/></w:numPr>` } : {}), after: `<w:ind w:left="${inside}" w:hanging="${step}"/>` }) + put(more, level + 1, inside, style)
          }).join("")
        }
      }
    }).join("\n")
  }

  const body = put(blocks), title = titleIn(blocks) ?? name
  const document = `${head}<w:document ${w}><w:body>${body}<w:sectPr><w:pgSz w:w="${Math.round(wide * point)}" w:h="${Math.round(high * point)}"/><w:pgMar w:top="${margin}" w:right="${margin}" w:bottom="${margin}" w:left="${margin}" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`
  const numbering = `${head}<w:numbering ${w}>${listOf(0, (i) => `<w:numFmt w:val="bullet"/><w:lvlText w:val="${bullets[i % 3]}"/>`)}${listOf(1, (i) => `<w:numFmt w:val="decimal"/><w:lvlText w:val="%${i + 1}."/>`)}<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${
    starts.map(({ level, start }, i) => `<w:num w:numId="${i + 2}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="${level}"><w:startOverride w:val="${start}"/></w:lvlOverride></w:num>`).join("")}</w:numbering>`
  const kind = "application/vnd.openxmlformats-officedocument.wordprocessingml"
  return zipped([
    contents({ "/word/document.xml": `${kind}.document.main+xml`, "/word/styles.xml": `${kind}.styles+xml`, "/word/numbering.xml": `${kind}.numbering+xml` }),
    package_("word/document.xml"), properties(title),
    { path: "word/document.xml", data: Buffer.from(document) }, { path: "word/styles.xml", data: Buffer.from(styles(attribute(eastern(text)))) }, { path: "word/numbering.xml", data: Buffer.from(numbering) },
    related("word/_rels/document.xml.rels", [["rId1", "styles", "styles.xml"], ["rId2", "numbering", "numbering.xml"], ...[...links].map(([to, id]): [string, string, string, true] => [id, "hyperlink", to, true])]),
  ])
}
