// Which Fenir is installed on its computer, and for the owner the way to a newer one: when they press Update, or by
// itself within hours that they choose. It never ends what is at work unless they say so.
import { parseNewer, type NewerState, type UpdateHours } from "@fenir/protocol"
import { useEffect, useState } from "react"
import { timeOf, zoneHere } from "../chats/when.ts"
import { Field, Submit } from "../gate/fields.tsx"
import { ask } from "../server.ts"
import { number, say } from "../words.ts"
import { unfolds, useSend } from "./adder.tsx"
import { put, refresh, useList } from "./lists.ts"
import { Allow } from "./models.tsx"
import { Said } from "./settings.tsx"

type Owner = NonNullable<NewerState["owner"]>
async function change(body: Record<string, unknown>): Promise<void> {
  try { const now = parseNewer(await ask("PUT", "/v1/newer", body)); put("newer", () => now) } catch (e) { refresh("newer"); throw e }
}

export function UpdatesPage() {
  const s = useList("newer"), o = s?.owner, moves = !!o && (o.asked || o.busy)
  useEffect(() => {
    // Fenir looks for a newer one and starts an update by itself, too.
    const timer = setInterval(() => refresh("newer"), moves ? 2000 : 30_000)
    return () => clearInterval(timer)
  }, [moves])
  if (!s) return <section className="part"><p className="muted" role="status">{say("Loading which version this is")}</p></section>
  return <>
    <section className="part">
      {s.version === null ? <><p><b>{say("This Fenir runs from its source")}</b></p><p className="muted">{say("It is updated where it was installed from.")}</p></>
        : !o ? <><p><b>{say("This is Fenir {version}", { version: s.version })}</b></p><p className="muted">{say("Whoever looks after this Fenir updates it.")}</p></>
        : o.newest === null ? <><p><b>{say("This is Fenir {version}", { version: s.version })}</b></p><Said>{o.problem ? say("Fenir couldn’t look for a newer version. It tries again within an hour.") : say("There’s no newer version.")}</Said></>
        : <Newer now={s.version} newest={o.newest} owner={o} />}
    </section>
    {o && <ByItself owner={o} />}
    <StaysAwake />
  </>
}

function StaysAwake() {
  const on = useList("awake")?.on ?? null
  return on === null ? null : <section className="part">
    <Allow name={say("Keep this computer awake")} note={say("While it’s plugged in, so that Fenir can answer. The screen still turns off.")} on={on} path="/v1/awake" onLost={() => refresh("awake")} onDone={(now) => { put("awake", () => ({ on: now })); refresh("awake") }} />
  </section>
}

function Newer({ now, newest, owner: o }: { now: string; newest: string; owner: Owner }) {
  const [asks, setAsks] = useState(false), { tasks, answers, commands, browsers } = o.work, works = tasks + answers + commands + browsers > 0
  const does = o.asked || o.busy, waits = o.asked && !o.busy ? o.waits : null, lost = o.problem !== null && !o.busy
  return <>
    <p><b>{waits ? say("Fenir {version} waits", { version: newest }) : does ? say("Getting Fenir {version}", { version: newest }) : say("Fenir {version} is ready", { version: newest })}</b></p>
    <Said>{waits === "work" ? say("It is installed once nothing is at work. Fenir keeps working meanwhile.")
      : waits === "soon" ? say("Something that was planned begins soon. It is installed after that.")
      : does && !lost ? say("Then Fenir stops for a minute or two, and comes back by itself.")
      : o.failed === "back" ? say("It was tried and didn’t start, so {version} is back, with everyone’s chats and files as they were. It isn’t tried again until you say so.", { version: now })
      : o.failed === "failed" ? say("It couldn’t be installed, and nothing was changed. It isn’t tried again until you say so.")
      : lost ? say("It couldn’t be downloaded. Fenir tries again.")
      : say("You have {version}. Before an update, Fenir copies everyone’s chats and files. If the new version doesn’t start, the one before comes back with them.", { version: now })}</Said>
    {works && (asks || does) && <ul className="muted">
      {tasks > 0 && <li>{say("{n, plural, one {# task is running} other {# tasks are running}}", { n: tasks })}</li>}
      {answers > 0 && <li>{say("{n, plural, one {# answer is being written} other {# answers are being written}}", { n: answers })}</li>}
      {commands > 0 && <li>{say("{n, plural, one {# command is running} other {# commands are running}}", { n: commands })}</li>}
      {browsers > 0 && <li>{say("{n, plural, one {# bot is waiting at its browser} other {# bots are waiting at their browsers}}", { n: browsers })}</li>}
    </ul>}
    {works && (asks || waits === "work") && <p className="muted">{say("If you don’t wait, an answer that is being written is cut off where it is. Tasks and commands go on afterwards.")}</p>}
    {does ? !o.busy && <div className="buttons"><Press body={{ update: "not" }}>{say("Don’t install it yet")}</Press><Press quiet body={{ update: "now", version: newest }}>{waits === "work" ? say("Don’t wait, install it now") : say("Install it now")}</Press></div>
      : asks && works ? <div className="buttons"><Press body={{ update: "idle", version: newest }} onDone={() => setAsks(false)}>{say("Install it when that is done")}</Press><Press quiet body={{ update: "now", version: newest }} onDone={() => setAsks(false)}>{say("Don’t wait, install it now")}</Press></div>
      : works ? <div><button type="button" className="button" onClick={() => setAsks(true)}>{say("Update", "a button that installs a newer Fenir")}</button></div>
      : <Press body={{ update: "idle", version: newest }}>{say("Update", "a button that installs a newer Fenir")}</Press>}
  </>
}
function Press({ body, quiet = false, onDone = () => {}, children }: { body: Record<string, unknown>; quiet?: boolean; onDone?: () => void; children: string }) {
  const { busy, problem, send } = useSend(() => change(body), onDone)
  return <div><button type="button" className={quiet ? "text-button" : "button"} style={quiet ? { minHeight: 36 } : {}} aria-disabled={busy} onClick={() => send()}>{children}</button><p className="problem small" role="alert">{problem}</p></div>
}

/** A clock as people read it where they are. */
const clock = (at: string) => timeOf(Date.parse(`2026-01-01T${at}:00`))
/** The hours mean what they say on a clock where they were chosen. Until they first count, that is here. */
const zoneOf = (h: UpdateHours) => (!h.alone && h.zone === "UTC" ? zoneHere() : h.zone)
function ByItself({ owner: { hours, noQuiet } }: { owner: Owner }) {
  const [open, setOpen] = useState(false), [said, setSaid] = useState(""), between = { from: clock(hours.from), to: clock(hours.to), zone: hours.zone.replaceAll("_", " ") }
  return <section className="part">
    <Allow name={say("Update by itself")} note={hours.alone && hours.zone !== zoneHere() ? say("Between {from} and {to} as the clocks are in {zone}, and only while nothing is at work. Otherwise it tries again the next day.", between) : hours.alone ? say("Between {from} and {to}, and only while nothing is at work. Otherwise it tries again the next day.", between) : say("Off. You see here when there’s a newer version, and install it when you like.")} on={hours.alone} path="/v1/newer"
      body={(alone) => ({ hours: { ...hours, alone, zone: zoneOf(hours) } })} onLost={() => refresh("newer")} onDone={() => refresh("newer")} />
    {hours.alone && noQuiet && <p role="status">{say("Something was at work each time lately, so the newer version is still waiting. You can choose other hours, or install it yourself.")}</p>}
    {open ? <Choices now={hours} onDone={() => { setOpen(false); setSaid(say("Saved", "after a change in the settings")) }} onClose={() => setOpen(false)} /> : <div><button type="button" className="text-button" onClick={() => { setOpen(true); setSaid("") }}>{say("Change the hours and how long copies stay")}</button></div>}
    <Said>{said}</Said>
  </section>
}

/** An empty field for days means that it stays. */
function Choices({ now, onDone, onClose }: { now: UpdateHours; onDone: () => void; onClose: () => void }) {
  const [from, setFrom] = useState(now.from), [to, setTo] = useState(now.to), [soon, setSoon] = useState(String(now.soon))
  const [copies, setCopies] = useState(now.copies === null ? "" : String(now.copies)), [aside, setAside] = useState(now.aside === null ? "" : String(now.aside))
  const whole = (x: string, least: number, most: number) => /^\s*\d{1,5}\s*$/.test(x) && Number(x) >= least && Number(x) <= most ? Number(x) : undefined, days = (x: string) => (x.trim() ? whole(x, 1, 36_500) : null)
  const { busy, problem, setProblem, send } = useSend(() => change({ hours: { alone: now.alone, from, to, zone: from === now.from && to === now.to ? zoneOf(now) : zoneHere(), soon: whole(soon, 0, 1440), copies: days(copies), aside: days(aside) } }), onDone)
  const check = (e: React.FormEvent) => {
    const wrong = !from || !to ? say("Choose when it may begin and until when.") : whole(soon, 0, 1440) === undefined ? say("Type how many minutes, from 0 to {most}.", { most: number(1440) }) : days(copies) === undefined || days(aside) === undefined ? say("Type how many days, or leave it empty.") : ""
    if (!wrong) return send(e)
    e.preventDefault()
    setProblem(wrong)
  }
  return <form className="unfolds" ref={unfolds} onSubmit={check}>
    <Field label={say("It may begin from")} type="time" value={from} onChange={setFrom} />
    <Field label={say("And until")} type="time" value={to} onChange={setTo} />
    <Field label={say("Minutes to keep free before something planned")} inputMode="numeric" autoComplete="off" value={soon} onChange={setSoon} />
    <Field label={say("Days to keep the copy from before an update")} inputMode="numeric" autoComplete="off" value={copies} onChange={setCopies} placeholder={say("Until the next update")} />
    <Field label={say("Days to keep what was set aside when Fenir went back")} inputMode="numeric" autoComplete="off" value={aside} onChange={setAside} placeholder={say("For good")} />
    <p className="small muted">{say("What someone deletes is still in these until they are gone.")}</p>
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy ? say("Saving", "while a change in the settings is saved") : undefined} beside={!busy && <button type="button" className="text-button" onClick={onClose}>{say("Cancel", "a button that closes a form")}</button>}>{say("Save", "a button that saves a change")}</Submit>
  </form>
}
