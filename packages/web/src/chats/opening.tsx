// What the first chat begins with for whoever just set Fenir up: what is left to do, each there until it is done, or all
// until they put it away. It is the app that says this, so nothing of it goes to a model, and it works without one.
import { type Bot, type Welcome } from "@fenir/protocol"
import { useEffect, useRef, useState } from "react"
import { me } from "../me.ts"
import { linkTo, pathOf } from "../places.ts"
import { ask } from "../server.ts"
import { unfolds, useSend } from "../settings/adder.tsx"
import { put, refresh, useList } from "../settings/lists.ts"
import { Allow } from "../settings/models.tsx"
import { Scan } from "../settings/scan.tsx"
import { useStore } from "../store.ts"
import { say } from "../words.ts"
import { Administers } from "./administers.tsx"
import { boxOf } from "./back.ts"
import { app } from "./state.ts"

type Offer = Welcome["left"][number]
const texts = (bot: string): Record<Offer, { name: string; what: string }> => ({
  web: { name: say("Search the web"), what: say("Bots then find what is new.") },
  phone: { name: say("Use Fenir on your phone"), what: say("Scan a code, and sign in there.") },
  away: { name: say("Use Fenir away from home"), what: say("You choose how, and it stays closed until you do.") },
  invite: { name: say("Invite someone"), what: say("They get their own bots and chats.") },
  tends: { name: say("Let {bot} look after its own settings", { bot }), what: say("Ask it to change something or to find out what is wrong, and it does that.") },
})
/** Whether this chat has it. */
export const useOpens = (chat: string): boolean => { const w = useList("welcome", me()?.role === "owner"); return w?.chat === chat && w.left.length > 0 }

export function Opening({ chat, bot }: { chat: string; bot: Bot }) {
  const w = useList("welcome", me()?.role === "owner"), [open, setOpen] = useState<Offer>(), title = useRef<HTMLHeadingElement>(null), left = w?.left ?? [], all = left.join(), mute = useStore(app, (a) => !!a.models && !a.models.models.length && !a.models.loading.length)
  const { busy, problem, send } = useSend(async () => { await ask("PUT", "/v1/welcome", { on: false }) }, () => { put("welcome", () => ({ chat: null, left: [] })); boxOf(pathOf({ id: "chat", chat }))?.focus() })
  // What is done goes, and the focus with it.
  useEffect(() => { if (open && !left.includes(open)) { setOpen(undefined); if (document.activeElement === document.body) title.current?.focus() } }, [all])
  if (w?.chat !== chat || !left.length) return null
  const t = texts(bot.name), name = me()?.name ?? ""
  return <section className="opening">
    <h2 className="lead" ref={title} tabIndex={-1}>{say("Hello, {name}", { name })}</h2>
    <p className="muted">{mute ? say("Fenir can’t answer before it has a model. The rest is here when you want it, and in the settings later.") : say("Fenir is ready, and you can write right away. These are here when you want them, and in the settings later.")}</p>
    <ul className="offers">{mute && <li><a className="pick" {...linkTo({ id: "settings", tab: "models" })}><b>{say("Add a model")}</b><span className="small muted">{say("It writes the answers.")}</span></a></li>}{left.map((o) => <li key={o}>
      {o === "away" || o === "invite" ? <a className="pick" {...linkTo({ id: "settings", tab: o === "away" ? "away" : "people" })}><b>{t[o].name}</b><span className="small muted">{t[o].what}</span></a>
        : <button type="button" className="pick" aria-expanded={open === o} onClick={() => setOpen(open === o ? undefined : o)}><b>{t[o].name}</b><span className="small muted">{t[o].what}</span></button>}
      {open === o && <div className="unfolds" ref={unfolds}>{o === "web" ? <Web /> : o === "phone" ? <Phone /> : <Administers bot={bot} unboxed={bot.commands === "ask" || bot.commands === "trusted"} />}</div>}
    </li>)}</ul>
    <p className="problem" role="alert">{problem}</p>
    <div><button type="button" className="text-button" aria-disabled={busy} onClick={() => send()}>{say("Put this away")}</button></div>
  </section>
}

/** Who gets the words is there to read before it can be turned on. */
function Web() {
  const w = useList("web")
  return !w ? <p className="muted" role="status">{say("Loading who gets the words")}</p>
    : <Allow name={say("Bots may search the web")} note={w.note} on={w.on} path="/v1/web" trying={say("Trying one search")} onLost={() => refresh("web")} onDone={(on) => { put("web", (now) => ({ ...now, on })); refresh("web"); refresh("welcome") }} />
}

/** The address that a phone can open: this page's own, unless only this computer can open that one. */
function Phone() {
  const a = useList("away"), here = !["localhost", "127.0.0.1", "[::1]"].includes(location.hostname), only = !!a?.onlyHttps, at = here ? location.origin : !only ? a?.home[0] : a?.way === "address" && a.address?.startsWith("https:") ? new URL(a.address).origin : undefined
  if (!here && !a) return <p className="muted" role="status">{say("Loading how phones reach Fenir")}</p>
  if (!at && only) return <p className="muted">{say("This Fenir opens only over HTTPS. On your phone, open its address that starts with https://, and sign in there.")}</p>
  if (!at) return <p className="muted">{say("This computer isn’t in a home network now, so a phone can’t open Fenir yet. Connect it to your Wi-Fi or router, or choose how to use Fenir away from home.")}</p>
  return <><Scan text={at} name={say("The code for your phone")} /><p className="muted">{at.startsWith("https:") ? say("Scan this with your phone’s camera, and sign in with your name and password.") : say("Scan this with your phone’s camera while it is on your Wi-Fi, and sign in with your name and password.")}</p><p className="small"><bdi>{at}</bdi></p></>
}
