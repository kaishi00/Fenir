// One scheduled task, and all that came of it.
import { integer, list, object, parseComing, parseSchedule, type Coming, type Schedule } from "@fenir/protocol"
import { useEffect, useRef, useState } from "react"
import { useGlide } from "../motion.ts"
import { linkTo } from "../places.ts"
import { NoAnswer, Refused } from "../server.ts"
import { useList } from "../settings/lists.ts"
import { Status } from "../status.tsx"
import { useStore } from "../store.ts"
import { line } from "./connection.ts"
import { useBots } from "./lists.tsx"
import { number, say } from "../words.ts"
import { became } from "./message.tsx"
import { One } from "./reminders.tsx"
import { app, askMine, chatIn, Over } from "./state.ts"
import { lasting, Under } from "./under.tsx"
import { momentIn } from "./when.ts"

export function OneSchedule({ id }: { id: string }) {
  const all = useList("schedules"), bots = useBots(), told = useStore(line, (l) => l.told), [whole, setWhole] = useState<{ schedule: Schedule; comings: Coming[]; used: number }>(), [problem, setProblem] = useState(""), [said, setSaid] = useState(""), page = useRef<HTMLDivElement>(null)
  useGlide(page)
  // The list is asked for again whenever something about them changed or the connection came back, and so is this one.
  useEffect(() => {
    let here = true
    askMine("GET", `/v1/schedules/${id}`).then((x) => { const o = object(x, "answer"); if (here) { setProblem(""); setWhole({ schedule: parseSchedule(o.schedule), comings: list(o.comings, "comings", parseComing), used: integer(o.used, "used") }) } },
      (e) => { if (!here || e instanceof Over) return; if (e instanceof Refused && e.status === 404) setWhole(undefined); setProblem(e instanceof Refused && e.status === 404 ? "This isn’t there any more." : e instanceof NoAnswer ? "" : (e as Error).message) })
    return () => { here = false }
  }, [id, all])
  const listed = all?.schedules.find((s) => s.id === id), s = listed && listed.version >= (whole?.schedule.version ?? 0) ? listed : whole?.schedule
  if (!s) return <p className="muted" role="status">{problem || (told ? "This hasn’t been loaded on this device yet. It comes when the connection is back." : "Loading")}</p>
  return <div className="coming" ref={page}>
    <ul><One of={s} own={all?.zone.own ?? null} name={bots.find((b) => b.id === s.bot)?.name ?? "Fenir"} many={bots.length > 1} alone onSaid={setSaid} /></ul>
    <p className="small muted copied" role="status">{said}</p>
    <section><h2 className="label">What came of it</h2>
      {!!whole?.used && <p className="muted small">About {number(whole.used)} tokens in the last 30 days.</p>}
      {!whole ? <p className="muted small" role="status">{told ? "It comes when the connection is back." : "Loading"}</p> : whole.comings.length ? <ul className="runs">{whole.comings.map((c) => <Ran key={c.due} of={c} s={s} />)}</ul> : <p className="muted small">Nothing yet.</p>}</section>
    <p className="problem small" role="alert">{problem}</p>
  </div>
}
function Ran({ of: c, s }: { of: Coming; s: Schedule }) {
  const task = c.run?.task ?? null, state = useStore(app, (a) => (task === null ? undefined : chatIn(a, task)?.task?.state)) ?? "running", r = c.run, when = momentIn(c.due, s.zone), failed = (r?.how ?? (task === null ? undefined : state)) === "failed"
  return <li data-glide={c.due}>{task === null ? <span>{when}</span> : <a className="text-button" {...linkTo({ id: "chat", chat: task })}>{when}</a>}
    <span className={failed ? "small broken" : "small muted"}>{c.state === "skipped" ? c.waits ? say("It comes once the one before is over.") : c.busy ? say("{n, plural, one {Left out, because the one before wasn’t over.} other {Left out # times, because the one before wasn’t over.}}", { n: c.more + 1 }) : "Left out" : r?.checking ? <Under of={c} zone={s.zone} /> : r && `${r.tried ? "You tried it. " : ""}${c.more ? `${say("{n, plural, one {The time before it was left out.} other {The # times before it were left out.}}", { n: c.more })} ` : ""}${r.how === "nothing" ? "There was nothing to tell." : r.how === "same" ? "It found the same as the last time." : r.how ? became[r.how]() : task === null ? "It didn’t get to the end." : became[state]()}${r.old ? " It ran as it was set before you changed it." : ""}${r.took !== null && r.took >= 60_000 ? ` ${say("Its check ran for {time}.", { time: lasting(r.took) })}` : ""}${task === null ? (r.how === "nothing" || r.how === "same" || s.job?.check && r.how === "stopped" ? "" : " It was deleted.") : r.used ? ` About ${number(r.used)} tokens.` : ""}`}</span>
    {task !== null && <Status chat={task} />}</li>
}
