// The copy of a person's chats on this device. It opens the app, whatever the connection is like.
// It belongs to one person, and goes when they sign out.
import type { AppState, Choice, HeardState, Message, Models } from "@fenir/protocol"
import type { Way } from "./ways.ts"

/** A message that the server may not have yet. `make`: the session it starts, which the server may not have either. */
export type Unsent = {
  id: string; chat: string; text: string; created: number
  /** What goes with it. The server may not have all of it yet either. */
  files?: Attached[]
  make?: { bot: string; model?: Choice }
  /** Those that the person picked for it. */
  skills?: { id: string; name: string }[]
  /** What it does if the bot is working. It steers without this. */
  way?: Way
  /** "waiting": not on its way. "unsure": it went, and no answer came. "refused": the server said no. */
  how: "waiting" | "sending" | "unsure" | "refused"; why?: string
}
export type Attached = { id: string; name: string; size: number }
/**
 * A file that someone added on this device, until a message has it and the server has all of it. `where`: the message box that it is in,
 * by the path of its page, and null once it was sent. `has`: how many of its bytes the server has.
 * `copy`: of a picture, the small one that goes along as a file of its own. Null: it is no picture. Undefined: nobody looked yet.
 * `picture`: it is one, which is known before the copy is made.
 * `elsewhere`: its bytes aren't here, and another device may still be sending them.
 * `plays`: it is sound or video, and `film`: video. `voice`: the person spoke it here, and with `write` they want its words in the box instead of it.
 * "there": the server has all of it. "read": and it can be read too.
 */
export type Upload = Attached & { where: string | null; created: number; has: number; copy?: { id: string; size: number; has: number } | null | undefined; picture?: boolean; plays?: true; film?: true; voice?: true; write?: true; heard?: HeardState; elsewhere?: true; state: "going" | "there" | "read" | "refused"; /** Why it was refused, or what it waits for. */ why?: string | undefined; /** Of one that is all there: what of it can't be read. It goes along all the same. */ problem?: string | undefined }
/** An answer that was read, by its `created`, and that the server may not know of yet. */
export type Read = { message: string; created: number }
/** `place`: what the lists and messages are up to date with. The two are only ever saved together. */
export type Head = Omit<AppState, "messages"> & { person: string; place: string | undefined; next: string | null; listed: boolean; older: Record<string, string | null>; models: Models | undefined; reads: Record<string, Read>; /** Which version of the app saved it. */ by?: string }
export type Saved = { head: Head; messages: Record<string, Message[]>; unsent: Unsent[]; uploads: Upload[] }

/** This version of the app: the name of its file has a sum of all that is in it. */
export const version = new URL(import.meta.url).pathname
const name = "fenir", shelf = "saved"
let opening: Promise<IDBDatabase> | undefined
const open = () => opening ??= new Promise<IDBDatabase>((done, fail) => {
  const r = indexedDB.open(name, 1)
  r.onupgradeneeded = () => r.result.createObjectStore(shelf)
  r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); opening = undefined }; done(r.result) }
  r.onerror = () => { opening = undefined; fail(r.error) }
})
/** `asks`: what it does goes by what it finds there, so it isn't done yet when `f` is. */
async function shelfFor<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => T, asks = false): Promise<T> {
  const t = (await open()).transaction(shelf, mode), got = f(t.objectStore(shelf))
  if (mode === "readwrite" && !asks) t.commit() // now, so that it also holds when the page goes the next moment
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
    // One that was in a message box when its message went is in that message.
    const sent = new Set(unsent.flatMap((u) => u.files?.map((f) => f.id) ?? []))
    const uploads = [...all].flatMap(([k, v]) => (k.startsWith("file ") && k === `file ${v?.id}` && (all.has(`bytes ${v.id}`) || (v.copy === null && v.has >= v.size)) ? [{ ...(v as Upload), ...(sent.has(v.id) ? { where: null } : {}) }] : [])).sort((x, y) => x.created - y.created)
    // Pictures stay as long as a message here shows them, and only so many.
    const shows = new Set([...Object.values(messages).flat().flatMap((m) => (m.from === "person" ? m.files?.map((f) => f.id) ?? [] : [])), ...sent, ...uploads.map((u) => u.id)])
    // One of a page that a bot read, by its chat and as the answer has it.
    const inAnswer = (id: string) => { const m = /^chats\/([^/]+)\/pictures\/(.+)$/.exec(id); return !!m && !!messages[m[1]!]?.some((x) => x.from === "model" && x.text.includes(`](${m[2]})`)) }
    const pictures = [...all].filter(([k]) => k.startsWith("picture ")).map(([k, v]) => ({ id: k.slice(8), at: (v as Picture).at, size: (v as Picture).blob.size })), used = pictures.filter((p) => shows.has(p.id) || inAnswer(p.id))
    void dropPictures([...pictures.filter((p) => !used.includes(p)), ...tooMuch(used)]).catch(() => {})
    return { head: head ?? empty(person), messages, unsent, uploads }
  } catch { return undefined } // it isn't allowed here, or is broken. The server has everything but what wasn't sent
}
export const empty = (person: string): Head => ({ person, place: undefined, bots: {}, chats: {}, reload: [], old: [], gone: [], goneBots: [], next: null, listed: false, older: {}, models: undefined, reads: {} })

/** `changed`: the chats whose messages changed. Without any, they go. */
export const write = (head: Head, changed: [chat: string, messages: Message[] | undefined][]): Promise<unknown> => shelfFor("readwrite", (s) => {
  s.put(head.person, "person")
  s.put({ ...head, by: version }, "head")
  for (const [chat, m] of changed) if (m) s.put(m, `chat ${chat}`); else s.delete(`chat ${chat}`)
})
/** Only those that changed, each on its own, so that two tabs keep each other's. */
export const writeUnsent = (person: string, before: Unsent[], now: Unsent[]): Promise<unknown> => shelfFor("readwrite", (s) => {
  s.put(person, "person")
  for (const u of now) if (!before.includes(u)) s.put(u, `unsent ${u.id}`)
  for (const u of before) if (!now.some((x) => x.id === u.id)) s.delete(`unsent ${u.id}`)
})
/** `bytes`: of one that was just added. They stay beside it, so that it goes on after the page was closed. One that the server has whole needs none. */
export const writeFile = (person: string, u: Upload, bytes?: Blob): Promise<unknown> => shelfFor("readwrite", (s) => {
  s.put(person, "person")
  s.put(u, `file ${u.id}`)
  if (bytes) s.put(bytes, `bytes ${u.id}`)
})
/** Only what changed of it, and only while it is there: another tab may have sent it meanwhile, or taken it out. */
export async function changeFile(id: string, what: Partial<Upload>): Promise<void> {
  const t = (await open()).transaction(shelf, "readwrite"), s = t.objectStore(shelf), was = s.get(`file ${id}`)
  was.onsuccess = () => { if (was.result) s.put({ ...(was.result as Upload), ...what }, `file ${id}`); t.commit() }
  await new Promise<void>((done, fail) => { t.oncomplete = () => done(); t.onabort = t.onerror = () => fail(t.error) })
}
export const bytesOf = async (id: string): Promise<Blob | undefined> => (await shelfFor("readonly", (s) => s.get(`bytes ${id}`))).result as Blob | undefined
export const dropFile = (id: string): Promise<unknown> => shelfFor("readwrite", (s) => { s.delete(`file ${id}`); s.delete(`bytes ${id}`) })
/** A picture as it is shown. `at`: when it came here. */
export type Picture = { blob: Blob; wide: number; high: number; at: number }
export async function writePicture(person: string, id: string, p: Omit<Picture, "at">): Promise<void> {
  await shelfFor("readwrite", (s) => { s.put(person, "person"); s.put({ ...p, at: Date.now() }, `picture ${id}`) })
  const which = IDBKeyRange.bound("picture ", "picture ~"), [keys, all] = await shelfFor("readonly", (s) => [s.getAllKeys(which), s.getAll(which)] as const)
  await dropPictures(tooMuch(all.result.map((x: Picture, i) => ({ id: String(keys.result[i]).slice(8), at: x.at, size: x.blob.size }))))
}
/** Those that go: the oldest. The server has them all, and here they must not take the room that unsent messages need. */
export function tooMuch<P extends { at: number; size: number }>(pictures: P[], bytes = 200e6): P[] {
  let held = 0
  return [...pictures].sort((x, y) => y.at - x.at).filter((p, i) => (held += p.size) > bytes || i >= 200)
}
const dropPictures = async (of: { id: string }[]): Promise<unknown> => of.length && shelfFor("readwrite", (s) => { for (const p of of) s.delete(`picture ${p.id}`) })
export const pictureOf = async (id: string): Promise<Picture | undefined> => (await shelfFor("readonly", (s) => s.get(`picture ${id}`))).result as Picture | undefined
export const dropPicture = (id: string): Promise<unknown> => shelfFor("readwrite", (s) => { s.delete(`picture ${id}`) })
/** A bot's picture, by its ID, as far as it was fetched. */
export type Kept = { still?: Blob; moving?: Blob }
/** What someone chose for a bot that the server doesn't have yet. `made`: null takes its picture away. `held`: the bot isn't made yet. */
export type Given = { id: string; made: { still: Blob; moving: Blob | null; color?: string } | null; how: "held" | "saving" | "waits" | "refused"; why?: string }
const begins = (word: string) => IDBKeyRange.bound(`${word} `, `${word} \uffff`)
/** Only this person's. */
export async function readFaces(person: string): Promise<{ faces: Record<string, Kept>; given: Record<string, Given> }> {
  const [whose, ...all] = await shelfFor("readonly", (s) => [s.get("person"), ...["face", "given"].flatMap((w) => [s.getAllKeys(begins(w)), s.getAll(begins(w))])] as const)
  const by = (keys: IDBRequest, values: IDBRequest) => Object.fromEntries((keys.result as string[]).map((k, i) => [k.slice(k.indexOf(" ") + 1), values.result[i]]))
  return whose!.result === person ? { faces: by(all[0]!, all[1]!), given: by(all[2]!, all[3]!) } : { faces: {}, given: {} }
}
/** Undefined: it goes. `of`: only if this is the one that is kept there, since another tab may have a newer one. */
export const writeFaces = (person: string, faces: Record<string, Kept | undefined>, given?: { bot: string; now: Given | undefined; of?: string }): Promise<unknown> => shelfFor("readwrite", (s) => {
  s.put(person, "person")
  const put = (key: string, x: Kept | Given | undefined) => { if (x) s.put(x, key); else s.delete(key) }
  for (const [id, x] of Object.entries(faces)) put(`face ${id}`, x)
  if (!given) return
  const key = `given ${given.bot}`
  if (given.of === undefined) { put(key, given.now); return }
  const has = s.get(key)
  has.onsuccess = () => { if ((has.result as Given | undefined)?.id === given.of) put(key, given.now) }
}, given?.of !== undefined)
export const clear = (): Promise<unknown> => shelfFor("readwrite", (s) => { s.clear() })
