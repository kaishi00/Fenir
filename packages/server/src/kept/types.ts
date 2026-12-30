// What a file is, told by what is in it. Its name says nothing: anybody can call
// anything "photo.jpg".
import { html } from "../long/apart.ts"

/** What reads each kind that there is. */
export const readers: Record<string, URL> = { "text/plain": new URL("./text.ts", import.meta.url), "text/html": html }
/** Kinds that a browser may be told of. Any other is only bytes to it. */
export const harmless = new Set(["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp"])
export const works = "Fenir can't read this kind of file. Text, Markdown, tables as CSV, code and web pages work."

const starts = (b: Uint8Array, ...bytes: number[]) => bytes.every((x, i) => b[i] === x)
/** `bytes`: all of it, or its beginning, which is enough to refuse one that can't be read. */
export function typeOf(bytes: Buffer): string | undefined {
  const wide = starts(bytes, 0xff, 0xfe) || starts(bytes, 0xfe, 0xff) // text with two bytes for each letter
  if (!wide && bytes.includes(0)) return undefined
  if (starts(bytes, 0x25, 0x50, 0x44, 0x46, 0x2d)) return undefined // a PDF can be without a zero
  const head = wide ? "" : bytes.toString("latin1", 0, 4096).replace(/^\xef\xbb\xbf/, "").replace(/^(?:\s|<!--[^]*?-->|<\?xml[^>]*>)+/, "")
  // Other bytes that no text has. A few can be in the log of a program.
  if (!wide && (head.match(/[\x01-\x08\x0e-\x1a\x1c-\x1f]/g)?.length ?? 0) > head.length / 50) return undefined
  return /^<(?:!doctype\s+html|html|head|body)\b/i.test(head) ? "text/html" : "text/plain"
}
