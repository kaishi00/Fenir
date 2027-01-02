// Which answers someone has read here, and telling the server, which tells their other devices. An open window
// alone reads nothing: it has to be in front, with the answer on the screen and someone there.
import { isId, parseChat } from "@fenir/protocol"
import { useEffect, type RefObject } from "react"
import { takeAway } from "../notices.ts"
import { go } from "../places.ts"
import { NoAnswer, Refused } from "../server.ts"
import { line } from "./connection.ts"
import { app, askMine, isUnread, messagesIn, Over, putChat, putRead, readUpTo, told } from "./state.ts"

/** For so long after they last did something, someone counts as being there. */
const thereMs = 60_000
/** Opening the page is something they did, and so is coming back to it. */
let last = Date.now()
/** Messages of which the server said that they can't be read, because they are gone. */
const refused = new Set<string>()
const looks = new Set<() => void>(), look = () => { for (const f of looks) f() }
const did = () => { last = Date.now(); look() }
/** Something moving under a pointer that stands still can say that it moved. */
let at = ""
addEventListener("pointermove", (e) => { const now = `${e.screenX} ${e.screenY}`; if (now !== at) { at = now; did() } }, { passive: true, capture: true })
for (const e of ["pointerdown", "click", "keydown", "wheel", "touchmove"]) addEventListener(e, did, { passive: true, capture: true })
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") did() })
addEventListener("focus", did)
// Someone tapped a notification while Fenir was open (keep.js).
navigator.serviceWorker?.addEventListener("message", (e) => { if (isId(e.data?.open)) { go({ id: "chat", chat: e.data.open }); did() } })
// However it is known: from here, from another device, or from a list that was loaded again.
let before = app.get()
app.on(() => {
  const a = app.get(), same = a.data.chats === before.data.chats && a.reads === before.reads
  before = a
  if (!same) void takeAway(Object.fromEntries(Object.values(a.data.chats).map((c) => [c.id, readUpTo(a, c)])))
})

/** Reads what is on the screen of an open chat, while someone is there. */
export function useReading(flow: RefObject<HTMLElement | null>, id: string): void {
  useEffect(() => {
    let drawn = 0, more = false
    const read = () => {
      const a = app.get(), c = a.data.chats[id], area = flow.current?.closest(".scroll")
      if (!c || !area || area.closest("[inert]") /* something covers it */ || !isUnread(a, c) || document.visibilityState !== "visible" || !document.hasFocus() || Date.now() - last >= thereMs) return
      const from = readUpTo(a, c), { top, bottom, left, right } = area.getBoundingClientRect()
      // Of several pages, this one can be out of sight to the side, or under the panel.
      if (!area.parentElement!.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))) return
      // What came after an answer began counts with that answer, or its end would count as read before it is there.
      const all = messagesIn(a, id), writing = all.find((m) => m.from === "model" && m.state === "writing")?.created ?? Infinity
      const m = all.findLast((m) => {
        if (m.created >= writing || m.from === "person" || m.created <= from || refused.has(m.id)) return false
        const row = area.querySelector(`[data-row="${CSS.escape(m.id)}"]`)?.getBoundingClientRect()
        return !!row && row.bottom > top && row.top < bottom
      })
      if (!m) return
      putRead(id, { message: m.id, created: m.created })
      void tell(id)
    }
    // What just came has to be drawn first. A window that isn't drawn isn't read either.
    // What comes meanwhile gets its own look after that one, so changes without an end can't put it off for ever.
    const soon = () => {
      if (drawn) { more = true; return }
      drawn = requestAnimationFrame(() => { drawn = requestAnimationFrame(() => { drawn = 0; read(); if (more) { more = false; soon() } }) })
    }
    soon()
    looks.add(soon)
    const off = app.on(soon), areas = [flow.current?.closest(".scroll"), flow.current?.closest(".pages")]
    for (const x of areas) x?.addEventListener("scroll", read, { passive: true })
    return () => { cancelAnimationFrame(drawn); looks.delete(soon); off(); for (const x of areas) x?.removeEventListener("scroll", read) }
  }, [id, flow])
}

const telling = new Set<string>()
/** Once for each answer, and again only as long as nobody said that it came. */
async function tell(chat: string): Promise<void> {
  if (telling.has(chat)) return
  telling.add(chat)
  let wait = 0
  try {
    for (let r; (r = app.get().reads[chat]);) {
      try {
        putChat(parseChat((await askMine("PUT", `/v1/chats/${chat}/read`, { message: r.message }) as { chat: unknown }).chat))
        told(chat, r, true)
      } catch (e) {
        if (e instanceof Over) return
        if (e instanceof Refused && e.status < 500 && e.status !== 429) { if (e.status !== 401) refused.add(r.message); told(chat, r, false); continue } // the chat is gone, or the message
        if (!(e instanceof NoAnswer || e instanceof Refused)) console.error(e)
        if (!line.get().on) return // it is told when the connection is back
        await new Promise((go) => setTimeout(go, Math.max(e instanceof Refused ? e.wait * 1000 : 0, Math.min(30_000, 2000 * 2 ** wait++))))
      }
    }
  } finally { telling.delete(chat) }
}
export const tellAll = (): void => { if (line.get().on) for (const chat of Object.keys(app.get().reads)) void tell(chat) }
line.on(tellAll)
