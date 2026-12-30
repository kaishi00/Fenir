// Whether somebody wrote what a model says they did.
import { wordsOf } from "./words.ts"

/** A model copies words with other quotes, capitals and spaces. */
export const loose = (t: string) => t.normalize("NFKC").toLowerCase().replace(/[‘’‚′]/g, "'").replace(/[“”„«»″]/g, '"').replace(/\s+/g, " ").trim()
/** `words` have to say something: "it" is in nearly every text. */
export const quoted = (text: string, words: string): boolean => wordsOf(words).length > 0 && loose(text).includes(loose(words))
