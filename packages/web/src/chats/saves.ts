// The copy of a person's chats on this device. It opens the app, whatever the connection is like.
// It belongs to one person, and goes when they sign out.
import type { AppState, Choice, Message, Models } from "@fenir/protocol"

/** A message that the server may not have yet. `make`: the session it starts, which the server may not have either. */
export type Unsent = {
  id: string; chat: string; text: string; created: number
  make?: { bot: string; model?: Choice }
  /** Those that the person picked for it. */
  skills?: { id: string; name: string }[]
  /** "waiting": not on its way. "unsure": it went, and no answer came. "refused": the server said no. */
  how: "waiting" | "sending" | "unsure" | "refused"; why?: string
}
/** An answer that was read, by its `created`, and that the server may not know of yet. */
export type Read = { message: string; created: number }
/** `place`: what the lists and messages are up to date with. The two are only ever saved together. */
export type Head = Omit<AppState, "messages"> & { person: string; place: string | undefined; next: string | null; listed: boolean; older: Record<string, string | null>; models: Models | undefined; reads: Record<string, Read> }
export type Saved = { head: Head; messages: Record<string, Message[]>; unsent: Unsent[] }

const name = "fenir", shelf = "saved"
let opening: Promise<IDBDatabase> | undefined
const open = () => opening ??= new Promise<IDBDatabase>((done, fail) => {
  const r = indexedDB.open(name, 1)
  r.onupgradeneeded = () => r.result.createObjectStore(shelf)
  r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); opening = undefined }; done(r.result) }
  r.onerror = () => { opening = undefined; fail(r.error) }
})
async function shelfFor<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => T): Promise<T> {
  const t = (await open()).transaction(shelf, mode), got = f(t.objectStore(shelf))
  if (mode === "readwrite") t.commit() // now, so that it also holds when the page goes the next moment
  await new Promise<void>((done, fail) => { t.oncomplete = () => done(); t.onabort = t.onerror = () => fail(t.error) })
  return got
}

/** Undefined if there is none, it is someone else's, or it can't be read. */
export async function read(person: string): Promise<Saved | undefined> {
  try {
    const [keys, values] = await shelfFor("readonly", (s) => [s.getAllKeys(), s.getAll()] as const)
    const all = new Map(keys.result.map((k, i) => [k as string, values.result[i]])), head = all.get("head") as Head | undefined
    if (all.get("person") !== person) { if (all.size) await clear(); return undefined }
    const unsent = [...all].flatMap(([k, v]) => (k.startsWith("unsent ") && k === `unsent ${v?.id}` && ["waiting", "sending", "unsure", "refused"].includes(v.how) && typeof v.created === "number" && typeof v.text === "string" && typeof v.chat === "string" ? [v as Unsent] : [])).sort((x, y) => x.created - y.created)
    const messages = Object.fromEntries([...all].flatMap(([k, v]) => (k.startsWith("chat ") ? [[k.slice(5), v as Message[]]] : [])))
    return { head: head ?? empty(person), messages, unsent }
  } catch { return undefined } // it isn't allowed here, or is broken. The server has everything but what wasn't sent
}
export const empty = (person: string): Head => ({ person, place: undefined, bots: {}, chats: {}, reload: [], old: [], gone: [], goneBots: [], next: null, listed: false, older: {}, models: undefined, reads: {} })

/** `changed`: the chats whose messages changed. Without any, they go. */
export const write = (head: Head, changed: [chat: string, messages: Message[] | undefined][]): Promise<unknown> => shelfFor("readwrite", (s) => {
  s.put(head.person, "person")
  s.put(head, "head")
  for (const [chat, m] of changed) if (m) s.put(m, `chat ${chat}`); else s.delete(`chat ${chat}`)
})
/** Only those that changed, each on its own, so that two tabs keep each other's. */
export const writeUnsent = (person: string, before: Unsent[], now: Unsent[]): Promise<unknown> => shelfFor("readwrite", (s) => {
  s.put(person, "person")
  for (const u of now) if (!before.includes(u)) s.put(u, `unsent ${u.id}`)
  for (const u of before) if (!now.some((x) => x.id === u.id)) s.delete(`unsent ${u.id}`)
})
export const clear = (): Promise<unknown> => shelfFor("readwrite", (s) => { s.clear() })
