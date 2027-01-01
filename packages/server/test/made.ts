// Makes the PDF, Word and Excel files that the tests add.
import { zipped } from "../src/zip.ts"

/** `pages`: what is drawn on each, as PDF writes it. `font`, `more`: other objects, and what the catalog says beside its pages. */
export function pdf(pages: string[], { font = "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>", more = [], catalog = "", fill = 0 }: { font?: string; more?: string[]; catalog?: string; fill?: number } = {}): Buffer {
  const objects = [`<</Type/Catalog/Pages 2 0 R${catalog}>>`, `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ")}]>>`, font, `<<>>`]
  for (const [i, p] of pages.entries()) objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>>>/Contents ${6 + i * 2} 0 R>>`, `<</Length ${Buffer.byteLength(p, "latin1")}>>stream\n${p}\nendstream`)
  objects.push(...more)
  if (fill) objects.push(`<</Length ${fill}>>stream\n${"x".repeat(fill)}\nendstream`)
  const parts = ["%PDF-1.7\n"], at: number[] = []
  let size = parts[0]!.length
  for (const [i, o] of objects.entries()) { const p = `${i + 1} 0 obj\n${o}\nendobj\n`; at.push(size); parts.push(p); size += Buffer.byteLength(p, "latin1") }
  parts.push(`xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size ${at.length + 1}/Root 1 0 R>>\nstartxref\n${size}\n%%EOF\n`)
  return Buffer.from(parts.join(""), "latin1")
}
/** Lines of text below each other. */
export const page = (...lines: string[]) => `BT /F1 11 Tf 14 TL 60 780 Td ${lines.map((l) => `(${l.replace(/[\\()]/g, "\\$&")}) Tj T*`).join(" ")} ET`

const kinds = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
export type Link = { id: string; kind: string; to: string; outside?: boolean }
export const links = (all: Link[]) => `<?xml version="1.0"?><Relationships>${all.map((l) => `<Relationship Id="${l.id}" Type="${kinds}/${l.kind}" Target="${l.to}"${l.outside ? ' TargetMode="External"' : ""}/>`).join("")}</Relationships>`
export const office = (main: string, files: Record<string, string>) => zipped(Object.entries({ "_rels/.rels": links([{ id: "r1", kind: "officeDocument", to: main }]), ...files }).map(([path, text]) => ({ path, data: Buffer.from(text) })))
export const docx = (body: string, files: Record<string, string> = {}, uses: Link[] = []) => office("word/document.xml", { "word/document.xml": `<?xml version="1.0"?><w:document><w:body>${body}</w:body></w:document>`, "word/_rels/document.xml.rels": links(uses), ...files })
export const p = (text: string, rules = "") => `<w:p><w:pPr>${rules}</w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`

/** What begins like a picture that every browser shows, and isn't one. */
export const png = (what: string) => Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), Buffer.alloc(25), Buffer.from("\0\0\0\0IDAT"), Buffer.from(what)])
export const movingPng = (what: string) => Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), Buffer.alloc(25), Buffer.from("\0\0\0\x08acTL"), Buffer.from(what)])
/** A JPEG as large as it says, without a picture that anything could show. `extra`: what a camera writes beside it. */
export function jpeg(wide: number, high: number, extra = "", rest = "the picture"): Buffer {
  const part = (mark: number, body: Buffer) => { const head = Buffer.from([0xff, mark, 0, 0]); head.writeUInt16BE(body.length + 2, 2); return Buffer.concat([head, body]) }
  const size = Buffer.from([8, 0, 0, 0, 0, 1, 1, 0x11, 0])
  size.writeUInt16BE(high, 1); size.writeUInt16BE(wide, 3)
  return Buffer.concat([Buffer.from([0xff, 0xd8]), part(0xe0, Buffer.from("JFIF\0")), ...(extra ? [part(0xe1, Buffer.from(`Exif\0\0${extra}`)), part(0xfe, Buffer.from(extra))] : []), part(0xc0, size), part(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.from(rest), Buffer.from([0xff, 0xd9])])
}
