// What a file is, told by what is in it. Its name says nothing: anybody can call
// anything "photo.jpg".
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { Refused } from "../commands.ts"
import { html, type Source } from "../long/apart.ts"

/** Where the package really is: pnpm only links to it, and Node's permissions are for the folder itself. */
const pdfjs = fs.realpathSync(path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")))
/** What reads each kind that there is. Of a zip file, its reader tells whether it is from Word or Excel. */
export const readers: Record<string, Source> = {
  "text/plain": new URL("./text.ts", import.meta.url), "text/html": html,
  "application/pdf": { file: new URL("./pdf.ts", import.meta.url), library: pdfjs },
  "application/zip": { file: new URL("./office.ts", import.meta.url), with: new URL("../zip.ts", import.meta.url) },
}
/** Kinds that a browser may be told of. Any other is only bytes to it. */
export const harmless = new Set(["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp"])
export const works = "Fenir can't read this kind of file. PDF, Word (.docx), Excel (.xlsx), text, Markdown, tables as CSV, code and web pages work."
const old = "This is an old Word or Excel file, or one with a password. Save it as .docx or .xlsx without a password and add it again."

const starts = (b: Uint8Array, ...bytes: number[]) => bytes.every((x, i) => b[i] === x)
/** `bytes`: all of it, or its beginning, which is enough to refuse one that can't be read. `whole`: which of them. */
export function typeOf(bytes: Buffer, whole = true): string {
  if (starts(bytes, 0x25, 0x50, 0x44, 0x46, 0x2d)) return "application/pdf"
  if (starts(bytes, 0x50, 0x4b, 3, 4)) return "application/zip"
  if (starts(bytes, 0xd0, 0xcf, 0x11, 0xe0)) throw new Refused(old)
  const wide = starts(bytes, 0xff, 0xfe) || starts(bytes, 0xfe, 0xff) // text with two bytes for each letter
  if (!wide && bytes.includes(0)) throw new Refused(works)
  const start = 4096, head = (wide ? new TextDecoder(bytes[0] === 0xff ? "utf-16le" : "utf-16be").decode(bytes.subarray(0, start)) : bytes.toString("latin1", 0, start)).replace(/^\xef\xbb\xbf/, "").replace(/^(?:\s|<!--[^]*?-->|<\?xml[^>]*>)+/, "")
  // Other bytes that no text has. A few can be in the log of a program.
  if (!wide && (whole || bytes.length >= start) && (head.match(/[\x01-\x08\x0e-\x1a\x1c-\x1f]/g)?.length ?? 0) > head.length / 50) throw new Refused(works)
  return /^<(?:!doctype\s+html|html|head|body)\b/i.test(head) ? "text/html" : "text/plain"
}
