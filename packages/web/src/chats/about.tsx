// Beside a chat: its bot, the bot's model, and what can be done with this session.
import { commandLevels, integer, list, most, object, parseChat, parseFiles, text, type Bot, type Chat, type Look } from "@fenir/protocol"
import { useEffect, useId, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { Icon } from "../icon.tsx"
import { closeGone } from "../frame/tabs.ts"
import { linkTo } from "../places.ts"
import { NoAnswer, Refused } from "../server.ts"
import { unfolds } from "../settings/adder.tsx"
import { useList } from "../settings/lists.ts"
import { Choice } from "../settings/settings.tsx"
import { store, useStore } from "../store.ts"
import { OwnPicture } from "../faces/chooser.tsx"
import { useHasPicture } from "../faces/pictures.ts"
import { say } from "../words.ts"
import { Administers } from "./administers.tsx"
import { Colors, Face, Faces } from "./bot.tsx"
import { choose, faceAs, faceIn, modelAs, modelIn, save, type, useEdit } from "./edits.ts"
import { FollowsUp } from "./follows.tsx"
import { Rows } from "./lists.tsx"
import { plain } from "./split.ts"
import { Download } from "./memory.tsx"
import { Titled, Why } from "./why.tsx"
import { ModelMenu } from "./model.tsx"
import { Slide } from "./slide.tsx"
import { app, askMine, left, Over, putChat, same, sessions, take } from "./state.ts"
import { AboutTask, isTask } from "./tasks.tsx"
import { Costs, Fate, hints, LongText, tokensIn, weigh, useCarried } from "./texts.tsx"

export function About({ chat, bot }: { chat: Chat; bot: Bot | undefined }) {
  if (!bot) return null
  return <div className="about">
    <Who key={bot.id} bot={bot} />
    {isTask(chat) && <AboutTask key={`task ${chat.id}`} chat={chat} />}
    {chat.kind !== "bot-chat" && <Session key={chat.id} chat={chat} bot={bot} />}
    <Texts key={`texts ${bot.id}`} bot={bot} chat={isTask(chat) ? bot.chat : chat.id} />
    <Web key={`web ${bot.id}`} bot={bot} />
    <Default key={`model ${bot.id}`} bot={bot} />
    <ForTasks key={`task model ${bot.id}`} bot={bot} />
    <FollowsUp key={`follows ${bot.id}`} bot={bot} />
    <Browses key={`browser ${bot.id}`} bot={bot} />
    <Left key={`left ${chat.id}`} chat={chat} bot={bot} />
    <Rows of={bot.id} label={`Sessions with ${bot.name}`} />
    <div><a className="button" {...linkTo({ id: "new", bot: bot.id })}><Icon name="plus" size={16} />New session</a></div>
    <Remove key={`remove ${bot.id}`} bot={bot} />
  </div>
}
/** Its face, which opens the others at a press, and its name, which one can write over. */
function Who({ bot }: { bot: Bot }) {
  const name = useEdit(`${bot.id} name`), face = useEdit(`${bot.id} face`), [open, setOpen] = useState(false), input = useRef<HTMLInputElement>(null)
  const has = useHasPicture(bot), look = faceIn(face.value ?? ""), shown = look ?? { shape: "letter" as const, color: null }, pick = (l: Look) => choose(`${bot.id} face`, faceAs(l)), called = name.value ?? bot.name
  return <section className="its-face">
    <header><button type="button" className="face-button" aria-expanded={open} aria-label={`Change ${bot.name}’s face`} title="Change the face" onClick={() => setOpen(!open)}><Face bot={{ ...bot, name: called, face: look }} size="large" moves /></button>
      <h3 className="unseen">{bot.name}</h3>
      <form onSubmit={(e) => { e.preventDefault(); if (name.edit && called.trim()) void save(`${bot.id} name`) }}><input ref={input} className="input bare" aria-label="Name" value={called} maxLength={most.name} autoComplete="off" onChange={(e) => type(`${bot.id} name`, e.target.value)} /></form></header>
    <Slide open={open}>{() => <><OwnPicture bot={bot} />{!has && <Faces bot={{ id: bot.id, name: called }} face={shown} onChoose={pick} />}<Colors bot={bot} face={shown} onChoose={pick} />{face.edit?.why && <p className="problem small" role="alert">{face.edit.why}</p>}</>}</Slide>
    <Fate of={`${bot.id} name`} over={called.trim() ? 0 : 1} onSaved={() => input.current?.focus()} />
  </section>
}
/** What goes with every message to it. Each opens in place. */
function Texts({ bot, chat }: { bot: Bot; chat: string }) {
  const what = useEdit(`${bot.id} instructions`).value ?? "", who = useEdit(`${bot.id} personality`).value ?? "", [open, setOpen] = useState<"instructions" | "personality">(), carried = useCarried({ chat }), about = useList("profile") ?? "", roomy = !carried || weigh(carried, tokensIn(what, who), tokensIn(about)).left === "enough"
  const row = (id: "instructions" | "personality", name: string, text: string, hint: string) => <div className="drop" data-open={open === id || undefined}>
    <button type="button" className="pick" aria-expanded={open === id} onClick={() => setOpen(open === id ? undefined : id)}><Icon name="down" size={16} /><span className="words">{name}</span>{open !== id && <span className="at">{text ? plain(text.slice(0, 120)) : "Nothing yet"}</span>}</button>
    <Slide open={open === id}>{() => <LongText of={`${bot.id} ${id}`} label={name} unseen hint={hint} versions={`/v1/bots/${bot.id}/versions`} in={id} />}</Slide>
  </div>
  return <section className="texts">
    {row("instructions", "What it’s for", what, hints.instructions)}
    {row("personality", "Personality", who, hints.personality)}
    <div className="drop to"><a className="pick" {...linkTo({ id: "memory", bot: bot.id })}><Icon name="down" size={16} /><span className="words">What it remembers</span></a></div>
    {(open !== undefined || !roomy) && <p className="small muted"><Costs here={tokensIn(what, who)} others={tokensIn(about)} of={carried} bot={bot.name} /> A change counts from your next message.</p>}
  </section>
}
/** Whether it may look on the web. Searching also needs the owner to have it on, for everyone. */
function Web({ bot }: { bot: Bot }) {
  const web = useEdit(`${bot.id} web`), all = useList("web"), on = (web.edit?.why ? web.saved : web.value) === "true", id = useId()
  return <section className="turn"><div><div className="with-why"><b id={id}>Use the web</b><Why about="Use the web">{bot.name} may search the web and open pages. <a className="text-button" {...linkTo({ id: "settings", tab: "web" })}>What is sent</a></Why></div><p className="small muted" id={`${id}more`}>{all?.on === false ? say("Searching is turned off for everyone here, so it only opens pages. Its commands may reach any public site.") : say("Its commands may reach any public site too.")}</p>
    {web.edit?.why && <p className="problem small" role="alert">{web.edit.why} It stays as it was.</p>}
    {web.edit?.how === "waits" && <p className="small muted" role="status">Not saved yet. Until the connection is back, it stays as it was.</p>}</div>
    <button type="button" className="switch" role="switch" aria-checked={on} aria-labelledby={id} aria-describedby={`${id}more`} onClick={() => choose(`${bot.id} web`, String(!on))} /></section>
}
/** Everything that is its own goes with it, so its name has to be typed. */
function Remove({ bot }: { bot: Bot }) {
  const only = useStore(app, (a) => Object.keys(a.data.bots).length < 2), many = useStore(app, (a) => sessions(a).filter((c) => c.bot === bot.id).length), all = useStore(app, (a) => a.next === null)
  const [sure, setSure] = useState(false), [name, setName] = useState(""), [saying, setSaying] = useState(false), [problem, setProblem] = useState(""), opener = useRef<HTMLButtonElement>(null), field = useId()
  async function remove(e: React.FormEvent) {
    e.preventDefault()
    if (saying) return
    if (name.trim() !== bot.name) { setProblem(`Type ${bot.name} to delete it.`); return }
    setSaying(true)
    setProblem("")
    const { chats } = app.get().data // the news that it is gone can be here before the answer
    try {
      await askMine("DELETE", `/v1/bots/${bot.id}`, { name }).catch((e) => { if (!(e instanceof Refused && e.status === 404)) throw e })
      closeGone((p) => ("bot" in p ? p.bot === bot.id : p.id === "chat" && (app.get().data.chats[p.chat] ?? chats[p.chat])?.bot === bot.id), { id: "home" })
      take([{ update: { kind: "bot-gone", bot: bot.id } }])
    } catch (e) {
      if (e instanceof Over) return
      setProblem(`${(e as Error).message} ${e instanceof NoAnswer ? `Whether ${bot.name} was deleted isn’t known yet.` : `${bot.name} is still here.`}`)
      setSaying(false)
    }
  }
  const keep = () => { flushSync(() => { setSure(false); setName(""); setProblem("") }); requestAnimationFrame(() => opener.current?.focus()) }
  if (only) return <p className="small muted">{bot.name} is your only bot, so it can’t be deleted.</p>
  return <section>
    {sure ? <form className="sure" ref={unfolds} onSubmit={(e) => void remove(e)} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); keep() } }}>
      <p><b>Delete {bot.name}?</b> <span className="muted">Its Bot Chat{!all ? ", all its sessions" : many ? `, its ${many === 1 ? "session" : `${many} sessions`}` : ""}, what it remembers and the files that no other bot has go with it, on all your devices. Nothing of it can be brought back.</span></p>
      <div className="field"><p className="small muted">You can keep what your bots remember first.</p><Download /></div>
      <div className="field"><label htmlFor={field}>Type {bot.name} to delete it</label><input id={field} className="input" value={name} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(e) => { setName(e.target.value); setProblem("") }} /></div>
      <div className="buttons"><button type="button" className="button" onClick={keep}>Keep it</button><button className="button first" aria-disabled={saying}>{saying ? "Deleting" : `Delete ${bot.name}`}</button></div>
    </form> : <div><button className="text-button" ref={opener} onClick={() => setSure(true)}>Delete {bot.name}</button></div>}
    <p className="problem small" role="alert">{problem}</p>
  </section>
}
/** What each says about a bot with this name. The first two are all that anyone but the owner has. */
const levels: Record<Bot["commands"], { name: string; more: (bot: string) => string }> = {
  off: { name: "Off", more: (b) => `${b} runs no commands.` },
  contained: { name: "In a box", more: (b) => `${b} runs them without asking. They change nothing but the folder of their chat, and reach any public site while ${b} may use the web. Any other needs your yes first.` },
  ask: { name: "Ask first", more: (b) => `They can do all that your own account on that computer can. ${b} shows you each one before it runs.` },
  trusted: { name: "Never ask", more: (b) => `They can do all that your own account on that computer can, and ${b} runs them without asking.` },
}
const keyOf = (s: Allowed["sites"][number]) => `${s.of} ${s.giver ?? ""} ${s.value}`
/** What it does without asking, in words. A file's value is its site, its ID and its name. */
const called = (s: { of: string; value: string }, all: { of: string; value: string }[]) => {
  if (s.of === "browser") return "Use its own browser"
  if (s.of === "machine") return `commands on ${s.value}`
  if (s.of !== "file") return s.value
  const parts = (value: string) => { const [site, id, ...name] = value.split(" "); return { site, id, name: name.join(" ") } }, { site, id, name } = parts(s.value)
  // Two of the same name are told apart by the code that the bot knows them by too.
  return `“${name}”${all.some((x) => { const o = parts(x.value); return x.of === "file" && o.id !== id && o.name === name && o.site === site }) ? ` (f-${id!.slice(0, 8)})` : ""} to ${site}`
}
/** Whether it has a browser of its own, what it may do with commands, and what it does without asking. */
function Browses({ bot }: { bot: Bot }) {
  const id = useId(), { value, edit } = useEdit(`${bot.id} browser`), on = value === "true", runs = useEdit(`${bot.id} commands`), [has, setHas] = useState<Allowed>(), [problem, setProblem] = useState(""), [lost, setLost] = useState<string>(), [asking, setAsking] = useState(false), [taking, setTaking] = useState<string>()
  const bots = useStore(app, (a) => a.data.bots), from = (s: Allowed["sites"][number]) => bots[s.giver!]?.name ?? "another bot"
  /** Which question is the last. What comes to an older one says how it was before. */
  const asked = useRef(0)
  const look = () => { const n = ++asked.current; setAsking(true); return askMine("GET", `/v1/bots/${bot.id}/allowed`).then((x) => { if (n !== asked.current) return; setLost(undefined); const a = object(x, "answer"); setHas({ here: a.browser === true, administer: a.administer === true, levels: commandLevels.filter((l) => Array.isArray(a.commands) && a.commands.includes(l)), boxed: typeof a.boxed === "string" ? a.boxed : undefined, sites: list(a.allowed, "allowed", (o) => { const w = object(o, "allowed"); return { of: text(w.of, "of"), value: text(w.value, "value"), chat: w.chat === true, giver: typeof w.giver === "string" ? w.giver : undefined } }) }) }).catch((e) => { if (n === asked.current && !(e instanceof Over)) setLost((e as Error).message) }).finally(() => { if (n === asked.current) setAsking(false) }) }
  useEffect(() => { void look() }, [bot.id, bot.n])
  async function back(s: Allowed["sites"][number]) {
    if (taking) return
    setTaking(keyOf(s))
    setProblem("")
    try { await askMine("DELETE", `/v1/bots/${bot.id}/allowed`, { of: s.of, value: s.value, ...(s.giver === undefined ? {} : { giver: s.giver }) }); setHas((h) => h && { ...h, sites: h.sites.filter((x) => x !== s) }) } catch (e) { if (!(e instanceof Over)) setProblem(`${(e as Error).message} ${bot.name} may still do it without asking.`) } finally { setTaking(undefined) }
  }
  const failed = lost !== undefined && <section><p className="small" role="alert">What {bot.name} may do with a browser and with commands didn’t load{has && ", so what is here can be old"}. <span className="muted">{lost}</span></p><div><button type="button" className="button" aria-disabled={asking} onClick={() => { if (!asking) void look() }}>{asking ? "Loading" : "Try again"}</button></div></section>
  if (!has) return failed || null
  const wanted = (runs.value ?? bot.commands) as Bot["commands"], level = has.levels.includes(wanted) ? wanted : "contained"
  return <>{failed}{(has.here || on) && <section><div className="turn"><div><div className="with-why"><b id={id}>Its own browser</b>{has.here && <Why about="Its own browser">{bot.name} can open pages, click and type, and keeps its sign-ins.</Why>}</div><p className="small muted" id={`${id}more`}>{has.here ? say("It does things where it is signed in without asking.") : `There is none that ${bot.name} can use now. Fenir’s app brings one on Windows and on a Mac, as long as it’s open.`}</p></div>
    <button type="button" className="switch" role="switch" aria-checked={on} aria-labelledby={id} aria-describedby={`${id}more`} onClick={() => choose(`${bot.id} browser`, String(!on))} /></div>
    {edit?.why && <p className="problem small" role="alert">{edit.why}</p>}
  </section>}
  {has.levels.length > 0 && <section><h2 className="label">Commands on Fenir’s computer</h2>
    <Choice label="Commands on Fenir’s computer" all={has.levels.map((l) => [l, levels[l].name] as const)} chosen={level} onChoose={(l) => choose(`${bot.id} commands`, l)} />
    <p className="small muted" role="status">{levels[level].more(bot.name)}</p>
    {has.boxed !== undefined && <p className="small muted">{has.boxed}</p>}
    {runs.edit?.why && <p className="problem small" role="alert">{runs.edit.why}</p>}
  </section>}
  {has.administer && <Administers bot={bot} unboxed={level === "ask" || level === "trusted"} />}
  {has.sites.length > 0 && <section><h2 className="label">Does without asking</h2><ul className="allowed">{has.sites.map((s) => <li key={keyOf(s)}><span className="cut">{s.of === "command" ? <code>{s.value}</code> : s.of === "machine" ? `Commands on ${s.value}` : called(s, has.sites)}{s.giver !== undefined && <span className="muted"> for work from {from(s)}</span>}{s.chat && <span className="muted"> in some chats</span>}</span><button type="button" className="text-button" aria-label={`Ask again before ${called(s, has.sites)}${s.giver === undefined ? "" : ` for work from ${from(s)}`}`} aria-disabled={!!taking} onClick={() => void back(s)}>{taking === keyOf(s) ? "Saving" : "Ask again"}</button></li>)}</ul>
    <p className="problem small" role="alert">{problem}</p>
  </section>}</>
}
/** By chat, also while its profile is closed. `cleared`: the chat's `n` then, because what came after that can have made new ones. */
const cleaning = store<Record<string, { now?: true; cleared?: number | undefined; problem?: string }>>({})
async function clean(chat: string): Promise<void> {
  const note = (x: ReturnType<typeof cleaning.get>[string]) => cleaning.set({ ...cleaning.get(), [chat]: x })
  if (cleaning.get()[chat]?.now) return
  note({ now: true })
  try { await askMine("DELETE", `/v1/chats/${chat}/commands/files`); note({ cleared: app.get().data.chats[chat]?.n }) } catch (e) {
    if (e instanceof Over) return note({})
    const { message } = e as Error
    note({ problem: `${message}${/[.!?]$/.test(message) ? "" : "."}${e instanceof NoAnswer ? " Whether they are cleared isn’t known. You can clear them again." : ""}` })
  }
}
/** What its commands left on the computer they ran on, which can go without the chat. */
function Left({ chat, bot }: { chat: Chat; bot: Bot }) {
  const [has, setHas] = useState(false), [asks, setSure] = useState(false), opener = useRef<HTMLButtonElement>(null), here = chat.n >= 0
  const it = useStore(cleaning, (all) => all[chat.id]), now = it?.now === true, sure = asks || now
  useEffect(() => { if (here) askMine("GET", `/v1/chats/${chat.id}`).then((x) => setHas(object(x, "answer").ran === true)).catch(() => {}) }, [chat.id, here, chat.n])
  const back = () => { flushSync(() => setSure(false)); requestAnimationFrame(() => opener.current?.focus()) }
  if (!has) return null
  return <section><h2 className="label">Files of commands</h2>
    <p className="small muted" role="status">{it?.cleared === chat.n ? "They are cleared." : `What ${bot.name}’s commands made in this ${isTask(chat) ? "task" : "chat"} is on the computer they ran on.`}</p>
    {sure ? <form className="sure" ref={unfolds} onSubmit={(e) => { e.preventDefault(); void clean(chat.id).then(back) }} onKeyDown={(e) => { if (e.key === "Escape" && !now) { e.stopPropagation(); back() } }}><p><b>Clear them?</b> <span className="muted">All that is in the folder of this {isTask(chat) ? "task" : "chat"}’s commands goes, and can’t be brought back. {chat.task?.code ? "The task, its changes to the repository and what is under Files stay." : isTask(chat) ? "The task and what is under Files stay." : "The chat, what is under Files and what its tasks’ commands made stay."}</span></p>
      <div className="buttons"><button type="button" className="button" onClick={() => { if (!now) back() }}>Keep them</button><button className="button first" aria-disabled={now}>{now ? "Clearing" : "Clear the files"}</button></div></form>
      : <div><button type="button" className="text-button" ref={opener} onClick={() => { cleaning.set({ ...cleaning.get(), [chat.id]: {} }); setSure(true) }}>Clear the files</button></div>}
    <p className="problem small" role="alert">{it?.problem}</p>
  </section>
}
type Allowed = { here: boolean; administer: boolean; levels: Bot["commands"][]; boxed: string | undefined; sites: { of: string; value: string; chat: boolean; giver: string | undefined }[] }
function Default({ bot }: { bot: Bot }) {
  const [problem, setProblem] = useState("")
  return <section><Titled label name="Default model">Every chat with {bot.name} uses it, unless you pick another one there.</Titled>
    <div className="all-models"><ModelMenu bot={bot} chat={undefined} everywhere onProblem={setProblem} /></div>
    <p className="problem small" role="alert">{problem}</p>
  </section>
}
/** Its tasks can have another one, such as a cheaper one. */
function ForTasks({ bot }: { bot: Bot }) {
  const key = `${bot.id} taskModel` as const, { value, edit, saved } = useEdit(key), models = useStore(app, (a) => a.models), [problem, setProblem] = useState(""), all = useRef<HTMLElement>(null)
  const model = modelIn((edit?.why ? saved : value) ?? ""), gone = !!model && !!models && !models.loading.includes(model.account) && !models.models.some((m) => same(m.ref, model))
  return <section ref={all}><Titled label name={say("Model for tasks")}>{say("A cheaper model can do {name}’s tasks for much less, but may miss details in careful work. Scheduled tasks use it too, unless you chose a model for them. A change counts from the next task.", { name: bot.name })}</Titled>
    <div className="all-models"><ModelMenu bot={undefined} chat={undefined} picked={model} otherwise={say("Same as the chat")} tunes goes={`for ${bot.name}’s tasks`} side="left" onPick={(c) => { if (c) choose(key, modelAs(c)) }} onProblem={setProblem} /></div>
    {gone && <p className="small muted">{say("It can’t be used right now, so new tasks use the chat’s model.")}</p>}
    {edit?.how === "waits" && <p className="small muted" role="status">{say("Not saved yet. Until the connection is back, it stays as it was.")}</p>}
    <p className="problem small" role="alert">{edit?.why ? say("{why} It stays as it was.", { why: edit.why }) : problem}</p>
    {model && <div><button type="button" className="text-button" onClick={() => { choose(key, ""); all.current?.querySelector<HTMLElement>(".all-models button")?.focus() }}>{say("Use the chat’s model again")}</button></div>}
  </section>
}
function Session({ chat, bot }: { chat: Chat; bot: Bot | undefined }) {
  const [typed, setTitle] = useState<string>(), title = typed ?? chat.title, [saying, setSaying] = useState(""), [problem, setProblem] = useState(""), [sure, setSure] = useState(false), here = chat.n >= 0, what = chat.kind === "task" ? "task" : "session"
  const [from, setFrom] = useState<number | "looking" | "unknown">("looking"), [also, setAlso] = useState(false)
  /** Those that would go with it, since no other chat has them. */
  const [files, setFiles] = useState<string[]>([]), [keeps, setKeeps] = useState(false)
  const name = bot?.name ?? "Fenir"
  /** Its memories stay, unless the person wants them gone too. */
  function ask() {
    setSure(true)
    setAlso(false)
    setFiles([])
    setKeeps(false)
    setFrom("looking")
    askMine("GET", `/v1/chats/${chat.id}`).then((x) => { const a = object(x, "answer"); setFiles(a.files === undefined ? [] : parseFiles(a).map((f) => f.name)); setFrom(integer(a.memories, "memories")) }).catch(() => setFrom("unknown"))
  }
  async function rename(e: React.FormEvent) {
    e.preventDefault()
    if (title.trim() === chat.title || saying) return
    setSaying("Saving")
    setProblem("")
    try { putChat(parseChat((await askMine("PATCH", `/v1/chats/${chat.id}`, { title }) as { chat: unknown }).chat)); setTitle((t) => (t === title ? undefined : t)) } catch (e) { setProblem((e as Error).message) } finally { setSaying("") }
  }
  async function remove() {
    if (from === "looking" || saying) return
    setSaying("Deleting")
    setProblem("")
    try {
      const x = await askMine("DELETE", `/v1/chats/${chat.id}${also || keeps ? `?${[also && "forget=true", keeps && "files=keep"].filter(Boolean).join("&")}` : ""}`).catch((e) => { if (!(e instanceof Refused && e.status === 404)) throw e })
      const { problem: still } = (x ?? {}) as { problem?: unknown }
      if (typeof still === "string") left.set(`The ${what} is deleted, but maybe not everything that ${name} remembers from it. ${still}`)
      closeGone((p) => p.id === "chat" && p.chat === chat.id, chat.task ? { id: "chat", chat: chat.task.from } : { id: "home" })
      take([{ update: { kind: "gone", chat: chat.id } }])
    } catch (e) { setProblem(`${(e as Error).message} The ${what} is still here.`); setSaying("") }
  }
  if (!here) return null
  return <section><h2 className="label">This {what}</h2>
    <form className="name" onSubmit={(e) => void rename(e)}><label className="unseen" htmlFor="title">Title</label><input id="title" className="input" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
      {title.trim() !== chat.title && <button className="button first">{saying === "Saving" ? "Saving" : "Save"}</button>}</form>
    {sure ? <div className="sure"><p><b>Delete this {what}?</b> <span className="muted">It goes away on all your devices, and can’t be brought back.</span></p>
      {typeof from === "string" && <p className="small muted" role="status">{from === "looking" ? `Looking for what ${name} remembers from it` : `What ${name} remembers from it couldn’t be looked up. If you delete it now, ${name} still remembers that.`}</p>}
      <Slide open={typeof from === "number" && from > 0}>{() => <label className="tick"><input type="checkbox" checked={also} disabled={!!saying} onChange={(e) => setAlso(e.target.checked)} /><span>Also forget {from === 1 ? "the one thing" : `the ${from} things`} {name} remembered from it, also where your other chats say it</span></label>}</Slide>
      <Slide open={files.length > 0 || from === "unknown"}>{() => <div className="goes"><p className="small">{!files.length ? `Files that only this ${what} has go with it.` : files.length === 1 ? <>The file <b>{files[0]}</b> goes with it.</> : <>{files.length} files go with it: {files.slice(0, 3).join(", ")}{files.length > 3 && ` and ${files.length - 3} more`}.</>}</p>
        <label className="tick"><input type="checkbox" checked={keeps} disabled={!!saying} onChange={(e) => setKeeps(e.target.checked)} /><span>Keep {files.length === 1 ? "this file" : files.length ? "these files" : "its files"}, under Files</span></label></div>}</Slide><div className="buttons"><button className="button" onClick={() => setSure(false)}>Keep it</button><button className="button first" aria-disabled={from === "looking" || !!saying} onClick={() => void remove()}>{saying === "Deleting" ? "Deleting" : "Delete"}</button></div></div>
      : <div><button className="text-button" onClick={ask}>Delete this {what}</button></div>}
    <p className="problem small" role="alert">{problem}</p>
  </section>
}
