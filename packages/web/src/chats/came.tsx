// A task in the chat that it belongs to: one line that says how it is and opens it. What it said stays in the task, and its
// bot says here what came of it. The line has words only where the person has to know more at once, such as what it asks them.
import type { Bot, Did, Task } from "@fenir/protocol"
import { useId, useState } from "react"
import { MadeFiles } from "../files/made.tsx"
import { linkToTask, openTask } from "../frame/panels.ts"
import { Icon } from "../icon.tsx"
import { taskSays } from "../status.tsx"
import { say } from "../words.ts"
import { Approval } from "./approval.tsx"
import { Markdown } from "./markdown.tsx"
import { Pop, through } from "./menu.tsx"
import type { OfTask } from "./place.ts"
import { send } from "./send.ts"
import { Slide } from "./slide.tsx"
import { plain } from "./split.ts"
import { timeOf } from "./when.ts"

type Line = { task: string | null; title: string } & Pick<Task, "state" | "why" | "can">
/** More than so many are one line that opens to all of them. */
const most = 3

/** Its name, and how it is beside that. `at`: when it came, where that matters. */
export function Name({ task, title, state, why, can, at, saves, answered }: Line & { /** What it asked there is answered, and how it is since then nobody said. */ answered?: boolean | undefined; at?: number; /** Whether it can become a workflow once it is done. */ saves?: boolean }) {
  const s = taskSays({ state, why, ...(can ? { can } : {}) })
  return <p className="of-task">{task !== null ? <a className="text-button" {...linkToTask(task)}>{title}</a> : <b>{title}</b>}{!answered && <><span aria-hidden="true">·</span><span className="status" data-s={s.doing}>{s.words}</span></>}{at !== undefined && <><span aria-hidden="true">·</span><time className="small muted" dateTime={new Date(at).toISOString()}>{timeOf(at)}</time></>}
    {saves && task !== null && state === "done" && <span className="more-of on-hover"><Pop button={<Icon name="more" size={18} />} label={say("More for “{title}”", { title })} side="right" kind="menu" look="little" inside={(shut) => <div role="menu" aria-label={say("More for “{title}”", { title })} onKeyDown={(e) => through(e, ".pick", "", () => {})}>
      <button type="button" className="pick" role="menuitem" onClick={(e) => { const from = e.currentTarget.closest(".came-of")?.querySelector("a") ?? e.currentTarget; shut(); send(task, "/learn", ""); openTask(task, from) }}><Icon name="skill" />{say("Save as workflow")}</button>
    </div>} /></span>}</p>
}
export const Unsaid = () => <p className="small muted">{say("It ended without saying whether all of it is done.")}</p>

/** `files`: whether those that it made stand under it. */
function One({ of, came: m, files }: { of: Line; came: OfTask | undefined; files: boolean }) {
  const asked = m?.did?.filter((d) => d.kind === "approval")
  return <div className="came-of" data-row={m?.id}>
    <Name {...of} saves answered={asked?.length ? asked.every((d) => d.answer !== "open") : undefined} />
    {m?.text && of.state !== "done" && !of.can && <p className="small muted its-reason">{plain(m.text)}</p>}
    {files && m?.card.files && <MadeFiles of={m.card.files} />}
  </div>
}

/** One that no answer here started, or that the person has to know of now. What a scheduled task tells here is for them to read, and nobody else says it. */
export const CameOf = ({ of: m, bot }: { of: OfTask; bot: Bot | undefined }) => m.card.result ? <article className="reply came-of"><Name {...m.card} at={m.created} saves />
  {m.card.why === "unsaid" && <Unsaid />}
  {m.text && <Markdown text={m.text} live="" />}
  {m.card.files && <MadeFiles of={m.card.files} />}
</article> : <article className="reply"><One of={{ task: m.card.look ? null : m.card.task /* a look isn’t among the chats */, title: m.card.title, state: m.card.state, why: m.card.why, ...(m.card.can ? { can: true as const } : {}) }} came={m} files />
  {m.did?.map((d) => d.kind === "approval" && <Approval key={d.id} of={d} bot={bot} chat={m.card.task ?? m.chat} here="task" elsewhere />)}
</article>

/** How many of them are how, such as "8 completed, 3 running". */
function counts(all: Line[]): string {
  const blocked = all.filter((t) => t.why === "before").length, n = (state: Task["state"], asks = false) => all.filter((t) => t.why !== "before" && t.state === state && (taskSays(t).doing === "attention") === asks).length
  return ([[n("waiting", true), (n) => say("{n, plural, one {# needs you} other {# need you}}", { n })], [n("done"), (n) => say("{n} completed", { n })], [n("partly"), (n) => say("{n} partly completed", { n })], [n("failed"), (n) => say("{n} failed", { n })], [blocked, (n) => say("{n} blocked", { n })], [n("stopped"), (n) => say("{n} stopped", { n })], [n("running"), (n) => say("{n} running", { n })], [n("waiting") + n("queued"), (n) => say("{n} waiting", { n })]] satisfies [number, (n: number) => string][])
    .flatMap(([n, words]) => (n ? [words(n)] : [])).join(", ")
}

/** The tasks that an answer started, as they are now. `came`: what came of them. */
export function Started({ did, came }: { did: Did[] | undefined; came: OfTask[] | undefined }) {
  const [open, setOpen] = useState(false), list = useId()
  const all = did?.filter((d) => d.kind === "task").map((d) => {
    const m = came?.findLast((m) => m.card.task === d.task)
    return { m: m?.card.state === d.state ? m : undefined /* it can have gone on since it said that */, of: { task: d.task, title: d.title, state: d.state, why: d.why, ...(d.can ? { can: true as const } : {}) } satisfies Line }
  }) ?? []
  const some = (which: typeof all, files: boolean) => which.map(({ m, of }) => <One key={of.task} of={of} came={m} files={files} />)
  if (all.length <= most) return all.length === 0 ? null : <div className="its-tasks">{some(all, true)}</div>
  return <div className="its-tasks">
    <button type="button" className="its-all of-task" aria-expanded={open} aria-controls={list} onClick={() => setOpen(!open)}><b>{say("{n, plural, one {# task} other {# tasks}}", { n: all.length })}</b><span aria-hidden="true">·</span><span className="status">{counts(all.map(({ of }) => of))}</span><Icon name="down" size={15} /></button>
    {!open && some(all.filter(({ of }) => taskSays(of).doing === "attention"), false)}
    <Slide open={open} id={list}>{() => <div className="its-tasks">{some(all, false)}</div>}</Slide>
    <MadeFiles of={all.flatMap(({ m }) => m?.card.files ?? [])} />
  </div>
}
