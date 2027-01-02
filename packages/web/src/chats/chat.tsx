// A chat, a Bot Chat or a session. Its saved copy is there at once, and what is newer comes in below.
import { nameDrawings, type Card, type Message } from "@fenir/protocol"
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react"
import { Icon } from "../icon.tsx"
import { calm, move, rise } from "../motion.ts"
import { go, pathOf } from "../places.ts"
import { keepSpot, spotOf } from "../frame/tabs.ts"
import { useStore } from "../store.ts"
import { toNew } from "./back.ts"
import { InChat } from "./codes.tsx"
import { details, messages as load, missing, older, target } from "./load.ts"
import { plain } from "./split.ts"
import { Opening, useOpens } from "./opening.tsx"
import { Recap } from "./recap.tsx"
import { Reply, Said, Told, Unanswered, Way } from "./message.tsx"
import type { Unsent } from "./saves.ts"
import { atRest, glide, halt, wayLeft } from "./flow.ts"
import { line } from "./connection.ts"
import { app, chatIn, messagesIn, onScreen, waitsFor } from "./state.ts"
import { WithIt } from "../files/files.tsx"
import { putInto } from "../files/uploads.ts"
import { draft } from "./drafts.ts"
import { staysOut } from "./ways.ts"
import { placed, type Placed } from "./place.ts"
import { useReading } from "./read.ts"
import { resize } from "../frame/panels.ts"
import { firstWord, letGo, sentAt } from "./send.ts"
import { dayOf, sameDay, timeOf } from "./when.ts"
import { lastTold } from "./work.tsx"
import { rectOf } from "../look/size.ts"

const step = 50
/** Where someone was reading: that message, so far from the top. `top`: the first one that was drawn, `last`: the newest. `fresh`: whether there was something new that they hadn't seen. */
type Spot = { row: string; y: number; top: string | undefined; last: string | undefined; fresh: boolean }
/** Whether it was deleted, or was never this person's. */
export const useGone = (id: string | undefined): boolean => {
  const none = useStore(missing, (m) => id !== undefined && m.includes(id)), deleted = useStore(app, (a) => id !== undefined && a.data.gone.includes(id))
  return none || deleted
}
type Row = { at: Message | { id: string; created: number; from: "me"; text: string; files: Unsent["files"]; skills?: Unsent["skills"] }; day: string | undefined }

/** `beside`: in the panel, and not the page. */
export function Chat({ id, beside = false }: { id: string; beside?: boolean }) {
  const flow = useRef<HTMLDivElement>(null)
  const chat = useStore(app, (a) => chatIn(a, id)), all = useStore(app, (a) => messagesIn(a, id)), bot = useStore(app, (a) => (chat ? a.data.bots[chat.bot] : undefined))
  const unsent = useStore(app, (a) => a.unsent), models = useStore(app, (a) => a.models), next = useStore(app, (a) => a.older[id])
  const told = useStore(line, (l) => l.told), opens = useOpens(id)
  const gone = useGone(id), left = useMemo(() => unsent.filter((u) => u.chat === id && !all.some((m) => m.id === u.id)), [unsent, all, id])
  const out = useStore(app, (a) => a.unsent.filter((u) => u.chat === id && staysOut(a, u)).map((u) => u.id).join(" "))
  const mine = useMemo(() => left.filter((u) => !out.includes(u.id)), [left, out]) // the others stand above the message box

  useEffect(() => {
    const done = onScreen(id)
    void load(id)
    void details(id)
    return done
  }, [id])
  useReading(flow, id)
  const said = all.findLast((m) => m.from !== "fenir" || forBot(m.card))
  const writing = all.findLast((m) => m.from === "model" && m.state === "writing")
  const onItsWay = mine.some((u) => u.how !== "refused")

  // More of what is saved first, and then from the server.
  // `top`: the first one drawn. It stays that when new ones come, so that nobody loses the one they are reading.
  // Only once the chat is loaded: one's own message can be there sooner, and what was said before it isn't further up.
  const [spot] = useState(() => spotOf<Spot>({ id: "chat", chat: id }))
  const [top, setTop] = useState(spot?.top), [wants, setWants] = useState(false), at = all.findIndex((m) => m.id === top), from = at < 0 ? Math.max(0, all.length - step) : at, up = from > 0 || !!next
  const show = () => setTop(all[Math.max(0, from - step)]!.id), more = () => { if (from > 0) show(); else if (next) { setWants(true); void older(id) } }
  useLayoutEffect(() => {
    if (wants && from > 0) { setWants(false); show() } else if (at < 0 && all.length && next !== undefined) setTop(all[from]!.id)
  })
  // What comes of a task while the answer is still written stands in or above it, so the answer stays the last one.
  const was = useRef<Placed>(undefined), shownRows = useMemo(() => all.slice(from), [all, from]), place = useMemo(() => (was.current = placed(shownRows, was.current)), [shownRows]), last = place.rows.at(-1)
  // Not when `mine` changes: a message leaves it a moment before it is in the chat, and then `last` is still the answer before.
  useEffect(() => { if (last?.from !== "model" || onItsWay) return; if (last.text && sentAt.has(id)) firstWord(id); else if (last.state !== "writing") sentAt.delete(id) }, [id, last?.id, last?.from === "model" && last.state, !last?.text])
  // The one that a link leads to can be further up than what is here.
  const goal = useStore(target, (t) => (t?.chat === id ? t.message : undefined)), found = goal === undefined ? -1 : all.findIndex((m) => m.id === goal)
  useLayoutEffect(() => { if (found >= 0 && found < from) setTop(all[Math.max(0, found - 5)]!.id) })
  useEffect(() => { if (goal === undefined || found >= 0 || next === undefined) return; if (next) void older(id); else target.set(undefined) }, [goal, found, next, id])
  const button = useScroll(flow, id, last?.id ?? mine.at(-1)?.id, mine.at(-1)?.id, more, found >= from && found >= 0 ? goal : undefined, spot, all[from]?.id, onItsWay || !!writing)

  // What is in the chat when it opens was there already.
  const open = useRef(false)
  useEffect(() => { open.current = next !== undefined })

  if (gone) return <Gone id={id} unsent={left} bot={chat?.bot} beside={beside} />
  const rows: Row[] = []
  let before = from > 0 ? all[from - 1]!.created : undefined
  for (const at of [...place.rows, ...mine.map((u) => ({ id: u.id, created: u.created, from: "me" as const, text: u.text, files: u.files, skills: u.skills }))]) {
    if (at.from === "model" && at.state === "steered" && !at.text && !at.did?.length) continue // it had only begun to look when the person wrote
    rows.push({ at, day: before === undefined || !sameDay(before, at.created) || at.created - before > 3_600_000 ? `${dayOf(at.created)}, ${timeOf(at.created)}` : undefined })
    before = at.created
  }
  const waits = waitsFor(all)
  const waiting = next === undefined && !mine.length
  // Where the model began to read, by the last answer that it really read something for.
  const read = all.findLast((m) => m.from === "model" && (m.text || (m.count && m.count.kind !== "unknown"))), since = read?.from === "model" ? read.since : undefined
  // The first one that the model gets word for word, after its summary.
  const upto = chat?.summary?.upto, onward = upto === undefined ? undefined : shownRows.find((m, i) => m.created > upto && (from + i === 0 || all[from + i - 1]!.created <= upto))?.id
  return <InChat value={id}><div className="flow" ref={flow}>
    <h2 className="unseen">Messages</h2>
    {up && <button className="text-button earlier" aria-disabled={wants} onClick={more}>{wants ? "Loading earlier messages" : "Earlier messages"}</button>}
    {since && !shownRows.some((m) => m.id === since) && <p className="note small muted">This chat is longer than the model can read. {bot?.name ?? "Fenir"} answers from a message further up, and you still see everything.</p>}
    {/* Whatever isn't here yet has a place of its own, and never another chat's messages. */}
    {waiting && all.length === 0 && <><p className="said waiting"><span className="unseen">Loading this chat</span></p><div className="waiting-reply" /></>}
    {!waiting && !up && chat?.kind === "bot-chat" && bot && <Opening chat={id} bot={bot} />}
    {!waiting && all.length === 0 && !mine.length && chat && !opens && <div className="empty"><h2 className="lead">{chat.kind === "bot-chat" ? `Your Bot Chat with ${bot?.name ?? "Fenir"}` : "Nothing said yet"}</h2>
      {chat.kind === "bot-chat" && <p className="muted">It never starts over, so {bot?.name ?? "Fenir"} always knows where you left off. For one subject on its own, start a session.</p>}</div>}
    {rows.map(({ at, day }) => <Fragment key={at.id}>
      {day && <p className="day small muted">{day}</p>}
      {at.id === since && <p className="note small muted">This chat is longer than the model can read. {bot?.name ?? "Fenir"} answers from the messages below, and you still see everything.</p>}
      {at.id === onward && <Recap key={upto} chat={id} name={bot?.name ?? "Fenir"} />}
      <div className="row" data-row={at.id}>
        {at.from === "model" ? <Reply of={at} bot={bot} models={models} last={at === said && !mine.length} task={chat && chat.kind === "task"} open={open} came={place.within.get(at.id)} /> : at.from === "fenir" ? <Told of={at} /> : <Said id={at.id} text={at.text} files={at.files} skills={at.skills} chat={id} bot={at.from === "me" ? undefined : chat?.bot} at={at.created} kept={at.from === "me" && (told || mine.find((u) => u.id === at.id)!.how === "refused")} />}
        {at.from === "person" && writing && at.created > writing.created && <p className="way small muted">{bot?.name ?? "Fenir"} reads this at the next step, or right after this answer</p>}
        {at.from === "me" && <Way of={mine.find((u) => u.id === at.id)!} />}
      </div>
    </Fragment>)}
    {said?.from === "person" && !mine.length && chat?.doing === "nothing" && chat.kind !== "task" && chat.n > said.n && (waits ? <p className="small muted waits" role="status">{said.files?.some((f) => f.state === "failed" || f.state === "gone") ? `Not all of its files came. Once ${waits === 1 ? "the last one is" : "the others are"} there, you can have it answered without what is missing.` : `${bot?.name ?? "Fenir"} answers once ${waits === 1 ? "the file is" : "the files are"} there.`}</p> : <Unanswered of={said} />)}
    <Finished of={all.findLast((m) => m.from === "model")} name={bot?.name ?? "Fenir"} here={next !== undefined} />
    {button}
  </div></InChat>
}

/** What Fenir says in between answers nothing. These are there for the bot, and are answered as a person is, so nothing before them can be asked again. */
const forBot = (card: Card | null) => card !== null && card.kind !== "reminder" && card.kind !== "followed" && card.kind !== "task" && card.kind !== "limit" && card.kind !== "found" && card.kind !== "long" && card.kind !== "going"

function Gone({ id, unsent, bot, beside }: { id: string; beside: boolean; unsent: Unsent[]; bot: string | undefined }) {
  const from = pathOf({ id: "chat", chat: id }), text = [...unsent.map((u) => u.text), draft(from)].filter((t) => t.trim()).join("\n\n")
  const uploads = useStore(app, (a) => a.uploads), sent = unsent.flatMap((u) => u.files ?? []), files = [...sent, ...uploads.filter((u) => u.where === from)]
  function move() {
    putInto(from, sent.map((f) => f.id))
    for (const u of unsent) letGo(u.id)
    toNew(bot, text, from)
  }
  return <div className="empty"><h2 className="lead">This chat isn’t here</h2><p className="muted">It may have been deleted on another device, or the link is to someone else’s chat.</p>
    {(text || files.length > 0) && <><p>What you {text ? "wrote" : "added"} here wasn’t sent, and is still on this device:</p>{files.length > 0 && <WithIt files={files.map(({ id, name, size }) => ({ id, name, size }))} />}{text && <p className="said">{text}</p>}<button className="button first" onClick={move}>Put it in a new session</button></>}{beside ? <button className="button" onClick={() => resize({ open: "" }, false)}>Close the task</button> : <button className="button" onClick={() => go({ id: "home" })}>Go to Home</button>}</div>
}

/** Says an answer once, when it is finished. What streams isn't said, and neither is what was here already. */
function Finished({ of: m, name, here }: { of: Extract<Message, { from: "model" }> | undefined; name: string; here: boolean }) {
  const [said, setSaid] = useState(""), was = useRef<string>(undefined)
  useEffect(() => {
    if (!here) return
    const now = m && m.state !== "writing" ? m.id : "", before = was.current
    was.current = now
    if (before === undefined || before === now) return
    setSaid(m && (m.state === "done" || m.state === "too-long") ? `${name}: ${plain(nameDrawings(lastTold(m)))}` : "")
  }, [m, name, here])
  return <p className="unseen" role="status" data-finished="">{said}</p>
}

/**
 * The only one that moves the page. At the end it stays at the end. Anywhere else, what is being read stays
 * where it is, whatever changes above it, and a button says that there is something new.
 */
function useScroll(flow: RefObject<HTMLDivElement | null>, id: string, last: string | undefined, sent: string | undefined, more: () => void, goal: string | undefined, spot: Spot | undefined, top: string | undefined, live: boolean) {
  /** What comes in glides in. What is there when one looks, or what changes because the window does, is simply there. */
  const moves = useRef(0), placed = useRef<{ wide: number; walker: Element | null; y: number; words: HTMLElement | undefined; at: number }>(undefined)
  if (live) moves.current = Infinity; else if (moves.current === Infinity) moves.current = performance.now() + 1500
  const first = useRef(top)
  first.current = top
  const end = useRef(true), reading = useRef<{ row: Element; y: number }>(undefined), was = useRef<{ id: string; last: string | undefined; sent: string | undefined }>(undefined)
  const [fresh, draw] = useState(false), isFresh = useRef(false), load = useRef(more), dock = useRef<HTMLButtonElement>(null)
  load.current = more
  const setFresh = (is: boolean) => { isFresh.current = is; draw(is) }
  const scroller = () => flow.current?.closest<HTMLElement>(".scroll")
  const remember = () => {
    const s = scroller()
    if (!s) return
    const top = rectOf(s).top, rows = s.getElementsByClassName("row")
    let low = 0, high = rows.length - 1
    while (low < high) { const mid = (low + high) >> 1; if (rectOf(rows[mid]!).bottom > top) high = mid; else low = mid + 1 }
    const row = rows[low] as HTMLElement | undefined, r = row && { row, y: rectOf(row).top - top }
    reading.current = r
    keepSpot({ id: "chat", chat: id }, !end.current && r?.row.dataset.row ? { row: r.row.dataset.row, y: r.y, top: first.current, last: was.current?.last, fresh: isFresh.current } satisfies Spot : undefined)
  }
  const settle = () => {
    const s = scroller(), r = reading.current
    if (!s) return
    if (end.current && flow.current) {
      const f = flow.current, before = placed.current, top = s.scrollTop
      atRest(f)
      const walker = f.querySelector<HTMLElement>(".walker"), y = walker?.offsetTop ?? 0
      if (was.current?.last !== undefined) s.scrollTop = s.scrollHeight // before anything is said, what the chat begins with is read from its top
      // What comes in above the last words, such as what a task did, leaves those where they are.
      const words = [...f.querySelectorAll<HTMLElement>(".reply > .its-words")].at(-1), at = words?.offsetTop ?? 0
      placed.current = { wide: f.clientWidth, walker, y, words, at }
      const by = s.scrollTop - top - (words && words === before?.words ? Math.max(0, at - before.at) : 0), soon = before?.wide === f.clientWidth && performance.now() < moves.current
      glide(f, soon && by > 0 ? Math.min(by, s.clientHeight * 0.6) : 0, soon && walker && walker === before.walker ? Math.max(0, y - before.y) : 0)
    }
    else if (r?.row.isConnected) { const off = rectOf(r.row).top - rectOf(s).top - r.y; if (Math.abs(off) > 0.5) s.scrollTop += off }
  }
  useLayoutEffect(() => {
    const s = scroller(), before = was.current?.id === id ? was.current : undefined
    if (!s) return
    was.current = { id, last, sent }
    if (!before) {
      const row = spot && s.querySelector(`[data-row="${CSS.escape(spot.row)}"]`)
      end.current = !row
      if (row) reading.current = { row, y: spot.y }
      setFresh(!!row && (spot.fresh || spot.last !== last))
    }
    const mine = !!before && sent !== undefined && sent !== before.sent
    if (mine) end.current = true
    settle()
    if (before && last !== before.last && !end.current && before.last !== undefined) setFresh(true)
    remember()
  })
  // After that, so that it has the last word.
  useLayoutEffect(() => {
    const s = scroller(), row = goal === undefined ? null : s?.querySelector<HTMLElement>(`[data-row="${CSS.escape(goal)}"]`)
    if (!s || !row) return
    end.current = false
    s.scrollTop += rectOf(row).top - rectOf(s).top - Math.min(120, s.clientHeight / 4)
    reading.current = { row, y: rectOf(row).top - rectOf(s).top }
    row.tabIndex = -1
    row.focus({ preventScroll: true })
    move(row, [{ background: "var(--raised-more)" }, { background: "transparent" }], 1600)
    target.set(undefined)
  }, [goal])
  useEffect(() => {
    const s = scroller()
    if (!s) return
    let far = s.scrollHeight
    const scrolled = () => {
      end.current = s.scrollHeight - s.scrollTop - s.clientHeight - (flow.current ? wayLeft(flow.current) : 0) < 60
      if (!end.current && flow.current) { const way = halt(flow.current); if (way) s.scrollTop -= way } // who reads further up is never moved
      if (end.current) setFresh(false)
      remember()
      if (s.scrollTop < 500 && s.scrollHeight > s.clientHeight && s.scrollHeight !== far) { far = s.scrollHeight; load.current() }
    }
    const sized = new ResizeObserver(() => { settle(); remember() })
    sized.observe(s)
    if (s.firstElementChild) sized.observe(s.firstElementChild)
    s.addEventListener("scroll", scrolled, { passive: true })
    return () => {
      sized.disconnect()
      s.removeEventListener("scroll", scrolled)
    }
  }, [id])
  useLayoutEffect(() => { if (fresh) rise(dock.current) }, [fresh])
  return fresh && <button className="button newer" ref={dock} onClick={() => { const s = scroller(); s?.scrollTo({ top: s.scrollHeight, behavior: calm() ? "auto" : "smooth" }) }}>New messages<Icon name="down" size={16} /></button>
}
