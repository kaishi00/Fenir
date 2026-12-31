// What Word's and Excel's files have in common: a zip of parts in XML, with a
// list of what kind each part is and one of what each part leads to.
import type { File } from "../zip.ts"

/** Its message is for the bot, which can write the file differently. */
export class CantMake extends Error {}
/** What a file came out as. `notes`: what the bot should know of, as sentences. */
export type Made = { data: Buffer; notes: string[] }

/** In points. */
export type Paper = { wide: number; high: number }
export const letter: Paper = { wide: 612, high: 792 }, a4: Paper = { wide: 595.28, high: 841.89 }

export const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
export const words = (text: string): string => text.replace(/[&<>]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"))
export const attribute = (text: string): string => words(text).replaceAll('"', "&quot;").replace(/[\t\n]/g, (c) => `&#${c.charCodeAt(0)};`)
const file = (path: string, text: string): File => ({ path, data: Buffer.from(head + text) })
const packages = "http://schemas.openxmlformats.org/package/2006", office = "http://schemas.openxmlformats.org/officeDocument/2006"

export const contents = (parts: Record<string, string>): File => file("[Content_Types].xml", `<Types xmlns="${packages}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${
  Object.entries({ ...parts, "/docProps/core.xml": "application/vnd.openxmlformats-package.core-properties+xml" }).map(([name, type]) => `<Override PartName="${name}" ContentType="${type}"/>`).join("")}</Types>`)
/** Each with its code, its kind and where it leads. The last says that this is outside of the file. */
export const related = (path: string, all: [string, string, string, true?][]): File => file(path, `<Relationships xmlns="${packages}/relationships">${all.map(([id, kind, to, outside]) => `<Relationship Id="${id}" Type="${kind === "core-properties" ? `${packages}/relationships/metadata` : `${office}/relationships`}/${kind}" Target="${attribute(to)}"${outside ? ' TargetMode="External"' : ""}/>`).join("")}</Relationships>`)
export const package_ = (main: string): File => related("_rels/.rels", [["rId1", "officeDocument", main], ["rId2", "core-properties", "docProps/core.xml"]])
/** Only a title. It says nothing of who had it made, or when. */
export const properties = (title: string): File => file("docProps/core.xml", `<cp:coreProperties xmlns:cp="${packages}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${words(title)}</dc:title></cp:coreProperties>`)
