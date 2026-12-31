// Whether somebody wrote what a model says they did.
import { wordsOf } from "./words.ts"

/** A model copies words with other quotes, capitals and spaces. */
export const loose = (t: string) => t.normalize("NFKC").toLowerCase().replace(/[‘’‚′]/g, "'").replace(/[“”„«»″]/g, '"').replace(/\s+/g, " ").trim()
/** `words` have to say something: "it" is in nearly every text. */
export const quoted = (text: string, words: string): boolean => wordsOf(words).length > 0 && loose(text).includes(loose(words))
/** The same for words that needn't say anything by themselves, such as "yes, please" to a question. */
export const copied = (text: string, words: string): boolean => loose(words) !== "" && loose(text).includes(loose(words))
/** In writing with spaces between words, words don't begin or end inside of one. */
export const letter = "(?![\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{scx=Thai}\\p{scx=Lao}\\p{scx=Khmer}\\p{scx=Myanmar}])[\\p{L}\\p{M}\\p{N}]"
const within = new RegExp(`${letter}$`, "u"), begins = new RegExp(`^${letter}`, "u")
/** The same, but only as whole words: "I like tea" isn't in "I like teams". For words that aren't saved yet. */
export function quotedWhole(text: string, words: string): boolean {
  if (!quoted(text, words)) return false
  const all = loose(text), it = loose(words), first = begins.test(it), last = within.test(it)
  for (let at = all.indexOf(it); at >= 0; at = all.indexOf(it, at + 1)) if (!(first && within.test(all.slice(Math.max(0, at - 2), at))) && !(last && begins.test(all.slice(at + it.length, at + it.length + 2)))) return true
  return false
}
