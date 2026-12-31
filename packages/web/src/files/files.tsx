// Files as one sees them: in the message box while they go, and in the message that has them.
import type { AddedFile } from "@fenir/protocol"
import { useRef, useState } from "react"
import { line } from "../chats/connection.ts"
import type { Attached, Upload } from "../chats/saves.ts"
import { app } from "../chats/state.ts"
import { Icon } from "../icon.tsx"
import { useGlide } from "../motion.ts"
import { useStore } from "../store.ts"
import { takeOut } from "./uploads.ts"

/** 340 KB, 2.4 MB. */
export function sizeOf(bytes: number): string {
  const [n, unit] = bytes < 1000 ? [bytes, "bytes"] : bytes < 999_500 ? [Math.round(bytes / 1000), "KB"] : bytes < 999.5e6 ? [bytes / 1e6, "MB"] : [bytes / 1e9, "GB"]
  return `${n.toLocaleString("en-US", { maximumFractionDigits: n < 10 ? 1 : 0 })} ${bytes === 1 ? "byte" : unit}`
}
/** Where it can be had. Always to save it: the server never lets one open here. */
export const contentOf = (id: string): string => `/v1/files/${id}/content`

const goes = (u: Upload, told: boolean) => (told ? "Waits for the connection" : `Sending, ${Math.floor((u.has / u.size) * 100)}%`)
const Way = ({ of: u }: { of: Upload }) => <span className="ribbon" aria-hidden="true"><i style={{ width: `${(u.has / u.size) * 100}%` }} /></span>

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
    <Icon name="file" /><div><p className="cut">{u.name}</p>
      <p className={u.state === "refused" ? "small problem" : "small muted"} role={u.state === "refused" ? "alert" : undefined}>{u.state === "refused" ? u.why : u.state === "going" ? goes(u, told) : sizeOf(u.size)}</p>
      {u.state === "going" && <Way of={u} />}</div>
    <button type="button" className="tool" aria-label={`Take out ${u.name}`} title="Take it out" onClick={() => out(u)}><Icon name="close" size={16} /></button>
  </li>)}</ul> : null
}

const states = { arriving: "On its way", stalled: "Still on the device that it was added on", reading: "Fenir is reading it" }
const number = (n: number) => n.toLocaleString("en-US")
/** Those of a message. `files`: as the server has them, or as they are here while the message is on its way. */
export function WithIt({ files }: { files: (AddedFile | Attached)[] }) {
  return <ul className="files with-it" aria-label={files.length === 1 ? "Its file" : "Its files"}>{files.map((f, i) => <One key={f.id ?? i} of={f} />)}</ul>
}
function One({ of: f }: { of: AddedFile | Attached }) {
  const up = useStore(app, (a) => (f.id === null ? undefined : a.uploads.find((u) => u.id === f.id))), told = useStore(line, (l) => l.told)
  const state = "state" in f ? f.state : undefined, here = state === "ready" || state === "reading", going = up?.state === "going" && !here && state !== "failed" && state !== "gone"
  const part = "part" in f && f.part, words = going ? goes(up, told) : state === "gone" ? "Deleted" : state === "failed" ? ("problem" in f && f.problem) || "It didn’t arrive." : state === undefined || state === "ready" ? sizeOf("size" in f ? f.size : 0) : states[state]
  return <li className="file" data-state={state}><Icon name="file" /><div>
    <p className="cut">{here && f.id !== null ? <a href={contentOf(f.id)} download={f.name} title={`Download ${f.name}`}>{f.name}</a> : f.name}</p>
    <p className={state === "failed" ? "small problem" : "small muted"}>{words}</p>
    {part && part.tokens < part.of && <p className="small muted">The model got only its beginning, about {number(part.tokens)} of {number(part.of)} tokens. It can’t read on by itself.</p>}
    {going && <Way of={up} />}</div></li>
}

/** Whether files are being dragged over the page, and what is done with those that are let go there. */
export function useDrop(take: (files: File[], folders: boolean) => void) {
  const [over, setOver] = useState(false), latest = useRef(take)
  latest.current = take
  const on = useRef((): (() => void) => {
    let end: ReturnType<typeof setTimeout> | undefined
    const has = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files")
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
