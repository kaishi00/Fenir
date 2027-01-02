// Home: which chats wait for the person, each a card in its bot's color that is answered right there, and under them
// what is going on and what nobody has read yet. What a chat is doing comes from status.tsx, as everywhere.
import { nameDrawings, type Bot, type Chat } from "@fenir/protocol"
import { useEffect, useMemo, useRef, useState } from "react"
import { linkToTask } from "../frame/panels.ts"
import { touch, useGlide } from "../motion.ts"
import { linkTo } from "../places.ts"
import { Sign, stateOf, useDoing } from "../status.tsx"
import { useStore } from "../store.ts"
import { say } from "../words.ts"
import { Approval } from "./approval.tsx"
import { BusyFace, useInColorOf } from "./bot.tsx"
import { Yours } from "./browser.tsx"
import { line } from "./connection.ts"
import { draft, keep } from "./drafts.ts"
import { titleOf } from "./lists.tsx"
import { messages } from "./load.ts"
import { send } from "./send.ts"
import { plain } from "./split.ts"
import { app, chatIn, messagesIn, sessions, type App } from "./state.ts"
import { isTask, TaskLine } from "./tasks.tsx"
import { dayOf, sameDay, timeOf } from "./when.ts"
import { lastTold } from "./work.tsx"

type Now = { needs: string[]; going: string[]; fresh: string[] }
/** The ones that have waited longest first, and of the others the latest. */
function sorted(a: App, told: boolean): Now {
  const now: Now = { needs: [], going: [], fresh: [] }, all = [...sessions(a), ...Object.values(a.data.chats).filter((c) => c.kind !== "session")].sort((x, y) => y.active - x.active || (x.id < y.id ? 1 : -1))
  for (const { id } of all) {
    const { doing } = stateOf(a, id, told)
    if (doing === "attention") now.needs.unshift(id)
    else if (doing === "unread" || doing === "failed" || doing === "done" || doing === "stopped") now.fresh.push(id)
    else if (doing !== "idle") now.going.push(id)
  }
  return now
}
export function useNow(): Now {
  const told = useStore(line, (l) => l.told), now = useStore(app, (a) => JSON.stringify(sorted(a, told))) // as text, so that it is drawn only when it is another one
  return useMemo(() => JSON.parse(now) as Now, [now])
}
/** How things stand, in one sentence. Someone who hasn't begun is asked what they'd like. */
export function useLead(needs: string[], name: string): string {
  const who = useStore(app, (a) => JSON.stringify([...new Set(needs.map((id) => chatIn(a, id)?.bot ?? ""))].map((b) => a.data.bots[b]?.name ?? "Fenir"))), begun = useStore(app, (a) => sessions(a).length > 0 || Object.values(a.data.chats).some((c) => c.active > c.created))
  const [one, two, ...more] = JSON.parse(who) as string[]
  if (one === undefined) return begun ? say("Nothing needs you right now.") : say("What’s on your mind, {name}?", { name })
  return two === undefined ? say("{bot} needs you.", { bot: one }) : more.length || one === two ? say("{n, plural, one {# bot needs you.} other {# bots need you.}}", { n: more.length + 2 }) : say("{one} and {two} need you.", { one, two })
}

export function Needs({ chats }: { chats: string[] }) {
  const all = useRef<HTMLDivElement>(null)
  useGlide(all)
  return <div className="needs" ref={all}>{chats.map((id) => <Need key={id} id={id} />)}</div>
}
function useIt(id: string): { chat: Chat | undefined; bot: Bot | undefined } {
  const chat = useStore(app, (a) => chatIn(a, id)), bot = useStore(app, (a) => a.data.bots[chat?.bot ?? ""])
  return { chat, bot }
}
/** A task opens beside Home, a chat in its place. So does what came of a scheduled one, which belongs to no other chat. */
const linkIt = (c: Chat) => (c.kind === "task" && c.task?.schedule === undefined ? linkToTask(c.id) : linkTo({ id: "chat", chat: c.id }))
const whenOf = (at: number) => (sameDay(at, Date.now()) ? timeOf(at) : dayOf(at, true))

function Need({ id }: { id: string }) {
  const { chat, bot } = useIt(id), inColorOf = useInColorOf()
  if (!chat) return null
  const name = bot?.name ?? "Fenir", title = titleOf(chat, bot), task = isTask(chat) && chat.doing !== "asks" && chat.task.why !== "approval" ? chat : undefined
  return <article className="need its" style={inColorOf(bot)} data-glide={id} aria-label={chat.kind === "bot-chat" ? say("{bot} needs you", { bot: name }) : say("{bot} needs you in “{title}”", { bot: name, title })}>
    <a className="need-top" title={say("Open the chat")} {...linkIt(chat)}><BusyFace bot={bot} chat={id} size="large" /><b className="cut">{name}</b>{chat.kind !== "bot-chat" && <span className="small cut">{title}</span>}<time className="small" dateTime={new Date(chat.active).toISOString()}>{whenOf(chat.active)}</time></a>
    {!task ? <Question chat={chat} bot={bot} /> : <>
      {task.task.last && <p className="need-says">{plain(task.task.last)}</p>}
      {task.task.why === "browser" && bot ? <Yours chat={id} bot={bot} /> : task.task.why !== "person" && <TaskLine chat={task} />}
      {(task.task.why === "person" || task.task.why === "stopped-twice") && <Answer chat={id} name={name} title={title} />}
    </>}
  </article>
}
/** What it asks before it does it, the first of them if there are more. */
function Question({ chat, bot }: { chat: Chat; bot: Bot | undefined }) {
  const here = useStore(app, (a) => Object.hasOwn(a.older, chat.id) && !a.data.reload.includes(chat.id))
  const of = useStore(app, (a) => { for (const m of messagesIn(a, chat.id).toReversed()) for (const d of m.from === "person" ? [] : m.did ?? []) if ((d.kind === "approval" && d.of !== "resume" && d.answer === "open") || (d.kind === "browsed" && d.yours)) return d; return undefined })
  useEffect(() => { if (!here) void messages(chat.id) }, [chat.id, here])
  if (of?.kind === "browsed") return bot ? <Yours chat={chat.id} bot={bot} /> : null
  if (of) return <Approval key={of.id} of={of} bot={bot} chat={chat.id} here={chat.kind === "task" ? "task" : "chat"} />
  return here ? <p><a className="button" {...linkIt(chat)}>{say("See what it asks")}</a></p> : <p role="status">{say("Loading what it asks")}</p>
}
/** A task goes on with what is written to it. What isn't sent yet stays here. */
function Answer({ chat, name, title }: { chat: string; name: string; title: string }) {
  const where = `home ${chat}`, [words, setWords] = useState(() => draft(where))
  const answer = (e?: React.FormEvent) => { e?.preventDefault(); if (!words.trim()) return; keep(where, ""); send(chat, words, where) }
  return <form className="need-answer" onSubmit={answer}>
    <textarea className="input" rows={1} aria-label={say("Your answer to {bot}, for “{title}”", { bot: name, title })} placeholder={say("Your answer")} enterKeyHint={touch.matches ? "enter" : "send"} value={words} onChange={(e) => { setWords(e.target.value); keep(where, e.target.value) }} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !touch.matches) answer(e) }} />
    <button className="button first" aria-disabled={!words.trim()}>{say("Send", "a button")}</button>
  </form>
}

/** Chats under a heading: with what each does, or with what it said if nobody has read that. */
export function Things({ label, chats }: { label: string; chats: string[] }) {
  const all = useRef<HTMLUListElement>(null)
  useGlide(all)
  return chats.length ? <section><h2>{label}</h2><ul className="things" ref={all}>{chats.map((id) => <Thing key={id} id={id} />)}</ul></section> : null
}
function Thing({ id }: { id: string }) {
  const { chat, bot } = useIt(id), s = useDoing(id), last = useStore(app, (a) => { const m = messagesIn(a, id).findLast((m) => m.from === "fenir" || (m.from === "model" && m.text !== "")); return m?.from === "model" ? lastTold(m) : m?.from === "fenir" && m.card?.kind === "followed" ? m.text : undefined }) // what Fenir itself put there came after it
  if (!chat) return null
  const said = s.doing === "unread" ? plain(nameDrawings((chat.task?.last ?? last ?? "").slice(0, 300))) : ""
  return <li data-glide={id}><a {...linkIt(chat)}>
    <BusyFace bot={bot} chat={id} /><b>{chat.kind !== "bot-chat" && <span className="unseen">{say("With {bot}:", { bot: bot?.name ?? "Fenir" })} </span>}{titleOf(chat, bot)}</b><time className="small muted" dateTime={new Date(chat.active).toISOString()}>{whenOf(chat.active)}</time>
    <span className="status" data-s={s.doing}><Sign of={s.doing} /><span className={said ? "unseen" : ""}>{s.words}</span>{said && <span className="muted cut">{said}</span>}</span>
  </a></li>
}
