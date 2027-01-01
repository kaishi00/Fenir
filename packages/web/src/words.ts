// The language of the app on this device, and everything that is written in it: say("…") for a text, `rich` for one
// with parts that are drawn, and dates and numbers as people write them there. The English text stands where it is used.
import { bestOf, directionOf, writer, type Values, type Words } from "@fenir/protocol"
import { createElement, Fragment, type ReactNode } from "react"
import { kept, store } from "./store.ts"

/** Each by its own name. For a new one, its files come from `pnpm words`, in public/words and in the server's words. */
export const languages: readonly (readonly [id: string, name: string])[] = [["en", "English"]]

/** `chosen`: null if it is to be the device's. */
export type Speaking = { language: string; chosen: string | null }
const name = "fenir.language"
export const speaking = store<Speaking>({ language: "en", chosen: null })
/** What the device would like to read, the best first. */
const wanted = (): readonly string[] => globalThis.navigator?.languages ?? []

let locale = "en-US", own = writer(locale)
/** Dates and numbers go by where the device is too: 31 December and 15:00 in English, for someone in Europe. */
export function localeFor(language: string, device: readonly string[]): string {
  const same = device.find((d) => bestOf([d], [language]))
  if (same) return same
  try { return new Intl.Locale(language, { region: new Intl.Locale(device[0]!).maximize().region! }).toString() } catch { return language }
}
export const localeNow = (): string => locale

/** A text for people. `text`: the whole English one, never put together from pieces. A single word says what it is: say("Open", "a task's state"). */
export const say = (text: string, more?: Values | string): string => own.say(text, more)
/** The same with tags: rich("<b>{name}</b> is in.", { name, b: (inside) => <b>{inside}</b> }). */
export function rich(text: string, values: Values & Record<string, unknown>): ReactNode {
  const given = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, typeof v === "function" ? (inside: ReactNode[]) => v(createElement(Fragment, null, ...inside)) : v]))
  const parts = own.parts(text, given)
  return Array.isArray(parts) ? createElement(Fragment, null, ...parts) : (parts as ReactNode)
}
export const number = (n: number, o?: Intl.NumberFormatOptions): string => n.toLocaleString(locale, o)
/** One after another, as people say it: a, b, and c. */
export const all = (names: string[]): string => new Intl.ListFormat(locale).format(names)
/** The same with parts that are drawn. */
export const allOf = (parts: ReactNode[]): ReactNode => createElement(Fragment, null, ...new Intl.ListFormat(locale).formatToParts(parts.map((_, i) => String(i))).map((p) => (p.type === "element" ? parts[Number(p.value)] : p.value)))
/** Which way things go: 1 to the right, and -1 where people read from there. */
export const forward = (): 1 | -1 => (document.documentElement.dir === "rtl" ? -1 : 1)

function put(language: string, words: Words, chosen: string | null): void {
  locale = localeFor(language, wanted())
  own = writer(locale, words)
  const root = document.documentElement, dir = directionOf(language)
  root.lang = language
  root.dir = dir
  if (language === "en") kept.drop("fenir.page")
  else kept.set("fenir.page", JSON.stringify({ lang: language, dir })) // for early.js, the next time
  speaking.set({ language, chosen })
}
/** English is there at once. Another one has to come from the server or from what keep.js kept, and nobody waits long for it. */
async function wordsOf(language: string): Promise<Words | undefined> {
  if (language === "en") return {}
  try {
    const got = await fetch(`/words/${language}.json`, { signal: AbortSignal.timeout(4000) })
    return got.ok && got.headers.get("content-type")?.startsWith("application/json") ? await got.json() as Words : undefined
  } catch { return undefined }
}
/** keep.js keeps what goes through it. Words that came before it was there are asked for once more when it is, for the next time. */
function keep(language: string): void {
  const all = globalThis.navigator?.serviceWorker
  if (all?.controller) void wordsOf(language)
  else all?.addEventListener("controllerchange", () => void wordsOf(language), { once: true })
}
let turn = 0
/** Before the first picture, and when someone chooses. False: it couldn't come, and all stays as it was. */
export async function speak(chosen: string | null = kept.get(name)): Promise<boolean> {
  const mine = ++turn, language = chosen ?? bestOf(wanted(), languages.map(([id]) => id)) ?? "en", had = !!globalThis.navigator?.serviceWorker?.controller, words = await wordsOf(language)
  if (mine !== turn) return true // someone chose another one meanwhile
  if (!words) { if (!document.documentElement.dataset.speaks) put("en", {}, chosen); return false }
  put(language, words, chosen)
  if (!had && language !== "en") keep(language)
  document.documentElement.dataset.speaks = ""
  return true
}
export async function choose(chosen: string | null): Promise<boolean> {
  if (!await speak(chosen)) return false
  if (speaking.get().chosen !== chosen) return true // another one was chosen meanwhile, and that one is saved
  if (chosen) kept.set(name, chosen)
  else kept.drop(name)
  return true
}
