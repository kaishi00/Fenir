// Cuts a long text into pieces that a model can read one at a time. All of them
// in order are the whole text.

/** Tokens of one piece at most, by our estimate of 4 bytes each. With what is said around it, it stays under what one result may have. */
export const mostInPiece = 1900
const most = mostInPiece * 4, longestHeading = 80
export type Piece = { heading: string | null; text: string }

const letters = new TextEncoder(), into = new Uint8Array(most), between = new Intl.Segmenter("und", { granularity: "grapheme" })
/** How much of a text takes so many bytes, with no character in half. */
export function fits(text: string, bytes: number): number {
  const { read } = letters.encodeInto(text.slice(0, bytes), bytes === most ? into : new Uint8Array(Math.max(0, bytes)))
  if (read === text.length || !read) return read
  // One that is made of several, such as a flag, stays whole if it is near.
  const from = Math.max(0, read - 64), at = between.segment(text.slice(from, read + 64)).containing(read - from)?.index
  return at ? from + at : read
}

const heading = /^#{1,6} +(\S.*)$/gm
const after = (pattern: RegExp) => (text: string): number => { let last = 0; for (const m of text.matchAll(pattern)) last = m.index + m[0].length; return last }
/** Where a piece can end, the best kind first. */
const ends: ((text: string) => number)[] = [after(/\n(?=#{1,6} +\S)/g), after(/\n[ \t]*\n+/g), after(/\n/g), after(/[.!?…]["'”’)\]]*\s+|[。！？]/g), after(/\s+/g)]

/** `under`: the last heading before this text. It gives back the last one in it. */
export function* cut(text: string, under: string | null = null): Generator<Piece, string | null> {
  for (let at = 0; at < text.length;) {
    let piece = text.slice(at, at + most)
    const room = fits(piece, most)
    if (at + room < text.length) {
      piece = piece.slice(0, room)
      // Not so near its beginning that the next one would have to say what belongs to this.
      const end = ends.values().map((f) => f(piece)).find((n) => n > room / 4)
      if (end) piece = piece.slice(0, end)
    }
    const all = [...piece.matchAll(heading)].map((m) => ({ at: m.index, text: m[1]!.trim().slice(0, longestHeading).toWellFormed() }))
    yield { heading: all[0]?.at === 0 ? all[0].text : under, text: piece }
    under = all.at(-1)?.text ?? under
    at += piece.length
  }
  return under
}
