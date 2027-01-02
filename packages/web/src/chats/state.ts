// What the app knows of a person's bots and chats. Everything shown comes from here, never straight from an
// answer, so a slow or lost connection changes how new it is and not whether it's there.
import { apply, emptyState, loaded, parseBot, parseModels, type AppState, type Bot, type Chat, type Choice, type Message, type Models, type ModelRef, type Offered, type Update } from "@fenir/protocol"
import { me } from "../me.ts"
import { ask } from "../server.ts"
import { store } from "../store.ts"
import * as saves from "./saves.ts"
import type { Head, Read, Unsent, Upload } from "./saves.ts"

export type App = {
  person: string
  data: AppState
  place: string | undefined
  /** Whether the lists have come since the last time that everything had to be loaded. */
  listed: boolean
  /** What to ask for to get more sessions. Null: these are all. */
  next: string | null
  /** For each chat whose messages were loaded: the one to ask before for older ones. Null: these are all. */
  older: Record<string, string | null>
  models: Models | undefined
  unsent: Unsent[]
  /** Files on their way from this device, and those in a message box. */
  uploads: Upload[]
  /** For each chat, the last answer that was read here and that the server doesn't know of yet. */
  reads: Record<string, Read>
  /** Pins that were pressed and that the server hasn't answered yet, on top of what it said last. So one that it refuses leaves that as it is. */
  presses: Press[]
  /** How the person put their bots, until the server has it (edits.ts keeps it). */
  order: readonly string[] | undefined
}
export type Press = { model: Choice; on: boolean }
const nothing: App = { person: "", data: emptyState, place: undefined, listed: false, next: null, older: {}, models: undefined, unsent: [], uploads: [], reads: {}, presses: [], order: undefined }
export const app = store<App>(nothing)
/** The chats on the screen: the page's and a task in the panel. */
export const shown = new Set<string>()
const times = new Map<string, number>()
/** It is on the screen until what this returns is called. One can be there twice, while it goes from the panel to the page. */
export function onScreen(chat: string): () => void {
  times.set(chat, (times.get(chat) ?? 0) + 1)
  shown.add(chat)
  return () => { const left = times.get(chat)! - 1; if (left) times.set(chat, left); else { times.delete(chat); shown.delete(chat) } }
}

/** Someone else is here by now, and the answer isn't theirs. */
export class Over extends Error {}
/** Whoever signed in is here at once, also before what this device saved of them was read. */
const whoever = () => app.get().person || (me()?.person ?? "")
/** Asks for whoever is here now, also when that is only sent later, and gives nothing to anyone who comes after. */
export function asMe(): (...what: Parameters<typeof ask>) => Promise<unknown> {
  const person = whoever(), here = () => { if (whoever() !== person) throw new Over() }
  return async (...what) => {
    here()
    const answer = await ask(...what).catch((e) => { here(); throw e })
    here()
    return answer
  }
}
export const askMine = (...what: Parameters<typeof ask>): Promise<unknown> => asMe()(...what)

/**
 * What another version of the app saved. It may have left out what it didn't know, such as a message's files, and the server says only
 * what changed since. So it is shown, and all of it is loaded again: as the oldest there can be, it gives way to whatever comes.
 */
function another({ bots, chats, messages, ...rest }: AppState): AppState {
  const each = <T, U>(all: Record<string, T>, f: (x: T) => U) => Object.fromEntries(Object.entries(all).map(([id, x]) => [id, f(x)])), oldest = <T extends { n: number }>(x: T): T => ({ ...x, n: 0 }), had = Object.keys(messages)
  return { ...rest, bots: each(bots, oldest), chats: each(chats, oldest), messages: each(messages, (m) => m.map(oldest)), reload: had, old: had }
}
const onTheirWay = (all: Unsent[]): Unsent[] => all.map((u) => (u.how === "sending" ? { ...u, how: "unsure" } : u))
/** Puts the saved copy on the screen, `still` saying whose turn it is. An app without one starts empty, and says so by `listed`. `late`: what wasn't sent or told came after all. */
export async function open(person: string, still: () => boolean, late: () => void): Promise<void> {
  const slow = new Promise<undefined>((r) => setTimeout(r, 1000)), reading = saves.read(person), saved = await Promise.race([reading, slow])
  if (!still()) return
  // Nobody waits longer for the history, which the server has too. What wasn't sent, or read and not told, is only here.
  if (!saved) void reading.then((s) => {
    const more = onTheirWay(s?.unsent ?? []).filter((u) => !app.get().unsent.some((x) => x.id === u.id))
    const files = (s?.uploads ?? []).filter((u) => !app.get().uploads.some((x) => x.id === u.id)), reads = s?.head.reads ?? {}
    if (!(more.length || files.length || Object.keys(reads).length) || app.get().person !== person) return
    change((a) => ({ ...a, unsent: [...more, ...a.unsent], uploads: [...files, ...a.uploads], reads: { ...reads, ...Object.fromEntries(Object.entries(a.reads).filter(([c, r]) => !(reads[c]?.created! > r.created))) } }))
    late()
  })
  if (!saved) { app.set({ ...nothing, person }); return }
  const { head: { bots: were, chats, reload, old, gone, goneBots = [], person: _, by, ...head }, messages, unsent, uploads } = saved
  try {
    const bots = Object.fromEntries(Object.entries(were).map(([id, b]) => [id, parseBot(b)])) // an older version of the app saved less of each
    // A copy from an older version of the app, or half a one. Loading again costs less than an app that won't open.
    for (const c of Object.values(chats)) if (typeof c.active !== "number" || !Object.hasOwn(bots, c.bot)) throw new Error("not whole")
    const data = { bots, chats, messages, reload, old, gone, goneBots }, ours = by === saves.version
    app.set({ ...nothing, ...head, ...(ours ? {} : { listed: false }), models: head.models && parseModels(head.models), person, data: ours ? data : another(data), unsent: onTheirWay(unsent), uploads })
    if (!ours) for (const c of Object.keys(messages)) dirty.add(c) // so that a chat that isn't opened today is still loaded again after this version saved the copy
  } catch { app.set({ ...nothing, person, unsent: onTheirWay(unsent), uploads }) }
}
/** Nothing of this person stays on the device. */
export async function forget(): Promise<void> {
  clearTimeout(saving)
  saving = undefined
  dirty.clear()
  app.set(nothing)
  begun.clear()
  await saves.clear().catch(() => {})
}

// One tab saves, so that two never mix what they know. The others take over when it closes.
let mine = !("locks" in navigator)
if (!mine) void navigator.locks.request("fenir.saves", () => { mine = true; for (const c of Object.keys(app.get().data.messages)) dirty.add(c); save(); return new Promise(() => {}) }).catch(() => { mine = true })
const dirty = new Set<string>()
let saving: ReturnType<typeof setTimeout> | undefined
/** At most once a second, and when the browser has nothing better to do. */
function save(): void {
  if (!mine || saving !== undefined || !app.get().person) return
  saving = setTimeout(() => (window.requestIdleCallback ?? ((f: () => void) => setTimeout(f)))(saveNow, { timeout: 2000 }), 1000)
}
function saveNow(): void {
  if (!mine || (saving === undefined && !dirty.size)) return // what couldn't be saved before is tried once more when the page goes
  clearTimeout(saving)
  saving = undefined
  const { person, data: { messages, ...data }, unsent: _, uploads: _u, presses: _p, order: _o, ...rest } = app.get(), head: Head = { ...data, ...rest, person }
  if (!person) return
  const changed = [...dirty].map((c) => [c, messages[c]] as [string, Message[] | undefined])
  dirty.clear()
  void saves.write(head, changed).catch(() => { for (const [c] of changed) dirty.add(c) })
}
addEventListener("pagehide", saveNow)
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") saveNow() })

/** Whether this browser can't keep what wasn't sent. Then it is only on the page. */
export const unkept = store(false)
export function change(f: (a: App) => App): void {
  const before = app.get(), after = f(before)
  if (after === before) return
  app.set(after)
  if (after.data.messages !== before.data.messages) for (const c of new Set([...Object.keys(before.data.messages), ...Object.keys(after.data.messages)])) if (before.data.messages[c] !== after.data.messages[c]) dirty.add(c)
  if (after.unsent !== before.unsent && after.person) void saves.writeUnsent(after.person, before.unsent, after.unsent).then(() => unkept.set(false), () => unkept.set(true)) // at once: only this device has them
  save()
}

/** Up to when a chat was read, on any device, or on this one a moment ago. */
export const readUpTo = (a: App, c: Chat): number => Math.max(c.read ?? 0, a.reads[c.id]?.created ?? 0) // a copy that was saved before this was kept has none
/** Whether its last answer was read nowhere yet. */
export const isUnread = (a: App, c: Chat): boolean => (c.answered ?? 0) > readUpTo(a, c)
const without = <T>(all: Record<string, T>, key: string): Record<string, T> => Object.fromEntries(Object.entries(all).filter(([k]) => k !== key))

/** Without those that wait on the server by now. */
const notThere = (unsent: Unsent[], { waiting }: Chat): Unsent[] => (waiting && unsent.some((u) => waiting.some((w) => w.id === u.id)) ? unsent.filter((u) => !waiting.some((w) => w.id === u.id)) : unsent)

/** Called with each bot that is gone from now on, however this device came to know of it. */
export function onGoneBot(f: (bot: string) => void): void {
  let had = app.get().data.goneBots
  app.on(() => {
    const now = app.get().data.goneBots
    if (now === had) return
    const news = now.filter((b) => !had.includes(b))
    had = now
    for (const b of news) f(b)
  })
}

/** What didn't go away with something that was deleted. */
export const left = store("")
/** What came over the connection, in order. Several at once are one drawing. */
export function take(updates: { place?: string; update: Update }[]): void {
  change((a) => {
    let { data, place, reads, unsent, listed, older } = a
    for (const { place: at, update: u } of updates) {
      data = apply(data, u)
      place = at ?? place
      if (u.kind === "start" || u.kind === "start-over" || u.kind === "far-behind") listed = false
      if (u.kind === "start") begins = true
      if (u.kind === "start-over") older = {}
      if (u.kind === "message") {
        const { id } = u.message
        if (unsent.some((x) => x.id === id)) unsent = unsent.filter((x) => x.id !== id)
      }
      if (u.kind === "chat") unsent = notThere(unsent, u.chat)
      if (u.kind === "gone" && Object.hasOwn(reads, u.chat)) reads = without(reads, u.chat)
    }
    return { ...a, data, place, reads, unsent, listed, older }
  })
}
export const putBots = (bots: Bot[]): void => change((a) => ({ ...a, data: bots.reduce((s, bot) => apply(s, { kind: "bot", bot }), a.data) }))
/**
 * A chat's messages can come before the server begins to say what changes, and miss what came in between. Whatever
 * happens in a chat also changes the chat, so one that is newer than all of its messages here is loaded again.
 */
let begins = false
const wentOn = (data: AppState, chats: Chat[]): AppState => {
  const more = chats.filter((c) => Object.hasOwn(data.messages, c.id) && !data.reload.includes(c.id) && data.messages[c.id]!.every((m) => m.n < c.n)).map((c) => c.id)
  return more.length ? { ...data, reload: [...data.reload, ...more], old: [...new Set([...data.old, ...more])] } : data
}
export const putChat = (chat: Chat): void => change((a) => ({ ...a, data: apply(a.data, { kind: "chat", chat }), unsent: notThere(a.unsent, chat) }))
export const putMessage = (message: Message): void => take([{ update: { kind: "message", message } }])
/** A page of the list. After the first one, what else was known may have changed or gone since, and comes back with its own page. */
export function putChats(chats: Chat[], next: string | null, first: boolean): void {
  change((a) => {
    let { data } = a
    if (first && !a.listed) {
      const oldest = next === null ? 0 : Math.min(...chats.filter((c) => c.kind === "session").map((c) => c.active)), has = new Set(chats.map((c) => c.id))
      // The first page has all open tasks, and none that has ended. So one that was open here has ended or is gone, and is asked for by itself.
      const stay = (c: Chat) => c.kind === "task" || has.has(c.id) || shown.has(c.id) || (next !== null && c.active >= oldest) || a.unsent.some((u) => u.chat === c.id)
      const kept = Object.values(data.chats).filter(stay)
      if (kept.length !== Object.keys(data.chats).length) data = { ...data, chats: Object.fromEntries(kept.map((c) => [c.id, c])) }
    }
    // All at once: one by one, each would copy the whole list.
    const some = chats.filter((c) => !data.gone.includes(c.id) && !((data.chats[c.id]?.n ?? -1) >= c.n))
    if (some.length) data = { ...data, chats: { ...data.chats, ...Object.fromEntries(some.map((c) => [c.id, c])) } }
    if (first && begins) { begins = false; data = wentOn(data, chats) }
    return { ...a, data, next, listed: first ? true : a.listed }
  })
}
/** A task that a bot does, or that it handed to another one. */
export const isTaskOf = (c: Chat, bot: string): boolean => c.kind === "task" && (c.bot === bot || c.task?.giver === bot)
/** A page of a bot's tasks, after the one with `below`. `known`: those that were here when it was asked for. What it should have and hasn't is gone. */
export function putTasks(bot: string, tasks: Chat[], next: string | null, below: number, known: ReadonlySet<string>): void {
  const has = new Set(tasks.map((c) => c.id)), least = next === null ? 0 : Math.min(...tasks.map((c) => c.active))
  change((a) => {
    const kept = Object.values(a.data.chats).filter((c) => !(isTaskOf(c, bot) && known.has(c.id) && !has.has(c.id) && !shown.has(c.id) && c.active > least && c.active < below))
    const chats = Object.fromEntries(kept.map((c) => [c.id, c]))
    for (const c of tasks) if (!a.data.gone.includes(c.id) && !((chats[c.id]?.n ?? -1) >= c.n)) chats[c.id] = c
    return { ...a, data: { ...a.data, chats } }
  })
}
export function putMessages(chat: string, messages: Message[], next: string | null, page: "latest" | "older"): void {
  change((a) => {
    const known = Object.hasOwn(a.older, chat) && !a.data.old.includes(chat)
    // Without a hole before them, older ones that are here already stay, and so does where they end.
    const data = loaded(a.data, chat, messages, page)
    // An empty one is known too, or nothing would say when it has to be loaded again.
    return { ...a, data: Object.hasOwn(data.messages, chat) || data.gone.includes(chat) ? data : { ...data, messages: { ...data.messages, [chat]: [] } }, older: { ...a.older, [chat]: page === "latest" && known ? a.older[chat]! : next } }
  })
}
/** Someone has read this answer here. */
export const putRead = (chat: string, read: Read): void => change((a) => ({ ...a, reads: { ...a.reads, [chat]: read } }))
/** The server knows of it by now, or never will. What was read stays read, also when an older copy of the chat is still on its way. */
export const told = (chat: string, read: Read, known: boolean): void => change((a) => {
  const c = a.data.chats[chat], reads = a.reads[chat]?.message === read.message ? without(a.reads, chat) : a.reads
  return { ...a, reads, data: known && c && (c.read ?? 0) < read.created ? { ...a.data, chats: { ...a.data.chats, [chat]: { ...c, read: read.created } } } : a.data }
})

/** How often the server has said what is pinned. What was asked for before the last time is older than that. */
export const heard = { pins: 0 }
export const putPins = (pins: Choice[]): void => { heard.pins++; change((a) => (a.models ? { ...a, models: { ...a.models, pins } } : a)) }
/** With what was pressed since. */
export const pinned = (pins: Choice[], presses: Press[]): Choice[] => presses.reduce((all, { model, on }) => (!on ? all.filter((p) => !same(p, model)) : all.some((p) => same(p, model)) ? all : [...all, model]), pins)

/** A chat, also one that is only here so far. */
export function chatIn(a: App, id: string): Chat | undefined {
  const have = Object.hasOwn(a.data.chats, id) ? a.data.chats[id] : undefined
  if (have) return have
  const first = a.unsent.find((u) => u.chat === id && u.make)
  if (!first) return undefined
  // The same one each time, or it would look like a change.
  let c = begun.get(id)
  if (!c) begun.set(id, c = { id, bot: first.make!.bot, kind: "session", n: -1, title: lineOf(first.text) || first.files?.[0]?.name || "", model: first.make!.model ?? null, created: first.created, active: first.created, doing: "nothing", ended: null, read: 0, answered: null })
  return c
}
const begun = new Map<string, Chat>()
const lineOf = (text: string) => text.trim().split("\n", 1)[0]!.slice(0, 60)
let sessionsOf: { chats: App["data"]["chats"]; unsent: Unsent[]; all: Chat[] } | undefined
/** The one used last first. */
export function sessions(a: App): Chat[] {
  if (sessionsOf?.chats === a.data.chats && sessionsOf.unsent === a.unsent) return sessionsOf.all
  const here = [...new Set(a.unsent.filter((u) => u.make && !Object.hasOwn(a.data.chats, u.chat)).map((u) => u.chat))].map((c) => chatIn(a, c)!)
  const all = [...here, ...Object.values(a.data.chats).filter((c) => c.kind === "session")].sort((x, y) => y.active - x.active || (x.id < y.id ? 1 : -1))
  // The same list again if nothing in it changed, so that it isn't drawn for every other chat's news.
  if (sessionsOf && all.length === sessionsOf.all.length && all.every((c, i) => c === sessionsOf!.all[i])) sessionsOf = { ...sessionsOf, chats: a.data.chats, unsent: a.unsent }
  else sessionsOf = { chats: a.data.chats, unsent: a.unsent, all }
  return sessionsOf.all
}
/** As the person put them, and then the oldest first, so that a new one moves none of the others. */
export function inOrder({ data: { bots }, order }: Pick<App, "data" | "order">): Bot[] {
  const at = (b: Bot) => { const i = order?.indexOf(b.id) ?? -1; return i >= 0 ? i : order ? Infinity : b.place ?? Infinity }
  return Object.values(bots).sort((x, y) => (at(x) === at(y) ? x.created - y.created || (x.id < y.id ? -1 : 1) : at(x) - at(y)))
}
const noMessages: Message[] = []
/** The answer that is on its way there. */
export const writingIn = (a: App, chat: string): string | undefined => messagesIn(a, chat).findLast((m) => m.from === "model" && m.state === "writing")?.id
/** How many files are still on their way that an answer in this chat waits for. */
export const waitsFor = (all: Message[]): number => {
  let n = 0
  for (const m of all.toReversed()) { if (m.from === "model") break; if (m.from === "person") for (const f of m.files ?? []) if (f.state === "arriving" || f.state === "stalled" || f.state === "reading") n++ }
  return n
}
export const messagesIn = (a: App, chat: string): Message[] => (Object.hasOwn(a.data.messages, chat) ? a.data.messages[chat]! : noMessages)
export const modelFor = (a: App, chat: Chat | undefined, bot: Bot | undefined): Choice | null => chat?.model ?? bot?.model ?? null
export const same = (x: ModelRef | null | undefined, y: ModelRef | null | undefined): boolean => x?.account === y?.account && x?.model === y?.model
export const sameChoice = (x: Choice | null | undefined, y: Choice | null | undefined): boolean => same(x, y) && x?.effort === y?.effort && !!x?.fast === !!y?.fast
/** Whose account a model is on: "Home server", or "Home server, from Ana". */
export const accountOf = (m: Offered): string => (m.from === null ? m.accountName : `${m.accountName}, from ${m.from}`)
export const nameOf = (models: Models | undefined, ref: ModelRef): string => { const m = models?.models.find((m) => same(m.ref, ref)); return m ? madeBy(m).name : ref.model }
/** OpenRouter's names begin with who made the model: "DeepSeek: DeepSeek V4". */
export const madeBy = (m: Offered): { name: string; maker: string } => { const [, maker = "", name = m.name] = /^([^:]{1,40}): (.+)$/.exec(m.name) ?? []; return { name, maker } }
