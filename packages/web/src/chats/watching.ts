// A bot's browser as this device sees it: pictures as they come, whose turn it is, and what the person does to the page.
import { parseBrowserView, type BrowserInput, type BrowserPicture } from "@fenir/protocol"
import { useEffect, useState } from "react"
import { NoAnswer } from "../server.ts"
import { store } from "../store.ts"
import { askMine, Over } from "./state.ts"

/** `lost`: the connection broke, and it is on its way back. `problem`: why there is nothing to see. `trouble`: what the last thing that was done ran into. `asked`: whose turn it was asked to be. */
export type Watching = { picture?: BrowserPicture; lost: boolean; problem?: string; trouble?: string; asked?: "bot" | "person" }
/** The chats whose browser the person took over, as far as this device knows. Their bots wait. */
export const taken = store<string[]>([])
const mine = (chat: string, on: boolean) => { const all = taken.get(); if (all.includes(chat) !== on) taken.set(on ? [...all, chat] : all.filter((c) => c !== chat)) }

export const noteTaken = mine

const at = (chat: string) => `/v1/chats/${chat}/browser`
export async function turn(chat: string, to: "bot" | "person"): Promise<void> {
  await askMine("PUT", `${at(chat)}/turn`, { turn: to })
  mine(chat, to === "person")
}

export function useWatching(chat: string) {
  const [now, set] = useState<Watching>({ lost: false }), [again, setAgain] = useState(0), [doing] = useState(() => ({ view: "", queue: [] as BrowserInput[], going: undefined as Promise<void> | undefined, drawn: "", size: "", lost: false, asks: false, asked: false }))
  useEffect(() => {
    let from: EventSource | undefined
    const open = () => {
      if (from || document.visibilityState === "hidden") return
      const e = from = new EventSource(at(chat))
      e.onmessage = ({ data }) => {
        const v = parseBrowserView(JSON.parse(data as string))
        if ("problem" in v) { shut(); set((w) => ({ ...w, problem: v.problem })); return }
        if ("view" in v) { doing.view = v.view; doing.drawn = ""; fits(); return }
        const p = v.picture
        mine(chat, p.turn === "person")
        // Without a picture of its own it doesn't show what is there now, unless there is no page. One that asks draws nothing until it is answered, and takes that alone.
        if (p.jpeg || !p.tabs) doing.lost = false
        doing.asks = doing.asked = p.asks !== undefined
        const lost = doing.lost && !doing.asks
        // One without a page has no picture either, and what stood there is of another one.
        set(({ problem: _, picture: old, asked, ...w }) => ({ ...w, ...(asked && asked !== p.turn ? { asked } : {}), lost, picture: { ...p, ...(p.jpeg || !p.tabs || old?.tab !== p.tab || !old.jpeg ? {} : { jpeg: old.jpeg }) } }))
        // The same again isn't drawn again, so nothing else would say it.
        if (!p.jpeg || p.jpeg === doing.drawn) seen(p.n)
        else doing.drawn = p.jpeg
      }
      e.onerror = () => { if (e.readyState === EventSource.CLOSED) { shut(); set((w) => ({ ...w, problem: "Fenir didn’t answer." })) } else lose() }
    }
    // What is on the screen is old until the next picture is there, and nobody may press on it.
    const lose = () => { doing.lost = true; doing.asks = doing.asked = false; set((w) => ({ ...w, lost: true })) }
    const shut = () => { from?.close(); from = undefined; doing.view = "" }
    // Nobody pays for pictures that nobody sees.
    const look = () => { if (document.visibilityState === "hidden") { shut(); lose() } else open() }
    set({ lost: false })
    open()
    document.addEventListener("visibilitychange", look)
    return () => { shut(); document.removeEventListener("visibilitychange", look); doing.queue = [] }
  }, [chat, again])

  /** The page takes this size. Only how it looks depends on it, so nothing is said if that doesn't arrive. */
  function fits(size = doing.size): void { doing.size = size; if (size && doing.view) askMine("PUT", `${at(chat)}/size`, JSON.parse(size) as object).catch(() => {}) }
  /** It is on the screen, so the next one can come. */
  function seen(n: number): void { askMine("POST", `${at(chat)}/seen`, { view: doing.view, n }).catch(() => {}) }
  const trouble = (e: unknown, words: string) => { if (!(e instanceof Over)) set((w) => ({ ...w, trouble: e instanceof NoAnswer ? words : (e as Error).message })) }

  /** In order, one request after the other. What piles up meanwhile goes together, and only the last place of a pointer counts. */
  const flush = (): Promise<void> => doing.going ??= sending().finally(() => { doing.going = undefined })
  async function sending(): Promise<void> {
    try {
      while (doing.queue.length) {
        const inputs = doing.queue.splice(0, 100), { done } = await askMine("POST", `${at(chat)}/input`, { inputs }) as { done: boolean }
        set((w) => { const { trouble: _, ...rest } = w; return done ? rest : { ...rest, trouble: "The page didn’t take that." } })
        if (!done) { doing.queue = []; doing.asks = doing.asked }
      }
    } catch (e) {
      doing.queue = [] // never into a page that may be another one by then
      doing.asks = doing.asked // its answer may not have arrived
      trouble(e, "It isn’t known whether that arrived. Look at the page before you go on.")
    }
  }
  function act(i: BrowserInput): void {
    // Nothing on the page goes on before that. A pointer that only moves is no reason to say so.
    if (doing.asks && i.do !== "answer") { if (i.do !== "move" && i.do !== "up") set((w) => ({ ...w, trouble: "Answer the page’s question first." })); return }
    if (doing.lost && !doing.asks) return // what is on the screen is old, and says so
    if (!doing.lost) doing.asks = false // the next picture says if it asks something else
    const { queue } = doing, last = queue.at(-1)
    if (i.do === "move" && last?.do === "move") queue.pop()
    if (i.do === "wheel" && last?.do === "wheel") queue[queue.length - 1] = { ...i, by: Math.max(-10_000, Math.min(10_000, last.by + i.by)) }
    else if (i.do === "text" && last?.do === "text" && last.text.length + i.text.length < 5000) queue[queue.length - 1] = { do: "text", text: last.text + i.text }
    else queue.push(i)
    void flush()
  }
  async function take(to: "bot" | "person"): Promise<void> {
    set(({ trouble: _, ...w }) => ({ ...w, asked: to }))
    await doing.going // or the last letters would come after it
    try { await turn(chat, to) } catch (e) {
      set(({ asked: _, ...w }) => w)
      trouble(e, to === "person" ? "There’s no connection to Fenir. The browser may be yours or not." : "There’s no connection to Fenir. It isn’t known whether you gave it back.")
      return
    }
    // It is so, also before a picture says it.
    set(({ asked: _, ...w }) => ({ ...w, ...(w.picture ? { picture: { ...w.picture, turn: to } } : {}) }))
  }
  return { now, act, take, seen, fits, again: () => setAgain((n) => n + 1) }
}
