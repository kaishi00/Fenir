// What a file is, told by its first bytes. archive.ts asks it about the files in
// an archive, in a process that can load nothing else, so it imports nothing.

export const starts = (b: Uint8Array, ...bytes: number[]) => bytes.every((x, i) => b[i] === x)
/** Any kind that Fenir doesn't know. */
export const unknown = "application/octet-stream"
/** Word and Excel until 2003, and those of today with a password. */
export const oldOffice = "application/x-cfb"
export const isArchive = (type: string | null | undefined): boolean => type === "application/zip" || type === "application/x-tar" || type === "application/gzip"
/** Sound and video are told elsewhere, and only unknown to this. `bytes`: all of it, or its beginning. `whole`: which of them. */
export function lookOf(bytes: Buffer, whole = true): string {
  const word = (from: number, to: number) => bytes.toString("latin1", from, to)
  if (starts(bytes, 0x25, 0x50, 0x44, 0x46, 0x2d)) return "application/pdf"
  if (starts(bytes, 0x50, 0x4b, 3, 4) || (starts(bytes, 0x50, 0x4b, 5, 6) && bytes.length >= 22)) return "application/zip" // the second has nothing in it
  if (starts(bytes, 0x1f, 0x8b, 8)) return "application/gzip"
  if (word(257, 262) === "ustar") return "application/x-tar"
  if (starts(bytes, 0xff, 0xd8, 0xff)) return "image/jpeg"
  if (starts(bytes, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png"
  if (/^GIF8[79]a$/.test(word(0, 6))) return "image/gif"
  if (word(0, 4) === "RIFF" && word(8, 12) === "WEBP") return "image/webp"
  if (word(4, 8) === "ftyp" && /^(?:hei[cxms]|hev[cxms]|mif1|msf1)$/.test(word(8, 12))) return "image/heic"
  if (starts(bytes, 0xd0, 0xcf, 0x11, 0xe0)) return oldOffice
  const wide = starts(bytes, 0xff, 0xfe) || starts(bytes, 0xfe, 0xff) // text with two bytes for each letter
  if (!wide && bytes.includes(0)) return unknown
  const start = 4096, head = (wide ? new TextDecoder(bytes[0] === 0xff ? "utf-16le" : "utf-16be").decode(bytes.subarray(0, start)) : word(0, start)).replace(/^\xef\xbb\xbf/, "").replace(/^(?:\s|<!--[^]*?-->|<\?xml[^>]*>)+/, "")
  // Other bytes that no text has. A few can be in the log of a program.
  if (!wide && (whole || bytes.length >= start) && (head.match(/[\x01-\x08\x0e-\x1a\x1c-\x1f]/g)?.length ?? 0) > Math.max(2, head.length / 50)) return unknown
  return /^<(?:!doctype\s+html|html|head|body)\b/i.test(head) ? "text/html" : "text/plain"
}
