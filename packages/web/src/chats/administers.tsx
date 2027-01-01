// A bot that may administer Fenir: the switch in its profile, and what it changed, under its answer.
import type { Bot, Did } from "@fenir/protocol"
import { useId } from "react"
import { say } from "../words.ts"
import { choose, useEdit } from "./edits.ts"

/** `unboxed`: its commands can do more on Fenir's computer than this switch is about. */
export function Administers({ bot, unboxed }: { bot: Bot; unboxed: boolean }) {
  const id = useId(), { value, saved, edit } = useEdit(`${bot.id} administers`), on = (edit?.why ? saved : value) === "true", { name } = bot
  return <section><div className="turn"><div><b id={id}>{say("Allow this bot to administer Fenir")}</b><p className="small muted" id={`${id}more`}>{say("{name} can see how Fenir is doing, read its log, and change its settings: models, search, limits, and your bots’ names and instructions. It does that without asking, and you see each change under its answer. What bots may do, your home network, people, passwords and keys stay yours.", { name })}</p></div>
    <button type="button" className="switch" role="switch" aria-checked={on} aria-labelledby={id} aria-describedby={`${id}more`} onClick={() => choose(`${bot.id} administers`, String(!on))} /></div>
    {unboxed && <p className="small muted">{say("{name}’s commands run outside a box. If your account on that computer is an administrator, they could change anything about Fenir, also with this off.", { name })}</p>}
    {unboxed && on && <p className="small muted">{say("While one of them runs, your other bots with such commands could use what this allows.")}</p>}
    {bot.browser && on && <p className="small muted">{say("{name}’s browser can open Fenir too. If you sign in to Fenir there, {name} can do everything you can.", { name })}</p>}
    {edit?.why && <><p className="problem small" role="alert">{edit.why}</p><p className="small muted">{say("It stays as it was.")}</p></>}
    {edit?.how === "waits" && <p className="small muted" role="status">{say("Not saved yet. Until the connection is back, it stays as it was.")}</p>}
  </section>
}

type Changed = Extract<Did, { kind: "administered" }>
/** In these, "none" is no limit. In others it can be a name. */
const ofLimits: ReadonlySet<Changed["name"]> = new Set(["searches_a_day", "task_tokens", "task_tokens_together", "shared_limit"])
/** What it changed, as a sentence. */
export function administered(d: Changed): string {
  const shown = (x: string) => (x === "none" && ofLimits.has(d.name) ? say("no limit") : x === "none" && d.name === "model" ? say("none", "a bot without a model") : x === "chat" && (d.name === "task_model" || d.name === "reader_model") ? say("that of each chat") : x), to = { was: shown(d.was), now: shown(d.now), bot: d.bot ?? "" }, on = d.now === "true"
  switch (d.name) {
    case "model": return d.bot === undefined ? say("Changed a bot’s default model from {was} to {now}.", to) : say("Changed the default model of {bot} from {was} to {now}.", to)
    case "task_model": return d.bot === undefined ? say("Changed the model of a bot’s tasks from {was} to {now}.", to) : say("Changed the model of {bot}’s tasks from {was} to {now}.", to)
    case "reader_model": return say("Changed the model that reads chats in the background from {was} to {now}.", to)
    case "search": return on ? say("Turned on searching the web, for everyone’s bots.") : say("Turned off searching the web, for everyone’s bots.")
    case "search_service": return say("Changed what searches the web for everyone from {was} to {now}.", to)
    case "searches_a_day": return say("Changed how often each person’s bots may search a day from {was} to {now}.", to)
    case "search_by_meaning": return on ? say("Turned on finding memories by meaning, for everyone’s bots.") : say("Turned off finding memories by meaning, for everyone’s bots.")
    case "tasks_at_once": return say("Changed how many of your tasks run at once from {was} to {now}.", to)
    case "task_tokens": return say("Changed how many tokens a task may use from {was} to {now}.", to)
    case "task_tokens_together": return say("Changed how many tokens tasks that belong together may use from {was} to {now}.", to)
    case "shared_limit": return say("Changed what others may use of your shared models. Before: {was}. Now: {now}.", to)
    case "bot_name": return say("Renamed the bot {was} to {now}.", to)
    case "bot_personality": return d.bot === undefined ? say("Changed a bot’s personality.") : say("Changed the personality of {bot}. The text before is in its profile.", to)
    case "bot_instructions": return d.bot === undefined ? say("Changed a bot’s instructions.") : say("Changed the instructions of {bot}. The text before is in its profile.", to)
  }
}
