// Inbox: what came of scheduled tasks. Each is the conversation in which it was done, so opening it reads it, on every device, and writing there goes on with it.
import { nameDrawings, parseInbox, type Chat, type InInbox } from "@fenir/protocol"
import { useEffect, useRef, useState } from "react"
import { useGlide } from "../motion.ts"
import { linkTo } from "../places.ts"
import { NoAnswer } from "../server.ts"
import { useList } from "../settings/lists.ts"
import { Sign, useDoing } from "../status.tsx"
import { useStore } from "../store.ts"
import { Face } from "./bot.tsx"
import { line } from "./connection.ts"
import { useBots } from "./lists.tsx"
import { plain } from "./split.ts"
import { app, askMine, chatIn, isUnread, Over, take, type App } from "./state.ts"
import { dayOf, sameDay, timeOf } from "./when.ts"

/** The newer of what the list said and what the app has heard since. */
const latest = (a: App, c: Chat): Chat => { const here = chatIn(a, c.id); return here && here.n > c.n ? here : c }
const isNew = (a: App, r: InInbox) => isUnread(a, latest(a, r.chat))
/** What is still there, as chats that the app knows from then on, so that they say what they are doing. */
function useRuns(all: InInbox[] | undefined): InInbox[] | undefined {
  const gone = useStore(app, (a) => a.data.gone), lacks = useStore(app, (a) => !!all?.some((r) => (chatIn(a, r.chat.id)?.n ?? -1) < r.chat.n && !a.data.gone.includes(r.chat.id))) // also once the list of chats came, which has none of these
  useEffect(() => { if (all && lacks) take(all.map(({ chat }) => ({ update: { kind: "chat", chat } }))) }, [all, lacks])
  return all?.filter((r) => !gone.includes(r.chat.id))
}
/** In the order in which one saw them first, as long as one looks. What comes meanwhile is on top. */
function useKept(all: InInbox[] | undefined): InInbox[] | undefined {
  const seen = useRef<string[]>([]), ids = all?.map((r) => r.chat.id) ?? [], fresh = ids.filter((id) => !seen.current.includes(id)), shown = seen.current.some((id) => ids.includes(id)), last = ids.findLastIndex((id) => seen.current.includes(id))
  if (fresh.length) seen.current = shown ? [...fresh.filter((id) => ids.indexOf(id) < last), ...seen.current, ...fresh.filter((id) => ids.indexOf(id) > last)] : fresh
  return all?.toSorted((x, y) => seen.current.indexOf(x.chat.id) - seen.current.indexOf(y.chat.id))
}
const needs = (c: Chat) => { const t = c.task; return t?.state === "waiting" ? (t.why === "person" ? "It needs an answer from you. " : "It waits. ") : t?.state === "partly" ? "Part of it is done. " : t?.state === "failed" ? "It didn’t get to the end. " : t?.state === "stopped" ? "It was stopped. " : "" }

function Item({ of: r }: { of: InInbox }) {
  const bot = useBots().find((b) => b.id === r.chat.bot), c = useStore(app, (a) => latest(a, r.chat)), unread = useStore(app, (a) => isNew(a, r)), s = useDoing(c.id), at = c.answered ?? c.created
  return <li data-glide={c.id}><a className={unread ? "unread" : undefined} {...linkTo({ id: "chat", chat: c.id })}>
    <Face bot={bot} size="small" />{unread && <span className="unseen">New: </span>}<b>{c.title}</b>
    <span className="small muted whose">with {bot?.name ?? "Fenir"}</span>
    {s.doing === "idle" ? <span className="small muted">{sameDay(at, Date.now()) ? timeOf(at) : dayOf(at, true)}</span> : <span className="status" data-s={s.doing}><Sign of={s.doing} />{s.words}</span>}
    <span className="last muted">{c.task?.state === "failed" ? <span className="broken">{needs(c)}</span> : needs(c)}{plain(nameDrawings(r.said))}</span>
  </a></li>
}

/** How many nobody has read, for the menu. "" if none. Those come first in the list, so its first page is enough up to that many. */
export function useUnread(): string {
  const all = useList("inbox"), runs = useRuns(all?.runs), n = useStore(app, (a) => runs?.filter((r) => isNew(a, r)).length ?? 0)
  return n ? `${n}${all!.next !== null && n === runs!.length ? "+" : ""}` : ""
}

/** On Home, once there is something in it. Those that nobody has read come first, and keep their places while one looks. */
export function InboxOnHome() {
  const runs = useKept(useRuns(useList("inbox")?.runs)), fresh = useStore(app, (a) => runs?.filter((r) => isNew(a, r)).length ?? 0)
  if (!runs?.length) return null
  return <section><div className="label-row"><h2 className="label">Inbox{fresh > 0 && `, ${fresh} new`}</h2><a className="text-button" {...linkTo({ id: "inbox" })}>See all<span className="unseen"> in Inbox</span></a></div>
    <ul className="rows inbox">{runs.slice(0, 3).map((r) => <Item key={r.chat.id} of={r} />)}</ul></section>
}

export function Inbox() {
  const all = useList("inbox"), told = useStore(line, (l) => l.told), [older, setOlder] = useState<{ runs: InInbox[]; next: string | null; from: string | null }>(), [asking, setAsking] = useState(false), [problem, setProblem] = useState(""), list = useRef<HTMLDivElement>(null)
  // What came since moves the first page on, and one that was read meanwhile is further down, so one can be there twice.
  const [both, setBoth] = useState<InInbox[]>()
  useEffect(() => { if (all) { const first = new Set(all.runs.map((r) => r.chat.id)); setBoth([...all.runs, ...new Map((older?.runs ?? []).filter((r) => !first.has(r.chat.id)).map((r) => [r.chat.id, r])).values()]) } }, [all, older])
  const runs = useKept(useRuns(both ?? all?.runs)), next = older && older.from === all?.next ? older.next : all?.next ?? null // once the first page ends elsewhere, some can be between it and what came after it
  useGlide(list)
  async function more(): Promise<void> {
    if (asking) return
    setAsking(true)
    setProblem("")
    try {
      const from = all?.next ?? null, here = new Set(both?.map((r) => r.chat.id)), came: InInbox[] = []
      let before = next
      while (before !== null && !came.some((r) => !here.has(r.chat.id))) { const x = parseInbox(await askMine("GET", `/v1/inbox?before=${before}`)); came.push(...x.runs); before = x.next }
      setOlder((o) => ({ runs: [...(o?.runs ?? []), ...came], next: before, from }))
    } catch (e) {
      if (!(e instanceof Over)) setProblem(e instanceof NoAnswer ? `${e.message} Try again when it’s back.` : (e as Error).message)
    } finally { setAsking(false) }
  }
  if (!runs) return <p className="muted" role="status">{told ? "This hasn’t been loaded on this device yet. It comes when the connection is back." : "Loading"}</p>
  return <div className="coming" ref={list}>
    <p className="muted">What came of your scheduled tasks. Open one to read it, and write there to go on with it.</p>
    {runs.length ? <ul className="rows inbox">{runs.map((r) => <Item key={r.chat.id} of={r} />)}</ul>
      : <p className="muted">Nothing yet. A scheduled task has a bot do something at a time you set. <a className="text-button" {...linkTo({ id: "soon" })}>Add one</a></p>}
    {next !== null && <div><button type="button" className="text-button" aria-disabled={asking} onClick={() => void more()}>{asking ? "Loading" : "Earlier ones"}</button></div>}
    <p className="problem small" role="alert">{problem}</p>
  </div>
}
