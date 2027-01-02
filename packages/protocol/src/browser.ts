// What a person sees and does when they watch a bot's browser.
import { bad, integer, list, object, oneOf, text } from "./parse.ts"

/** Places are in the page's own pixels, as in the picture. */
export type BrowserInput =
  | { do: "move" | "down" | "up"; x: number; y: number; clicks?: number }
  | { do: "wheel"; x: number; y: number; by: number }
  | { do: "text"; text: string }
  | { do: "key"; key: string }
  | { do: "go"; address: string }
  | { do: "back" }
  | { do: "tab"; tab: number }
  | { do: "answer"; yes: boolean; text?: string }
/** `queued`: no page yet, because as many browsers run already as may. `n`: said back once it is drawn, so that a slow connection gets the newest and not all in between. `jpeg`: in base64, missing if only the rest changed. `asks`: the page waits for an answer to this. `words`: in words, and it suggests these. */
export type BrowserPicture = { n: number; jpeg?: string; width: number; height: number; address: string; title: string; tab: number; tabs: number; turn: "bot" | "person"; asks?: string; words?: string; queued?: true }
/** `view`: which one it is, for `seen`. `problem`: why there is nothing to see. That is the end of it. */
export type BrowserView = { view: string } | { picture: BrowserPicture } | { problem: string }

/** How large someone shows the page, in their own pixels, and how many dots their screen has for each of those. */
export type BrowserSize = { width: number; height: number; sharp: number }
export function parseBrowserSize(x: unknown): BrowserSize {
  const o = object(x, "size"), sharp = o.sharp
  return { width: integer(o.width, "width", 1, 100_000), height: integer(o.height, "height", 1, 100_000), sharp: typeof sharp === "number" && sharp > 0 && sharp <= 100 ? sharp : bad("sharp") }
}

const longest = 10_000
const words = (x: unknown, what: string): string => { const t = text(x, what); return t.length > longest ? bad(what) : t }
const place = (o: Record<string, unknown>) => ({ x: integer(o.x, "x", 0, 10_000), y: integer(o.y, "y", 0, 10_000) })

export function parseBrowserInput(x: unknown): BrowserInput {
  const o = object(x, "input"), what = oneOf(o.do, "do", ["move", "down", "up", "wheel", "text", "key", "go", "back", "tab", "answer"])
  switch (what) {
    case "move": case "down": case "up": return { do: what, ...place(o), ...(o.clicks === undefined ? {} : { clicks: integer(o.clicks, "clicks", 1, 3) }) }
    case "wheel": return { do: what, ...place(o), by: integer(o.by, "by", -10_000, 10_000) }
    case "text": return { do: what, text: words(o.text, "text") }
    case "key": return { do: what, key: words(o.key, "key") }
    case "go": return { do: what, address: words(o.address, "address") }
    case "back": return { do: what }
    case "tab": return { do: what, tab: integer(o.tab, "tab", 1, 100) }
    case "answer": return { do: what, yes: o.yes === true, ...(o.text === undefined ? {} : { text: words(o.text, "text") }) }
  }
}
export const parseBrowserInputs = (x: unknown): BrowserInput[] => { const all = list(x, "inputs", parseBrowserInput); return all.length > 200 ? bad("inputs") : all }

export function parseBrowserView(x: unknown): BrowserView {
  const v = object(x, "view")
  if (v.problem !== undefined) return { problem: text(v.problem, "problem") }
  if (v.view !== undefined) return { view: text(v.view, "view") }
  const p = object(v.picture, "picture")
  return { picture: {
    n: integer(p.n, "n"), ...(p.jpeg === undefined ? {} : { jpeg: text(p.jpeg, "jpeg") }), width: integer(p.width, "width", 1), height: integer(p.height, "height", 1), address: text(p.address, "address"), title: text(p.title, "title"),
    tab: integer(p.tab, "tab"), tabs: integer(p.tabs, "tabs"), turn: oneOf(p.turn, "turn", ["bot", "person"]), ...(p.asks === undefined ? {} : { asks: text(p.asks, "asks") }), ...(p.words === undefined ? {} : { words: text(p.words, "words") }), ...(p.queued === true ? { queued: true } : {}),
  } }
}
