// What a person's bots remember. The first page of each is kept on this device, so it is there at once. What the person
// saves or corrects shows at once too, and is kept here until the server has it.
import { integer, object, parseForgetPlaces, parseMemories, parseMemory, parseNext, text, type ForgetPlaces, type Memory } from "@fenir/protocol"
import { useEffect } from "react"
import { me } from "../me.ts"
import { NoAnswer, Refused } from "../server.ts"
import { kept, store, useStore } from "../store.ts"
import { line, onUpdate } from "./connection.ts"
import { newId } from "./send.ts"
import { app, asMe, askMine, onGoneBot, Over } from "./state.ts"

type Page = { all: Memory[]; next: string | null }
/** Something to save, or in place of `old`. Its ID stays the same however often it is sent, so it is saved once. `message`: where it comes from. */
export type Change = { id: string; bot: string; text: string; created: number; how: "saving" | "waits" | "refused"; old?: string; chat?: string; message?: string; why?: string }
type All = { pages: Record<string, Page>; changes: Change[] }

const file = "fenir.memories", person = () => me()?.person, none: All = { pages: {}, changes: [] }
function read(): All {
  try {
    const x = object(JSON.parse(kept.get(file)!), "memories")
    if (x.person !== person()) return none
    return { pages: Object.fromEntries(Object.entries(object(x.pages, "pages")).map(([bot, p]) => [bot, { all: parseMemories({ memories: object(p, "page").all }), next: parseNext(p) }])), changes: x.changes as Change[] }
  } catch { return none }
}
const memories = store<All>(none)
/** A page that is saved ends where the first one ends. */
const first = 50, cut = (p: Page): Page => (p.all.length > first ? { all: p.all.slice(0, first), next: p.all[first - 1]!.id } : p)
function put(f: (all: All) => All): void {
  const now = f(memories.get())
  memories.set(now)
  if (!person()) return
  const saved = f(read()) // another tab may have written others
  kept.set(file, JSON.stringify({ person: person(), pages: Object.fromEntries(Object.entries(saved.pages).map(([b, p]) => [b, cut(p)])), changes: saved.changes }))
}
const putPage = (bot: string, f: (p: Page) => Page) => put((all) => (Object.hasOwn(all.pages, bot) ? { ...all, pages: { ...all.pages, [bot]: f(all.pages[bot]!) } } : all))
const gone = (bot: string) => app.get().data.goneBots.includes(bot)
const swap = (id: string, c: Change | undefined) => put((all) => ({ ...all, changes: all.changes.flatMap((x) => (x.id !== id ? [x] : c ? [c] : [])) }))

/** Whoever is here now goes on with their own. */
export function beginMemories(): void {
  const all = read()
  memories.set({ ...all, changes: all.changes.map((c) => (c.how === "saving" ? { ...c, how: "waits" } : c)) }) // whether it arrived isn't known
  for (const b of Object.keys(all.pages)) old.add(b)
}
export function endMemories(): void { memories.set(none); forgotten.set([]); unsure.set([]); for (const t of ends) clearTimeout(t); ends.clear(); delete left.at; old.clear(); running.clear(); sending.clear(); clearTimeout(later); clearTimeout(retry) }

const shown = new Map<string, number>(), old = new Set<string>(), running = new Map<string, Promise<void>>()
let retry: ReturnType<typeof setTimeout> | undefined
/** As much as was here before, from the start. */
function load(bot: string): Promise<void> {
  const have = running.get(bot)
  if (have) return have
  const p = (async () => {
    const ask = asMe()
    while (old.has(bot) || !Object.hasOwn(memories.get().pages, bot)) {
      old.delete(bot)
      const all: Memory[] = []
      let next: string | null = null
      do {
        const x = await ask("GET", `/v1/bots/${bot}/memory${next ? `?before=${next}` : ""}`)
        all.push(...parseMemories(x))
        next = parseNext(x)
      } while (next && all.length < (memories.get().pages[bot]?.all.length ?? 0)) // more may have come meanwhile
      if (gone(bot)) return
      put((a) => ({ ...a, pages: { ...a.pages, [bot]: { all, next } } }))
    }
  })().catch((e) => {
    if (e instanceof Over) return
    old.add(bot)
    if (e instanceof Refused && e.status === 404) return // the bot is gone
    if (!(e instanceof NoAnswer || e instanceof Refused)) console.error(e)
    clearTimeout(retry)
    retry = setTimeout(bring, 4000)
  }).finally(() => { if (running.get(bot) === p) running.delete(bot) })
  running.set(bot, p)
  return p
}
function bring(): void { if (line.get().on && app.get().person) for (const [bot, n] of shown) if (n && (old.has(bot) || !Object.hasOwn(memories.get().pages, bot))) void load(bot) }
/** The next ones, further back. */
export async function further(bot: string): Promise<void> {
  const before = memories.get().pages[bot]?.next
  if (!before) return
  const x = await askMine("GET", `/v1/bots/${bot}/memory?before=${before}`)
  putPage(bot, (p) => (p.next === before ? { all: [...p.all, ...parseMemories(x)], next: parseNext(x) } : p))
}
export const search = async (bot: string, words: string): Promise<Memory[]> => parseMemories(await askMine("GET", `/v1/bots/${bot}/memory?words=${encodeURIComponent(words)}`))

const sending = new Set<string>()
let later: ReturnType<typeof setTimeout> | undefined, tries = 0
async function send(id: string): Promise<void> {
  const c = memories.get().changes.find((x) => x.id === id)
  if (!c || sending.has(id)) return
  sending.add(id)
  swap(id, { ...c, how: "saving" })
  try {
    const { bot, text, message } = c, ask = asMe()
    const m = parseMemory(object(c.old === undefined ? await ask("POST", `/v1/bots/${bot}/memory`, { id, text, ...(message === undefined ? {} : { message }) }) : await ask("PATCH", `/v1/bots/${bot}/memory/${c.old}`, { id, text }), "answer").memory)
    tries = 0
    for (const f of [...answered]) f(id, m)
    if (running.has(bot)) old.add(bot) // the list that is on its way can be from before this
    putPage(bot, (p) => ({ ...p, all: [m, ...p.all.filter((x) => x.id !== m.id && x.id !== c.old)] }))
    swap(id, undefined)
  } catch (e) {
    if (e instanceof Over) return
    if (e instanceof Refused && e.status < 500) { swap(id, { ...c, how: "refused", why: e.status === 404 ? "What this belongs to isn’t there any more." : e.message }); return }
    if (!(e instanceof NoAnswer || e instanceof Refused)) console.error(e)
    swap(id, { ...c, how: "waits" })
    clearTimeout(later)
    later = setTimeout(goOn, Math.min(30_000, 2000 * 2 ** tries++))
  } finally { sending.delete(id) }
}
function goOn(): void { if (line.get().on && app.get().person) for (const c of memories.get().changes) if (c.how === "waits") void send(c.id) }
/** Who wants to know what became of a change. */
const answered = new Set<(id: string, m: Memory) => void>()
export const onSaved = (f: (id: string, m: Memory) => void): (() => void) => { answered.add(f); return () => { answered.delete(f) } }

/** Gives its ID. */
export function remember(c: Pick<Change, "bot" | "text" | "old" | "chat" | "message">): string {
  const id = newId()
  put((all) => ({ ...all, changes: [{ ...c, text: c.text.replace(/\s+/g, " ").trim(), id, created: Date.now(), how: "saving" }, ...all.changes] }))
  void send(id)
  return id
}
export const letGoOfChange = (id: string): void => swap(id, undefined)
/** Takes back that something was remembered. What it had replaced holds again. */
export async function undo(bot: string, memory: string): Promise<void> {
  await askMine("POST", `/v1/bots/${bot}/memory/${memory}/undo`)
  putPage(bot, (p) => ({ ...p, all: p.all.filter((m) => m.id !== memory) }))
  old.add(bot)
  bring()
}

/** Forgotten here a moment ago. Its words stay only in this tab, and only as long as it can be taken back. */
export type Forgotten = { memory: Memory; bot: string; forget: string; until: number }
const forgotten = store<readonly Forgotten[]>([])
/** When each can’t be taken back any more. */
const ends = new Set<ReturnType<typeof setTimeout>>()
const drop = (forget: string) => forgotten.set(forgotten.get().filter((f) => f.forget !== forget))
export const useForgotten = (bot: string): Forgotten[] => useStore(forgotten, (all) => all).filter((f) => f.bot === bot)
type Places = ForgetPlaces["places"]
/** What someone had searched and unticked when they went to look at one, for when they come back. */
export const left: { at?: { bot: string; memory: string; words: string; off: readonly string[] } } = {}
/** Asked to be forgotten, and no answer came. It can be gone already, so it stays in the list until the server says. */
const unsure = store<readonly { bot: string; memory: Memory }[]>([])
export const useUnsure = (bot: string): Memory[] => useStore(unsure, (all) => all).flatMap((u) => (u.bot === bot ? [u.memory] : []))
export const sure = (memory: string): void => { if (unsure.get().some((u) => u.memory.id === memory)) unsure.set(unsure.get().filter((u) => u.memory.id !== memory)) }
/** Where else it was said, for the person to look over before it is forgotten. */
export const placesOf = async (bot: string, memory: string): Promise<ForgetPlaces> => parseForgetPlaces(await askMine("GET", `/v1/bots/${bot}/memory/${memory}/places`))
/** `keep`: the places that aren't about it. Asked again, the server says the same, so a lost answer does no harm. */
export async function forget(bot: string, m: Memory, keep: Places): Promise<void> {
  unsure.set([...unsure.get().filter((u) => u.memory.id !== m.id), { bot, memory: m }])
  const x = object(await askMine("DELETE", `/v1/bots/${bot}/memory/${m.id}`, keep.length ? { keep: keep.map(({ message, start, length }) => ({ message, start, length })) } : undefined).catch((e) => { if (!(e instanceof NoAnswer)) sure(m.id); throw e }), "answer")
  if (x.until !== null) {
    const f = { memory: m, bot, forget: text(x.forget, "forget"), until: integer(x.until, "until") }
    forgotten.set([...forgotten.get().filter((o) => o.memory.id !== m.id), f])
    const t = setTimeout(() => { ends.delete(t); drop(f.forget) }, Math.max(0, f.until - Date.now()))
    ends.add(t)
  }
  sure(m.id)
  putPage(bot, (p) => ({ ...p, all: p.all.filter((o) => o.id !== m.id) }))
  old.add(bot) // others from the same words may have gone with it, also from the saved copy
  void load(bot)
}
/** All of it holds again, and is read again. */
export async function undoForget(bot: string, forget: string): Promise<void> {
  await askMine("POST", `/v1/bots/${bot}/forgets/${forget}/undo`)
  const m = forgotten.get().find((f) => f.forget === forget)?.memory
  if (m) putPage(bot, (p) => ({ ...p, all: among(p.all, [m]) }))
  drop(forget)
  old.add(bot)
  bring()
}
/** These where they were among the others, the newest first. One that is there already stays as it is. */
export const among = (all: Memory[], some: Memory[]): Memory[] => some.reduce((list, m) => { if (list.some((o) => o.id === m.id)) return list; const i = list.findIndex((o) => o.created <= m.created); return i < 0 ? [...list, m] : [...list.slice(0, i), m, ...list.slice(i)] }, all)

line.on(() => { goOn(); bring() })
onUpdate((u) => {
  if (!(u.kind === "start" || u.kind === "start-over" || u.kind === "far-behind" || u.kind === "gone" || (u.kind === "changed" && u.what === "memory"))) return
  for (const bot of [...Object.keys(memories.get().pages), ...running.keys()]) old.add(bot)
  bring()
})
onGoneBot((bot) => { unsure.set(unsure.get().filter((u) => u.bot !== bot)); forgotten.set(forgotten.get().filter((f) => f.bot !== bot)); put(({ pages: { [bot]: _, ...pages }, changes }) => ({ pages, changes: changes.filter((c) => c.bot !== bot) })) })

/** `page`: undefined until it came for the first time. */
export function useMemories(bot: string): { page: Page | undefined; changes: Change[] } {
  useEffect(() => {
    shown.set(bot, (shown.get(bot) ?? 0) + 1)
    bring()
    return () => { shown.set(bot, shown.get(bot)! - 1) }
  }, [bot])
  const page = useStore(memories, (all) => all.pages[bot]), changes = useStore(memories, (all) => all.changes)
  return { page, changes: changes.filter((c) => c.bot === bot) }
}
export const useChange = (id: string | undefined): Change | undefined => useStore(memories, (all) => (id === undefined ? undefined : all.changes.find((c) => c.id === id)))
/** What still has to be saved from a message, by its ID. */
export const useWaiting = (message: string): string | undefined => useStore(memories, (all) => all.changes.find((c) => c.message === message)?.id)
