// The person's files as the server lists them, the newest first. What was there last time shows at once.
import { list, object, parseFile, parseFiles, parseNext, type KeptFile } from "@fenir/protocol"
import { useEffect, useLayoutEffect, useState } from "react"
import { line, onUpdate } from "../chats/connection.ts"
import { fits } from "../chats/menu.tsx"
import { app, askMine, Over } from "../chats/state.ts"
import { getting, me } from "../me.ts"
import { NoAnswer, Refused } from "../server.ts"
import { kept, store, useStore } from "../store.ts"
import { forgetPicture } from "./pictures.ts"
import { deleted } from "./uploads.ts"

/** `next`: what to ask for to get more. Null: these are all. */
type Page = { files: KeptFile[]; next: string | null }
const file = "fenir.files"
function saved(): Page | undefined {
  try {
    const x = object(JSON.parse(kept.get(file)!), "files")
    return x.person === me()?.person ? { files: list(x.files, "files", parseFile), next: x.next === null ? null : String(x.next) } : undefined
  } catch { return undefined }
}
const page = store<Page | undefined>(undefined)
/** Goes up with everything that may have changed them. */
export const changes = store(0)
/** Deleted here. A list that was asked for before may still have them. */
const gone = new Set<string>()
/** The last one that was given to a bot or taken back, so that a search shows it too. */
const shared = store<KeptFile | undefined>(undefined)
/** What to look for, also when one comes from somewhere else. */
export const words = store("")
let whose: string | undefined
getting.on(() => { if (whose !== me()?.person) { whose = undefined; page.set(undefined); words.set("") } })
function show(p: Page): void {
  page.set(p)
  kept.set(file, JSON.stringify({ person: me()?.person, files: p.files.slice(0, 50), next: p.files.length > 50 ? p.files[49]!.id : p.next }))
}
const ask = async (find: string, before?: string): Promise<Page> => {
  const q = new URLSearchParams({ ...(find ? { words: find } : {}), ...(before ? { before } : {}) }), x = await askMine("GET", `/v1/files${q.size ? `?${q}` : ""}`)
  return { files: parseFiles(x), next: parseNext(x) }
}
/** So many again, or a page. */
async function atLeast(find: string, n: number): Promise<Page> {
  let p = await ask(find)
  while (p.next !== null && p.files.length < n) { const more = await ask(find, p.next); p = { files: [...p.files, ...more.files], next: more.next } }
  return p
}
onUpdate((u) => { if (u.kind === "start" || u.kind === "start-over" || u.kind === "far-behind" || u.kind === "gone" || u.kind === "bot-gone" || (u.kind === "changed" && u.what === "files")) changes.set(changes.get() + 1) })

/** `all`: undefined until they came for the first time. `sure`: false while the server still looks for these words. */
export function useFiles(find: string): { all: KeptFile[] | undefined; sure: boolean; more: (() => Promise<void>) | undefined } {
  const all = useStore(page), n = useStore(changes), on = useStore(line, (l) => l.on), [found, setFound] = useState<Page & { find: string }>()
  if (whose !== me()?.person) { whose = me()?.person; const s = saved(); queueMicrotask(() => { if (!page.get() && s) page.set(s) }) }
  useEffect(() => {
    let mine = true, t: ReturnType<typeof setTimeout> | undefined
    const look = async (tries: number): Promise<void> => {
      try {
        const p = await atLeast(find, find ? (found?.find === find ? found.files.length : 0) : page.get()?.files.length ?? 0)
        if (!mine) return
        if (find) setFound({ ...p, find }); else show(p)
      } catch (e) {
        if (mine && !(e instanceof Over) && !(e instanceof Refused && e.status < 500) && line.get().on) t = setTimeout(() => void look(tries + 1), Math.min(30_000, 2000 * 2 ** tries))
        if (!(e instanceof Over || e instanceof NoAnswer || e instanceof Refused)) console.error(e)
      }
    }
    t = setTimeout(() => void look(0), find ? 150 : 0)
    return () => { mine = false; clearTimeout(t) }
  }, [find, n, on])
  const last = useStore(shared)
  useLayoutEffect(() => { if (last) setFound((p) => p && { ...p, files: p.files.map((x) => (x.id === last.id ? last : x)) }) }, [last])
  const now = !find ? all : found?.find === find ? found : undefined
  return {
    all: (now?.files ?? (find ? all?.files.filter((f) => fits(find, f.name)) : undefined))?.filter((f) => !gone.has(f.id)), sure: !!now,
    more: now?.next ? async () => {
      const more = await ask(find, now.next!), add = (p: Page): Page => ({ files: [...p.files, ...more.files.filter((f) => !p.files.some((x) => x.id === f.id))], next: more.next })
      if (find) setFound((f) => (f?.find === find && f.next === now.next ? { ...add(f), find } : f)); else { const p = page.get(); if (p?.next === now.next) show(add(p!)) }
    } : undefined,
  }
}
/** Deletes it, with what was read of it. The chats that have it still show its name. */
export async function remove(id: string): Promise<void> {
  await askMine("DELETE", `/v1/files/${id}`).catch((e) => { if (!(e instanceof Refused && e.status === 404)) throw e })
  gone.add(id)
  forgetPicture(id)
  deleted(id)
  const p = page.get()
  if (p) show({ ...p, files: p.files.filter((f) => f.id !== id) })
  changes.set(changes.get() + 1)
}
/** Gives a file to one more bot, or takes that back. */
export async function share(id: string, bot: string, on: boolean): Promise<void> {
  const f = parseFile(object(await askMine(on ? "PUT" : "DELETE", `/v1/files/${id}/bots/${bot}`), "answer").file), p = page.get()
  if (p) show({ ...p, files: p.files.map((x) => (x.id === id ? f : x)) })
  shared.set(f)
  changes.set(changes.get() + 1)
}
/** The chats of these IDs. One that hasn't come to this device yet is only its ID, and comes once it is opened. */
export const chatsOf = (ids: string[]) => ids.map((id) => { const x = app.get().data.chats; return { id, chat: Object.hasOwn(x, id) ? x[id] : undefined } })
