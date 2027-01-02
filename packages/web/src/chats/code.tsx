// What a task changed in a repository, file by file, and "Looks good", which brings it to where it belongs.
import { object, parseHanded, type ChangedFile, type Chat, type Did, type Handed, type Handing, type Task } from "@fenir/protocol"
import { useEffect, useMemo, useRef, useState } from "react"
import { linkToTask, openChanges } from "../frame/panels.ts"
import { Icon } from "../icon.tsx"
import { rise } from "../motion.ts"
import { NoAnswer } from "../server.ts"
import { useList } from "../settings/lists.ts"
import { useStore } from "../store.ts"
import { all as allNames, allOf, rich, say } from "../words.ts"
import { look, looked, patch, type Looked } from "./looked.ts"
import { Lines } from "./rich/changes.tsx"
import { readChanges } from "./rich/diff.ts"
import { Slide } from "./slide.tsx"
import { askMine, Over } from "./state.ts"

type Has = Chat & { task: Task & { code: NonNullable<Task["code"]> } }
export const worksInCode = (c: Chat | undefined): c is Has => !!c?.task?.code

/** What an answer changed, in few words. */
export function Edited({ of: { files }, writing, task }: { of: Extract<Did, { kind: "edited" }>; writing: boolean; /** Where it is, if that is a task. */ task: string | undefined }) {
  const names = files.map((f) => f.split("/").at(-1)!), some = names.slice(0, 3)
  return <p className="remembered small muted"><Icon name="code" size={16} /><span>{writing ? "Changes" : "Changed"} {some.join(", ")}{names.length > some.length ? ` and ${names.length - some.length} more` : ""}</span>{task !== undefined && <button type="button" className="text-button" onClick={() => openChanges(task)}>See the changes</button>}</p>
}

const count = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`
const hows = { added: "New", changed: "", deleted: "Deleted", renamed: "Moved" } as const

/** Beside a task that works in a repository. */
export function CodeChanges({ chat }: { chat: Has }) {
  const { code, state } = chat.task, all = useList("repositories"), repository = all?.find((r) => r.id === code.repository), of = useStore(looked, (l) => l[chat.id]), [open, setOpen] = useState<string[]>()
  useEffect(() => { void look(chat.id) }, [chat.id, state, chat.active])
  const c = of?.changes, lines = c?.files.reduce((n, f) => [n[0]! + (f.added ?? 0), n[1]! + (f.removed ?? 0)], [0, 0]), shown = open ?? (c?.files.length === 1 ? [c.files[0]!.path] : [])
  if (code.repository === null) return <div className="about"><p>{code.name} was removed from Fenir, and with it what this task changed there and nobody brought in.</p></div>
  return <div className="about">
    <section><p>{code.name}, on the branch <code className="branch">{code.branch}</code></p>
      <p className="small muted">It works in a copy. {repository?.folder ? "Your own folder" : "The repository"} stays as it is until you say so here.</p>
      {c?.apart.map((x, i) => <p key={i} className="small">{x.elsewhere ? say("When it began, the code of {branch} at the repository’s address didn’t go together with what your folder has, in {files}. So it began with your folder’s, and was told to bring both together first.", { branch: repository?.base ?? code.name, files: allNames(x.files) })
        : x.title === null ? say("When it began, the newest code of {branch} didn’t go together with what it builds on, in {files}. So it began without that, and was told to bring both together first.", { branch: repository?.base ?? code.name, files: allNames(x.files) })
        : say("When it began, the changes of “{task}” didn’t go together with the rest, in {files}. So it began without them, and was told to bring both together first.", { task: x.title, files: allNames(x.files) })}</p>)}</section>
    <section aria-label="Files">
      {c && <div className="changes-top"><p className="muted" role="status">{c.now === null || !c.files.length ? (state === "running" ? "Nothing is changed yet." : "Nothing is changed.") : <>{count(c.files.length + c.more, "file")} <span className="changed"><span className="added">+{lines![0]}<span className="unseen"> lines</span></span> <span className="removed">−{lines![1]}<span className="unseen"> lines</span></span></span></>}</p>
        <button type="button" className="text-button small" aria-disabled={of?.busy} onClick={() => void look(chat.id)}>{of?.busy ? "Looking" : "Look again"}</button></div>}
      {c?.now && <ul className="changed-files">{c.files.map((f) => <OneFile key={f.path} task={chat.id} now={c.now!} of={f} has={of!.patches[f.path]} open={shown.includes(f.path)} onOpen={(is) => setOpen(is ? [...shown, f.path] : shown.filter((p) => p !== f.path))} />)}</ul>}
      {!!c?.more && <p className="small muted">{count(c.more, "more file")} changed. The download has all of them.</p>}
      {!c && <p className="muted" role="status">{of?.why ? "" : "Looking at what changed"}</p>}
      {of?.why && <><p className="problem small" role="alert">{of.why}</p>{!c && <div><button type="button" className="button" onClick={() => void look(chat.id)}>Try again</button></div>}</>}
    </section>
    {c?.now && c.files.length > 0 && <Good key={chat.id} chat={chat} of={c} base={repository?.base} folder={repository?.folder ?? null} />}
  </div>
}

function OneFile({ task, now, of: f, has, open, onOpen }: { task: string; now: string; of: ChangedFile; has: Looked["patches"][string] | undefined; open: boolean; onOpen: (open: boolean) => void }) {
  const [problem, setProblem] = useState(""), at = f.path.lastIndexOf("/") + 1, says = [hows[f.how], f.was && `was ${f.was}`].filter(Boolean).join(", ")
  const get = () => { setProblem(""); patch(task, now, f).catch((e) => { if (!(e instanceof Over)) setProblem((e as Error).message) }) }
  useEffect(() => { if (open && !has) get() }, [open, !has, now])
  return <li className="drop" data-open={open || undefined}>
    <button type="button" className="pick" aria-expanded={open} title={f.path} onClick={() => onOpen(!open)}><Icon name="down" size={16} /><span className="words"><b>{f.path.slice(at)}</b> <span className="small">{f.path.slice(0, at)}</span></span>
      <span className="changed end-of">{f.added === null ? <span className="small">Not text</span> : <><span className="added">+{f.added}<span className="unseen"> added</span></span> <span className="removed">−{f.removed}<span className="unseen"> removed</span></span></>}</span></button>
    {says && <p className="small muted file-how">{says}</p>}
    <Slide open={open}>{() => <div className="code changed">{has ? <Patch path={f.path} of={has} /> : problem ? <div className="file-how"><p className="problem small" role="alert">{problem}</p><button type="button" className="text-button" onClick={get}>Try again</button></div> : <p className="small muted file-how" role="status">Loading</p>}</div>}</Slide>
  </li>
}
function Patch({ path, of: { patch, cut } }: { path: string; of: Looked["patches"][string] }) {
  const files = useMemo(() => readChanges(patch), [patch])
  return <>{files.map((f, i) => <Lines key={i} name={path} of={f} />)}{cut && <p className="small muted file-how">It goes on. The download has all of it.</p>}</>
}

/** What came of it, in words. */
function came(how: Handing, x: Handed, base: string | undefined): string {
  if (how === "merge") return "It’s merged."
  if (how === "bring") return x.into === base || base === undefined ? `It’s in ${x.into} in your folder now.` : `The branch ${x.into} is in your folder now. ${x.why ?? ""}`
  if (how === "push") return `It’s pushed, on the branch ${x.branch}.`
  return x.url ? "The pull request is open." : `It’s pushed, on the branch ${x.branch}. The pull request couldn’t be opened from here.${x.why ? ` ${x.why.replace(/\.?$/, ".")}` : ""}`
}
function Good({ chat, of: c, base, folder }: { chat: Has; of: NonNullable<Looked["changes"]>; base: string | undefined; folder: string | null }) {
  const [busy, setBusy] = useState<Handing>(), [problem, setProblem] = useState(""), [said, setSaid] = useState<{ words: string; by?: string }>(), end = useRef<HTMLParagraphElement>(null), can = (h: Handing) => c.can.includes(h)
  useEffect(() => { if (said) rise(end.current) }, [said])
  async function act(what: Handing, f: () => Promise<void>): Promise<void> {
    if (busy) return
    setBusy(what)
    setProblem("")
    setSaid(undefined)
    try { await f() } catch (e) {
      if (e instanceof Over) return
      setProblem(e instanceof NoAnswer ? `${e.message} Nobody knows yet whether it worked. Press again when it’s back: nothing is done twice.` : (e as Error).message)
    } finally { setBusy(undefined) }
    void look(chat.id)
  }
  const hand = (how: Handing) => void act(how, async () => {
    const x = parseHanded(object(await askMine("POST", `/v1/tasks/${chat.id}/changes`, { how, now: c.now }), "answer").handed)
    setSaid({ words: came(how, x, base).trim(), ...(how === "pull" && !x.url && x.by ? { by: x.by } : {}) })
  })
  const press = (how: Handing, name: string, now: string, first = false) => <button type="button" className={first ? "button first" : "button"} aria-disabled={!!busy} onClick={() => hand(how)}>{busy === how ? now : name}</button>
  return <section aria-label="What to do with it">
    {c.end ? <p role="status"><b>{c.end === "merged" ? "All of it is merged." : `All of it is in ${base ?? "your folder"}.`}</b></p> : c.can.length > 0 && <>
      {c.also === null ? <p>{say("Fenir can’t tell now whether changes of other tasks come along. You can look again above.")}</p>
        : c.also.length > 0 && <p>{rich("{n, plural, one {The changes of another task come along, since this one builds on them: <tasks></tasks>} other {The changes of # other tasks come along, since this one builds on them: <tasks></tasks>}}", { n: c.also.length, tasks: () => allOf(c.also!.map((o) => <a key={o.chat} className="text-button" {...linkToTask(o.chat)}>{o.title}</a>)) })}</p>}
      {c.loose && <p className="small muted">Some of it isn’t committed yet. It goes along.</p>}
      <div className="buttons">
        {can("bring") && press("bring", `Looks good, bring it into ${base ?? "my folder"}`, "Bringing it in", true)}
        {can("pull") && (c.url ? press("pull", "Push what’s new", "Pushing") : press("pull", can("bring") ? "Open a pull request" : "Looks good, open a pull request", "Opening it", !can("bring")))}
        {can("merge") && c.url && press("merge", "Merge the pull request", "Merging", !can("bring"))}
        {can("push") && !c.url && press("push", "Only push the branch", "Pushing")}
      </div>
      {can("bring") && <p className="small muted">{folder ? <>That’s <code className="branch">{folder}</code> on Fenir’s computer. </> : ""}What you haven’t committed there yourself isn’t touched.</p>}</>}
    <p role="status" ref={end}>{said?.words}</p>
    {(c.url ?? said?.by) && <p><a className="text-button" href={(c.url ?? said?.by)!} target="_blank" rel="noreferrer">{c.url ? "See the pull request" : "Open the pull request yourself"}</a></p>}
    <p className="problem small" role="alert">{problem}</p>
    <div><a className="text-button" href={`/v1/tasks/${chat.id}/patch?now=${c.now}`} download={`${chat.task.code.branch.split("/").at(-1)}.patch`}>Download all changes</a></div>
  </section>
}
