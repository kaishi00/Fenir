// The order of the bots, which the person decides: by dragging one in a list of them, by holding it with a finger, from its menu or by keyboard.
// A list shows at once where it would stand. Once it is let go, edits.ts keeps the order and brings it to the server.
import { useEffect, useMemo, type RefObject } from "react"
import type { Bot } from "@fenir/protocol"
import { pointOf, rectOf } from "../look/size.ts"
import { store, useStore } from "../store.ts"
import { say } from "../words.ts"
import { choose } from "./edits.ts"
import { app, inOrder } from "./state.ts"

export const useBots = (): Bot[] => {
  const bots = useStore(app, (a) => a.data.bots), order = useStore(app, (a) => a.order)
  return useMemo(() => inOrder({ data: { ...app.get().data, bots }, order }), [bots, order])
}

/** The one that is held now, and how all would stand if it were let go. */
const held = store<{ bot: string; by: "mouse" | "finger"; order: string[] } | undefined>(undefined)
/** The bots as the lists show them, which is where the one that is held would come. */
export function useRows(): { rows: Bot[]; held: { bot: string; by: string } | undefined } {
  const bots = useBots(), h = useStore(held)
  return { rows: useMemo(() => (h ? [...bots].sort((x, y) => at(h.order, x.id) - at(h.order, y.id)) : bots), [bots, h]), held: h }
}
const at = (order: string[], id: string) => { const i = order.indexOf(id); return i < 0 ? order.length : i }
const now = () => inOrder(app.get()).map((b) => b.id)
const moved = (order: string[], bot: string, to: number) => { const rest = order.filter((id) => id !== bot); return [...rest.slice(0, to), bot, ...rest.slice(to)] }

/** `y`: where the pointer is over `list`. Rows that still glide count as where they will be. */
export function hold(bot: string, by: "mouse" | "finger", list: Element, y: number): void {
  const rows = [...list.querySelectorAll<HTMLElement>("li[data-bot]")], all = now(), [one, two] = rows
  if (!one || !two || !all.includes(bot)) return
  const to = Math.max(0, Math.min(rows.length - 1, Math.floor((y - rectOf(list).top - one.offsetTop + list.querySelector("li")!.offsetTop) / (two.offsetTop - one.offsetTop)))), order = moved(all, bot, to), h = held.get()
  if (h?.bot !== bot || h.order.join(" ") !== order.join(" ")) held.set({ bot, by, order })
}
export const letGo = (): void => held.set(undefined)
/** It stays where it is held. */
export function drop(): boolean {
  const h = held.get()
  if (!h) return false
  save(h.order, h.bot)
  letGo()
  return true
}
/** What a screen reader says of the last one that was moved. */
export const moveSaid = store("")
function save(order: string[], bot: string): void {
  choose("order", order.join(" "))
  moveSaid.set(say("{bot} is now {at, number} of {n, number}.", { bot: app.get().data.bots[bot]?.name ?? "", at: order.indexOf(bot) + 1, n: order.length }))
}
/** One place up or down. False if it is at that end already. */
export function moveBot(bot: string, by: 1 | -1): boolean {
  const all = now(), to = all.indexOf(bot) + by
  if (to < 0 || to >= all.length || to === by - 1) return false
  const on = document.activeElement
  save(moved(all, bot, to), bot)
  // A row that is put elsewhere loses the focus.
  requestAnimationFrame(() => { if (on instanceof HTMLElement && on.isConnected && document.activeElement === document.body) on.focus({ preventScroll: true }); document.querySelector(`li[data-bot="${CSS.escape(bot)}"]`)?.scrollIntoView({ block: "nearest" }) })
  return true
}

/** How long a finger rests on a row until it holds it. Any sooner could be the beginning of a scroll. */
const rest = 350
/** Holding a row with a finger, in `list`. Browsers have no dragging by touch that works the same everywhere. */
export function useFinger(list: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const l = list.current!
    let on: { bot: string; x: number; y: number; holds: boolean } | undefined, timer: ReturnType<typeof setTimeout> | undefined, frame = 0
    const end = () => { clearTimeout(timer); cancelAnimationFrame(frame); if (on?.holds) letGo(); on = undefined }
    /** Near an end of what scrolls, it scrolls on. */
    const along = () => {
      if (!on?.holds) return
      const box = l.closest<HTMLElement>(".scroll, .list-in"), r = box && rectOf(box)
      if (box && r) { const by = on.y < r.top + 48 ? -6 : on.y > r.bottom - 48 ? 6 : 0; if (by) { box.scrollTop += by; hold(on.bot, "finger", l, on.y) } }
      frame = requestAnimationFrame(along)
    }
    const start = (e: TouchEvent) => {
      end()
      const t = pointOf(e.touches[0]!), bot = e.touches.length === 1 && (e.target as Element).closest("a")?.closest<HTMLElement>("li[data-bot]")?.dataset.bot
      if (!bot || l.querySelectorAll("li[data-bot]").length < 2) return
      on = { bot, x: t.x, y: t.y, holds: false }
      timer = setTimeout(() => { if (on) { on.holds = true; hold(on.bot, "finger", l, on.y); along() } }, rest)
    }
    const move = (e: TouchEvent) => {
      if (!on) return
      const t = pointOf(e.touches[0]!)
      if (!on.holds) { if (Math.hypot(t.x - on.x, t.y - on.y) > 8) end(); return }
      if (e.cancelable) e.preventDefault()
      on.y = t.y
      hold(on.bot, "finger", l, on.y)
    }
    const up = (e: TouchEvent) => { if (on?.holds) { if (e.cancelable) e.preventDefault(); /* it would open the chat */ drop() } end() }
    // What a long press does by itself: the browser's menu, ours, and its own dragging.
    const instead = (e: Event) => { if (on) { e.preventDefault(); e.stopPropagation() } }
    l.addEventListener("touchstart", start, { passive: true })
    l.addEventListener("touchmove", move, { passive: false })
    l.addEventListener("touchend", up)
    l.addEventListener("touchcancel", end)
    l.addEventListener("contextmenu", instead)
    l.addEventListener("dragstart", instead)
    return () => {
      end()
      l.removeEventListener("touchstart", start); l.removeEventListener("touchmove", move); l.removeEventListener("touchend", up)
      l.removeEventListener("touchcancel", end); l.removeEventListener("contextmenu", instead); l.removeEventListener("dragstart", instead)
    }
  }, [])
}
