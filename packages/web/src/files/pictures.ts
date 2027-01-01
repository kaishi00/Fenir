// Pictures. The app makes a small copy of each, which is what models get and what every device shows. What was
// shown once stays on this device beside the chats, so it is there at once the next time, also without a connection.
import { largestCopy, longestSide } from "@fenir/protocol"
import { useEffect, useState } from "react"
import { line } from "../chats/connection.ts"
import * as saves from "../chats/saves.ts"
import { app } from "../chats/state.ts"
import { store, useStore } from "../store.ts"

/** A picture that is on this device, and how large it is. */
export type Seen = { url: string; wide: number; high: number }
type Made = { blob: Blob; wide: number; high: number }
/** By the ID of the file, or where else in `/v1/` it is. Null: it isn't here, and couldn't be had. */
const here = store<Record<string, Seen | null>>({})
let whose = ""
app.on(() => {
  const { person } = app.get()
  if (person === whose) return
  whose = person
  for (const s of Object.values(here.get())) if (s) URL.revokeObjectURL(s.url)
  here.set({})
})
function put(id: string, { blob, wide, high }: Made): void {
  if (!here.get()[id]) here.set({ ...here.get(), [id]: { url: URL.createObjectURL(blob), wide, high } })
}
/** It is deleted. */
export function forgetPicture(id: string): void {
  const { [id]: was, ...rest } = here.get()
  if (was) URL.revokeObjectURL(was.url)
  here.set(rest)
  void saves.dropPicture(id).catch(() => {})
}

const word = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to))
/** Told by its first bytes, as the server does. A name says nothing. */
export async function isPicture(file: Blob): Promise<boolean> {
  const b = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  return word(b, 0, 3) === "\xff\xd8\xff" || word(b, 0, 8) === "\x89PNG\r\n\x1a\n" || /^GIF8[79]a/.test(word(b, 0, 6)) || (word(b, 0, 4) === "RIFF" && word(b, 8, 12) === "WEBP") || (word(b, 4, 8) === "ftyp" && /^(?:hei[cxms]|hev[cxms]|mif1|msf1)$/.test(word(b, 8, 12)))
}
/** The browser can't open it. */
export class Unreadable extends Error {}
let turn: Promise<unknown> = Promise.resolve()
/** The small copy of a picture, or undefined for any other file. One after the other, since an open photo takes a lot of memory. */
export function copyOf(file: Blob): Promise<Made | undefined> {
  const mine = turn.then(async () => {
    if (!await isPicture(file)) return undefined
    const url = URL.createObjectURL(file), from = new Image()
    try {
      from.src = url
      await from.decode().catch(() => { throw new Unreadable() })
      const by = Math.min(1, longestSide / Math.max(from.naturalWidth, from.naturalHeight)), to = document.createElement("canvas")
      to.width = Math.max(1, Math.round(from.naturalWidth * by))
      to.height = Math.max(1, Math.round(from.naturalHeight * by))
      const draw = to.getContext("2d")
      if (!draw || !from.naturalWidth) throw new Unreadable()
      draw.imageSmoothingQuality = "high"
      draw.fillStyle = "#fff" // a JPEG has nothing to see through
      draw.fillRect(0, 0, to.width, to.height)
      draw.drawImage(from, 0, 0, to.width, to.height)
      for (const quality of [.85, .7, .5]) {
        const blob = await new Promise<Blob | null>((done) => to.toBlob(done, "image/jpeg", quality))
        if (blob?.type === "image/jpeg" && blob.size <= largestCopy) return { blob, wide: to.width, high: to.height }
      }
      throw new Unreadable()
    } finally { URL.revokeObjectURL(url) }
  })
  turn = mine.catch(() => {})
  return mine
}
/** Shows the copy that was just made here, and keeps it. */
export function keepPicture(id: string, made: Made): void {
  put(id, made)
  void saves.writePicture(app.get().person, id, made).catch(() => {})
}

/** Two at once, so that a chat full of them leaves room for what someone waits for. The last one that came into view goes first. */
const wanted: string[] = [], asked = new Set<string>()
let going = 0
function want(id: string): void {
  if (here.get()[id] || asked.has(id)) return
  asked.add(id)
  wanted.push(id)
  void next()
}
async function next(): Promise<void> {
  if (going >= 2) return
  const id = wanted.pop(), { person } = app.get()
  if (id === undefined) return
  going++
  let again = true
  try {
    let made: Made | undefined = await saves.pictureOf(id).catch(() => undefined)
    if (!made) {
      const r = await fetch(id.includes("/") ? `/v1/${id}` : `/v1/files/${id}/picture`, { priority: "low", signal: AbortSignal.timeout(120_000) } as RequestInit)
      if (!r.ok) { again = r.status >= 500; throw new Error() }
      const blob = await r.blob(), size = await createImageBitmap(blob)
      made = { blob, wide: size.width, high: size.height }
      size.close()
      if (app.get().person === person) void saves.writePicture(person, id, { ...made }).catch(() => {})
    }
    if (app.get().person === person) put(id, made)
  } catch {
    if (app.get().person === person) here.set({ ...here.get(), [id]: null })
    if (again) setTimeout(() => { if (line.get().on && here.get()[id] === null) { const { [id]: _, ...rest } = here.get(); here.set(rest) } }, 20_000)
  } finally { asked.delete(id); going--; void next() }
}
// What couldn't be had is tried again when the connection is back, and after a while if it was there all along.
let on = line.get().on
line.on(() => { const was = on; on = line.get().on; if (on && !was && Object.values(here.get()).includes(null)) here.set(Object.fromEntries(Object.entries(here.get()).filter(([, s]) => s))) })

/** Tries again to get one that couldn't be had. */
export function again(id: string): void {
  const { [id]: was, ...rest } = here.get()
  if (was === null) here.set(rest)
}
/** Undefined until it is there. `near`: whether it is worth having now. */
export function usePicture(id: string | null, near: boolean): Seen | null | undefined {
  const s = useStore(here, (h) => (id === null ? undefined : h[id]))
  useEffect(() => { if (near && id !== null && s === undefined) want(id) }, [id, near, s])
  return s
}
/** Whether it is on the screen, or soon will be. Once it was, it stays so. */
export function useNear(): [boolean, (e: Element | null) => void] {
  const [near, setNear] = useState(false), [box, setBox] = useState<Element | null>(null)
  useEffect(() => {
    if (!box || near) return
    const o = new IntersectionObserver((all) => { if (all.some((x) => x.isIntersecting)) setNear(true) }, { rootMargin: "600px" })
    o.observe(box)
    return () => o.disconnect()
  }, [box, near])
  return [near, setBox]
}
