// Sends what a person writes. It is in the chat at once, and goes out again with the same id until the server
// has said what became of it, so it is never lost and never there twice.
import { parseChat, parseMessage, type Choice } from "@fenir/protocol"
import { attach, goOnWithFiles, inside, known } from "../files/uploads.ts"
import { newId } from "../ids.ts"
import { NoAnswer, Refused } from "../server.ts"
import { line } from "./connection.ts"
import { note } from "./log.ts"
import type { Attached, Unsent } from "./saves.ts"
import type { Way } from "./ways.ts"
import { app, askMine, change, putChat, putMessage } from "./state.ts"

const waits = [1000, 2000, 5000, 10_000, 30_000]
const busy = new Set<string>(), wakes = new Set<() => void>()
line.on(() => { if (line.get().on) for (const w of [...wakes]) w() })

/** Until then, or until the connection is back. */
const pause = (ms: number) => new Promise<void>((go) => { const t = setTimeout(() => done(), ms), done = () => { clearTimeout(t); wakes.delete(done); go() }; wakes.add(done) })
const mark = (id: string, how: Partial<Unsent>) => change((a) => ({ ...a, unsent: a.unsent.map((u) => (u.id === id ? { ...u, ...how } : u)) }))
/** The next one to go. One that was refused waits for the person, and holds up no other. */
const first = (chat: string) => app.get().unsent.find((u) => u.chat === chat && u.how !== "refused")
/** The session it starts, or that one before it was to start. */
const makes = (u: Unsent) => u.make ?? app.get().unsent.find((x) => x.chat === u.chat && x.make)?.make
/** What was written before this page was opened waits until the server is there. */
const opened = Date.now()
const mustWait = (u: Unsent) => u.how === "waiting" && !line.get().on && (line.get().told || u.created < opened)
/** When messages were sent, for how long the first word takes. */
export const sentAt = new Map<string, number>()

/** One after the other in each chat, so they arrive in the order they were written. */
async function run(chat: string): Promise<void> {
  const { person } = app.get()
  if (busy.has(chat)) return
  busy.add(chat)
  try {
    for (let tries = 0, u; app.get().person === person && (u = first(chat));) {
      // Not even tried without a connection, so it surely isn't there and can still be taken back.
      if (mustWait(u)) { await pause(30_000); continue }
      if (tries === 0 && u.how !== "unsure") mark(u.id, { how: "sending" })
      try {
        const make = makes(u)
        if (make) {
          const made = parseChat((await askMine("POST", "/v1/chats", { id: chat, ...make }) as { chat: unknown }).chat)
          putChat(made)
          change((a) => ({ ...a, older: { [chat]: null, ...a.older }, unsent: a.unsent.map(({ make, ...x }) => (x.chat === chat ? x : { ...x, ...(make ? { make } : {}) })) }))
        }
        if (u.files) await known(u.files) // their bytes can come later
        const sent = await askMine("POST", `/v1/chats/${chat}/messages`, { id: u.id, text: u.text, ...(u.files ? { files: u.files.map((f) => f.id) } : {}), ...(u.skills ? { skills: u.skills.map((s) => s.id) } : {}), zone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...u.way }) as { message: unknown } | { chat: unknown }
        // Both take it out of the unsent ones. Without a message, it waits on the server, for the bot to be done or for its files.
        if ("message" in sent) putMessage(parseMessage(sent.message))
        else { putChat(parseChat(sent.chat)); letGo(u.id) }
        tries = 0
      } catch (e) {
        if (app.get().person !== person) return
        if (e instanceof Refused) { mark(u.id, { how: "refused", why: e.message }); continue }
        if (!(e instanceof NoAnswer)) console.error(e) // an answer nobody can read is none either, and the same id does no harm
        mark(u.id, { how: "unsure" })
        await pause(waits[Math.min(tries++, waits.length - 1)]!)
      }
    }
  } finally { busy.delete(chat) }
}
export const goOn = (): void => { goOnWithFiles(); for (const c of new Set(app.get().unsent.map((u) => u.chat))) void run(c) }

function put(u: Unsent): void {
  if (u.way?.how !== "queue") sentAt.set(u.chat, Date.now())
  change((a) => ({ ...a, unsent: [...a.unsent, u] }))
  if (u.files) attach(u.files)
  void run(u.chat)
}
const withFiles = (from: string): { files?: Attached[] } => { const files = inside(from); return files.length ? { files } : {} }
/** `from`: the message box that it was written in, whose files go with it. */
export function send(chat: string, text: string, from: string, way?: Way, skills: NonNullable<Unsent["skills"]> = []): string {
  const id = newId()
  put({ id, chat, text, ...withFiles(from), created: Date.now(), how: "waiting", ...(way ? { way } : {}), ...(skills.length ? { skills } : {}) })
  return id
}
/** Starts a session with this message, and gives its chat. */
export function startWith(bot: string, model: Choice | null, text: string, from: string, skills: NonNullable<Unsent["skills"]> = []): { chat: string; message: string } {
  const chat = newId(), message = newId()
  put({ id: message, chat, text, ...withFiles(from), created: Date.now(), how: "waiting", make: { bot, ...(model ? { model } : {}) }, ...(skills.length ? { skills } : {}) })
  return { chat, message }
}
export function tryAgain(id: string): void {
  const u = app.get().unsent.find((x) => x.id === id)
  if (!u) return
  mark(id, { how: "waiting", why: "" })
  void run(u.chat)
}
/** Out of the chat. Not one that may have arrived. */
export function takeBack(id: string): Unsent | undefined {
  const u = app.get().unsent.find((x) => x.id === id && (x.how === "refused" || x.how === "waiting"))
  if (!u) return undefined
  change((a) => {
    const rest = a.unsent.filter((x) => x.id !== id), next = u.make && rest.find((x) => x.chat === u.chat)
    return { ...a, unsent: next ? rest.map((x) => (x === next ? { ...x, make: u.make! } : x)) : rest }
  })
  void run(u.chat)
  return u
}
/** Out of a chat that is gone, so it can't arrive there any more. */
export const letGo = (id: string): void => change((a) => ({ ...a, unsent: a.unsent.filter((u) => u.id !== id) }))
/** From the first word of an answer. */
export function firstWord(chat: string): void {
  const at = sentAt.get(chat)
  if (at === undefined) return
  sentAt.delete(chat)
  note({ what: "first word", at: Date.now(), took: Date.now() - at })
}

/** What waits until the bot is done does something else now, or goes at once if it is done. */
export async function changeWaiting(chat: string, id: string, way: Way | { how: "steer" }): Promise<void> {
  putChat(parseChat((await askMine("PATCH", `/v1/chats/${chat}/waiting/${id}`, way) as { chat: unknown }).chat))
}
/** Out of what waits. Asked until there is an answer: the server may have taken it out, and then its words are only here. `files`: they go too. */
export async function dropWaiting(chat: string, id: string, files: boolean): Promise<void> {
  for (let tries = 0; ; tries++) try {
    return putChat(parseChat((await askMine("DELETE", `/v1/chats/${chat}/waiting/${id}${files ? "?files=drop" : ""}`) as { chat: unknown }).chat))
  } catch (e) {
    if (!(e instanceof NoAnswer)) throw e
    await pause(waits[Math.min(tries, waits.length - 1)]!)
  }
}
/** Ends an answer. What was written of it stays. */
export async function stop(chat: string, message: string): Promise<void> {
  putMessage(parseMessage((await askMine("POST", `/v1/chats/${chat}/stop`, { message }) as { message: unknown }).message))
}
/** One that waits before it goes on does so now. */
export async function goOnNow(chat: string, message: string): Promise<void> {
  putMessage(parseMessage((await askMine("POST", `/v1/chats/${chat}/now`, { message }) as { message: unknown }).message))
}
/** Asks for an answer again that broke off or never came. Only ever because someone pressed for it. */
export async function again(chat: string, message: string): Promise<void> {
  sentAt.set(chat, Date.now())
  putMessage(parseMessage((await askMine("POST", `/v1/chats/${chat}/again`, { message }) as { message: unknown }).message))
}
