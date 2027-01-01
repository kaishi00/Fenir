import { useBots, Row, Rows } from "../chats/lists.tsx"
import { InboxOnHome } from "../chats/inbox.tsx"
import { Soon } from "../chats/reminders.tsx"
import { accountOf, app, sessions } from "../chats/state.ts"
import { OpenTasks } from "../chats/tasks.tsx"
import { Icon, type IconName } from "../icon.tsx"
import type { Me } from "../me.ts"
import { linkTo } from "../places.ts"
import { useStore } from "../store.ts"

export function Home({ me }: { me: Me }) {
  const bots = useBots(), chats = useStore(app, (a) => a.data.chats), listed = useStore(app, (a) => a.listed), none = useStore(app, (a) => a.listed && !sessions(a).length)
  const empty = useStore(app, (a) => !!a.models && !a.models.models.length && !a.models.loading.length)
  return <div className="home">
    <h2 className="lead">What’s on your mind, {me.name}?</h2>
    <div className="home-main">
      <div className="narrow"><Soon /></div>
      <InboxOnHome />
      {bots.length > 0 && <section><h2 className="label">{bots.length > 1 ? "Bot Chats" : "Bot Chat"}</h2><ul className="rows">{bots.map((b) => chats[b.chat] && <Row key={b.id} chat={chats[b.chat]!} bot={b} />)}</ul></section>}
      {!bots.length && !listed && <p className="muted" role="status">Loading your chats</p>}
      <OpenTasks />
      <Rows label="Sessions" />
      {(none || empty) && <ul className="todo">
        {empty && <Todo tab="models" icon="spark" name="Add a model" what="Fenir can’t answer before it has one." />}
        {none && me.role === "owner" && <Todo tab="people" icon="people" name="Invite someone" what="They get their own bots and chats." />}
        {none && <Todo tab="look" icon="drop" name="Pick your colors" what="Only you see them." />}
      </ul>}
    </div>
    <Aside />
  </div>
}
const Todo = ({ tab, icon, name, what }: { tab: string; icon: IconName; name: string; what: string }) =>
  <li><a {...linkTo({ id: "settings", tab })}><span className="tile"><Icon name={icon} /></span><b>{name}</b><span className="muted">{what}</span></a></li>
/** What comes next, and where answers come from. */
function Aside() {
  const models = useStore(app, (a) => a.models)
  const names = [...new Set(models?.models.map(accountOf))]
  return <aside className="aside"><Soon />{models && <section><h2 className="label">Models</h2>
    {names.length ? <ul>{names.map((n) => { const of = models.models.filter((m) => accountOf(m) === n); return <li key={n}><b>{n}</b><span className="small muted">{of.length === 1 ? of[0]!.name : `${of.length} models`}</span></li> })}</ul>
      : <p className="muted small">{models.loading.length ? "On their way" : "None yet. Fenir can’t answer before it has one."}</p>}
  </section>}</aside>
}
