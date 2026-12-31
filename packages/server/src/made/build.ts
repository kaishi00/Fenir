// What a bot writes becomes a file here. The end of its name says of what kind:
// Word and PDF out of Markdown, Excel out of a table, anything else as it is.
import type { Writing } from "@fenir/protocol"
import { harmless } from "./csv.ts"
import { excel } from "./excel.ts"
import { clean, markdown } from "./markdown.ts"
import { CantMake, type Made, type Paper } from "./office.ts"
import { word } from "./word.ts"

/** Kinds that aren't text, and that Fenir can't build. One with text in it wouldn't open. */
const others = new Set("7z apk avi bmp db dmg doc docm dot dotx epub exe gif gz heic heif ico iso jar jpeg jpg key m4a mobi mov mp3 mp4 msi numbers odp ods odt ogg otf pages png pot potx pps ppsx ppt pptm pptx psd rar rtf sqlite tar tif tiff ttf wav webm webp woff woff2 xls xlsb xlsm xlt xltx zip".split(" "))
const endOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]!.toLowerCase() ?? ""
/** What a bot writes for it, which the app can show. `built`: the file itself is something else. Throws if Fenir can't make it. */
export function kindOf(name: string): { source: Writing; type: string; built: boolean } {
  const end = endOf(name)
  if (others.has(end)) throw new CantMake(`Fenir can't make a .${end} file. It makes Word (.docx), Excel (.xlsx) and PDF files, and any that are only text, such as .md, .csv, .html, .svg, .ics or code.`)
  if (end === "docx") return { source: "markdown", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", built: true }
  if (end === "pdf") return { source: "markdown", type: "application/pdf", built: true }
  if (end === "xlsx") return { source: "table", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", built: true }
  if (end === "html" || end === "htm" || end === "svg") return { source: "page", type: "text/html", built: false }
  return { source: end === "md" || end === "markdown" ? "markdown" : end === "csv" || end === "tsv" ? "table" : "text", type: "text/plain", built: false }
}

export type Asked = { name: string; content: string; paper: Paper }
/** `text`: what a bot reads of it later, and what the app shows. */
export type Built = Made & { text: string }
export async function build({ name, content, paper }: Asked): Promise<Built> {
  const { source } = kindOf(name), title = name.replace(/\.[^.]+$/, ""), text = clean(content)
  switch (endOf(name)) {
    case "docx": return { data: word(markdown(text), title, paper), notes: [], text }
    // The library for it is large, so only a PDF loads it.
    case "pdf": return { ...await (await import("./pdf.ts")).pdf(markdown(text), title, paper), text }
    case "xlsx": return { ...excel(text, title), text }
  }
  if (source !== "table") return { data: Buffer.from(content), notes: [], text }
  const { text: safe, marked } = harmless(text)
  // Excel takes a file without this mark for one in the letters of old computers. Then "ü" comes out wrong.
  return { data: Buffer.from(`\ufeff${safe}`), text: safe, notes: marked ? [`${marked} ${marked === 1 ? "cell got" : "cells got"} an apostrophe in front, since a spreadsheet would run what begins with =, +, - or @. For formulas, make an .xlsx.`] : [] }
}
