// The message box. On Home it says where a message goes: on in a bot's Bot Chat, or into a new session.
import { mostFiles, type Bot, type Chat, type Choice as Chosen, type How } from "@fenir/protocol"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { Icon } from "../icon.tsx"
import { InBox, useDrop } from "../files/files.tsx"
import { Speaking } from "../files/speak.tsx"
import { add, inBox } from "../files/uploads.ts"
import { entered } from "../server.ts"
import { canRecord, record, type Recording } from "../files/voice.ts"
import { move, onPhone, spring, touch } from "../motion.ts"
import { go, pathOf, type Place } from "../places.ts"
import { Choice } from "../settings/settings.tsx"
import { useList } from "../settings/lists.ts"
import { useStore } from "../store.ts"
import { say } from "../words.ts"
import { Face } from "./bot.tsx"
import { line } from "./connection.ts"
import { bringBack } from "./back.ts"
import { draft, keep } from "./drafts.ts"
import { Menu, Pop, through } from "./menu.tsx"
import { ModelMenu } from "./model.tsx"
import { flights } from "./flow.ts"
import { send, startWith, stop } from "./send.ts"
import { useSlash } from "./skills.tsx"
import { isTask, TaskLine } from "./tasks.tsx"
import { app, chatIn, inOrder, messagesIn, modelFor, nameOf, same, waitsFor, writingIn } from "./state.ts"
import { Waits } from "./waits.tsx"
import { allWays, staysOut, useUsual, wayIn, ways, worksIn } from "./ways.ts"
import { dayOf } from "./when.ts"
import { rectOf, size } from "../look/size.ts"

/** What Home remembers while one looks elsewhere. */
const home = { bot: undefined as string | undefined, fresh: false }

/** `beside`: the title of the task it writes to in the panel. `nr` and `to`: which page it is on, and what that shows. */
export function Composer({ place, beside, nr = 0, to }: { place: Extract<Place, { id: "home" | "chat" | "new" }>; beside?: string; nr?: number; to?: string }) {
  const bots = useStore(app, (a) => a.data.bots), told = useStore(line, (l) => l.told)
  const [target, setTarget] = useState(home), [picked, setPicked] = useState<{ where: string; model: Chosen | null }>(), [problem, setProblem] = useState("")
  const field = beside !== undefined ? "message-beside" : nr ? `message-${nr + 1}` : "message", where = pathOf(place), chatId = place.id === "chat" ? place.chat : undefined
  const chat = useStore(app, (a) => (chatId ? chatIn(a, chatId) : undefined)), models = useStore(app, (a) => a.models)
  const order = useStore(app, (a) => a.order), all = inOrder({ data: { ...app.get().data, bots }, order })
  const bot: Bot | undefined = bots[(place.id === "chat" ? chat?.bot : place.id === "new" ? place.bot : target.bot) ?? ""] ?? (place.id === "chat" ? undefined : all[0])
  // The model picker starts anew for another bot, and stays open when the first one comes after it.
  const [turn, setTurn] = useState({ bot: bot?.id, nr: 0 })
  if (turn.bot !== bot?.id) setTurn({ bot: bot?.id, nr: turn.nr + (turn.bot ? 1 : 0) })
  const fresh = place.id === "new" || (place.id === "home" && target.fresh)
  const box = useRef<HTMLFormElement>(null), text = useRef<HTMLTextAreaElement>(null), press = useRef<HTMLButtonElement>(null), pickFiles = useRef<HTMLInputElement>(null), at = useRef<DOMRect>(undefined)
  const writing = useStore(app, (a) => (chatId ? writingIn(a, chatId) : undefined))
  const waits = useStore(app, (a) => (chatId ? a.unsent.find((u) => u.chat === chatId && !staysOut(a, u) && (u.how === "waiting" || u.how === "sending" || u.how === "unsure"))?.id : undefined))
  // The server has the message, and hasn't said yet that it answers.
  // One whose file didn’t come waits for the person, and gets no answer by itself.
  const owed = useStore(app, (a) => { const last = chatId ? messagesIn(a, chatId).at(-1) : undefined; return last?.from === "person" && !last.files?.some((f) => f.state === "failed" || f.state === "gone") && !waitsFor(messagesIn(a, chatId!)) })
  const files = useStore(app, (a) => !!chatId && waitsFor(messagesIn(a, chatId)) > 0)
  // `wish`: Stop was pressed in this chat before there was an answer to stop.
  const task = chat?.kind === "task" // it has a button of its own that stops all of it
  const [stopping, setStopping] = useState<string>(), [wish, setWish] = useState<string>(), busy = task ? !!waits : !!(writing ?? waits) || (!!chat && chat.doing !== "nothing"), spot = `${where} ${bot?.id}`, choice = picked?.where === spot ? picked.model : null // for this bot alone
  /** The page now, for an answer that comes when one is elsewhere. */
  const now = useRef(where), tell = (why: string) => { if (now.current === where) setProblem(why) }
  const goesTo = useStore(app, (a) => (fresh ? undefined : chatId ? chatIn(a, chatId) : bot && a.data.chats[bot.chat]))
  const model = fresh ? choice ?? bot?.model ?? null : modelFor(app.get(), goesTo, bot)

  // Said before it is sent, so that one can choose another model.
  const pictures = useStore(app, (a) => a.uploads.filter((u) => u.where === where && (u.copy || u.picture)).length), unseeing = !!model && models?.models.find((m) => same(m.ref, model))?.sees === false, blind = pictures > 0 && unseeing
  const played = useStore(app, (a) => a.uploads.filter((u) => u.where === where && u.plays).length), films = useStore(app, (a) => a.uploads.filter((u) => u.where === where && u.film).length), hears = useList("hearing")?.on !== false

  // Its size follows its text, where the browser doesn't do that by itself.
  const fit = () => { const t = text.current!; if (!CSS.supports("field-sizing", "content")) { t.style.height = "auto"; t.style.height = `${t.scrollHeight}px` } }
  useLayoutEffect(() => {
    now.current = where
    text.current!.value = draft(where)
    fit()
    setProblem("")
    unread.current = "" // Send says it again
    if (!onPhone() && !touch.matches && !text.current!.closest(".page:not([data-on])") && (place.id === "chat" || place.id === "new")) text.current!.focus({ preventScroll: true })
  }, [where])
  const words = useStore(size, (s) => s.text)
  useLayoutEffect(fit, [words])
  // The same box goes along to the next page, and only its size changes.
  useLayoutEffect(() => {
    const now = rectOf(box.current!), was = at.current
    at.current = now
    if (was && was.width && now.width && Math.abs(was.x - now.x) + Math.abs(was.width - now.width) > 2) move(box.current, [{ transform: `translateX(${was.x - now.x}px)`, width: `${was.width}px` }, { transform: "none", width: `${now.width}px` }], 320)
  }, [where])
  useEffect(() => { move(press.current?.firstElementChild, [{ transform: busy ? "translateY(-14px) scale(.4)" : "translateY(12px) scale(.6)", opacity: 0 }, { transform: "none", opacity: 1 }], 300, { easing: spring }) }, [busy])

  const skills = useSlash({ page: where, bot, text, onText: () => { keep(where, text.current!.value); fit() } })
  const { over, listen } = useDrop((files, folders) => !document.querySelector("dialog[open]") && box.current?.checkVisibility?.() !== false && !box.current?.closest("[inert]") && attach(files, folders ? "A folder can’t be added, only the files in it." : ""), (e) => ((e.target instanceof Element && e.target.closest(".side-task, .page")) || document.querySelector(".page[data-on]")) === box.current?.closest(".side-task, .page"))
  useLayoutEffect(listen, [])
  function attach(files: File[], also = "") {
    setProblem([files.length ? add(where, files) : "", also].filter(Boolean).join(" "))
    if (!touch.matches) text.current!.focus()
  }
  function paste(e: React.ClipboardEvent) {
    // A table or a text that is copied from an office program comes with a picture of itself.
    const files = [...e.clipboardData.files]
    if (!files.length || e.clipboardData.types.includes("text/plain")) return
    e.preventDefault()
    attach(files)
  }

  const point = (o: Partial<typeof home>) => { Object.assign(home, o); setTarget({ ...home }); if (!touch.matches) text.current!.focus() }
  // Without an answer that could be interrupted, that is no way.
  const usual = useUsual(), first = usual === "interrupt" && !writing ? "steer" : usual, others = allWays.filter((w) => w !== first && (w !== "interrupt" || writing))
  const works = useStore(app, (a) => !!chatId && worksIn(a, chatId)) || busy
  const more = useRef<HTMLSpanElement>(null), holding = useRef<{ timer?: ReturnType<typeof setTimeout>; held: boolean }>({ held: false })
  const unread = useRef("") // a recording to read first, sent for all that
  function submit(e?: React.FormEvent, how?: How) {
    e?.preventDefault()
    const said = text.current!.value, files = inBox(where), bad = files.find((u) => u.state === "refused")
    if (!said.trim() && !files.length) return
    if (bad) { setProblem(`Take out “${bad.name}” first, or add it again.`); return }
    if (files.length > mostFiles) { setProblem(`A message can have up to ${mostFiles} files.`); return }
    const reads = files.find((u) => u.write && (u.heard ? u.heard.state === "waits" : u.state !== "read"))
    if (reads && unread.current !== reads.id) { unread.current = reads.id; setProblem(say("What you said is still being written out, so that you can read it first. Press Send once more to send it as it is.")); return }
    // A chat opened by its address can be written in before anything about it has come. The server knows its bot.
    if (!bot && !chatId) { setProblem("Your bots are still on their way. Try again in a moment."); return }
    if (bot && !model) { setProblem(models?.models.length ? `Choose a model for ${bot.name} first.` : "Fenir has no model yet, so it can’t answer."); return }
    setProblem("")
    setWish(undefined)
    // Words that don’t all show in the box have no place there to come from.
    const box = text.current!, from = box.scrollHeight > box.clientHeight + 1 ? undefined : rectOf(box), picked = skills.take()
    keep(where, "")
    text.current!.value = ""
    fit()
    if (fresh && bot) {
      const { chat, message } = startWith(bot.id, choice, said, where, picked)
      if (from) flights.set(message, from)
      if (place.id === "home") point({ fresh: false })
      setPicked(undefined)
      go({ id: "chat", chat })
    } else {
      const to = chatId ?? bot!.chat, id = send(to, said, where, wayIn(to, how ?? (!chatId && usual === "interrupt" ? "steer" : undefined)), picked), sent = app.get().unsent.find((u) => u.id === id)
      if (from && (!sent || !staysOut(app.get(), sent))) flights.set(id, from)
      if (place.id === "home") go({ id: "chat", chat: to })
    }
  }
  const latest = useRef(submit), [spoken, setSpoken] = useState<{ where: string; times: number; by?: Recording }>(), speaks = useRef(spoken)
  latest.current = submit
  const setSpeaks = (s: typeof spoken) => { speaks.current = s; setSpoken(s) }
  async function speak() {
    if (speaks.current) return
    if (inBox(where).length >= mostFiles) return setProblem(say("{n, plural, one {A message can have # file} other {A message can have up to # files}}, so there is no room for what you say. Take one out first.", { n: mostFiles }))
    setProblem("")
    const mine: NonNullable<typeof spoken> = { where, times: entered.times }, still = () => speaks.current === mine
    setSpeaks(mine)
    try {
      const by = await record(() => void done("keep"))
      if (still()) setSpeaks({ ...mine, by }); else by.drop() // one went elsewhere meanwhile
    } catch (e) { if (still()) setSpeaks(undefined); tell((e as Error).message) }
  }
  /** "keep": it stays in the message box where it began. */
  async function done(how: "send" | "write" | "keep" | "drop") {
    const s = speaks.current, send = latest.current // to where it goes now, whatever one presses meanwhile
    if (!s) return
    setSpeaks(undefined)
    if (!touch.matches) text.current?.focus()
    if (!s.by || how === "drop") return s.by?.drop()
    const said = await s.by.end()
    if (s.times !== entered.times) return // they signed out, and it is nobody else's
    if (!said.size) return how === "keep" ? undefined : tell(say("Nothing was recorded yet. Speak, and press after that."))
    const why = add(s.where, [said], { write: how === "write" })
    if (why) tell(why); else if (how === "send" && now.current === s.where && text.current) send()
  }
  // Whoever goes elsewhere finds what they said when they come back.
  useEffect(() => () => void done("keep"), [where])
  const letOff = () => { clearTimeout(holding.current.timer); holding.current.held = false } // no click comes after that
  // Holding Send opens the same as the arrow beside it.
  const hold = {
    onPointerDown: () => { holding.current = { held: false, timer: setTimeout(() => { holding.current.held = true; more.current?.querySelector<HTMLElement>("[aria-expanded=false]")?.click() }, 450) } },
    onPointerUp: () => clearTimeout(holding.current.timer), onPointerLeave: letOff, onPointerCancel: letOff,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onClick: (e: React.MouseEvent) => { if (holding.current.held) e.preventDefault(); holding.current.held = false },
  }
  async function halt() {
    if (!writing) {
      // One that isn't on its way yet comes back. Any other gets its answer stopped as soon as there is one.
      if (!waits || !bringBack(waits)) setWish(where)
      return
    }
    if (stopping === writing) return
    setStopping(writing)
    setProblem("")
    try { await stop(chatId!, writing) } catch (e) { tell(`${(e as Error).message} It may still be writing.`) } finally { setStopping(undefined) }
  }
  useEffect(() => {
    if (wish === undefined || (wish === where && (busy || owed || files) && !writing)) return
    setWish(undefined)
    if (wish === where && writing) void halt()
  }, [wish, where, busy, owed, files, writing])
  const last = useStore(app, (a) => (bot && messagesIn(a, bot.chat).at(-1)) || (bot && a.data.chats[bot.chat]?.active !== a.data.chats[bot.chat]?.created ? a.data.chats[bot.chat] : undefined))
  const hint = fresh ? "Starts empty. The Bot Chat stays as it is" : last ? `Goes on from ${dayOf("active" in last ? last.active : last.created).replace(/^(To|Yester)day$/, (d) => d.toLowerCase())}` : "Your first message"
  const ask = fresh ? `Start a session with ${bot?.name ?? "Fenir"}` : task ? "Write to this task" : chat?.kind === "session" ? `Reply to ${bot?.name ?? "Fenir"}` : `Message ${bot?.name ?? "Fenir"}`

  return <>
    <p className="problem small" role="alert">{problem}</p>
    {chat && isTask(chat) && <TaskLine key={chat.id} chat={chat} />}
    {chatId && <Waits key={chatId} chat={chatId} name={chat?.kind === "task" ? "the task" : bot?.name ?? "Fenir"} onProblem={tell} />}
    <Takeover chat={goesTo} bot={bot} />
    <form className="composer" ref={box} onSubmit={submit} data-busy={busy && !told ? "" : undefined} data-over={over ? "" : undefined}>
      {place.id === "home" && <div className="composer-top">
        <Menu side="left" label={`${bot?.name ?? "Fenir"}, bot`} button={<><Face bot={bot} size="small" /><b>{bot?.name ?? "Fenir"}</b><Icon name="down" size={15} /></>}
          items={all.map((b) => ({ id: b.id, name: b.name, before: <Face bot={b} /> }))} chosen={bot?.id} onChoose={(id) => point({ bot: id })} />
        <Choice label="Where your message goes" all={[["chat", "Bot Chat"], ["new", "New session"]] as const} chosen={fresh ? "new" : "chat"} onChoose={(x) => point({ fresh: x === "new" })} />
        <span className="muted small hint">{hint}</span>
      </div>}
      {skills.list}
      {skills.chips}
      <label htmlFor={field} className="unseen">{beside !== undefined ? `Message to the task “${beside}”` : to !== undefined ? `Message in “${to}”` : "Message"}</label>
      <textarea id={field} data-where={where} ref={text} rows={1} placeholder={ask} enterKeyHint={touch.matches ? "enter" : "send"} onInput={(e) => { keep(where, e.currentTarget.value); fit(); skills.look() }} onPaste={paste} onBlur={skills.close} {...skills.aria}
        onKeyDown={(e) => { if (skills.key(e)) return; if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !touch.matches) submit(e) }} />
      <InBox where={where} onEmpty={() => text.current!.focus()} />
      <p className="blind small" role="status">{played > 0 && !hears && `${bot ? say("Writing out recordings is turned off on this Fenir, so {bot} only gets the {n, plural, one {name of this one} other {names of these}}.", { bot: bot.name, n: played }) : say("Writing out recordings is turned off on this Fenir, so your bot only gets the {n, plural, one {name of this one} other {names of these}}.", { n: played })} `}{films > 0 && hears && unseeing && `${say("{model} can’t see pictures, so of a video it only gets what is said.", { model: nameOf(models, model) })} `}{blind && `${nameOf(models, model)} can’t see pictures, so it only gets the ${pictures === 1 ? "name of this one" : "names of these"}. Choose another model to have ${pictures === 1 ? "it" : "them"} looked at.`}</p>
      {spoken?.by ? <Speaking of={spoken.by} onSend={() => void done("send")} onWrite={() => void done("write")} onDrop={() => void done("drop")} /> : <div className="composer-end">
        <input type="file" multiple hidden ref={pickFiles} onChange={(e) => { attach([...e.currentTarget.files!]); e.currentTarget.value = "" }} />
        <button type="button" className="tool" aria-label="Add files" title="Add files" onClick={() => pickFiles.current!.click()}><Icon name="plus" /></button>
        {skills.button}
        {hears && canRecord() && <button type="button" className="tool" aria-label={say("Speak a message")} title={say("Speak a message")} aria-disabled={!!spoken} onClick={() => void speak()}><Icon name="mic" /></button>}
        <span className="space" />
        <ModelMenu key={`${where} ${turn.nr}`} bot={bot} chat={goesTo} picked={choice} {...(fresh ? { onPick: (m: Chosen | null) => setPicked({ where: spot, model: m }) } : {})} onProblem={tell} />
        {/* While an answer comes in, a message that is written already can still go out. */}
        {busy && <button type="button" className="go halt" ref={press} aria-label="Stop" title="Stop" aria-disabled={wish === where || (stopping === writing && !!writing)} onClick={() => void halt()}><Icon name="stop" /></button>}
        {works ? <span className="also" ref={more}>
          <button className="go worded" aria-label={`Send: ${ways[first].name()}`} title={ways[first].does()} {...hold}><Icon name="send" />{ways[first].name()}</button>
          <Pop kind="menu" side="right" label="Other ways to send this" button={<Icon name="down" size={16} />} inside={(close) => <div role="menu" aria-label="Other ways to send this" onKeyDown={(e) => through(e, "button", "", () => {})}>
            {others.map((w) => <button key={w} type="button" className="pick way-to" role="menuitem" tabIndex={-1} onClick={() => { close(false); submit(undefined, w); if (!touch.matches) text.current!.focus() }}><span>{ways[w].name()}</span><span className="small muted">{ways[w].does()}</span></button>)}
          </div>} />
        </span> : <button className="go" {...(busy ? {} : { ref: press })} aria-label="Send" title="Send"><Icon name="send" /></button>}
      </div>}
    </form>
  </>
}

/** A model that was chosen, but has to wait. Said once, and gone when it takes over. */
function Takeover({ chat, bot }: { chat: Chat | undefined; bot: Bot | undefined }) {
  const models = useStore(app, (a) => a.models), next = chat?.next && (chat.next.model ?? bot?.model), now = chat?.model ?? bot?.model
  return <p className="takes-over small muted" role="status">{next && now ? `${nameOf(models, next)} takes over once the older part of this chat is summarized. ${nameOf(models, now)} answers until then.` : ""}</p>
}
