// What the app knows of a person's bots and chats. Everything shown comes from here, never straight from an
// answer, so a slow or lost connection changes how new it is and not whether it's there.
import { apply, emptyState, loaded, type AppState, type Bot, type Chat, type Message, type Models, type ModelRef, type Update } from "@fenir/protocol"
import { store } from "../store.ts"
import * as saves from "./saves.ts"
import type { Head, Unsent } from "./saves.ts"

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
  /** Chats with an answer that nobody has seen. */
  unread: string[]
}
const nothing: App = { person: "", data: emptyState, place: undefined, listed: false, next: null, older: {}, models: undefined, unsent: [], unread: [] }
export const app = store<App>(nothing)
/** The chat on the screen. */
export const shown = { chat: undefined as string | undefined }

/** Puts the saved copy on the screen. An app without one starts empty, and says so by `listed`. */
export async function open(person: string): Promise<void> {
  const slow = new Promise<undefined>((r) => setTimeout(r, 1000)), saved = await Promise.race([saves.read(person), slow])
  if (!saved) { app.set({ ...nothing, person }); return }
  const { head: { bots, chats, reload, old, gone, person: _, ...head }, messages, unsent } = saved
  try {
    // A copy from an older version of the app, or half a one. Loading again costs less than an app that won't open.
    for (const c of Object.values(chats)) if (typeof c.active !== "number" || !Object.hasOwn(bots, c.bot)) throw new Error("not whole")
    app.set({ ...nothing, ...head, person, data: { bots, chats, messages, reload, old, gone }, unsent: unsent.map((u) => (u.how === "sending" ? { ...u, how: "unsure" } : u)) })
  } catch { app.set({ ...nothing, person, unsent: Array.isArray(unsent) ? unsent : [] }) }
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
  if (saving === undefined) return
  clearTimeout(saving)
  saving = undefined
  const { person, data: { messages, ...data }, unsent: _, ...rest } = app.get(), head: Head = { ...data, ...rest, person }
  if (!person) return
  const changed = [...dirty].map((c) => [c, messages[c]] as [string, Message[] | undefined])
  dirty.clear()
  void saves.write(head, changed).catch(() => { for (const [c] of changed) dirty.add(c) })
}
addEventListener("pagehide", saveNow)
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") saveNow() })

export function change(f: (a: App) => App): void {
  const before = app.get(), after = f(before)
  if (after === before) return
  app.set(after)
  if (after.data.messages !== before.data.messages) for (const c of new Set([...Object.keys(before.data.messages), ...Object.keys(after.data.messages)])) if (before.data.messages[c] !== after.data.messages[c]) dirty.add(c)
  if (after.unsent !== before.unsent && after.person) void saves.writeUnsent(after.person, after.unsent).catch(() => {}) // at once: only this device has them
  save()
}

/** Whether an answer ended that nobody saw here. The server doesn't know who looked, so each device keeps that itself. */
function isNews(was: Chat | undefined, c: Chat): boolean {
  if (!c.ended || c.doing !== "nothing" || (was && was.n >= c.n)) return false
  return !(shown.chat === c.id && document.visibilityState === "visible") && (!was || was.doing !== "nothing" || was.active !== c.active)
}

/** What came over the connection, in order. Several at once are one drawing. */
export function take(updates: { place?: string; update: Update }[]): void {
  change((a) => {
    let { data, place, unread, unsent, listed, older } = a
    for (const { place: at, update: u } of updates) {
      if (u.kind === "chat" && isNews(data.chats[u.chat.id], u.chat)) unread = [...unread.filter((c) => c !== u.chat.id), u.chat.id]
      data = apply(data, u)
      place = at ?? place
      if (u.kind === "start" || u.kind === "start-over" || u.kind === "far-behind") listed = false
      if (u.kind === "start-over") { older = {}; unread = [] }
      if (u.kind === "message") {
        const { id } = u.message
        if (unsent.some((x) => x.id === id)) unsent = unsent.filter((x) => x.id !== id)
      }
      if (u.kind === "gone") unread = unread.filter((c) => c !== u.chat)
    }
    return { ...a, data, place, unread, unsent, listed, older }
  })
}
export const putBots = (bots: Bot[]): void => change((a) => ({ ...a, data: bots.reduce((s, bot) => apply(s, { kind: "bot", bot }), a.data) }))
export const putChat = (chat: Chat): void => change((a) => ({ ...a, data: apply(a.data, { kind: "chat", chat }) }))
export const putMessage = (message: Message): void => take([{ update: { kind: "message", message } }])
/** A page of the list. After the first one, what else was known may have changed or gone since, and comes back with its own page. */
export function putChats(chats: Chat[], next: string | null, first: boolean): void {
  change((a) => {
    let { data } = a
    if (first && !a.listed) {
      const oldest = next === null ? 0 : Math.min(...chats.filter((c) => c.kind === "session").map((c) => c.active)), has = new Set(chats.map((c) => c.id))
      const stay = (c: Chat) => has.has(c.id) || c.id === shown.chat || (next !== null && c.active >= oldest) || a.unsent.some((u) => u.chat === c.id)
      const kept = Object.values(data.chats).filter(stay)
      if (kept.length !== Object.keys(data.chats).length) data = { ...data, chats: Object.fromEntries(kept.map((c) => [c.id, c])) }
    }
    // All at once: one by one, each would copy the whole list.
    const some = chats.filter((c) => !data.gone.includes(c.id) && !((data.chats[c.id]?.n ?? -1) >= c.n))
    // One that this device never heard of was no news before either, or a new device would mark them all.
    const news = some.filter((c) => a.data.chats[c.id] && isNews(a.data.chats[c.id], c)).map((c) => c.id)
    if (some.length) data = { ...data, chats: { ...data.chats, ...Object.fromEntries(some.map((c) => [c.id, c])) } }
    return { ...a, data, next: first && a.listed ? a.next : next, listed: first ? true : a.listed, unread: news.length ? [...new Set([...a.unread, ...news])] : a.unread }
  })
}
export function putMessages(chat: string, messages: Message[], next: string | null, page: "latest" | "older"): void {
  change((a) => {
    const known = Object.hasOwn(a.older, chat) && !a.data.old.includes(chat)
    // Without a hole before them, older ones that are here already stay, and so does where they end.
    return { ...a, data: loaded(a.data, chat, messages, page), older: { ...a.older, [chat]: page === "latest" && known ? a.older[chat]! : next } }
  })
}
export const seen = (chat: string): void => change((a) => (a.unread.includes(chat) ? { ...a, unread: a.unread.filter((c) => c !== chat) } : a))

/** A chat, also one that is only here so far. */
export function chatIn(a: App, id: string): Chat | undefined {
  const have = Object.hasOwn(a.data.chats, id) ? a.data.chats[id] : undefined
  if (have) return have
  const first = a.unsent.find((u) => u.chat === id && u.make)
  if (!first) return undefined
  // The same one each time, or it would look like a change.
  let c = begun.get(id)
  if (!c) begun.set(id, c = { id, bot: first.make!.bot, kind: "session", n: -1, title: lineOf(first.text), model: first.make!.model ?? null, created: first.created, active: first.created, doing: "nothing", ended: null })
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
const noMessages: Message[] = []
export const messagesIn = (a: App, chat: string): Message[] => (Object.hasOwn(a.data.messages, chat) ? a.data.messages[chat]! : noMessages)
export const modelFor = (a: App, chat: Chat | undefined, bot: Bot | undefined): ModelRef | null => chat?.model ?? bot?.model ?? null
export const same = (x: ModelRef | null | undefined, y: ModelRef | null | undefined): boolean => x?.account === y?.account && x?.model === y?.model
export const nameOf = (models: Models | undefined, ref: ModelRef): string => models?.models.find((m) => same(m.ref, ref))?.name ?? ref.model
