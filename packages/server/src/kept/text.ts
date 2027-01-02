// Reads a file that is text already: notes, Markdown, tables as CSV, code. Runs
// in the process that long/apart.ts starts, so it loads nothing else.
import type { About, Read } from "../long/apart.ts"

/** Given on in parts of this many letters, so that nobody has to take in all of it at once. */
const part = 1 << 18

function textOf(bytes: Uint8Array<ArrayBuffer>, charset: string | undefined): string {
  if (charset !== undefined) return new TextDecoder(charset).decode(bytes)
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes)
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes) } catch { return new TextDecoder("windows-1252").decode(bytes) } // what older programs on Windows write
}

/** `charset`: of the whole text, if this is only a part of it. Then also empty lines are given on. */
export function read(bytes: Uint8Array<ArrayBuffer>, { charset }: About): Read {
  const text = textOf(bytes, charset).replaceAll("\r\n", "\n"), texts: Read["texts"] = []
  if (charset === undefined && !text.trim()) return { texts }
  for (let at = 0; at < text.length;) {
    let end = Math.min(text.length, at + part)
    if (end < text.length) {
      const line = text.lastIndexOf("\n", end - 1) + 1
      if (line > at + part / 2) end = line
      else if (/[\ud800-\udbff]/.test(text[end - 1]!)) end-- // half a character
    }
    texts.push({ text: text.slice(at, end) })
    at = end
  }
  return { texts }
}
