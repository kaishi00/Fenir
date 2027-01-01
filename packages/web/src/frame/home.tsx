import { Needs, Things, useLead, useNow } from "../chats/needs.tsx"
import { Soon } from "../chats/reminders.tsx"
import { app, sessions } from "../chats/state.ts"
import { Icon, type IconName } from "../icon.tsx"
import type { Me } from "../me.ts"
import { linkTo } from "../places.ts"
import { useStore } from "../store.ts"
import { say } from "../words.ts"

export function Home({ me }: { me: Me }) {
  const { needs, going, fresh } = useNow(), lead = useLead(needs, me.name), loads = useStore(app, (a) => !a.listed && !Object.keys(a.data.bots).length), none = useStore(app, (a) => a.listed && !sessions(a).length)
  const empty = useStore(app, (a) => !!a.models && !a.models.models.length && !a.models.loading.length)
  return <>
    <h2 className="lead">{lead}</h2>
    <Needs chats={needs} />
    <div className="home">
      <div className="home-main">
        {loads && <p className="muted" role="status">{say("Loading your chats")}</p>}
        <Things label={say("Going on", "over the chats in which something happens now")} chats={going} />
        <Things label={say("New", "over the chats with something nobody has read yet")} chats={fresh} />
        {(none || empty) && <ul className="todo">
          {empty && <Todo tab="models" icon="spark" name={say("Add a model")} what={say("Fenir can’t answer before it has one.")} />}
          {none && me.role === "owner" && <Todo tab="people" icon="people" name={say("Invite someone")} what={say("They get their own bots and chats.")} />}
          {none && <Todo tab="look" icon="drop" name={say("Pick your colors")} what={say("Only you see them.")} />}
        </ul>}
      </div>
      <Soon />
    </div>
  </>
}
const Todo = ({ tab, icon, name, what }: { tab: string; icon: IconName; name: string; what: string }) =>
  <li><a {...linkTo({ id: "settings", tab })}><span className="tile"><Icon name={icon} /></span><b>{name}</b><span className="muted">{what}</span></a></li>
