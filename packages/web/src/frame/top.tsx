// A page's header: where one is, how things stand there, and what opens beside it.
import { useEffect, useState } from "react"
import { About } from "../chats/about.tsx"
import { BusyFace, Face } from "../chats/bot.tsx"
import { titleOf } from "../chats/lists.tsx"
import { loading } from "../chats/load.ts"
import { app, chatIn } from "../chats/state.ts"
import { isOpen, needsYou, useTasks } from "../chats/tasks.tsx"
import { Icon } from "../icon.tsx"
import { linkTo, type Place } from "../places.ts"
import { Sign, Status } from "../status.tsx"
import { useStore } from "../store.ts"
import { dateOf } from "../chats/when.ts"
import { say } from "../words.ts"
import { skillPage } from "./named.tsx"
import { ToSplit } from "./openmenu.tsx"
import { openTask, resize, type Panels } from "./panels.ts"
import { become } from "./tabs.ts"

type Known = ReturnType<typeof chatIn>
/** What is in a page's header. */
export function Top({ tabbed, ...of }: Parameters<typeof In>[0] & { tabbed: boolean }) {
  return <><In {...of} />{!tabbed && <ToSplit />}</>
}
function In({ now, chat, bot, open }: { now: Place; chat: Known; bot: Parameters<typeof About>[0]["bot"]; open: Panels["open"] }) {
  const of = useStore(app, (a) => (now.id === "memory" ? a.data.bots[now.bot] : undefined)), slow = useSlow(now.id === "chat" ? now.chat : undefined)
  if (now.id === "home") return <h1>{dateOf(Date.now())}</h1>
  if (now.id === "chats" || now.id === "files") return <h1>{now.id === "chats" ? say("Chats", "the page with all of them") : say("Files", "the page with all of them")}</h1>
  if (now.id === "skills") return <h1>{say("Skills", "the page, and the list of them")}</h1>
  if (now.id === "skill") return <><a className="tool back always" title={say("Skills", "the page, and the list of them")} {...linkTo({ id: "skills" })}><Icon name="back" /><span className="unseen">{say("Back to the skills")}</span></a><h1 className="cut">{skillPage(now.skill)}</h1></>
  const from = chat?.task?.from
  const back = from !== undefined ? <a className="tool back always" title={say("The chat it belongs to")} {...linkTo({ id: "chat", chat: from })}><Icon name="back" /><span className="unseen">{say("Back to the chat it belongs to")}</span></a> : <a className="tool back" title={say("Chats", "the page with all of them")} {...linkTo({ id: "chats" })}><Icon name="back" /><span className="unseen">{say("Back to the chats")}</span></a>
  if (now.id === "new" || now.id === "bot") return <>{back}<h1>{now.id === "bot" ? say("New bot") : say("New session")}</h1></>
  if (now.id === "soon" && now.schedule) return <><a className="tool back always" title={say("Coming up")} {...linkTo({ id: "soon" })}><Icon name="back" /><span className="unseen">{say("Back to Coming up")}</span></a><h1>{say("Scheduled task")}</h1></>
  if (now.id === "inbox") return <h1>{say("Inbox", "the page with what is new")}</h1>
  if (now.id === "soon") return <><a className="tool back always" title={say("Home", "the first page")} {...linkTo({ id: "home" })}><Icon name="back" /><span className="unseen">{say("Back to Home")}</span></a><h1>{say("Coming up")}</h1></>
  if (now.id === "memory") return <><a className="tool back always" title={of?.name ?? say("Chats", "the page with all of them")} {...linkTo(of ? { id: "chat", chat: of.chat } : { id: "chats" })}><Icon name="back" /><span className="unseen">{of ? say("Back to {bot}", { bot: of.name }) : say("Back to the chats")}</span></a>{of && <span className="top-face"><Face bot={of} /></span>}<h1 className="cut">{of ? say("What {bot} remembers", { bot: of.name }) : say("What it remembers")}</h1></>
  return <>{back}{chat && <span className="top-face"><BusyFace bot={bot} chat={chat.id} here moves /></span>}<div className="its-name"><h1 className="cut" data-task={chat?.task ? "" : undefined}>{chat ? titleOf(chat, bot) : say("Chat", "one that isn't loaded yet")}</h1>
    {chat && <div className="its-state small">{slow ? <span className="slow" role="status">{say("Updating", "a chat that new messages are still coming for")}</span> : <>{chat.kind === "session" && <span className="with">{say("with {bot}", { bot: bot?.name ?? "Fenir" })}</span>}<Status chat={chat.id} /></>}</div>}</div>
    <span className="space" />
    {chat && bot?.browser && <button className="tool" data-panel="browser" aria-expanded={open === "browser"} title={say("{bot}’s browser", { bot: bot.name })} onClick={() => resize({ open: open === "browser" ? "" : "browser" }, false)}><Icon name="globe" /><span className="unseen">{say("{bot}’s browser", { bot: bot.name })}</span></button>}
    {chat && bot && <ItsTasks bot={bot.id} open={open === "tasks"} />}
    {from !== undefined && <button className="tool with-room" title={say("Show it beside its chat")} onClick={() => { const { id } = chat!; become({ id: "chat", chat: id }, { id: "chat", chat: from }); openTask(id) }}><Icon name="beside" /><span className="unseen">{say("Show it beside its chat")}</span></button>}
    {chat && <button className="button quiet-button" data-panel="profile" aria-expanded={open === "profile"} title={say("About this chat (Ctrl Alt B)")} onClick={() => resize({ open: open === "profile" ? "" : "profile" }, false)}>{say("Profile", "what there is to know about a chat and its bot")}</button>}</>
}
/** Opens them beside the chat, and says how many are open. */
function ItsTasks({ bot, open }: { bot: string; open: boolean }) {
  const all = useTasks(bot).filter(isOpen), needs = all.some((c) => needsYou(c.task))
  return <button className="button quiet-button" data-panel="tasks" aria-expanded={open} title={say("Its tasks")} onClick={() => resize({ open: open ? "" : "tasks" }, false)} aria-label={!all.length ? say("Tasks", "of a bot") : needs ? say("Tasks {n, number} open, one needs you", { n: all.length }) : say("Tasks {n, number} open", { n: all.length })}>{say("Tasks", "of a bot")}{" "}{all.length > 0 && <span className="muted">{all.length}</span>}{needs && <Sign of="attention" />}</button>
}
/** Whether this chat's messages are taking longer than anyone would notice. */
function useSlow(chat: string | undefined): boolean {
  const on = useStore(loading, (l) => chat !== undefined && l.includes(chat)), known = useStore(app, (a) => chat !== undefined && Object.hasOwn(a.older, chat)), [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!on || !known) { setSlow(false); return }
    const t = setTimeout(() => setSlow(true), 400)
    return () => clearTimeout(t)
  }, [on, known])
  return slow
}
