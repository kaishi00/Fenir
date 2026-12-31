// Files on their way to the server. One begins to go as soon as it is added, while the person still writes. Its bytes are
// kept on this device until a message has it and the server has all of it, so it goes on after a lost connection or a closed app.
import { largestFile, largestPiece, mostFiles, object, parseFile, type KeptFile } from "@fenir/protocol"
import { line, onUpdate } from "../chats/connection.ts"
import * as saves from "../chats/saves.ts"
import type { Attached, Upload } from "../chats/saves.ts"
import { app, askMine, change, Over, unkept } from "../chats/state.ts"
import { newId } from "../ids.ts"
import { Refused } from "../server.ts"

/** Of those that were added since the app was opened, or read from what is kept. */
const bytes = new Map<string, Blob>()
/** Those that the server knows of, for certain. */
const begun = new Set<string>()
const inMessage = (id: string) => app.get().unsent.some((u) => u.files?.some((f) => f.id === id))
const upload = (id: string) => app.get().uploads.find((u) => u.id === id)
export const inBox = (where: string): Upload[] => app.get().uploads.filter((u) => u.where === where)

function set(id: string, what: Partial<Upload>): void {
  const u = upload(id)
  if (!u) return
  const now = { ...u, ...what }
  change((a) => ({ ...a, uploads: a.uploads.map((x) => (x.id === id ? now : x)) }))
  // How far it is, the server knows better.
  if (Object.keys(what).some((k) => k !== "has")) void saves.writeFile(app.get().person, now).catch(() => {})
}
function drop(id: string): void {
  bytes.delete(id)
  begun.delete(id)
  if (!upload(id)) return
  change((a) => ({ ...a, uploads: a.uploads.filter((u) => u.id !== id) }))
  void saves.dropFile(id).catch(() => {})
}
/** What the server says of it. */
function took(f: KeptFile): void {
  if (f.state === "failed") set(f.id, { state: "refused", why: f.problem ?? "It couldn’t be read." })
  else set(f.id, { has: f.has, state: f.state === "ready" ? "read" : f.state === "reading" ? "there" : "going" })
}

/** Puts them into a message box. Gives a sentence about those that can't be. */
export function add(where: string, files: File[]): string {
  const { person } = app.get(), problems: string[] = [], fit: { u: Upload; f: File }[] = []
  let room = mostFiles - inBox(where).length
  for (const f of files) {
    const name = f.name || "File"
    if (!f.size) problems.push(`“${name}” is empty.`)
    else if (f.size > largestFile) problems.push(`“${name}” is too large. A file can have up to ${largestFile / 2 ** 20} MB.`)
    else if (room-- <= 0) { problems.push(`A message can have up to ${mostFiles} files.`); break }
    else fit.push({ f, u: { id: newId(), name, size: f.size, where, created: Date.now(), has: 0, state: "going" } })
  }
  change((a) => ({ ...a, uploads: [...a.uploads, ...fit.map((x) => x.u)] }))
  for (const { u, f } of fit) {
    bytes.set(u.id, f)
    // From then on the kept copy counts, because the file itself may change or go.
    void saves.writeFile(person, u, f).then(() => saves.bytesOf(u.id)).then((b) => { if (b && bytes.has(u.id)) bytes.set(u.id, b); if (!upload(u.id)) void saves.dropFile(u.id).catch(() => {}) }, () => { if (upload(u.id)) unkept.set(true) })
  }
  void run()
  return problems.join(" ")
}
/** Out of the message box. The server lets go of it too, now or after a day. */
export function takeOut(id: string): void {
  const told = begun.has(id) || !!upload(id)?.has
  drop(id)
  if (told) void askMine("DELETE", `/v1/files/${id}`).catch(() => {})
}
/** They go with a message now. */
export function attach(where: string): Attached[] {
  const all = inBox(where)
  for (const u of all) set(u.id, { where: null })
  return all.map(({ id, name, size }) => ({ id, name, size }))
}
/** Into another message box, as when a message is taken back. */
export function putInto(where: string, ids: string[]): void { for (const id of ids) set(id, { where }) }

const day = 24 * 60 * 60_000
/** The server has to know of each before a message can name it. One that waited here for long may be gone there. */
export async function known(files: Attached[]): Promise<void> {
  for (const { id } of files) {
    const u = upload(id)
    if (u && (!begun.has(id) || u.created < Date.now() - day / 2)) await begin(u)
  }
  void run()
}
/** Asked once at a time. An answer that comes after the first bytes went would say that none are there. */
const beginning = new Map<string, Promise<void>>()
function begin(u: Attached): Promise<void> {
  const p = beginning.get(u.id) ?? begins(u).finally(() => beginning.delete(u.id))
  beginning.set(u.id, p)
  return p
}
async function begins(u: Attached): Promise<void> {
  const f = parseFile(object(await askMine("POST", "/v1/files", { id: u.id, name: u.name, size: u.size }), "answer").file)
  if (!upload(u.id)) return void askMine("DELETE", `/v1/files/${u.id}`).catch(() => {}) // it was taken out meanwhile
  begun.add(u.id)
  took(f)
}

const waits = [1000, 2000, 5000, 10_000, 30_000], wakes = new Set<() => void>()
const pause = (ms: number) => new Promise<void>((go) => { const t = setTimeout(() => done(), ms), done = () => { clearTimeout(t); wakes.delete(done); go() }; wakes.add(done) })
line.on(() => { if (line.get().on) for (const w of [...wakes]) w() })
/** Small at first, so that a slow connection shows that it moves and a break loses little. */
const first = 128 * 1024, least = 32 * 1024
let piece = first

/** What someone waits for goes ahead: those of a message that was sent. */
const next = () => { const all = app.get().uploads.filter((u) => u.state === "going"); return all.find((u) => u.where === null) ?? all[0] }
let running = ""
/** One after the other, so that each is there as early as it can be. */
async function run(): Promise<void> {
  const { person } = app.get()
  if (!person || running === person) return
  running = person
  try {
    for (let tries = 0, u; app.get().person === person && (u = next());) {
      try {
        await step(u)
        tries = 0
      } catch (e) {
        if (e instanceof Over || app.get().person !== person) return
        if (e instanceof Refused && e.status !== 401 && e.status !== 429 && e.status < 500) { refuse(u, e); continue }
        await pause(e instanceof Refused && e.wait ? e.wait * 1000 : waits[Math.min(tries++, waits.length - 1)]!)
      }
    }
  } finally { if (running === person) running = "" }
}
function refuse(u: Upload, e: Refused): void {
  if (e.has !== undefined) return set(u.id, { has: e.has })
  begun.delete(u.id)
  if (e.status !== 404) return set(u.id, { state: "refused", why: e.message })
  // Deleted, here or on another device. A message that has it says so itself.
  if (upload(u.id)?.where === null && !inMessage(u.id)) drop(u.id)
  else set(u.id, { state: "refused", why: "It was deleted. Add it again." })
}
async function step(u: Upload): Promise<void> {
  if (!begun.has(u.id)) {
    // One whose message has arrived is only looked for. To begin it again would bring back what was deleted.
    if (u.where !== null || inMessage(u.id)) return begin(u)
    took(parseFile(object(await askMine("GET", `/v1/files/${u.id}`), "answer").file))
    begun.add(u.id)
    return
  }
  let data: ArrayBuffer
  try {
    const all = bytes.get(u.id) ?? (await saves.bytesOf(u.id))!
    bytes.set(u.id, all)
    data = await all.slice(u.has, u.has + piece).arrayBuffer()
  } catch { throw new Refused(400, "This device can’t read it any more. Add it again.") }
  const at = Date.now(), f = parseFile(object(await askMine("PUT", `/v1/files/${u.id}/bytes?at=${u.has}`, data), "answer").file), ms = Date.now() - at
  if (ms < 700) piece = Math.min(largestPiece, piece * 2); else if (ms > 4000) piece = Math.max(least, piece / 2)
  if (upload(u.id)) took(f)
}

// Once its message has arrived, the server says what becomes of it, and nothing of it has to stay here.
let had = app.get()
app.on(() => {
  const now = app.get()
  if (now.uploads === had.uploads && now.unsent === had.unsent) return
  if (now.person !== had.person) { bytes.clear(); begun.clear(); piece = first }
  had = now
  for (const u of now.uploads) if (u.where === null && u.state !== "going" && !inMessage(u.id)) queueMicrotask(() => { const x = upload(u.id); if (x && x.where === null && x.state !== "going" && !inMessage(x.id)) drop(x.id) })
})
/** Whether those in a message box can be read, which the server finds out after it has them. */
async function look(): Promise<void> {
  for (const u of app.get().uploads) if (u.where !== null && u.state === "there") try { took(parseFile(object(await askMine("GET", `/v1/files/${u.id}`), "answer").file)) } catch (e) { if (e instanceof Refused && e.status === 404) refuse(u, e) }
}
onUpdate((u) => { if (u.kind === "start" || u.kind === "start-over" || u.kind === "far-behind" || (u.kind === "changed" && u.what === "files")) void look() })
export const goOnWithFiles = (): void => { void run() }
