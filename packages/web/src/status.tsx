// What one conversation is doing, as a small sign and in words. Every list, header and chat shows it with this, from
// what the server says and what this device knows of its own messages. Nothing else picks a state. status.css draws it.
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { move } from "./motion.ts"
import { useStore } from "./store.ts"
import { line } from "./chats/connection.ts"
import { app, chatIn, isUnread, type App } from "./chats/state.ts"

export type Doing = "idle" | "queued" | "thinking" | "working" | "writing" | "done" | "failed" | "stopped" | "disconnected" | "attention"
export type State = { doing: Doing; words: string }

const idle: State = { doing: "idle", words: "" }, states = {
  notSent: { doing: "failed", words: "Not sent" }, noAnswer: { doing: "failed", words: "No answer" }, cut: { doing: "failed", words: "Cut off" },
  lost: { doing: "disconnected", words: "No connection" }, sending: { doing: "queued", words: "Sending" },
  thinking: { doing: "thinking", words: "Thinking" }, writing: { doing: "writing", words: "Writing" }, done: { doing: "done", words: "New answer" },
  asks: { doing: "attention", words: "Asks you" },
} as const satisfies Record<string, State>

export function stateOf(a: App, chat: string, told: boolean): State {
  const mine = a.unsent.length ? a.unsent.filter((u) => u.chat === chat) : [], c = chatIn(a, chat)
  if (mine.some((u) => u.how === "refused")) return states.notSent
  const busy = mine.length > 0 || (c && c.doing !== "nothing")
  if (busy && told) return states.lost // it may well go on, but nobody here knows
  if (c?.doing === "asks") return states.asks
  if (c?.doing === "writing") return states.writing
  if (c?.doing === "thinking") return states.thinking
  if (mine.length) return states.sending
  // How the last answer ended counts until the person has read it, here or on another device.
  if (!c || !isUnread(a, c)) return idle
  if (c.ended === "failed") return states.noAnswer
  if (c.ended === "interrupted") return states.cut
  return c.ended === "done" || c.ended === "too-long" ? states.done : idle // whoever stopped it knows
}
const moves = (d: Doing) => d === "thinking" || d === "working" || d === "writing"
/** One kind of work can follow another in a blink, so each stays long enough to be seen. Whatever isn't work shows at once. */
export function useSteady(next: State): State {
  const [shown, show] = useState(next), since = useRef(0)
  useEffect(() => {
    const put = () => { since.current = performance.now(); show(next) }
    const left = moves(shown.doing) && moves(next.doing) && shown.doing !== next.doing ? 400 - (performance.now() - since.current) : 0
    if (left <= 0) return put()
    const t = setTimeout(put, left)
    return () => clearTimeout(t)
  }, [next])
  return moves(next.doing) && moves(shown.doing) ? shown : next
}
export function useDoing(chat: string): State {
  const told = useStore(line, (l) => l.told)
  return useSteady(useStore(app, (a) => stateOf(a, chat, told)))
}

// They move only where someone can see them.
const seen = new IntersectionObserver((all) => { for (const e of all) e.target.toggleAttribute("data-off", !e.isIntersecting) })
document.addEventListener("visibilitychange", () => document.documentElement.classList.toggle("unwatched", document.hidden))

export function Sign({ of }: { of: Doing }) {
  const sign = useRef<HTMLSpanElement>(null), [first] = useState(of)
  useLayoutEffect(() => {
    const e = sign.current!, dots = e.firstElementChild!, at = getComputedStyle(dots).transform
    if (e.dataset.s === of) return
    e.dataset.s = of
    // The dots may be halfway around, and then they finish the turn.
    if (at !== "none") move(dots, [{ transform: at }, { transform: "none" }], 300)
  }, [of])
  useEffect(() => { const e = sign.current!; seen.observe(e); return () => seen.unobserve(e) }, [])
  return <span className="sign" ref={sign} data-s={first} aria-hidden="true"><i className="g"><i className="l"><i className="f" /></i><i className="l"><i className="f" /></i><i className="l"><i className="f" /></i></i><i className="o" /></span>
}
/** `words`: "beside" the sign, or only for a screen reader. */
export function Status({ chat, words = "beside" }: { chat: string; words?: "beside" | "unseen" }) {
  const s = useDoing(chat)
  return s.doing === "idle" ? null : <span className="status" data-s={s.doing}><Sign of={s.doing} /><span className={words === "beside" ? "" : "unseen"}>{s.words}</span></span>
}
