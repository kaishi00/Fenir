// What one conversation is doing, as a small sign and in words. Every list, header and chat shows it with this, from
// what the server says and what this device knows of its own messages. Nothing else picks a state. status.css draws it.
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { move } from "./motion.ts"
import { useStore } from "./store.ts"
import { say } from "./words.ts"
import type { Task } from "@fenir/protocol"
import { line } from "./chats/connection.ts"
import { app, chatIn, isUnread, messagesIn, type App } from "./chats/state.ts"

export type Doing = "idle" | "queued" | "waiting" | "attention" | "thinking" | "writing" | "working" | "unread" | "done" | "failed" | "stopped" | "disconnected"
export type State = { doing: Doing; words: string }

/** The same one each time, or it would look like a change. */
const had = new Map<string, State>()
const steady = (s: State): State => { const of = `${s.doing} ${s.words}`, have = had.get(of); if (!have) had.set(of, s); return have ?? s }
const idle: State = { doing: "idle", words: "" }
const states = {
  notSent: () => steady({ doing: "failed", words: say("Not sent") }), noAnswer: () => steady({ doing: "failed", words: say("No answer") }), cut: () => steady({ doing: "failed", words: say("Cut off") }),
  lost: () => steady({ doing: "disconnected", words: say("No connection") }), sending: () => steady({ doing: "queued", words: say("Sending", "a chat's or task's state") }),
  thinking: () => steady({ doing: "thinking", words: say("Thinking", "a chat's or task's state") }), writing: () => steady({ doing: "writing", words: say("Writing", "a chat's or task's state") }), unread: () => steady({ doing: "unread", words: say("New answer") }),
  asks: () => steady({ doing: "attention", words: say("Asks you") }),
}

/** What it uses, in one word, where this device has the answer that it is for. */
const uses: Record<string, () => string> = { search_web: () => say("Searching", "a chat's or task's state"), read: () => say("Reading", "a chat's or task's state"), browser: () => say("Browsing", "a chat's or task's state"), run: () => say("Running", "a chat's or task's state"), make_file: () => say("Making a file") }
/** How a task is, whether or not anybody has looked at it. */
export function taskSays({ state, why, can }: Pick<Task, "state" | "why" | "can">): State {
  if (state === "queued") return { doing: "queued", words: say("Queued", "a chat's or task's state") }
  if (state === "running") return { doing: "working", words: say("Running", "a chat's or task's state") }
  if (state === "waiting") return why === "model" ? { doing: "waiting", words: say("Waiting for the model") } : why === "others" ? { doing: "waiting", words: say("Waiting for other tasks") } : why === "event" ? { doing: "waiting", words: say("Waiting for something outside") } : { doing: "attention", words: why === "limit" ? say("Out of tokens") : why === "approval" ? say("Needs approval") : why === "browser" ? say("You have its browser") : say("Needs you") }
  if (why === "before") return { doing: "stopped", words: can ? say("Ready to start") : say("Blocked", "a chat's or task's state") }
  if (state === "failed") return { doing: "failed", words: say("Failed", "a chat's or task's state") }
  if (state === "stopped") return { doing: "stopped", words: say("Stopped", "a chat's or task's state") }
  return { doing: "done", words: state === "partly" ? say("Partly completed") : say("Completed", "a chat's or task's state") }
}
export function stateOf(a: App, chat: string, told: boolean): State {
  const mine = a.unsent.length ? a.unsent.filter((u) => u.chat === chat) : [], c = chatIn(a, chat)
  if (mine.some((u) => u.how === "refused")) return states.notSent()
  const busy = mine.length > 0 || (c && (c.doing !== "nothing" || c.task?.state === "running"))
  if (busy && told) return states.lost() // it may well go on, but nobody here knows
  if (c?.doing === "asks") return states.asks()
  if (c?.doing === "writing" || c?.doing === "thinking") {
    const last = messagesIn(a, chat).at(-1), tool = last?.from === "model" && last.state === "writing" ? last.work?.now?.tool : undefined
    if (typeof tool === "string") return steady({ doing: "working", words: Object.hasOwn(uses, tool) ? uses[tool]!() : say("Working", "a chat's or task's state") })
  }
  if (c?.doing === "writing") return states.writing()
  if (c?.doing === "thinking") return states.thinking()
  if (mine.length) return states.sending()
  if (c?.task && c.task.ended === null) return steady(taskSays(c.task))
  // How the last answer ended counts until the person has read it, here or on another device.
  if (!c || !isUnread(a, c)) return idle
  if (c.task) { const s = taskSays(c.task); return steady(s.doing === "done" ? { ...s, doing: "unread" } : s) }
  if (c.ended === "failed") return states.noAnswer()
  if (c.ended === "interrupted") return states.cut()
  if (c.kind === "bot-chat" && c.ended === null) return states.unread() // its bot wrote by itself, and nobody has asked it anything here
  return c.ended === "done" || c.ended === "too-long" ? states.unread() : idle // whoever stopped it knows
}
const moves = (d: Doing) => d === "thinking" || d === "writing" || d === "working"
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

/** Gives what ends it. */
export const whileSeen = (e: Element) => { seen.observe(e); return () => { seen.unobserve(e); e.removeAttribute("data-off") /* the element can go on with something else in it */ } }

export function Sign({ of }: { of: Doing }) {
  const sign = useRef<HTMLSpanElement>(null), [first] = useState(of)
  useLayoutEffect(() => {
    const e = sign.current!, dots = e.firstElementChild!, at = getComputedStyle(dots).transform
    if (e.dataset.s === of) return
    e.dataset.s = of
    // The dots may be halfway around, and then they finish the turn.
    if (at !== "none") move(dots, [{ transform: at }, { transform: "none" }], 300)
  }, [of])
  useEffect(() => whileSeen(sign.current!), [])
  return <span className="sign" ref={sign} data-s={first} aria-hidden="true"><i className="g"><i className="l"><i className="f" /></i><i className="l"><i className="f" /></i><i className="l"><i className="f" /></i></i><i className="o" /></span>
}
/** `words`: "beside" the sign, or only for a screen reader. */
export function Status({ chat, words = "beside" }: { chat: string; words?: "beside" | "unseen" }) {
  const s = useDoing(chat)
  return s.doing === "idle" ? null : <span className="status" data-s={s.doing}><Sign of={s.doing} /><span className={words === "beside" ? "" : "unseen"}>{s.words}</span></span>
}
