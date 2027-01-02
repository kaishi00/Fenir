// Dragging a bot to another place in the list, or a chat, from the list or a tab, onto the tabs of a page, to its middle, or to one of its sides, where it gets a page of its own. The menu does the same without dragging.
import { useRef, useState, type CSSProperties, type DragEvent, type RefObject } from "react"
import { drop, hold, letGo } from "../chats/order.ts"
import { onPhone } from "../motion.ts"
import { placeOf, type Place } from "../places.ts"
import { forward } from "../words.ts"
import { find, moveTo, openBeside, work } from "./tabs.ts"
import { pointOf, rectOf } from "../look/size.ts"

type Zone = { at: CSSProperties; line: boolean; drop: (p: Place) => void }
export function useDrag(all: RefObject<HTMLElement | null>) {
  const what = useRef<Place>(undefined), bot = useRef<string>(undefined), [zone, setZone] = useState<Zone>()
  function aim(e: DragEvent): Zone | undefined {
    const { x } = pointOf(e), of = e.target instanceof Element ? e.target.closest(".page") : null, w = work.get(), pane = of && w.panes[[...all.current!.querySelectorAll(".page")].indexOf(of)], p = what.current
    if (!of || !pane || !p) return undefined
    const area = (r: { left: number; top: number; width: number; height: number }, drop: Zone["drop"], line = false): Zone => ({ at: { left: r.left, top: r.top, width: r.width, height: r.height }, line, drop })
    const tabs = [...of.querySelectorAll(".tab")].map(rectOf)
    if ((e.target as Element).closest(".tabs") && tabs.length) {
      const i = tabs.findIndex((r) => (x - r.left - r.width / 2) * forward() < 0), at = i < 0 ? tabs.length : i, r = tabs[Math.min(at, tabs.length - 1)]!
      return area({ left: ((at < tabs.length) === forward() > 0 ? r.left : r.right) - 2, top: r.top + 5, width: 3, height: r.height - 10 }, (p) => moveTo(p, pane.id, at), true)
    }
    const r = rectOf(of), part = (forward() > 0 ? x - r.left : r.right - x) / r.width, f = find(p, w)
    // What is alone in a page can't be beside itself.
    if (!(f && w.panes[f.pane] === pane && pane.tabs.length < 2) && (part > 0.62 || part < 0.24)) {
      const before = part < 0.24
      return area({ left: before === forward() > 0 ? r.left : r.left + r.width / 2, top: r.top, width: r.width / 2, height: r.height }, (p) => openBeside(p, pane.id, before ? "before" : "after"))
    }
    return area(r, (p) => moveTo(p, pane.id, f && w.panes[f.pane] === pane ? f.at : pane.tabs.length))
  }
  /** A bot is moved within its own list. */
  const among = (e: DragEvent) => (bot.current ? (e.target as Element).closest?.(".bot-rows") : undefined)
  const end = () => { what.current = bot.current = undefined; letGo(); setZone(undefined) }
  return {
    zone,
    onDragStart: (e: DragEvent) => {
      const from = onPhone() ? null : (e.target as Element).closest<HTMLElement>(".list-in a, .tab")
      what.current = from ? placeOf(from.dataset.place ?? (from as HTMLAnchorElement).pathname) : undefined
      bot.current = from?.closest<HTMLElement>("li[data-bot]")?.dataset.bot
      if (from?.dataset.place) e.dataTransfer.setData("text/uri-list", new URL(from.dataset.place, location.href).href)
    },
    // Before the message box, which would take the address as words.
    onDragOverCapture: (e: DragEvent) => {
      if (!what.current) return
      const list = among(e)
      if (list) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setZone(undefined); hold(bot.current!, "mouse", list, pointOf(e).y); return }
      letGo()
      const z = aim(e)
      if (z) { e.preventDefault(); e.dataTransfer.dropEffect = "move" }
      setZone(z)
    },
    onDragLeave: (e: DragEvent) => { if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) { letGo(); setZone(undefined) } },
    onDropCapture: (e: DragEvent) => {
      if (among(e) && drop()) { e.preventDefault(); e.stopPropagation(); end(); return }
      const p = what.current, z = aim(e)
      end()
      if (p && z) { e.preventDefault(); e.stopPropagation(); z.drop(p) }
    },
    onDragEnd: end,
  }
}
