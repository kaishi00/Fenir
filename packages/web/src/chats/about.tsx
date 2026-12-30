// Beside a chat: its bot, the bot's model, and what can be done with this session.
import { parseBot, parseChat, type Bot, type Chat } from "@fenir/protocol"
import { useState } from "react"
import { Icon } from "../icon.tsx"
import { go, linkTo, place } from "../places.ts"
import { Refused } from "../server.ts"
import { useStore } from "../store.ts"
import { Face } from "./bot.tsx"
import { Rows } from "./lists.tsx"
import { ModelMenu } from "./model.tsx"
import { accountOf, app, askMine, putBots, putChat, same, take } from "./state.ts"

export function About({ chat, bot }: { chat: Chat; bot: Bot | undefined }) {
  if (!bot) return null
  return <div className="about">
    <header><Face bot={bot} size="large" /><h3>{bot.name}</h3></header>
    {chat.kind === "session" && <Session key={chat.id} chat={chat} />}
    <Default key={bot.id} bot={bot} />
    <Rows of={bot.id} label={`Sessions with ${bot.name}`} />
    <div><a className="button" {...linkTo({ id: "new", bot: bot.id })}><Icon name="plus" size={16} />New session</a></div>
  </div>
}
function Default({ bot }: { bot: Bot }) {
  const models = useStore(app, (a) => a.models), [asked, setAsked] = useState<string>(), [problem, setProblem] = useState("")
  if ((models?.models.length ?? 0) > 8) return <section><h2 className="label">Default model</h2>
    <div className="all-models"><ModelMenu bot={bot} chat={undefined} everywhere onProblem={setProblem} /></div>
    <p className="problem small" role="alert">{problem}</p>
    <p className="small muted">Every chat with {bot.name} uses it, unless you pick another one there.</p>
  </section>
  return <section><h2 className="label">Default model</h2>
    <ul className="models">{models?.models.map((m) => {
      const key = `${m.ref.account} ${m.ref.model}`, on = asked ? asked === key : same(m.ref, bot.model)
      return <li key={key}><button className="pick" aria-pressed={on} {...(on ? { "data-chosen": "" } : {})} onClick={async () => {
        setAsked(key)
        setProblem("")
        try { putBots([parseBot((await askMine("PATCH", `/v1/bots/${bot.id}`, { model: m.ref }) as { bot: unknown }).bot)]) } catch (e) { setProblem(`${(e as Error).message} The model stays as it was.`) } finally { setAsked(undefined) }
      }}><span>{m.name}</span><span className="small muted">{asked === key ? "Saving" : accountOf(m)}</span></button></li>
    })}</ul>
    <p className="problem small" role="alert">{problem}</p>
    <p className="small muted">{models && !models.models.length ? "Fenir has no model yet." : `Every chat with ${bot.name} uses it, unless you pick another one there.`}</p>
  </section>
}
function Session({ chat }: { chat: Chat }) {
  const [typed, setTitle] = useState<string>(), title = typed ?? chat.title, [saying, setSaying] = useState(""), [problem, setProblem] = useState(""), [sure, setSure] = useState(false), here = chat.n >= 0
  async function rename(e: React.FormEvent) {
    e.preventDefault()
    if (title.trim() === chat.title || saying) return
    setSaying("Saving")
    setProblem("")
    try { putChat(parseChat((await askMine("PATCH", `/v1/chats/${chat.id}`, { title }) as { chat: unknown }).chat)); setTitle((t) => (t === title ? undefined : t)) } catch (e) { setProblem((e as Error).message) } finally { setSaying("") }
  }
  async function remove() {
    setSaying("Deleting")
    setProblem("")
    try {
      await askMine("DELETE", `/v1/chats/${chat.id}`).catch((e) => { if (!(e instanceof Refused && e.status === 404)) throw e })
      const at = place.get()
      if (at.id === "chat" && at.chat === chat.id) go({ id: "home" })
      take([{ update: { kind: "gone", chat: chat.id } }])
    } catch (e) { setProblem(`${(e as Error).message} The session is still here.`); setSaying("") }
  }
  if (!here) return null
  return <section><h2 className="label">This session</h2>
    <form className="name" onSubmit={(e) => void rename(e)}><label className="unseen" htmlFor="title">Title</label><input id="title" className="input" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
      {title.trim() !== chat.title && <button className="button first">{saying === "Saving" ? "Saving" : "Save"}</button>}</form>
    {sure ? <div className="sure"><p><b>Delete this session?</b> <span className="muted">It goes away on all your devices, and can’t be brought back.</span></p><div className="buttons"><button className="button" onClick={() => setSure(false)}>Keep it</button><button className="button first" onClick={() => void remove()}>{saying === "Deleting" ? "Deleting" : "Delete"}</button></div></div>
      : <div><button className="text-button" onClick={() => setSure(true)}>Delete this session</button></div>}
    <p className="problem small" role="alert">{problem}</p>
  </section>
}
