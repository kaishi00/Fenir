// Texts for people, in the language of whoever reads them. The English one stands in the code, whole, with
// {places} for its values, and is what the others are looked up by. The format is ICU's, as translators know it:
//   "{n, plural, one {# file} other {# files}}", "{n, number} bytes", "<b>{name}</b> is in."
import { IntlMessageFormat } from "intl-messageformat"

export type Values = Readonly<Record<string, unknown>>
/** What stands for each English text in one language. One that isn't in it stays English. */
export type Words = Readonly<Record<string, string | null>>

const scriptOf = (language: string): string | undefined => { try { const l = new Intl.Locale(language).maximize(); return `${l.language}-${l.script}` } catch { return undefined } }
/** The first of the languages someone wants that is there. Portuguese is there for whoever wants that of Portugal, and traditional Chinese for Taiwan. */
export function bestOf(wanted: readonly string[], there: readonly string[]): string | undefined {
  for (const w of wanted) {
    const script = scriptOf(w), found = there.find((t) => t.toLowerCase() === w.toLowerCase()) ?? (script && there.find((t) => scriptOf(t) === script))
    if (found) return found
  }
  return undefined
}
const fromRight = new Set(["Arab", "Hebr", "Thaa", "Syrc", "Nkoo", "Adlm", "Rohg"])
export const directionOf = (language: string): "ltr" | "rtl" => (fromRight.has(scriptOf(language)?.split("-")[1] ?? "") ? "rtl" : "ltr")

/** One word means different things: "Open" on a button and as a task's state. So it says what it is, and has a translation of its own for each. */
export const entry = (text: string, about?: string): string => (about ? `${text} // ${about}` : text)

/** Writes in one language. `locale`: how it writes dates and numbers, such as en-GB. */
export function writer(locale: string, words: Words = {}) {
  const made = new Map<string, IntlMessageFormat[]>(), turned = directionOf(locale) === "rtl"
  /** A translation that is broken never keeps anyone from reading the text. */
  function formats(text: string): IntlMessageFormat[] {
    let all = made.get(text)
    if (!all) {
      all = []
      const own = words[text]
      if (own) try { all.push(new IntlMessageFormat(own, locale)) } catch { /* English does */ }
      // English plurals, however many forms the language has.
      all.push(new IntlMessageFormat(text, scriptOf(locale) === "en-Latn" ? locale : "en"))
      made.set(text, all)
    }
    return all
  }
  function parts(text: string, values: Values = {}): unknown {
    // A name from left to right mustn't turn around the words beside it.
    const given = turned ? Object.fromEntries(Object.entries(values).map(([k, v]) => [k, typeof v === "string" ? `\u2068${v}\u2069` : v])) : values
    const [own, english] = formats(text)
    try { return own!.format(given as Record<string, never>) } catch (e) { if (!english) throw e; return english.format(given as Record<string, never>) }
  }
  return {
    /** With values, or with what a single word is: say("Open", "a task's state"). */
    say: (text: string, more?: Values | string): string => (typeof more === "string" ? words[entry(text, more)] || text : /[{<]/.test(text) ? String(parts(text, more)) : words[text] || text),
    /** A whole text, whatever is in it. One that isn't known stays as it is, such as one with what someone typed. */
    same: (text: string): string => words[text] || text,
    /** With tags: `values` has a function for each, which gets what is inside. */
    parts,
  }
}
const english = writer("en-US")

/** A text for whoever will read it, in a language that isn't known yet. As a string it is English, which is also what models and logs get. */
export class Saying {
  readonly text: string
  readonly values: Values
  constructor(text: string, values: Values) { this.text = text; this.values = values }
  toString(): string { return english.say(this.text, this.values) }
}
export const saying = (text: string, values: Values = {}): Saying => new Saying(text, values)
/** An error whose message a person may read. Without values a plain string is enough. */
export class Told extends Error {
  readonly said: string | Saying
  constructor(said: string | Saying, o?: ErrorOptions) { super(String(said), o); this.said = said }
}
