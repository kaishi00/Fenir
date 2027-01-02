// Files on their way to the server. One begins to go as soon as it is added, while the person still writes. Its bytes are
// kept on this device until a message has it and the server has all of it, so it goes on after a lost connection or a closed app.
import { largestPiece, mediaOf, isMedia, isVideo, object, parseFile, type AddedFile, type KeptFile } from "@fenir/protocol"
import { line, onUpdate } from "../chats/connection.ts"
import { addWords } from "../chats/drafts.ts"
import * as saves from "../chats/saves.ts"
import type { Attached, Upload } from "../chats/saves.ts"
import { during } from "../busy.ts"
import { app, askMine, change, Over, unkept } from "../chats/state.ts"
import { newId } from "../ids.ts"
import { entered, Refused } from "../server.ts"
import { current, lists } from "../settings/lists.ts"
import { firstLanguages } from "../settings/languages.ts"
import { number, say } from "../words.ts"
import { copyOf, forgetPicture, isPicture, keepPicture, Unreadable } from "./pictures.ts"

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
  if (Object.keys(what).some((k) => k !== "has")) void saves.changeFile(id, { ...what, has: now.has }).catch(() => {})
}
function drop(id: string): void {
  const copy = upload(id)?.copy
  if (copy) { bytes.delete(copy.id); begun.delete(copy.id) }
  bytes.delete(id)
  begun.delete(id)
  if (!upload(id)) return
  change((a) => ({ ...a, uploads: a.uploads.filter((u) => u.id !== id) }))
  void saves.dropFile(id).catch(() => {})
}
/** Of a picture, both have to arrive. */
const copyLeft = (u: Upload | undefined) => !!u?.copy && (u.copy.has < u.copy.size || (!u.copy.size && !begun.has(u.copy.id)))
/** How much of it there is to send, and how much of that is there. */
export const wayOf = (u: Upload): number => (u.has + (u.copy?.has ?? 0)) / (u.size + (u.copy?.size ?? 0) || 1)
/** What the server says of it. */
function took(f: KeptFile): void {
  // A copy only goes once the picture is whole. So the server had let go of both, and both go again.
  const copy = f.has < f.size && upload(f.id)?.copy
  if (copy && (copy.has || (!copy.size && begun.has(copy.id)))) { begun.delete(copy.id); set(f.id, { copy: { ...copy, has: 0 } }) }
  if (f.heard) set(f.id, { heard: f.heard })
  if (upload(f.id)?.write && upload(f.id)!.where !== null && f.words !== undefined) return written(f.id, f.words)
  if (f.state === "failed") set(f.id, { state: "refused", why: f.problem ?? "It couldn’t be read." })
  if (f.state === "ready" && upload(f.id)?.problem !== f.problem) set(f.id, { problem: f.problem })
  if (f.state === "failed") return
  if (upload(f.id)?.elsewhere) set(f.id, { state: f.state === "ready" ? "read" : "there" })
  else set(f.id, { has: f.has, state: f.state === "ready" ? "read" : copyLeft(upload(f.id)) || f.has < f.size ? "going" : "there" })
}

/** What they spoke is text in the box now, like typed. */
function written(id: string, words: string): void {
  const { where } = upload(id)!
  takeOut(id)
  addWords(where!, words)
}

/** Whether it is a picture, and its copy if it is. Of one that this browser can't open, the server hears that there is none: a copy of no bytes. */
const looking = new Map<string, Promise<void>>()
function look(u: Attached): Promise<void> {
  const p = looking.get(u.id) ?? looks(u.id).finally(() => looking.delete(u.id))
  looking.set(u.id, p)
  return p
}
async function looks(id: string): Promise<void> {
  if (!upload(id) || upload(id)!.copy !== undefined || upload(id)!.state === "refused") return
  try {
    const all = await bytesOf(id), media = mediaOf(new Uint8Array(await all.slice(0, 12).arrayBuffer()))
    const most = await mostOf(all.size, media ? "media" : "file")
    if (all.size > most) return set(id, { state: "refused", why: media ? say("It is too large. Even sound and video can have only up to {n} MB.", { n: number(megabytes(most)) }) : say("It is too large. Only sound and video can have more than {n} MB.", { n: number(megabytes(most)) }) })
    if (!media && await isPicture(all)) set(id, { picture: true }) // others may be before it, and the person can send it before that
    if (media) await firstLanguages() // before the server hears it
    const made = media ? undefined : await copyOf(all)
    if (!upload(id)) return
    const copy = made ? { id: newId(), size: made.blob.size, has: 0 } : null
    if (made) { keepPicture(id, made); bytes.set(copy!.id, made.blob) }
    set(id, { copy, ...(media ? { plays: true, ...(isVideo(media) && !upload(id)!.voice ? { film: true } : {}) } : {}) })
  } catch (e) { set(id, e instanceof Unreadable ? { copy: { id: newId(), size: 0, has: 0 } } : { state: "refused", why: gone }) }
}
/** How large one can be. What is saved here may be old, so a file is only refused by what the server says now. Without an answer it goes, and the server says it then. */
async function mostOf(size: number, kind: "file" | "media"): Promise<number> {
  const known = lists.get().space
  if (!known || size <= (known.largest[kind] ?? Infinity)) return Infinity
  return current("space").then((s) => s.largest[kind] ?? Infinity, () => Infinity)
}
const gone = "This device can’t read it any more. Add it again."
async function bytesOf(id: string): Promise<Blob> {
  const all = bytes.get(id) ?? (await saves.bytesOf(id))
  if (!all) throw new Error("It isn’t here")
  bytes.set(id, all)
  return all
}

/** As one says how large a file may be. */
export const megabytes = (bytes: number): number => Number((bytes / 2 ** 20).toFixed(bytes < 10 * 2 ** 20 ? 1 : 0))
/** Puts them into a message box. `spoken`: into the app, right now. */
export function add(where: string, files: File[], spoken?: { write: boolean }): void {
  const { person } = app.get(), fit: { u: Upload; f: File }[] = []
  // Right after signing in, what is kept here is still being read.
  if (!person) { const { times } = entered, off = app.on(() => { if (times !== entered.times) off(); else if (app.get().person) { off(); queueMicrotask(() => { if (times === entered.times) add(where, files, spoken) }) } }); return }
  for (const f of files) {
    const name = f.name || "File"
    fit.push({ f, u: { id: newId(), name, size: f.size, where, created: Date.now(), has: 0, state: "going", ...(spoken ? { voice: true, ...(spoken.write ? { write: true } : {}) } : {}) } })
  }
  change((a) => ({ ...a, uploads: [...a.uploads, ...fit.map((x) => x.u)] }))
  for (const { u, f } of fit) {
    bytes.set(u.id, f)
    // From then on the kept copy counts, because the file itself may change or go.
    void during(saves.writeFile(person, u, f)).then(() => saves.bytesOf(u.id)).then((b) => { if (b && bytes.has(u.id)) bytes.set(u.id, b); if (!upload(u.id)) void saves.dropFile(u.id).catch(() => {}) }, () => { if (upload(u.id)) unkept.set(true) })
  }
  for (const { u } of fit) void look(u) // at once, whatever else is on its way
  void run()
}
/** Out of the message box. The server lets go of it too, now or after a day. */
export function takeOut(id: string): void {
  const told = begun.has(id) || !!upload(id)?.has
  drop(id)
  forgetPicture(id)
  if (told) void askMine("DELETE", `/v1/files/${id}`).catch(() => {})
}
/** Those that go with a message now. */
export const inside = (where: string): Attached[] => inBox(where).map(({ id, name, size }) => ({ id, name, size }))
/** Out of the box, once the message that has them is kept: a page that closes between the two would lose them. */
export function attach(files: Attached[]): void { for (const f of files) set(f.id, { where: null }) }
/** It was deleted on this device, so no box has it any more. */
export function deleted(id: string): void { if ((upload(id)?.where ?? null) !== null) drop(id) }
/** Into another message box, as when a message is taken back. */
export function putInto(where: string, ids: string[]): void { for (const id of ids) set(id, { where }) }

/** Those of a message that waited on the server and is written again. What is all there needs nothing from this device. */
export function backInto(where: string, files: AddedFile[]): void {
  for (const f of files) {
    if (f.state === "gone" || f.state === "failed") continue
    if ("heard" in f && f.voice && f.heard?.state === "done") continue // its words are in the text, and can be changed there
    if (upload(f.id)) { set(f.id, { where }); continue }
    const u: Upload = { id: f.id, name: f.name, size: f.size, where, created: Date.now(), has: f.size, copy: null, state: f.state === "ready" ? "read" : "there", elsewhere: true, ...("wide" in f && f.wide ? { picture: true } : {}), ...(isMedia(f.type) ? { plays: true } : {}) }
    change((a) => ({ ...a, uploads: [...a.uploads, u] }))
    void saves.writeFile(app.get().person, u).catch(() => {})
  }
}

const day = 24 * 60 * 60_000
/** The server has to know of each before a message can name it. One that waited here for long may be gone there. */
export async function known(files: Attached[]): Promise<void> {
  for (const f of files) {
    const { id } = f
    await look(f)
    const u = upload(id)
    if (u?.state === "refused" && u.copy === undefined) throw new Refused(400, `“${u.name}”: ${u.why}`)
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
  const f = parseFile(object(await askMine("POST", "/v1/files", { id: u.id, name: u.name, size: u.size, ...(upload(u.id)?.voice ? { voice: true } : {}) }), "answer").file)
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

/** What someone waits for goes ahead: those of a message that was sent. Then the one with the least left, so that a photo doesn't wait for a video. */
const left = (u: Upload) => u.size - u.has + (u.copy ? u.copy.size - u.copy.has : 0)
const next = () => app.get().uploads.filter((u) => u.state === "going" && !full.has(u.id)).reduce<Upload | undefined>((a, b) => (!a || (b.where === null) > (a.where === null) || ((b.where === null) === (a.where === null) && left(b) < left(a)) ? b : a), undefined)
/** Those that the server's disk had no space for. Smaller ones may still fit, so these wait until nothing else is left. */
const full = new Set<string>()
let running = ""
/** News of files came while one was still going. It may have been of that one, before the answer to its last bytes. */
let early = false
/** One after the other, so that each is there as early as it can be. */
async function run(): Promise<void> {
  const { person } = app.get()
  if (!person) return
  if (running === person) { if (full.size) for (const w of [...wakes]) w(); return } // something new doesn't wait with those for the disk
  running = person
  try {
    for (let tries = 0; app.get().person === person;) {
      const u = next()
      if (!u) {
        if (![...full].some(upload)) return
        await pause(waits[Math.min(tries++, waits.length - 1)]!)
        full.clear()
        continue
      }
      try {
        await step(u)
        tries = 0
        if (upload(u.id)?.why && upload(u.id)!.state !== "refused") set(u.id, { why: undefined })
        const now = upload(u.id)
        if (early && now?.state === "there" && now.where !== null) { early = false; void lookAgain() }
      } catch (e) {
        if (e instanceof Over || app.get().person !== person) return
        if (e instanceof Refused && e.status !== 401 && e.status !== 429 && e.status < 500) { refuse(u, e); continue }
        if (e instanceof Refused && e.status === 507) { full.add(u.id); set(u.id, { why: e.message }); continue }
        await pause(e instanceof Refused && e.wait ? e.wait * 1000 : waits[Math.min(tries++, waits.length - 1)]!)
      }
    }
  } finally { if (running === person) { running = ""; full.clear() } }
}
function refuse(u: Upload, e: Refused): void {
  if (e.has !== undefined) return set(u.id, u.has < u.size || !u.copy ? { has: e.has } : { copy: { ...u.copy, has: e.has } })
  begun.delete(u.id)
  if (u.copy) begun.delete(u.copy.id)
  if (e.status !== 404) {
    if (upload(u.id)?.where === null && !inMessage(u.id)) void giveUp(u.id)
    return set(u.id, { state: "refused", why: e.message })
  }
  // Deleted, here or on another device. A message that has it says so itself.
  if (upload(u.id)?.where === null && !inMessage(u.id)) drop(u.id)
  else set(u.id, { state: "refused", why: "It was deleted. Add it again." })
}
/** Nothing more comes of one whose message has arrived. The chat would wait for it for a day, so the server lets go of it, and the person can go on without. */
async function giveUp(id: string): Promise<void> {
  try { if (parseFile(object(await askMine("GET", `/v1/files/${id}`), "answer").file).state !== "failed") await askMine("DELETE", `/v1/files/${id}`) } catch { /* it fails after a day by itself */ }
}
async function step(u: Upload): Promise<void> {
  if (u.copy === undefined) return look(u)
  if (!begun.has(u.id)) {
    // One whose message has arrived is only looked for. To begin it again would bring back what was deleted.
    if (u.where !== null || inMessage(u.id)) return begin(u)
    took(parseFile(object(await askMine("GET", `/v1/files/${u.id}`), "answer").file))
    begun.add(u.id)
    return
  }
  if (u.has < u.size) {
    const f = await send(u.id, u.has, () => bytesOf(u.id))
    if (upload(u.id)) took(f)
    return
  }
  const { copy } = u
  if (!copyLeft(u) || !copy) return set(u.id, { state: "there" })
  // The server says how much of it is there, also of one that it knows already.
  const known = begun.has(copy.id), small = copy.size ? bytes.get(copy.id) ?? (await saves.pictureOf(u.id).catch(() => undefined))?.blob : new Blob()
  if (!small) return set(u.id, { copy: undefined }) // this device couldn't keep it, so it is made again
  const f = known ? await send(copy.id, copy.has, async () => small) : parseFile(object(await askMine("POST", "/v1/files", { id: copy.id, name: u.name, size: copy.size, smallOf: u.id }), "answer").file)
  if (!upload(u.id)) return
  begun.add(copy.id)
  set(u.id, { copy: { ...copy, has: f.has }, ...(f.has >= copy.size ? { state: "there" } : {}) })
}
/** The next piece of one. */
async function send(id: string, from: number, all: () => Promise<Blob>): Promise<KeptFile> {
  let data: ArrayBuffer
  try { data = await (await all()).slice(from, from + piece).arrayBuffer() } catch { throw new Refused(400, gone) }
  const at = Date.now(), f = parseFile(object(await askMine("PUT", `/v1/files/${id}/bytes?at=${from}`, data), "answer").file), ms = Date.now() - at
  if (ms < 700) piece = Math.min(largestPiece, piece * 2); else if (ms > 4000) piece = Math.max(least, piece / 2)
  return f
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
/** One round at a time, and one more if there was news meanwhile. */
let asking: "once" | "again" | undefined
/** Whether those in a message box can be read, which the server finds out after it has them. */
async function lookAgain(): Promise<void> {
  if (asking) { asking = "again"; return }
  do {
    asking = "once"
    for (const u of app.get().uploads) if (u.where !== null && (u.state === "there" || u.state === "read")) try { took(parseFile(object(await askMine("GET", `/v1/files/${u.id}`), "answer").file)) } catch (e) {
      if (e instanceof Over) break
      if (!(e instanceof Refused && e.status === 404)) continue
      // What isn't sent goes from the server after a day, and is still here. Before that, someone deleted it.
      if (u.created < Date.now() - day * 0.98) { begun.delete(u.id); set(u.id, { has: 0, state: "going", created: Date.now() }); void run() } else refuse(u, e)
    }
  } while (asking as string === "again")
  asking = undefined
}
onUpdate((u) => { if (u.kind === "start" || u.kind === "start-over" || u.kind === "far-behind" || (u.kind === "changed" && u.what === "files")) { if (u.kind === "changed") early = !!next(); void lookAgain() } })
export const goOnWithFiles = (): void => { void run() }
