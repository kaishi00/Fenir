// Loads what the updates don't bring: the lists, a chat's messages and the models. What is on the screen goes first.
import { parseBots, parseChats, parseMessages, parseNext, parseModels } from "@fenir/protocol"
import { look } from "../me.ts"
import { ask, NoAnswer, Refused } from "../server.ts"
import { store } from "../store.ts"
import { line, onUpdate, start, stop } from "./connection.ts"
import { note } from "./log.ts"
import { app, change, putBots, putChats, putMessages, shown } from "./state.ts"

/** Chats that aren't there, or are someone else's. Nobody says which. */
export const missing = store<readonly string[]>([])
/** The chats whose messages are on their way. */
export const loading = store<readonly string[]>([])

const running = new Map<string, Promise<void>>()
/** The same thing is asked for once at a time, and again only when something says so. */
function once(what: string, f: () => Promise<void>): Promise<void> {
  const have = running.get(what)
  if (have) return have
  const p = f().catch((e) => { if (!(e instanceof NoAnswer || e instanceof Refused)) console.error(e); again() }).finally(() => running.delete(what))
  running.set(what, p)
  return p
}
let retry: ReturnType<typeof setTimeout> | undefined, tries = 0
/** What failed is tried again while the connection stands. Without one, it waits for it. */
function again(): void {
  clearTimeout(retry)
  retry = setTimeout(() => { if (line.get().on) void bring() }, Math.min(30_000, 2000 * 2 ** tries++))
}

const stale = (chat: string) => { const a = app.get(); return !Object.hasOwn(a.older, chat) || a.data.reload.includes(chat) }
const only = (chat: string) => { const a = app.get(); return !Object.hasOwn(a.data.chats, chat) && a.unsent.some((u) => u.chat === chat && u.make) }
export function messages(chat: string): Promise<void> {
  if (!app.get().person || !stale(chat) || only(chat) || missing.get().includes(chat)) return Promise.resolve()
  return once(`messages ${chat}`, async () => {
    const { person } = app.get()
    loading.set([...loading.get(), chat])
    try {
      const x = await ask("GET", `/v1/chats/${chat}/messages`)
      if (app.get().person === person) putMessages(chat, parseMessages(x), parseNext(x), "latest")
    } catch (e) {
      if (!(e instanceof Refused) || e.status !== 404) throw e
      missing.set([...missing.get(), chat])
    } finally { loading.set(loading.get().filter((c) => c !== chat)) }
  })
}
export function older(chat: string): Promise<void> {
  const before = app.get().older[chat]
  if (!before) return Promise.resolve()
  return once(`older ${chat}`, async () => {
    const { person } = app.get(), x = await ask("GET", `/v1/chats/${chat}/messages?before=${before}`)
    if (app.get().person === person && app.get().older[chat] === before) putMessages(chat, parseMessages(x), parseNext(x), "older")
  })
}
const lists = () => once("lists", async () => {
  const { person } = app.get(), [bots, chats] = await Promise.all([ask("GET", "/v1/bots"), ask("GET", "/v1/chats")])
  if (app.get().person !== person) return
  putBots(parseBots(bots))
  putChats(parseChats(chats), parseNext(chats), true)
})
export function moreChats(): Promise<void> {
  const { next, person } = app.get()
  if (next === null) return Promise.resolve()
  return once("more chats", async () => {
    const x = await ask("GET", `/v1/chats?before=${next}`)
    if (app.get().person === person && app.get().next === next) putChats(parseChats(x), parseNext(x), false)
  })
}
export const models = (): Promise<void> => once("models", async () => {
  const { person } = app.get()
  // What changes while they are on their way asks again, or it would be missed.
  while (modelsOld) {
    modelsOld = false
    try {
      const models = parseModels(await ask("GET", "/v1/models"))
      if (app.get().person !== person) return
      change((a) => ({ ...a, models }))
    } catch (e) { modelsOld = true; throw e }
  }
})
let modelsOld = true, opened = 0

/** Whatever is missing or old, the open chat first. */
export async function bring(): Promise<void> {
  if (shown.chat !== undefined && stale(shown.chat)) await messages(shown.chat)
  if (!app.get().listed) await lists()
  if (opened && app.get().listed) { note({ what: "current", at: Date.now(), took: Date.now() - opened }); opened = 0 }
  if (modelsOld) await models()
}
onUpdate((u) => {
  if (u.kind === "changed" && u.what === "models") modelsOld = true
  if (u.kind === "changed" && u.what === "me") void look()
  if (u.kind !== "message" && u.kind !== "bot" && u.kind !== "chat") void bring()
})
line.on(() => { if (line.get().on) { tries = 0; void bring() } })

export function begin(): void { opened = Date.now(); modelsOld = true; void start(); if (shown.chat !== undefined) void messages(shown.chat) }
export function end(): void { stop(); clearTimeout(retry); missing.set([]); loading.set([]); running.clear() }
