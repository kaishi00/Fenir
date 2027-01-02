// The bot's face under the words that it writes. It comes up when it is asked, walks along below what it writes, and leaves when it is done.
import { useLayoutEffect, useRef, type ReactNode } from "react"
import type { Bot } from "@fenir/protocol"
import { away, calm, move } from "../motion.ts"
import type { Doing } from "../status.tsx"
import { forward } from "../words.ts"
import { Face } from "./bot.tsx"
import { sentAt } from "./send.ts"
import { app, messagesIn } from "./state.ts"
import { rectOf } from "../look/size.ts"

/** Where it was last in each chat, for the answer that goes on from there. */
const last = new Map<string, { at: number } & Place>()
type Place = { x: number; y: number; width: number }
/** Its middle and its size, which stay the same while it turns. */
function placeOf(f: HTMLElement): Place { const r = rectOf(f); return { x: r.x + r.width / 2, y: r.y + r.height / 2, width: f.offsetWidth } }
/** What a picture does by itself goes on meanwhile. */
const add = { composite: "add" } as const
/** `came`: whether the answer began here, rather than being there already. */
export function Walker({ chat, of: id, bot, does, wrote, tool, came, children }: { chat: string; of: string; bot: Bot | undefined; does: Doing; wrote: boolean; tool: string | null; came: boolean; children: ReactNode }) {
  const all = useRef<HTMLDivElement>(null), had = useRef(wrote), face = () => all.current?.querySelector<HTMLElement>(".face")
  useLayoutEffect(() => {
    const f = face(), from = last.get(chat), since = Date.now() - (sentAt.get(chat) ?? 0), after = (ms: number) => Math.max(0, Math.min(ms, ms - since))
    last.delete(chat)
    if (f && came) {
      const now = placeOf(f)
      if (from && Date.now() - from.at < 1500) move(f, [{ transform: `translate(${from.x - now.x}px,${from.y - now.y}px) scale(${from.width / now.width})` }, { transform: "none" }], 380, add)
      else if (!wrote) {
        const how = { delay: after(230), easing: "cubic-bezier(.3,1.4,.5,1)" }
        move(f, [{ transform: "translateY(56px) scale(.5)" }, { transform: "none" }], 400, { ...how, ...add })
        move(f, [{ opacity: 0 }, { opacity: 1 }], 400, how)
      }
      if (!wrote) move(f.nextElementSibling, [{ opacity: 0, transform: `translateX(${-8 * forward()}px)` }, { opacity: 1, transform: "none" }], 240, { delay: after(430) })
    }
    return () => {
      const f = face(), reply = all.current?.parentElement
      if (!f || !reply) return
      const place = placeOf(f), of = rectOf(reply)
      // Another answer follows at once. One without a word is gone by now, so only what is saved still says so.
      if (messagesIn(app.get(), chat).some((m) => m.id === id && m.from === "model" && m.state === "steered")) { last.set(chat, { at: Date.now(), ...place }); return }
      if (calm()) return
      const left = f.cloneNode(true) as HTMLElement, { fontSize, transform } = getComputedStyle(f), half = place.width / 2
      left.ariaHidden = "true"
      Object.assign(left.style, { position: "absolute", translate: "", left: `${place.x - half - of.x}px`, top: `${place.y - half - of.y}px`, width: `${place.width}px`, height: `${place.width}px`, fontSize, animation: "none", transform })
      reply.append(left)
      const a = move(left, [{ transform, opacity: 1 }, { transform: "translateY(-8px) scale(.3)", opacity: 0 }], 200, { easing: away, fill: "forwards" })
      if (a) a.onfinish = a.oncancel = () => left.remove(); else left.remove()
    }
  }, [chat, id])
  // With its first word it gets small.
  useLayoutEffect(() => {
    if (wrote && !had.current) move(face(), [{ transform: `translate(${44 * forward()}%,44%) scale(1.88)` }, { transform: "none" }], 340, add)
    had.current = wrote
  }, [wrote])
  return <div className="walker" data-writes={wrote ? "" : undefined} data-tool={tool ?? undefined} ref={all}><Face bot={bot} does={does} moves />{children}</div>
}
