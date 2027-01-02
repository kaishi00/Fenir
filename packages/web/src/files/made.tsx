// Files that a bot made: a card where it says so, and what is in one, shown here without saving it first.
// Nothing in a file runs. A web page stands in a frame of its own that can do nothing and gets nothing.
import { isMedia, object, parseFile, parseMadeText, type Did, type MadeSheet, type MadeText, type Writing } from "@fenir/protocol"
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { line } from "../chats/connection.ts"
import { Markdown } from "../chats/markdown.tsx"
import { askMine, Over } from "../chats/state.ts"
import { dayOf, timeOf } from "../chats/when.ts"
import { Icon } from "../icon.tsx"
import { move, out } from "../motion.ts"
import { Refused } from "../server.ts"
import { useOver } from "../steps.ts"
import { useStore } from "../store.ts"
import { contentOf, One as Added, sizeOf } from "./files.tsx"
import { changes } from "./list.ts"
import { rectOf } from "../look/size.ts"

type Made = Extract<Did, { kind: "made" }>
type Shown = { id: string; name: string; source: Writing }

/** What a bot made, below its answer. */
export function MadeFiles({ of }: { of: Made[] }) {
  return of.length ? <ul className="files made" aria-label={`The ${of.length === 1 ? "file" : "files"} it ${of.every((f) => f.source === null && !f.folder) ? "downloaded" : of.some((f) => f.source === null && !f.folder) ? "made or downloaded" : "made"}`}>{of.map((f) => <One key={f.file} of={f} />)}</ul> : null
}
function One({ of: { file: id, name, size, source, newer, folder, type, wide, high } }: { of: Made }) {
  if (name === null) return <li className="file" data-state="gone"><Icon name="file" /><div><p className="muted">A file that was deleted</p></div></li>
  if (type !== undefined && (isMedia(type) || wide !== undefined)) return <Added of={{ id, name, size, type, state: "ready", ...(wide === undefined ? {} : { wide, high }) }} />
  return <li className="file" data-state="ready"><Icon name="file" /><div><p className="cut" title={name}>{name}</p><p className="small muted">{sizeOf(size)}{source === null && !folder && ", from a page"}{newer && ". There is a newer version"}</p></div>
    <div className="buttons">{source !== null && <Opens of={{ id, name, source }} />}<a className="button" href={contentOf(id)} download={name} aria-label={`Download ${name}`}>Download</a></div></li>
}

export function Opens({ of: f }: { of: Shown }) {
  const [open, setOpen] = useState(false), opener = useRef<HTMLButtonElement>(null)
  return <><button type="button" className="button" ref={opener} aria-haspopup="dialog" aria-label={`Open ${f.name}`} onClick={() => setOpen(true)}>Open</button>
    {open && <Viewer of={f} from={opener.current!} onClose={() => setOpen(false)} />}</>
}

type Version = { id: string; name: string; created: number }
/** What it has got so far, so that going back to a version shows it at once. */
const got = new Map<string, MadeText>(), mostKept = 20
function Viewer({ of: first, from, onClose }: { of: Shown; from: HTMLElement; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null), inside = useRef<HTMLDivElement>(null), leaving = useRef(false), label = useId()
  const [at, setAt] = useState<Version>({ ...first, created: 0 }), [versions, setVersions] = useState<Version[]>([]), [text, setText] = useState(got.get(first.id)), [problem, setProblem] = useState(""), on = useStore(line, (l) => l.on), told = useStore(line, (l) => l.told), changed = useStore(changes)
  /** Between the button that opened it and here. */
  const small = () => { const a = rectOf(from), b = rectOf(inside.current!); return { transform: `translate(${a.x + a.width / 2 - b.x - b.width / 2}px, ${a.y + a.height / 2 - b.y - b.height / 2}px) scale(.2)`, opacity: 0 } }
  useLayoutEffect(() => {
    box.current!.showModal()
    move(box.current, [{ backgroundColor: "transparent" }, {}], 240)
    move(inside.current, [small(), { transform: "none", opacity: 1 }], 300)
  }, [])
  function failed(e: unknown): void {
    if (e instanceof Over) return
    const gone = e instanceof Refused && e.status === 404
    if (gone) { got.delete(at.id); setText(undefined) } // also what was kept of it here
    setProblem(gone ? "This file was deleted." : (e as Error).message)
  }
  useEffect(() => {
    let mine = true
    setProblem("")
    setText(got.get(at.id))
    if (!got.has(at.id)) askMine("GET", `/v1/files/${at.id}/text`).then((x) => { const t = parseMadeText(x); got.set(at.id, t); if (got.size > mostKept) got.delete(got.keys().next().value!); if (mine) setText(t) }).catch((e) => { if (mine) failed(e) })
    return () => { mine = false }
  }, [at.id, on])
  // Its versions, again whenever a file changed, since another can come while this is open.
  useEffect(() => {
    let mine = true
    askMine("GET", `/v1/files/${at.id}`).then((x) => { if (mine) setVersions(parseFile(object(x, "answer").file).made?.versions ?? []) }).catch((e) => { if (mine && (!text || (e instanceof Refused && e.status === 404))) failed(e) })
    return () => { mine = false }
  }, [at.id, on, changed])
  async function close() {
    if (leaving.current) return
    leaving.current = true
    move(box.current, [{}, { backgroundColor: "transparent" }], 200, { fill: "forwards" })
    await move(inside.current, [{ transform: "none", opacity: 1 }, small()], 200, { easing: out, fill: "forwards" })?.finished.catch(() => {})
    box.current?.close()
    from.focus({ preventScroll: true })
  }
  useOver(true, () => void close(), () => from.click())
  return <dialog className="viewer" ref={box} aria-labelledby={label} onClose={onClose} onCancel={(e) => { e.preventDefault(); void close() }}>
    <div className="viewer-top"><p className="cut" id={label}>{at.name}</p>
      {versions.length > 1 && <select className="input version" aria-label="Version" value={at.id} onChange={(e) => setAt(versions.find((v) => v.id === e.target.value)!)}>{versions.map((v, i) => <option key={v.id} value={v.id}>{`Version ${i + 1}, ${dayOf(v.created)} ${timeOf(v.created)}`}</option>).reverse()}</select>}
      <a className="button" href={contentOf(at.id)} download={at.name}>Download</a><button type="button" className="tool" aria-label="Close" title="Close" onClick={() => void close()}><Icon name="close" /></button></div>
    <div className="paper" ref={inside} data-kind={text?.source} tabIndex={0} role="region" aria-label={`What is in ${at.name}`}>
      {text ? <What key={at.id} of={text} id={at.id} name={at.name} /> : <p className={problem ? "problem" : "muted"} role={problem ? "alert" : "status"}>{problem || (told ? "It comes when the connection is back." : "Loading")}</p>}</div>
  </dialog>
}

function What({ of: { source, text, sheets }, id, name }: { of: MadeText; id: string; name: string }) {
  if (source === "markdown") return <Markdown text={text} />
  if (source === "page") return <><p className="small muted">Nothing in it runs here, and it gets nothing from the web.</p><iframe src={`/v1/files/${id}/page`} title={name} sandbox="" referrerPolicy="no-referrer" /></>
  if (sheets) return <>{sheets.map((s, i) => <Table key={i} of={s} />)}</>
  return <pre>{text}</pre>
}
function Table({ of: { name, head, more, rows } }: { of: MadeSheet }) {
  // A short row ends in one wide cell, since a sheet can have thousands of columns.
  const wide = rows.reduce((n, r) => Math.max(n, r.length), 0), cells = (r: MadeSheet["rows"][number], Tag: "td" | "th") => [...r, ...(r.length < wide ? [undefined] : [])].map((c, i) => <Tag key={i} {...(c ? {} : { colSpan: wide - r.length })} {...(Tag === "th" ? { scope: "col" } : {})} className={(Tag === "th" ? rows[1] : r)?.[i]?.right ? "right" : undefined}>{c?.text}</Tag>)
  return <section>{name !== null && <h2>{name}</h2>}
    <div className="written"><div className="wide" tabIndex={0} role="region" aria-label={name ?? "Table"}><table>{head && <thead><tr>{cells(rows[0]!, "th")}</tr></thead>}<tbody>{rows.slice(head ? 1 : 0).map((r, i) => <tr key={i}>{cells(r, "td")}</tr>)}</tbody></table></div></div>
    {more > 0 && <p className="small muted">{more.toLocaleString("en-US")} more {more === 1 ? "row is" : "rows are"} in the file.</p>}</section>
}
