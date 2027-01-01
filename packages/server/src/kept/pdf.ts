// Reads the text of a PDF, page by page, with Mozilla's pdf.js. Runs in the
// process that long/apart.ts starts, which may read that library's folder and
// nothing else. Pages aren't drawn, and no script in a PDF is run.
import type { getDocument as Open } from "pdfjs-dist/legacy/build/pdf.mjs"
import type { About, Read } from "../long/apart.ts"

type Library = { getDocument: typeof Open }
type Item = { str: string; transform: number[]; width: number; height: number; hasEOL: boolean }

/** The lines of a page as they are written in it, with an empty one where there is more room between two than usual. */
function linesOf(items: Item[]): string {
  let text = "", line = "", last: { y: number; height: number } | undefined
  const end = (): void => { if (line.trim()) text += `${line.replace(/\s+$/, "")}\n`; line = "" }
  for (const { str, transform, height, hasEOL } of items) {
    const y = transform[5]!
    if (str.trim()) {
      const size = height || last?.height || 10
      if (last && Math.abs(y - last.y) > size / 2 && line.trim()) end() // some programs don't say where a line ends
      if (last && !line.trim() && last.y - y > 1.8 * Math.max(size, last.height)) text += "\n"
      last = { y, height: size }
    }
    line += str
    if (hasEOL) end()
  }
  end()
  return text.replace(/\n{3,}/g, "\n\n").trim()
}

export async function read(bytes: Uint8Array<ArrayBuffer>, { library, page: first = 1, parts }: About): Promise<Read> {
  const began = Date.now(), at = (file: string) => new URL(file, library).href
  // It looks for this before it starts a thread of its own, which nothing here may do.
  Object.assign(globalThis, { pdfjsWorker: await import(at("legacy/build/pdf.worker.mjs")) })
  const { getDocument } = await import(at("legacy/build/pdf.mjs")) as Library
  const files = new URL(library!)
  let doc
  try {
    doc = await getDocument({
      data: bytes, verbosity: 0, enableXfa: false, disableFontFace: true, useSystemFonts: false,
      // What the letters of some Asian fonts stand for.
      cMapUrl: decodeURIComponent(files.pathname).replace(/^\/(?=[A-Za-z]:)/, "") + "cmaps/", cMapPacked: true,
    }).promise
  } catch (e) {
    if ((e as Error).name === "PasswordException") return { texts: [], problem: "This PDF has a password. Save it without one and add it again." }
    if ((e as Error).name === "InvalidPDFException") return { texts: [], problem: "This PDF is damaged and can't be read." }
    throw e
  }
  const texts: Read["texts"] = [], title = ((await doc.getMetadata().catch(() => undefined))?.info as { Title?: unknown } | undefined)?.Title
  let letters = 0, next: number | undefined
  for (let page = first; page <= doc.numPages; page++) {
    if (parts && page > first && (Date.now() - began > parts.ms || letters > parts.letters)) { next = page; break }
    const p = await doc.getPage(page), text = linesOf((await p.getTextContent()).items.filter((i) => "str" in i) as Item[])
    letters += text.length
    if (text) texts.push({ text: `${text}\n\n`, page })
    p.cleanup()
  }
  if (!texts.length && !parts) return { texts, problem: "There is no text in this PDF, only pictures of pages. Fenir can't read those yet." }
  return { ...(next === undefined ? {} : { next }), ...(typeof title === "string" && title.trim() ? { title: title.trim() } : {}), texts }
}
