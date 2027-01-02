// Loads what the updates don't bring: the lists, a chat's messages and the models. What is on the screen goes first.
import { isId, list, object, parseBetween, parseBots, parseChat, parseChats, parseMessages, parseNext, parseModels, type Between } from "@fenir/protocol"
import { look } from "../me.ts"
import { linkTo } from "../places.ts"
import { follow } from "../frame/panels.ts"
import { comeBack, forgetOpen } from "../frame/tabs.ts"
import { NoAnswer, Refused } from "../server.ts"
import { atPage } from "../steps.ts"
import { store } from "../store.ts"
import { line, onUpdate, start, stop } from "./connection.ts"
import { note } from "./log.ts"
import { forgetLooked } from "./looked.ts"
import { app, askMine, change, heard, left, Over, putBots, putChat, putChats, putMessages, putPins, putTasks, shown, take } from "./state.ts"

/** Chats that aren't there, or are someone else's. Nobody says which. */
export const missing = store<readonly string[]>([])
/** The chats whose messages are on their way. */
export const loading = store<readonly string[]>([])

/** How many things that someone waits for in a chat are on their way: its messages, earlier ones, or the chat itself. */
export const awaited = store(0)

const running = new Map<string, Promise<void>>()
/** Further pages that someone asked for and that didn't come. */
const failed = new Map<string, () => Promise<void>>()
/** Chats whose messages didn't come, also of one that isn't open but asks something on Home. */
const missed = new Set<string>()
/** The same thing is asked for once at a time, and again only when something says so. */
function once(what: string, f: () => Promise<void>, page = false): Promise<void> {
  const have = running.get(what)
  if (have) return have
  const waits = /^(messages|older|chat) /.test(what) ? 1 : 0
  awaited.set(awaited.get() + waits)
  const p = f().catch((e) => { if (e instanceof Over) return; if (!(e instanceof NoAnswer || e instanceof Refused)) console.error(e); if (page) failed.set(what, f); again() }).finally(() => { awaited.set(awaited.get() - waits); if (running.get(what) === p) running.delete(what) })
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
    loading.set([...loading.get(), chat])
    try {
      const x = await askMine("GET", `/v1/chats/${chat}/messages`)
      putMessages(chat, parseMessages(x), parseNext(x), "latest")
    } catch (e) {
      if (!(e instanceof Refused) || e.status !== 404) { if (!(e instanceof Over)) missed.add(chat); throw e }
      missing.set([...missing.get(), chat])
      take([{ update: { kind: "gone", chat } }]) // and nothing of it stays
    } finally { loading.set(loading.get().filter((c) => c !== chat)) }
  })
}
/** A chat that isn't in the part of the list that is here, such as an old one opened by its address. */
export function details(chat: string): Promise<void> {
  const a = app.get()
  if (!a.listed || Object.hasOwn(a.data.chats, chat) || a.data.gone.includes(chat) || only(chat) || missing.get().includes(chat)) return Promise.resolve()
  return bringChat(chat)
}
function bringChat(chat: string, listed = false): Promise<void> {
  return once(`chat ${chat}`, async () => {
    try {
      const c = parseChat((await askMine("GET", `/v1/chats/${chat}`) as { chat: unknown }).chat)
      if (app.get().data.goneBots.includes(c.bot)) take([{ update: { kind: "gone", chat } }]) // it went with its bot meanwhile
      else putChat(c)
    } catch (e) {
      if (!(e instanceof Refused) || e.status !== 404) throw e
      missing.set([...missing.get(), chat])
      take([{ update: { kind: "gone", chat } }]) // and nothing of it stays
    }
  }, listed)
}
/** A message to go to in its chat, once that is on the screen. */
export const target = store<{ chat: string; message: string } | undefined>(undefined)
// The same from an address, as in a new tab.
const [, inChat, wanted] = /^\/chat\/([^/#]+)#(.+)$/.exec(location.pathname + location.hash) ?? []
if (inChat && isId(wanted)) { target.set({ chat: inChat, message: wanted }); atPage(location.pathname) }
export const linkToMessage = (chat: string, message: string | null) => {
  const link = linkTo({ id: "chat", chat }), here = (e: { defaultPrevented: boolean }) => { if (message !== null && e.defaultPrevented) target.set({ chat, message }) } // not if the browser opens it
  return { ...link, href: message === null ? link.href : `${link.href}#${message}`, onClick: (e: Parameters<typeof link.onClick>[0]) => { link.onClick(e); here(e) }, onAuxClick: (e: Parameters<typeof link.onClick>[0]) => { link.onAuxClick(e); here(e) } }
}
export function older(chat: string): Promise<void> {
  const page = async (first: boolean): Promise<void> => {
    const before = app.get().older[chat]
    if (!before) return
    try {
      const x = await askMine("GET", `/v1/chats/${chat}/messages?before=${before}`)
      if (app.get().older[chat] === before) putMessages(chat, parseMessages(x), parseNext(x), "older")
    } catch (e) {
      if (!first || !(e instanceof Refused) || e.status !== 404) throw e
      // Either the chat is gone, or only the message that was asked from. The latest ones tell, and where to go on.
      change((a) => ({ ...a, data: { ...a.data, reload: [...a.data.reload, chat], old: [...a.data.old, chat] } }))
      await messages(chat)
      if (!missing.get().includes(chat) && !stale(chat)) await page(false)
    }
  }
  return app.get().older[chat] ? once(`older ${chat}`, () => page(true), true) : Promise.resolve()
}
const lists = () => once("lists", async () => {
  const [bots, chats] = await Promise.all([askMine("GET", "/v1/bots"), askMine("GET", "/v1/chats")])
  putBots(parseBots(bots))
  const some = parseChats(chats), has = new Set(some.map((c) => c.id)), was = Object.values(app.get().data.chats).filter((c) => c.task?.ended === null && !has.has(c.id))
  putChats(some, parseNext(chats), true)
  for (const c of was) void bringChat(c.id, true)
})
export function moreChats(): Promise<void> {
  const { next } = app.get()
  if (next === null) return Promise.resolve()
  return once("more chats", async () => {
    const x = await askMine("GET", `/v1/chats?before=${next}`)
    if (app.get().next === next) putChats(parseChats(x), parseNext(x), false)
  }, true)
}
/** Of each bot whose tasks were loaded: what to ask for to get older ones, and what holds for all of the person's. */
export const taskPages = store<Record<string, { next: string | null; limits: Limits; below: number }>>({})
/** `atOnce`: how many run at once. The tokens for `one` task, and for those that belong `together`. null: as many as they need. */
export type Limits = { atOnce: number; one: number | null; together: number | null }
function limitsIn(x: Record<string, unknown>): Limits {
  const b = object(x.budget, "budget"), tokens = (v: unknown) => (typeof v === "number" ? v : null)
  return { atOnce: typeof x.atOnce === "number" ? x.atOnce : 8, one: tokens(b.one), together: tokens(b.together) }
}
/** What the tasks for one thing used together and may use, and what they told each other, the latest first. */
export type Group = { most: number | null; used: number; told: Between[]; next: string | null }
export const groups = store<Record<string, Group>>({})
/** `older`: those before the ones that are here. */
export function group(id: string, older = false): Promise<void> {
  const had = groups.get()[id], before = older ? had?.next : undefined
  if (older && !before) return Promise.resolve()
  return once(`group ${id}`, async () => {
    const x = object(await askMine("GET", `/v1/groups/${id}${before ? `?before=${before}` : ""}`), "answer"), told = list(x.told, "told", parseBetween), next = parseNext(x), now = groups.get()[id], has = new Set(told.map((m) => m.id))
    // The latest page is asked for again when something happens, and what was shown before it stays if the two meet.
    const meet = !before && now?.told.some((m) => has.has(m.id)), rest = before ? now?.told ?? [] : meet ? now!.told.filter((m) => !has.has(m.id)) : []
    groups.set({ ...groups.get(), [id]: { ...limitOf(x.group), told: before ? [...rest, ...told] : [...told, ...rest], next: meet ? now!.next : next } })
  }, true)
}
export const limitOf = (x: unknown): Pick<Group, "most" | "used"> => { const g = object(x, "group"); return { most: typeof g.most === "number" ? g.most : null, used: typeof g.used === "number" ? g.used : 0 } }
function taskPage(bot: string, before?: string): Promise<void> {
  return once(`tasks ${bot}`, async () => {
    if (before !== undefined && !taskPages.get()[bot]) return // all of it is loaded anew, so an older try has nothing to go on from
    if (!Object.keys(taskPages.get()).length) limitsOld = false
    const known = new Set(Object.keys(app.get().data.chats)), below = before === undefined ? Infinity : taskPages.get()[bot]!.below
    const x = object(await askMine("GET", `/v1/tasks?bot=${bot}${before === undefined ? "" : `&before=${before}`}`), "answer"), some = list(x.tasks, "tasks", parseChat), next = parseNext(x)
    putTasks(bot, some, next, below, known)
    for (const c of list(x.with ?? [], "with", parseChat)) putChat(c) // the others of their groups, however old
    taskPages.set({ ...taskPages.get(), [bot]: { next, limits: limitsIn(x), below: some.at(-1)?.active ?? 0 } })
    if (limitsOld) void limits() // it changed while this was on its way
  }, true)
}
/** It was changed on another device. */
const limits = () => { limitsOld = true; return once("limits", async () => {
  // What changes while it is on its way asks again, or it would be missed.
  while (limitsOld) {
    const [bot] = Object.keys(taskPages.get())
    if (!bot) return
    limitsOld = false
    try {
      limitAll(limitsIn(object(await askMine("GET", `/v1/tasks?bot=${bot}`), "answer")))
    } catch (e) { limitsOld = true; throw e }
  }
}, true) }
let limitsOld = false
export const limitAll = (to: Partial<Limits>): void => taskPages.set(Object.fromEntries(Object.entries(taskPages.get()).map(([b, p]) => [b, { ...p, limits: { ...p.limits, ...to } }])))
export const tasks = (bot: string): Promise<void> => taskPage(bot)
export const moreTasks = (bot: string): Promise<void> => { const next = taskPages.get()[bot]?.next; return next ? taskPage(bot, next) : Promise.resolve() }
/** `again`: what is here may be wrong. */
export function models(again = false): Promise<void> {
  if (again) modelsOld = true
  return once("models", bringModels)
}
async function bringModels(): Promise<void> {
  // What changes while they are on their way asks again, or it would be missed.
  while (modelsOld) {
    modelsOld = false
    try {
      const { pins } = heard, models = parseModels(await askMine("GET", "/v1/models"))
      change((a) => ({ ...a, models: a.models && heard.pins !== pins ? { ...models, pins: a.models.pins } : models }))
    } catch (e) { modelsOld = true; throw e }
  }
}
let modelsOld = true, opened = 0

/** Whatever is missing or old, the open chat first. */
export async function bring(): Promise<void> {
  const before = [...missed]
  missed.clear()
  for (const c of [...shown]) if (stale(c)) await messages(c)
  if (!app.get().listed) await lists()
  if (opened && app.get().listed) { note({ what: "current", at: Date.now(), took: Date.now() - opened }); opened = 0 }
  for (const c of [...shown]) await details(c).then(() => messages(c)) // the list may show that it went on
  for (const c of before) if (!missed.has(c)) await messages(c)
  if (modelsOld) await models()
  for (const [what, f] of [...failed]) { failed.delete(what); await once(what, f, true) }
}
onUpdate((u) => {
  if (u.kind === "changed" && u.what === "models") modelsOld = true
  if (u.kind === "changed" && u.what === "me") void look()
  if (u.kind === "changed" && u.what === "tasks") void limits()
  if (u.kind === "pins") putPins(u.pins)
  if (u.kind === "start-over" || u.kind === "far-behind") taskPages.set({})
  if (u.kind !== "message" && u.kind !== "bot" && u.kind !== "chat" && u.kind !== "pins") void bring()
})
line.on(() => { if (line.get().on) { tries = 0; void bring() } })

/** What was open in this window. */
export function openAgain(person: string): void { const task = comeBack(person); if (task) follow({ open: "task", task }) }
export function begin(): void { opened = Date.now(); modelsOld = true; void start(); for (const c of shown) void messages(c) }
export function end(): void { stop(); clearTimeout(retry); missing.set([]); taskPages.set({}); groups.set({}); left.set(""); target.set(undefined); loading.set([]); running.clear(); failed.clear(); missed.clear(); forgetLooked(); follow({ open: "", task: undefined }); forgetOpen() }
