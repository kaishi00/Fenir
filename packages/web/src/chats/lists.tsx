// The bots and sessions, beside every page, on Home and as a page of their own on a phone.
import { nameDrawings, type Bot, type Chat } from "@fenir/protocol"
import { useEffect, useRef, useState } from "react"
import { Icon } from "../icon.tsx"
import { openMenu } from "../frame/openmenu.tsx"
import { useGlide } from "../motion.ts"
import { linkTo, placeOf, type Place } from "../places.ts"
import { useDoing, Sign, Status } from "../status.tsx"
import { useStore } from "../store.ts"
import { say } from "../words.ts"
import { BusyFace, Face, useInColorOf } from "./bot.tsx"
import { moreChats } from "./load.ts"
import { moveSaid, useBots, useFinger, useRows } from "./order.ts"
import { plain } from "./split.ts"
import { app, messagesIn, sessions } from "./state.ts"
import { dayOf } from "./when.ts"
import { lastTold } from "./work.tsx"

export { useBots } from "./order.ts"
/** In the order they had when the list appeared, so that nothing moves away under a finger. New ones come first. It is made again when one comes back to Fenir. */
export function useSessions(): Chat[] {
  const now = useStore(app, sessions), order = useRef<Map<string, number>>(new Map()), [, again] = useState(0)
  useEffect(() => {
    const back = () => { if (document.visibilityState === "visible") { order.current = new Map(); again((n) => n + 1) } }
    document.addEventListener("visibilitychange", back)
    return () => document.removeEventListener("visibilitychange", back)
  }, [])
  const known = order.current
  if (known.size > now.length) { const here = new Set(now.map((c) => c.id)); for (const id of known.keys()) if (!here.has(id)) known.delete(id) }
  const fresh = now.filter((c) => !known.has(c.id))
  if (fresh.length) {
    const oldest = known.size ? Math.min(...now.filter((c) => known.has(c.id)).map((c) => c.active)) : Infinity
    const above = known.size ? fresh.filter((c) => c.active > oldest) : [], below = fresh.filter((c) => !above.includes(c))
    let top = Math.min(0, ...known.values()), end = Math.max(-1, ...known.values())
    for (const c of above.reverse()) known.set(c.id, --top)
    for (const c of below) known.set(c.id, ++end)
  }
  return [...now].sort((x, y) => known.get(x.id)! - known.get(y.id)!)
}
const page = 40
/** `of`: only this bot's, so a page that comes may have none of them. */
function usePart(all: Chat[], of?: string): { part: Chat[]; more: (() => void) | undefined } {
  const [many, setMany] = useState(page), next = useStore(app, (a) => a.next)
  return { part: all.slice(0, many), more: all.length > many || next !== null ? () => { if (many + page >= all.length) void find(of); setMany(many + page) } : undefined }
}
async function find(of: string | undefined): Promise<void> {
  const count = () => sessions(app.get()).filter((c) => !of || c.bot === of).length, had = count()
  for (let at; count() === had && (at = app.get().next) !== null;) { await moreChats(); if (app.get().next === at) return }
}
export const titleOf = (c: Chat, bot: Bot | undefined): string => (c.kind === "bot-chat" ? bot?.name ?? "Fenir" : c.title || (c.kind === "task" ? say("Task", "one without a title") : say("New session")))

const nowhere = { current: null }
/** In the list beside every page, and as a page of its own on a phone, where nothing around it moves its rows. */
export function Beside({ now, page = false }: { now: Place; page?: boolean }) {
  const { rows: bots, held } = useRows(), list = useRef<HTMLUListElement>(null), said = useStore(moveSaid), inColorOf = useInColorOf(), all = useSessions(), { part, more } = usePart(all), listed = useStore(app, (a) => a.listed)
  const chosen = (chat: string) => (now.id === "chat" && now.chat === chat ? { "aria-current": "page" as const, "data-chosen": "" } : {})
  useGlide(page ? list : nowhere)
  useFinger(list)
  useEffect(() => () => moveSaid.set(""), [])
  return <>
    <h2 className="label words">{say("Bots", "over the list of them")}</h2>
    <ul className={bots.length > 1 ? "bot-rows can-move" : "bot-rows"} ref={list}>{bots.map((b) => <li key={b.id} data-glide={b.id} data-bot={b.id} data-held={held?.bot === b.id ? held.by : undefined}><a className="pick bot its" style={inColorOf(b)} title={b.name} {...linkTo({ id: "chat", chat: b.chat })} {...chosen(b.chat)}><BusyFace bot={b} chat={b.chat} here={now.id === "chat" && now.chat === b.chat} moves /><b className="words">{b.name}</b><Status chat={b.chat} /></a><More name={b.name} bot /></li>)}
      <li data-glide="new"><a className="pick" title={say("New bot")} {...linkTo({ id: "bot" })} {...(now.id === "bot" ? { "aria-current": "page" as const, "data-chosen": "" } : {})}><span className="face none-yet"><Icon name="plus" size={16} /></span><span className="words">{say("New bot")}</span></a><span className="unseen" role="status">{said}</span></li></ul>
    <div className="label-row"><h2 className="label words">{say("Sessions", "over the list of them")}</h2><a className="tool" title={say("New session")} {...linkTo({ id: "new" })}><Icon name="plus" size={17} /><span className="unseen">{say("New session")}</span></a></div>
    <ul className="sessions">{part.map((c) => <Session key={c.id} chat={c} bot={bots.find((b) => b.id === c.bot)} chosen={chosen(c.id)} />)}
      {!part.length && listed && <li className="small muted none">{say("None yet")}</li>}</ul>
    {more && <button className="text-button small words" onClick={more}>{say("More sessions")}</button>}
  </>
}
/** The ways to open it, which a right click on it shows too. */
const More = ({ name, bot = false }: { name: string; bot?: boolean }) => <button type="button" className="tool row-more" title={bot ? say("Open or move it") : say("Ways to open it")} aria-haspopup="menu" onClick={(e) => { const row = e.currentTarget.previousElementSibling as HTMLAnchorElement; openMenu({ kind: "place", from: e.currentTarget, place: placeOf(row.pathname) }) }}><Icon name="more" /><span className="unseen">{bot ? say("Open or move {bot}", { bot: name }) : say("Ways to open {title}", { title: name })}</span></button>
function Session({ chat, bot, chosen }: { chat: Chat; bot: Bot | undefined; chosen: object }) {
  const unread = useDoing(chat.id).doing === "unread", inColorOf = useInColorOf()
  return <li data-glide={chat.id}><a className={`pick its${unread ? " unread" : ""}`} style={inColorOf(bot)} title={say("{session}, with {bot}", { session: titleOf(chat, bot), bot: bot?.name ?? "Fenir" })} {...linkTo({ id: "chat", chat: chat.id })} {...chosen}><Face bot={bot} size="small" /><span className="unseen">{say("With {bot}:", { bot: bot?.name ?? "Fenir" })} </span><span className="words">{titleOf(chat, bot)}</span><Status chat={chat.id} words="unseen" /></a><More name={titleOf(chat, bot)} /></li>
}

/** One session, with its last words. */
function Row({ chat, bot }: { chat: Chat; bot: Bot | undefined }) {
  const last = useStore(app, (a) => messagesIn(a, chat.id).findLast((m) => m.text !== "")), s = useDoing(chat.id)
  return <li data-glide={chat.id}><a {...linkTo({ id: "chat", chat: chat.id })}>
    <Face bot={bot} size="small" /><b>{titleOf(chat, bot)}</b>
    {s.doing === "idle" ? <span className="small muted">{dayOf(chat.active, true)}</span> : <span className="status" data-s={s.doing}><Sign of={s.doing} />{s.words}</span>}
    <span className="last muted">{last ? plain(nameDrawings(lastTold(last).slice(0, 300))) : ""}</span>
  </a></li>
}
export function Rows({ of, label }: { of: string; label: string }) {
  const bots = useBots(), all = useSessions(), mine = all.filter((c) => c.bot === of), { part, more } = usePart(mine, of)
  return part.length || more ? <section><h2 className="label">{label}</h2><ul className="rows">{part.map((c) => <Row key={c.id} chat={c} bot={bots.find((b) => b.id === c.bot)} />)}</ul>{more && <button className="text-button" onClick={more}>{say("More sessions")}</button>}</section> : null
}
