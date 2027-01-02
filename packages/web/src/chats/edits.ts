// What a person is changing about a bot or about themselves. It is kept on this device until the server has it, so it
// outlives a reload and a lost connection, and what another device changes meanwhile never takes the place of it.
import { faceColors, object, parseBot, parseBots, shapes, text, type Bot, type Choice, type Look } from "@fenir/protocol"
import { me } from "../me.ts"
import { NoAnswer, Refused } from "../server.ts"
import { lists, put, refresh } from "../settings/lists.ts"
import { kept, store, useStore } from "../store.ts"
import { line } from "./connection.ts"
import { app, asMe, change, inOrder, onGoneBot, Over, putBots } from "./state.ts"

/** `was`: what the server had when it began. `how`: still being written, on its way, or waiting for the connection. `why`: what the server had against it. */
export type Edit = { was: string; text: string; how: "written" | "saving" | "waits"; why?: string }
export type Field = "name" | "face" | "personality" | "instructions" | "notices" | "browser" | "web" | "commands" | "administers" | "taskModel"
/** What is changed: "profile", the order of the bots, or a field of one bot. "new" is a bot that isn't made yet, and never goes out by itself. */
export type Key = "profile" | "order" | "new" | `${string} ${Field}`
type All = Record<string, Edit>

const file = "fenir.edits", person = () => me()?.person
const read = (): All => { try { const x = JSON.parse(kept.get(file)!); return x.person === person() ? x.edits : {} } catch { return {} } }
const edits = store<All>({})
// Every list of bots follows it.
edits.on(() => { const order = edits.get().order?.text; if (order !== app.get().order?.join(" ")) change((a) => ({ ...a, order: order?.split(" ") })) })
function set(key: Key, e: Edit | undefined): void {
  const swap = ({ [key]: _, ...rest }: All): All => (e ? { ...rest, [key]: e } : rest)
  edits.set(swap(edits.get()))
  kept.set(file, JSON.stringify({ person: person(), edits: swap(read()) })) // another tab may have written others
}
/** Whoever is here now goes on with their own. */
export function beginEdits(): void {
  // Whether what was on its way arrived isn't known, and sending it again changes nothing if it did.
  // A face that there isn't any more would take away the one that the bot has now.
  const of = Object.entries(read()).filter(([k, e]) => !(k.endsWith(" face") && e.text && !faceIn(e.text)))
  edits.set(Object.fromEntries(of.map(([k, e]) => [k, e.how === "saving" ? { ...e, how: "waits" } : e])))
  running.clear()
}
export const endEdits = (): void => { edits.set({}); running.clear(); clearTimeout(later) }

export const faceIn = (x: string): Look | null => { const [shape, color] = x.split(" "), s = shapes.find((s) => s === shape), c = faceColors.find((c) => c === color); return s ? { shape: s, color: c ?? null } : null }
export const faceAs = (f: Look | null): string => (f ? [f.shape, ...(f.color ? [f.color] : [])].join(" ") : "")
/** Nothing: none of its own. */
export const modelIn = (x: string): Choice | null => (x ? JSON.parse(x) as Choice : null)
export const modelAs = (c: Choice | null | undefined): string => (c ? JSON.stringify({ account: c.account, model: c.model, effort: c.effort, fast: c.fast }) : "")
const parts = (key: Key) => key.split(" ") as [string, Field]
const inBot = (b: Bot, f: Field): string => (f === "face" ? faceAs(b.face) : f === "notices" || f === "browser" || f === "web" || f === "administers" ? String(b[f]) : f === "taskModel" ? modelAs(b.taskModel) : b[f])
/** What the server had last. Undefined if that hasn't come yet. */
function saved(key: Key, bots: Record<string, Bot>): string | undefined {
  if (key === "new") return ""
  if (key === "profile") return lists.get().profile
  if (key === "order") return inOrder({ data: { ...app.get().data, bots }, order: undefined }).map((b) => b.id).join(" ")
  const [bot, field] = parts(key)
  return Object.hasOwn(bots, bot) ? inBot(bots[bot]!, field) : undefined
}
const now = (key: Key) => saved(key, app.get().data.bots)

/** Saves it, and gives what the server made of it, which another device can have changed again by now. */
async function send(key: Key, { text: to, was }: Edit, ask: ReturnType<typeof asMe>): Promise<string> {
  if (key === "profile") { const now = text(object(await ask("PUT", "/v1/profile", { text: to, was }), "answer").text, "text"); put("profile", () => now); refresh("profile"); return now }
  if (key === "order") { const all = parseBots(await ask("PUT", "/v1/bots/order", { bots: to.split(" ") })); putBots(all); return all.map((b) => b.id).join(" ") }
  const [bot, field] = parts(key), isText = field === "personality" || field === "instructions"
  const value = field === "face" ? faceIn(to) : field === "notices" || field === "browser" || field === "web" || field === "administers" ? to === "true" : field === "taskModel" ? modelIn(to) : to
  const b = parseBot((await ask("PATCH", `/v1/bots/${bot}`, { [field]: value, ...(isText ? { was: { [field]: was } } : {}) }) as { bot: unknown }).bot)
  putBots([b])
  return inBot(b, field)
}
const running = new Set<Key>()
let later: ReturnType<typeof setTimeout> | undefined, tries = 0
export async function save(key: Key): Promise<void> {
  const first = edits.get()[key]
  if (!first || key === "new") return
  set(key, { was: first.was, text: first.text, how: "saving" })
  if (running.has(key)) return // it goes on with this one
  running.add(key)
  const ask = asMe()
  try {
    for (;;) {
      const e = edits.get()[key]
      if (e?.how !== "saving") break
      const has = await send(key, e, ask)
      tries = 0
      const then = edits.get()[key]
      if (then) set(key, then.text === e.text ? undefined : { ...then, was: has })
    }
  } catch (e) {
    if (e instanceof Over) return
    const then = edits.get()[key]
    if (!then) return
    const refused = e instanceof Refused && e.status < 500 && e.status !== 408 && e.status !== 429 // those two pass, such as from a proxy that is busy
    if (refused && (e.status === 404 || key === "order")) set(key, undefined) // the bot is gone, or an older server keeps no order
    else if (refused) set(key, { ...then, how: "written", why: e.message })
    else {
      if (!(e instanceof NoAnswer || e instanceof Refused)) console.error(e)
      if (then.how === "saving") set(key, { ...then, how: "waits" })
      clearTimeout(later)
      later = setTimeout(goOn, Math.min(30_000, 2000 * 2 ** tries++))
    }
  } finally { running.delete(key) }
}
/** What waits goes out when the connection is back. */
function goOn(): void { if (line.get().on && app.get().person) for (const [k, e] of Object.entries(edits.get())) if (e.how === "waits") void save(k as Key) }
line.on(goOn)
onGoneBot((bot) => { for (const k of Object.keys({ ...read(), ...edits.get() })) if (k.startsWith(`${bot} `)) set(k as Key, undefined) })

export function type(key: Key, text: string): void {
  const e = edits.get()[key], was = e?.was ?? now(key) ?? ""
  set(key, text === now(key) && !running.has(key) ? undefined : { was, text, how: "written" })
}
/** For what is chosen at a press. */
export function choose(key: Key, value: string): void {
  const e = edits.get()[key]
  if (e?.how === "waits") set(key, { ...e, text: value, how: "written" }) // it may have arrived, so going back to what was there has to be sent too
  else type(key, value)
  void save(key)
}
/** What is written now, whatever is on the screen. */
export const written = (key: Key): string | undefined => edits.get()[key]?.text
export const letGoOf = (key: Key): void => set(key, undefined)
/** It takes the place of what another device wrote after all. */
export function keepMine(key: Key): void { const e = edits.get()[key]; if (e) { set(key, { was: now(key) ?? e.was, text: e.text, how: "written" }); void save(key) } }

/** `value`: what to show. Undefined while nothing has come yet. `else`: another device changed it since this one began. */
export function useEdit(key: Key) {
  const e = useStore(edits, (all) => all[key]), mine = useStore(lists, (l) => l.profile), of = useStore(app, (a) => (key === "profile" ? "" : saved(key, a.data.bots))), has = key === "profile" ? mine : of
  return { value: e?.text ?? has, edit: e, saved: has, else: !!e && e.how === "written" && has !== undefined && has !== e.was && has !== e.text }
}
