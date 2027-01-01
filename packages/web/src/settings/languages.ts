// The languages that a person speaks, by which Fenir hears their recordings. Their browser gives the first guess.
import { parseHearing } from "@fenir/protocol"
import { ask, entered } from "../server.ts"
import { get, lists, put } from "./lists.ts"
import { localeNow, say } from "../words.ts"

/** Those that a browser has no name for, or one that says too little. */
const own: Record<string, () => string> = { "zh-Hans": () => say("Mandarin, simplified"), "zh-Hant": () => say("Mandarin, traditional"), "yue": () => say("Cantonese", "a language"), "no-Bokmål": () => say("Norwegian", "a language"), "ku-Kurmanji": () => say("Kurdish, Kurmanji"), "ku-Sorani": () => say("Kurdish, Sorani"), "uz-Latn": () => say("Uzbek", "a language") }
/** "Cantonese", for yue. */
export const languageOf = (code: string): string => { try { return own[code]?.() ?? new Intl.DisplayNames(localeNow(), { type: "language" }).of(code) ?? code } catch { return code } }

/** Those of the browser that Fenir can hear. */
export function guessed(browser: readonly string[], known: string[]): string[] {
  const one = (tag: string): string | undefined => {
    let l: Intl.Locale
    try { l = new Intl.Locale(tag).maximize() } catch { return undefined }
    const code = l.language === "zh" ? (l.region === "HK" || l.region === "MO" ? "yue" : `zh-${l.script}`) : l.language === "nb" || l.language === "nn" ? "no" : l.language
    return known.find((k) => k === code) ?? known.find((k) => k.split("-")[0] === code)
  }
  return [...new Set(browser.flatMap((t) => one(t) ?? []))]
}
/** Before the first recording of a person who chose none. Without an answer the server goes by English. */
export async function firstLanguages(): Promise<void> {
  if (lists.get().hearing?.mine.length) return
  const { times } = entered
  try {
    const now = await get("hearing"), mine = now.on && !now.mine.length ? guessed(navigator.languages, now.languages) : []
    if (mine.length && times === entered.times) await speak(mine)
  } catch { /* the recording goes all the same */ }
}
export async function speak(mine: string[]): Promise<void> {
  const { times } = entered, now = parseHearing(await ask("PUT", "/v1/hearing", { mine }))
  if (times === entered.times) put("hearing", () => now)
}
