// A task in the panel beside the page, with a message box of its own, so that the chat it came from stays where it is.
import type { Bot } from "@fenir/protocol"
import { useEffect, useRef, useState } from "react"
import { BusyFace, useInColorOf } from "../chats/bot.tsx"
import { Taken } from "../chats/browser.tsx"
import { Chat, useGone } from "../chats/chat.tsx"
import { CodeChanges } from "../chats/code.tsx"
import { Composer } from "../chats/composer.tsx"
import { titleOf } from "../chats/lists.tsx"
import { Slide } from "../chats/slide.tsx"
import { app, chatIn } from "../chats/state.ts"
import { AboutTask, isTask } from "../chats/tasks.tsx"
import { Icon } from "../icon.tsx"
import { arrive } from "../motion.ts"
import { elsewhere, forTab, pathOf } from "../places.ts"
import { useStore } from "../store.ts"
import { say } from "../words.ts"
import { openTask, resize } from "./panels.ts"
import { openIn } from "./tabs.ts"

/** `beside`: the chat that is the page. */
export function TaskBeside({ id, beside }: { id: string; beside: string | undefined }) {
  const chat = useStore(app, (a) => chatIn(a, id)), bot = useStore(app, (a) => a.data.bots[chat?.bot ?? ""]), page = useStore(app, (a) => (beside === undefined ? undefined : chatIn(a, beside)))
  const from = useStore(app, (a) => (chat?.task ? chatIn(a, chat.task.from) : undefined)), [about, setAbout] = useState(false), all = useRef<HTMLDivElement>(null), gone = useGone(id), inColorOf = useInColorOf(), title = chat ? titleOf(chat, bot) : say("Task", "one that isn't loaded yet")
  useEffect(() => { arrive(all.current?.querySelector(".scroll > .in")) }, [id])
  // Where it leads back to: the task that it helps, or its bot's others.
  const back = from?.kind === "task" && from.id !== beside ? { name: say("Back to “{title}”", { title: from.title }), go: () => openTask(from.id) } : page && page.bot === chat?.bot ? { name: say("All tasks"), go: () => resize({ open: "tasks" }, false) } : undefined
  return <div className="side-task its" style={inColorOf(bot)} ref={all}>
    <header className="task-top">
      {back && <button className="tool" title={back.name} onClick={back.go}><Icon name="back" /><span className="unseen">{back.name}</span></button>}
      <BusyFace bot={bot} chat={id} here moves />
      <h2><button className="cut" aria-expanded={about} aria-controls="about-task" title={say("What it was asked to do, and what it may use")} onClick={() => setAbout(!about)}>{title}<Icon name="down" size={16} /></button></h2>
      <a className="tool" title={say("Open it in a tab")} href={pathOf({ id: "chat", chat: id })} onClick={(e) => { if (e.shiftKey) return; e.preventDefault(); openIn({ id: "chat", chat: id }, "tab") }} onAuxClick={(e) => { if (forTab(e) && elsewhere.open({ id: "chat", chat: id })) e.preventDefault() }}><Icon name="out" size={19} /><span className="unseen">{say("Open it in a tab")}</span></a>
      <button className="tool" title={say("Close", "a button")} onClick={() => resize({ open: "" }, false)}><Icon name="close" /><span className="unseen">{say("Close the task")}</span></button>
    </header>
    <Slide open={about} id="about-task">{() => <div className="about">{chat && isTask(chat) && <AboutTask chat={chat} />}</div>}</Slide>
    <div className="scroll" role="region" aria-label={say("Task: {title}", { title })} tabIndex={0}><div className="in" key={id}><Chat id={id} beside /></div></div>
    <div className="dock"><div className="in">{bot && <Taken chat={id} bot={bot} />}{!gone && <Composer key={id} place={{ id: "chat", chat: id }} beside={title} />}</div></div>
  </div>
}

/** What a task in the panel changed, in its place there. */
export function ChangesBeside({ chat, bot }: { chat: Parameters<typeof CodeChanges>[0]["chat"]; bot: Bot | undefined }) {
  const inColorOf = useInColorOf(), title = titleOf(chat, bot), back = say("Back to “{title}”", { title })
  return <div className="side-task its" style={inColorOf(bot)}>
    <header className="task-top">
      <button className="tool" title={back} onClick={() => openTask(chat.id)}><Icon name="back" /><span className="unseen">{back}</span></button>
      <h2 className="cut">{say("Changes in “{title}”", { title })}</h2>
      <button className="tool" title={say("Close", "a button")} onClick={() => resize({ open: "" }, false)}><Icon name="close" /><span className="unseen">{say("Close the changes")}</span></button>
    </header>
    <div className="side-in"><CodeChanges chat={chat} /></div>
  </div>
}
