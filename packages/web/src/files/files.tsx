// Files as one sees them: in the message box while they go, and in the message that has them.
import { isMedia, type AddedFile } from "@fenir/protocol"
import { useLayoutEffect, useRef, useState } from "react"
import { line } from "../chats/connection.ts"
import type { Attached, Upload } from "../chats/saves.ts"
import { app } from "../chats/state.ts"
import { Icon } from "../icon.tsx"
import { move, out, useGlide } from "../motion.ts"
import { useOver } from "../steps.ts"
import { useStore } from "../store.ts"
import { say } from "../words.ts"
import { writingOut } from "./heard.tsx"
import { useNear, usePicture, type Seen } from "./pictures.ts"
import { Plays } from "./plays.tsx"
import { takeOut, wayOf } from "./uploads.ts"
import { rectOf } from "../look/size.ts"

/** 340 KB, 2.4 MB. */
export function sizeOf(bytes: number): string {
  const [n, unit] = bytes < 1000 ? [bytes, "bytes"] : bytes < 999_500 ? [Math.round(bytes / 1000), "KB"] : bytes < 999.5e6 ? [bytes / 1e6, "MB"] : [bytes / 1e9, "GB"]
  return `${n.toLocaleString("en-US", { maximumFractionDigits: n < 10 ? 1 : 0 })} ${bytes === 1 ? "byte" : unit}`
}
/** Where it can be had. Always to save it: the server never lets one open here. */
export const contentOf = (id: string): string => `/v1/files/${id}/content`

const goes = (u: Upload, told: boolean) => (told ? "Waits for the connection" : u.why ? say("{why} It goes on once there is some.", { why: u.why }) : `Sending, ${Math.floor(wayOf(u) * 100)}%`)
const Way = ({ of: u }: { of: Upload }) => <span className="ribbon" aria-hidden="true"><i style={{ width: `${wayOf(u) * 100}%` }} /></span>

/** Of one that is all there. */
const about = ({ heard: h, write, size, state }: Upload) => (h?.state === "waits" || (write && !h && state !== "read") ? writingOut(h?.through) : write && h ? h.state === "none" ? say("Nobody was heard in it. You can still send it") : `${h.problem ?? ""} ${say("You can still send it")}` : sizeOf(size))
/** Those in the message box. Each says how far it is, and can be taken out. */
export function InBox({ where, onEmpty }: { where: string; onEmpty: () => void }) {
  const uploads = useStore(app, (a) => a.uploads), all = uploads.filter((u) => u.where === where), told = useStore(line, (l) => l.told), list = useRef<HTMLUListElement>(null)
  useGlide(list)
  function out(u: Upload) {
    const i = all.indexOf(u), next = all[i + 1] ?? all[i - 1]
    takeOut(u.id)
    if (next) list.current?.querySelector<HTMLElement>(`[data-glide="${next.id}"] button`)?.focus(); else onEmpty()
  }
  return all.length ? <ul className="files in-box" ref={list} aria-label="Files that go with it">{all.map((u) => <li key={u.id} className="file" data-glide={u.id}>
    <Small of={u} /><div><p className="cut">{u.name}</p>
      <p className={u.state === "refused" ? "small broken" : "small muted"} role={u.state === "refused" ? "alert" : undefined}>{u.state === "refused" ? u.why : u.state === "going" ? goes(u, told) : about(u)}</p>
      {u.state === "read" && u.problem && <p className="small muted" role="status">{say("{problem} You can send it all the same.", { problem: u.problem })}</p>}
      {u.state === "going" && <Way of={u} />}</div>
    <button type="button" className="tool" aria-label={`Take out ${u.name}`} title="Take it out" onClick={() => out(u)}><Icon name="close" size={16} /></button>
  </li>)}</ul> : null
}

function Small({ of: u }: { of: Upload }) {
  const p = usePicture((u.copy ? u.copy.size > 0 : u.picture && u.elsewhere) ? u.id : null, true) // a copy of no bytes: there is none
  return p ? <img className="small-picture" src={p.url} alt="" /> : <Icon name="file" />
}

const states = { arriving: "On its way", stalled: "Still on the device that it was added on", reading: "Fenir is reading it" }
/** Also what it has to wait for. */
const during = (state: keyof typeof states, f: object): string => ("problem" in f && f.problem ? String(f.problem) : states[state])
/** Those of a message that waits, in few words. */
export function Beside({ files }: { files: (AddedFile | Attached)[] }) {
  const uploads = useStore(app, (a) => a.uploads), told = useStore(line, (l) => l.told)
  return <ul className="beside small" aria-label={files.length === 1 ? "Its file" : "Its files"}>{files.map((f, i) => {
    const up = f.id === null ? undefined : uploads.find((u) => u.id === f.id), state = "state" in f ? f.state : undefined
    const words = state === "gone" ? "It was deleted, so the message goes without it" : state === "failed" ? `${("problem" in f && f.problem) || "It didn’t arrive."} The message goes without it` : up?.state === "going" && state !== "ready" && state !== "reading" ? goes(up, told) : state === undefined || state === "ready" ? "" : during(state, f)
    return <li key={f.id ?? i} data-state={state}><Icon name="file" size={14} /><span className="cut">{f.name}</span>{words && <span className={state === "failed" ? "broken" : state === "gone" ? "problem" : "muted"}>{words}</span>}</li>
  })}</ul>
}
const number = (n: number) => n.toLocaleString("en-US")
/** Those of a message. `files`: as the server has them, or as they are here while the message is on its way. */
export function WithIt({ files }: { files: (AddedFile | Attached)[] }) {
  return <ul className="files with-it" aria-label={files.length === 1 ? "Its file" : "Its files"}>{files.map((f, i) => <One key={f.id ?? i} of={f} />)}</ul>
}
export function One({ of: f }: { of: AddedFile | Attached }) {
  const up = useStore(app, (a) => (f.id === null ? undefined : a.uploads.find((u) => u.id === f.id))), told = useStore(line, (l) => l.told)
  const state = "state" in f ? f.state : undefined, here = state === "ready" || state === "reading", going = up?.state === "going" && !here && state !== "failed" && state !== "gone"
  const wide = "wide" in f ? f.wide : undefined, [near, box] = useNear(), seen = usePicture(f.id, wide !== undefined && near), size = seen ?? (wide === undefined ? undefined : { wide, high: (f as { high: number }).high })
  if (size && state !== "failed" && state !== "gone") return <li className="picture" ref={box} data-state={state}><Picture of={f as Attached} size={size} seen={seen} here={here} />
    {(going || (state !== undefined && state !== "ready")) && <p className="small muted">{going ? goes(up, told) : states[state as keyof typeof states] ?? ""}</p>}{going && <Way of={up} />}</li>
  if (state === "ready" && "type" in f && isMedia(f.type)) return <Plays of={f} />
  const part = "part" in f && f.part, words = going ? goes(up, told) : state === "gone" ? "Deleted" : state === "failed" ? ("problem" in f && f.problem) || "It didn’t arrive." : state === undefined || state === "ready" ? sizeOf("size" in f ? f.size : 0) : during(state, f)
  return <li className="file" data-state={state}><Icon name="file" /><div>
    <p className="cut">{here && f.id !== null ? <a href={contentOf(f.id)} download={f.name} title={`Download ${f.name}`}>{f.name}</a> : f.name}</p>
    <p className={state === "failed" ? "small broken" : "small muted"}>{words}</p>
    {state === "ready" && "problem" in f && f.problem && <p className="small muted">{f.problem}</p>}
    {part && part.tokens < part.of && <p className="small muted">The model got only its beginning, about {number(part.tokens)} of {number(part.of)} tokens. It can’t read on by itself.</p>}
    {going && <Way of={up} />}</div></li>
}

/** As large as it fits, and larger once one presses it. `here`: the server has it, so it can be saved. */
function Picture({ of: f, size, seen, here }: { of: Attached; size: { wide: number; high: number }; seen: Seen | null | undefined; here: boolean }) {
  const [open, setOpen] = useState(false), opener = useRef<HTMLButtonElement>(null), wide = Math.max(48, Math.min(size.wide, 300, 340 * (size.wide / size.high)))
  return <><button type="button" className="shows" ref={opener} aria-label={`Open ${f.name}`} title={f.name} style={{ width: wide, maxHeight: 340, aspectRatio: `${size.wide} / ${size.high}` }} onClick={() => { if (seen) setOpen(true) }}>
    {seen ? <img src={seen.url} alt="" /> : <span className="small muted">{seen === null ? "This picture couldn’t be loaded. It comes when the connection is back." : "Loading"}</span>}</button>
    {open && seen && <Large name={f.name} seen={seen} from={opener.current!} save={here ? contentOf(f.id) : undefined} onClose={() => setOpen(false)} />}</>
}
export function Large({ name, seen, from, save, onClose }: { name: string; seen: Seen; from: HTMLElement; save: string | undefined; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null), picture = useRef<HTMLImageElement>(null), leaving = useRef(false)
  /** Between its place in the message and here. */
  const small = () => { const a = rectOf(from), b = rectOf(picture.current!); return { transform: `translate(${a.x + a.width / 2 - b.x - b.width / 2}px, ${a.y + a.height / 2 - b.y - b.height / 2}px) scale(${a.width / (b.width || 1)})` } }
  useLayoutEffect(() => {
    box.current!.showModal()
    move(box.current, [{ backgroundColor: "transparent" }, {}], 260)
    move(picture.current, [small(), { transform: "none" }], 300)
  }, [])
  async function close() {
    if (leaving.current) return
    leaving.current = true
    move(box.current, [{}, { backgroundColor: "transparent" }], 200, { fill: "forwards" })
    await move(picture.current, [{ transform: "none" }, small()], 200, { easing: out, fill: "forwards" })?.finished.catch(() => {})
    box.current?.close()
    from.focus({ preventScroll: true })
  }
  useOver(true, () => void close(), () => from.click())
  return <dialog className="viewer" ref={box} aria-label={name} onClose={onClose} onCancel={(e) => { e.preventDefault(); void close() }} onClick={(e) => { if (e.target !== picture.current && !(e.target as Element).closest("a, button")) void close() }}>
    <div className="viewer-top"><p className="cut">{name}</p>{save && <a className="button" href={save} download={name}>Download</a>}<button type="button" className="tool" aria-label="Close" title="Close" onClick={() => void close()}><Icon name="close" /></button></div>
    <div className="viewer-in"><img ref={picture} src={seen.url} alt={name} width={seen.wide} height={seen.high} /></div>
  </dialog>
}

/** Whether files are being dragged over the page, and what is done with those that are let go there. */
export function useDrop(take: (files: File[], folders: boolean) => void, mine: (e: DragEvent) => boolean = () => true) {
  const [over, setOver] = useState(false), latest = useRef(take)
  latest.current = take
  const on = useRef((): (() => void) => {
    let end: ReturnType<typeof setTimeout> | undefined
    const has = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files") && mine(e)
    // It says that it is over the page many times a second, and not always that it left.
    const drag = (e: DragEvent) => { if (!has(e)) return; e.preventDefault(); e.dataTransfer!.dropEffect = "copy"; setOver(true); clearTimeout(end); end = setTimeout(() => setOver(false), 400) }
    const drop = (e: DragEvent) => {
      if (!has(e)) return
      e.preventDefault()
      clearTimeout(end)
      setOver(false)
      const items = [...e.dataTransfer!.items].filter((i) => i.kind === "file"), files = items.filter((i) => !i.webkitGetAsEntry?.()?.isDirectory).flatMap((i) => i.getAsFile() ?? [])
      latest.current(files, files.length < items.length)
    }
    addEventListener("dragover", drag)
    addEventListener("drop", drop)
    return () => { clearTimeout(end); removeEventListener("dragover", drag); removeEventListener("drop", drop) }
  })
  return { over, listen: on.current }
}
