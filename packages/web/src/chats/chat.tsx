// A chat, a Bot Chat or a session. Its saved copy is there at once, and what is newer comes in below.
import type { Message } from "@fenir/protocol"
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react"
import { Icon } from "../icon.tsx"
import { calm, move, rise } from "../motion.ts"
import { go } from "../places.ts"
import { useStore } from "../store.ts"
import { messages as load, missing, older } from "./load.ts"
import { plain } from "./markdown.tsx"
import { Reply, Said, Way } from "./message.tsx"
import { app, chatIn, messagesIn, seen, shown } from "./state.ts"
import { firstWord, sentAt } from "./send.ts"
import { dayOf, sameDay } from "./when.ts"

const step = 50
type Row = { at: Message | { id: string; created: number; from: "me"; text: string }; day: string | undefined }

export function Chat({ id }: { id: string }) {
  const flow = useRef<HTMLDivElement>(null)
  const chat = useStore(app, (a) => chatIn(a, id)), all = useStore(app, (a) => messagesIn(a, id)), bot = useStore(app, (a) => (chat ? a.data.bots[chat.bot] : undefined))
  const unsent = useStore(app, (a) => a.unsent), models = useStore(app, (a) => a.models), next = useStore(app, (a) => a.older[id])
  const gone = useStore(missing, (m) => m.includes(id)), listed = useStore(app, (a) => a.listed)
  const [many, setMany] = useState(step), mine = useMemo(() => unsent.filter((u) => u.chat === id && !all.some((m) => m.id === u.id)), [unsent, all, id])

  useEffect(() => {
    shown.chat = id
    void load(id)
    const look = () => { if (document.visibilityState === "visible") seen(id) }
    look()
    document.addEventListener("visibilitychange", look)
    return () => { document.removeEventListener("visibilitychange", look); if (shown.chat === id) shown.chat = undefined }
  }, [id])
  const last = all.at(-1)
  useEffect(() => { if (last?.from === "model" && last.text && sentAt.has(id)) firstWord(id) }, [last, id])

  // More of what is saved first, and then from the server.
  const from = Math.max(0, all.length - many), up = from > 0 || !!next
  const more = () => { if (from > 0) setMany(many + step); else if (next) void older(id).then(() => setMany((n) => n + step)) }
  const button = useScroll(flow, id, last?.id ?? mine.at(-1)?.id, mine.at(-1)?.id, more)

  if (gone || (listed && !chat && all.length === 0 && next !== undefined)) return <Gone />
  const rows: Row[] = [], shownRows = all.slice(from)
  let before = from > 0 ? all[from - 1]!.created : undefined
  for (const at of [...shownRows, ...mine.map((u) => ({ id: u.id, created: u.created, from: "me" as const, text: u.text }))]) { rows.push({ at, day: before === undefined || !sameDay(before, at.created) ? dayOf(at.created) : undefined }); before = at.created }
  const waiting = next === undefined && !mine.length
  return <div className="flow" ref={flow}>
    <h2 className="unseen">Messages</h2>
    {up && <button className="text-button earlier" onClick={more}>Earlier messages</button>}
    {/* Whatever isn't here yet has a place of its own, and never another chat's messages. */}
    {waiting && all.length === 0 && <><p className="said waiting"><span className="unseen">Loading this chat</span></p><div className="waiting-reply" /></>}
    {!waiting && all.length === 0 && !mine.length && chat && <div className="empty"><h2 className="lead">{chat.kind === "bot-chat" ? `Your Bot Chat with ${bot?.name ?? "Fenir"}` : "Nothing said yet"}</h2>
      {chat.kind === "bot-chat" && <p className="muted">It never starts over, so {bot?.name ?? "Fenir"} always knows where you left off. For one subject on its own, start a session.</p>}</div>}
    {rows.map(({ at, day }) => <Fragment key={at.id}>
      {day && <p className="day small muted">{day}</p>}
      <div className="row" data-row={at.id}>
        {at.from === "model" ? <Reply of={at} bot={bot} models={models} last={at === last && !mine.length} /> : <Said id={at.id} text={at.text} />}
        {at.from === "me" && <Way of={mine.find((u) => u.id === at.id)!} />}
      </div>
    </Fragment>)}
    <Finished of={all.findLast((m) => m.from === "model")} name={bot?.name ?? "Fenir"} here={next !== undefined} />
    {button}
  </div>
}

function Gone() {
  return <div className="empty"><h2 className="lead">This chat isn’t here</h2><p className="muted">It may have been deleted on another device, or the link is to someone else’s chat.</p><button className="button" onClick={() => go({ id: "home" })}>Go to Home</button></div>
}

/** Says an answer once, when it is finished. What streams isn't said, and neither is what was here already. */
function Finished({ of: m, name, here }: { of: Extract<Message, { from: "model" }> | undefined; name: string; here: boolean }) {
  const [said, setSaid] = useState(""), was = useRef<string>(undefined)
  useEffect(() => {
    if (!here) return
    const now = m && m.state !== "writing" ? m.id : "", before = was.current
    was.current = now
    if (before === undefined || before === now) return
    setSaid(m && (m.state === "done" || m.state === "too-long") ? `${name}: ${plain(m.text)}` : "")
  }, [m, name, here])
  return <p className="unseen" role="status" data-finished="">{said}</p>
}

/**
 * The only one that moves the page. At the end it stays at the end. Anywhere else, what is being read stays
 * where it is, whatever changes above it, and a button says that there is something new.
 */
function useScroll(flow: RefObject<HTMLDivElement | null>, id: string, last: string | undefined, sent: string | undefined, more: () => void) {
  const end = useRef(true), reading = useRef<{ row: Element; y: number }>(undefined), was = useRef<{ id: string; last: string | undefined; sent: string | undefined }>(undefined)
  const [fresh, setFresh] = useState(false), load = useRef(more), dock = useRef<HTMLButtonElement>(null)
  load.current = more
  const scroller = () => flow.current?.closest<HTMLElement>(".scroll")
  const remember = () => {
    const s = scroller()
    if (!s) return
    const top = s.getBoundingClientRect().top, rows = s.getElementsByClassName("row")
    let low = 0, high = rows.length - 1
    while (low < high) { const mid = (low + high) >> 1; if (rows[mid]!.getBoundingClientRect().bottom > top) high = mid; else low = mid + 1 }
    reading.current = rows[low] && { row: rows[low]!, y: rows[low]!.getBoundingClientRect().top - top }
  }
  const settle = () => {
    const s = scroller(), r = reading.current
    if (!s) return
    if (end.current) s.scrollTop = s.scrollHeight
    else if (r?.row.isConnected) { const off = r.row.getBoundingClientRect().top - s.getBoundingClientRect().top - r.y; if (Math.abs(off) > 0.5) s.scrollTop += off }
  }
  useLayoutEffect(() => {
    const s = scroller(), before = was.current?.id === id ? was.current : undefined
    if (!s) return
    was.current = { id, last, sent }
    if (!before) { end.current = true; setFresh(false) }
    const mine = !!before && sent !== undefined && sent !== before.sent, top = s.scrollTop
    if (mine) end.current = true
    settle()
    // One's own message pushes the ones before it up.
    const by = s.scrollTop - top
    if (mine && by > 1 && !calm()) for (const row of [...s.getElementsByClassName("row")].slice(-12)) if ((row as HTMLElement).dataset.row !== sent) move(row, [{ transform: `translateY(${by}px)` }, { transform: "none" }], 380)
    if (before && last !== before.last && !end.current && before.last !== undefined) setFresh(true)
    remember()
  })
  useEffect(() => {
    const s = scroller()
    if (!s) return
    let far = s.scrollHeight
    const scrolled = () => {
      end.current = s.scrollHeight - s.scrollTop - s.clientHeight < 60
      if (end.current) setFresh(false)
      remember()
      if (s.scrollTop < 500 && s.scrollHeight > s.clientHeight && s.scrollHeight !== far) { far = s.scrollHeight; load.current() }
    }
    const sized = new ResizeObserver(() => { settle(); remember() })
    sized.observe(s)
    if (s.firstElementChild) sized.observe(s.firstElementChild)
    s.addEventListener("scroll", scrolled, { passive: true })
    return () => { sized.disconnect(); s.removeEventListener("scroll", scrolled) }
  }, [id])
  useLayoutEffect(() => { if (fresh) rise(dock.current) }, [fresh])
  return fresh && <button className="button newer" ref={dock} onClick={() => { const s = scroller(); s?.scrollTo({ top: s.scrollHeight, behavior: calm() ? "auto" : "smooth" }) }}>New messages<Icon name="down" size={16} /></button>
}
