// Which model answers: for a chat, for a new session, or for all of a bot's.
import { parseBot, parseChat, type Bot, type Chat, type ModelRef } from "@fenir/protocol"
import { useState } from "react"
import { Icon } from "../icon.tsx"
import { useStore } from "../store.ts"
import { Menu, type Item } from "./menu.tsx"
import { accountOf, app, askMine, nameOf, putBots, putChat, same } from "./state.ts"

const idOf = (r: ModelRef) => JSON.stringify([r.account, r.model])
/** `everywhere`: for all that the bot does. `onPick`: keeps the choice for a session that is about to start. Without either and `chat`, that one is still on its way. */
export function ModelMenu({ bot, chat, picked, everywhere = false, onPick, onProblem }: { bot: Bot | undefined; chat: Chat | undefined; picked?: ModelRef | null; everywhere?: boolean; onPick?: (r: ModelRef | null) => void; onProblem: (why: string) => void }) {
  const models = useStore(app, (a) => a.models), [asked, setAsked] = useState<ModelRef>()
  const now = asked ?? (chat ? chat.model : picked) ?? bot?.model ?? null
  const forBot = bot && (everywhere || !bot.model), unknown = !chat && !onPick && !forBot // a choice would go nowhere
  const items: Item[] = (unknown ? [] : models?.models ?? []).map((m) => ({ id: idOf(m.ref), name: m.name, aside: same(m.ref, bot?.model) ? `${bot!.name}’s default, ${accountOf(m)}` : accountOf(m) }))
  async function choose(id: string) {
    const [account, model] = JSON.parse(id) as [string, string], ref = { account, model }
    onProblem("")
    // The first model a bot gets is for all it does. After that, a choice here is for this chat only.
    if (!forBot && !chat) { onPick?.(same(ref, bot?.model) ? null : ref); return }
    setAsked(ref)
    try {
      if (forBot) putBots([parseBot((await askMine("PATCH", `/v1/bots/${bot.id}`, { model: ref }) as { bot: unknown }).bot)])
      else putChat(parseChat((await askMine("PATCH", `/v1/chats/${chat!.id}`, { model: same(ref, bot?.model) ? null : ref }) as { chat: unknown }).chat))
    } catch (e) { onProblem(`${(e as Error).message} The model stays as it was.`) } finally { setAsked(undefined) }
  }
  const name = unknown ? "Model" : now ? nameOf(models, now) : models && !models.models.length && !models.loading.length ? "No model yet" : "Choose a model"
  return <Menu side={everywhere ? "left" : "right"} label={unknown ? name : asked ? `${name}, saving` : `${name}, model`} button={<><span className={asked ? "words saving" : "words"}>{name}</span><Icon name="down" size={15} /></>} items={items} chosen={now && !unknown ? idOf(now) : undefined} onChoose={(id) => void choose(id)}
    title={unknown ? undefined : forBot ? `For everything with ${bot!.name}` : chat ? "Only for this chat" : "Only for this session"}>
    {unknown ? <p className="muted">This chat is still loading</p> : !models ? <p className="muted">Loading the models</p> : models.loading.length ? <p className="muted small">More models are on their way</p> : !models.models.length ? <p className="muted">Fenir has no model yet, so it can’t answer.</p> : null}
  </Menu>
}
