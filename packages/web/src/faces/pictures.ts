// The pictures of a person's bots, as they are shown. They stay on this device beside the chats, so they are in what is
// drawn first. What isn't here yet is fetched one at a time, still ones first, and gives way whenever a chat is loading.
// One that someone just chose shows at once, and goes to the server from here, also after a reload.
import { object, parseBot, type Bot } from "@fenir/protocol"
import { useEffect } from "react"
import { line } from "../chats/connection.ts"
import { awaited } from "../chats/load.ts"
import * as saves from "../chats/saves.ts"
import { app, asMe, onGoneBot, Over, putBots } from "../chats/state.ts"
import { newId } from "../ids.ts"
import { useCalm } from "../motion.ts"
import { NoAnswer, Refused } from "../server.ts"
import { store, useStore } from "../store.ts"
import type { Made } from "./make.ts"

type Who = { id: string; picture?: Bot["picture"] | undefined }
type Url = { url: string; /** When it came from the server. */ at: number }
type Here = { still?: Url; moving?: Url }
/** By the ID of the picture. */
const here = store<Record<string, Here>>({})
/** By the bot. */
export const given = store<Record<string, saves.Given>>({})
let blobs: Record<string, saves.Kept> = {}, whose = ""
/** This browser couldn't keep what was chosen, so it is gone with the page. */
export const unkept = store(false)

/** Decoded, so that nothing blinks. Throws if it is no picture. */
async function showable(b: Blob, at = -Infinity): Promise<Url> {
  const url = URL.createObjectURL(b), i = new Image()
  i.src = url
  try { await i.decode(); return { url, at } } catch (e) { URL.revokeObjectURL(url); throw e }
}
async function put(id: string, now: saves.Kept, at?: number): Promise<void> {
  const mine = whose, more: Here = {}
  for (const kind of ["still", "moving"] as const) if (now[kind] && !here.get()[id]?.[kind]) more[kind] = await showable(now[kind], at)
  if (mine !== whose) { for (const u of Object.values(more)) URL.revokeObjectURL(u.url); return }
  blobs[id] = { ...blobs[id], ...now }
  here.set({ ...here.get(), [id]: { ...here.get()[id], ...more } })
}
const write = (faces: Record<string, saves.Kept | undefined>, g?: Parameters<typeof saves.writeFaces>[2]): void => { if (whose) void saves.writeFaces(whose, faces, g).then(() => { if (g) unkept.set(false) }, () => { if (g?.now) unkept.set(true) }) }
/** What no bot has any more goes. */
function tidy(): void {
  const { listed, data } = app.get(), used = new Set([...Object.values(data.bots).map((b) => b.picture?.id), ...Object.values(given.get()).flatMap((g) => (g.how === "refused" ? [] : [g.id]))]), over = Object.keys(here.get()).filter((id) => !used.has(id))
  if (!listed || !over.length) return
  const left = { ...here.get() }
  for (const id of over) { for (const u of Object.values(left[id]!)) URL.revokeObjectURL(u.url); delete left[id]; delete blobs[id] }
  here.set(left)
  write(Object.fromEntries(over.map((id) => [id, undefined])))
}

/** What this device has of them, before anything is drawn. */
export async function beginPictures(person: string, still: () => boolean): Promise<void> {
  whose = person
  const reading = saves.readFaces(person).then(async (s) => {
    if (!still()) return
    given.set({ ...Object.fromEntries(Object.entries(s.given).map(([b, g]) => [b, g.how === "saving" ? { ...g, how: "waits" as const } : g])), ...given.get() })
    sendPictures() // this may be later than the connection
    const all = [...Object.entries(s.faces), ...Object.values(s.given).flatMap((g) => (g.made ? [[g.id, shown(g.made)] as const] : []))], broken = (id: string) => () => { if (still()) write({ [id]: undefined }) } // it is fetched again
    await Promise.all(all.map(([id, k]) => put(id, k.still ? { still: k.still } : {}).then(() => { if (k.moving) void put(id, k).catch(broken(id)) }, broken(id))))
  }).catch(() => {}) // it isn't allowed here. The server has them
  await Promise.race([reading, new Promise((r) => setTimeout(r, 200))]) // the chats don't wait for them
}
/** Nothing of this person stays. */
export function endPictures(): void {
  whose = ""
  going?.abort()
  clearTimeout(later)
  clearTimeout(anew)
  unkept.set(false)
  wanted.clear()
  failed.clear()
  running.clear()
  for (const h of Object.values(here.get())) for (const u of Object.values(h)) URL.revokeObjectURL(u.url)
  blobs = {}
  here.set({})
  given.set({})
}

// Fetching.
/** `n`: how many faces wait for it. */
type Want = { bot: string; id: string; kind: "still" | "moving"; n: number }
const wanted = new Map<string, Want>(), failed = new Set<string>()
/** Goes up when what failed is worth another try. */
const round = store(0)
let going: AbortController | undefined, anew: ReturnType<typeof setTimeout> | undefined, misses = 0
/** What it gives takes that back. */
function want(bot: string, id: string, kind: Want["kind"]): (() => void) | undefined {
  const key = `${kind} ${id}`
  if (here.get()[id]?.[kind] || failed.has(key)) return
  const w = wanted.get(key) ?? { bot, id, kind, n: 0 }
  w.n++
  wanted.set(key, w)
  void next()
  return () => { if (!--w.n && wanted.get(key) === w) wanted.delete(key) }
}
function anewNow(): void { clearTimeout(anew); if (failed.size) { failed.clear(); round.set(round.get() + 1) } }
async function next(): Promise<void> {
  if (going || !whose || awaited.get()) return
  const [key, w] = [...wanted].find(([, x]) => x.kind === "still") ?? [...wanted][0] ?? []
  if (!w || !key) return
  const mine = whose, stop = going = new AbortController()
  // One signal for both. Safari doesn't stop a fetch for one made with AbortSignal.any.
  let late = false
  const timer = setTimeout(() => { late = true; stop.abort() }, 300_000)
  try {
    const r = await fetch(`/v1/bots/${w.bot}/picture/${w.id}${w.kind === "moving" ? "?moving=true" : ""}`, { priority: "low", signal: stop.signal } as RequestInit)
    if (!r.ok) throw new Error()
    const blob = await r.blob()
    if (mine !== whose) return
    await put(w.id, { [w.kind]: blob }, performance.now())
    write({ [w.id]: blobs[w.id] })
    wanted.delete(key)
    misses = 0
    tidy()
  } catch { if (late || !stop.signal.aborted) { wanted.delete(key); failed.add(key); if (mine === whose) { clearTimeout(anew); anew = setTimeout(anewNow, Math.min(600_000, 5_000 * 2 ** misses++)) } } } finally { clearTimeout(timer); if (going === stop) going = undefined; if (mine === whose) void next() }
}
// Whoever opens a chat waits for that. Its messages get the whole connection, and this begins again after them.
awaited.on(() => { if (awaited.get()) going?.abort(); else void next() })
let on = line.get().on
line.on(() => { const was = on; on = line.get().on; if (!on || was) return; anewNow(); sendPictures() })

// Giving a bot one.
const shown = (m: Made): saves.Kept => ({ still: m.still, ...(m.moving ? { moving: m.moving } : {}) })
function set(bot: string, g: saves.Given | undefined): void {
  const { [bot]: before, ...rest } = given.get()
  given.set(g ? { ...rest, [bot]: g } : rest)
  write({}, { bot, now: g?.how === "refused" ? undefined : g, ...(before && (!g || g.id === before.id) ? { of: before.id } : {}) })
}
/** Shows at once. `held`: the bot isn't made yet, and it goes once that is. Null takes the picture away. */
export async function give(bot: string, made: Made | null, held = false): Promise<void> {
  const id = newId(), mine = whose
  if (made) await put(id, shown(made))
  if (mine !== whose) return // they signed out meanwhile
  if (held && !made) { set(bot, undefined); return }
  set(bot, { id, made, how: held ? "held" : "saving" })
  if (!held) void save(bot)
}
export const letGo = (bot: string): void => set(bot, undefined)
const running = new Set<string>()
let later: ReturnType<typeof setTimeout> | undefined, tries = 0
async function save(bot: string): Promise<void> {
  if (running.has(bot)) return // it goes on with the newest one
  running.add(bot)
  const mine = whose, ask = asMe()
  let sent = ""
  try {
    for (let g: saves.Given | undefined; (g = given.get()[bot]) && g.how !== "refused";) {
      if (g.how !== "saving") set(bot, g = { ...g, how: "saving" })
      sent = g.id
      const { id, made } = g
      const said = made ? await ask("PUT", `/v1/bots/${bot}/picture?id=${id}&still=${made.still.size}${made.color ? `&color=${encodeURIComponent(made.color)}` : ""}`, await new Blob([made.still, ...(made.moving ? [made.moving] : [])]).arrayBuffer(), 600_000) : await ask("DELETE", `/v1/bots/${bot}/picture?id=${id}`)
      if (mine !== whose) return
      if (made) write({ [id]: blobs[id] })
      putBots([parseBot(object(said, "answer").bot)])
      tries = 0
      if (given.get()[bot]?.id === id) set(bot, undefined)
      tidy()
    }
  } catch (e) {
    const g = given.get()[bot]
    if (e instanceof Over || mine !== whose || !g) return
    if (e instanceof Refused && e.status === 404) set(bot, undefined) // the bot is gone
    else if (e instanceof Refused && e.status < 500 && g.id !== sent) setTimeout(() => { if (mine === whose) void save(bot) }) // that was about the one before
    else if (e instanceof Refused && e.status < 500) { set(bot, { ...g, made: null, how: "refused", why: e.message }); tidy() }
    else {
      if (!(e instanceof NoAnswer || e instanceof Refused)) console.error(e)
      set(bot, { ...g, how: "waits" })
      clearTimeout(later)
      later = setTimeout(sendPictures, Math.min(30_000, 2000 * 2 ** tries++))
    }
  } finally { if (mine === whose) running.delete(bot) }
}
/** What waits, or was for a bot that is made by now. */
export function sendPictures(): void {
  if (!whose || app.get().person !== whose) return
  for (const [bot, g] of Object.entries(given.get())) if ((g.how === "waits" && line.get().on) || (g.how === "held" && Object.hasOwn(app.get().data.bots, bot))) void save(bot)
}
onGoneBot((bot) => { if (given.get()[bot]) set(bot, undefined) })
// A bot was made, got another picture or went, maybe on another device.
let bots = app.get().data.bots
app.on(() => {
  if (bots === app.get().data.bots) return
  bots = app.get().data.bots
  if (!whose) return
  for (const [bot, g] of Object.entries(given.get())) if (g.how === "held" && Object.hasOwn(bots, bot)) void save(bot)
  tidy()
})

/** Which one shows: what was chosen here last, or else the server's. */
const now = (g: saves.Given | undefined, bot: Who | undefined): Bot["picture"] => (g && g.how !== "refused" ? (g.made ? { id: g.id, moves: g.made.moving !== null, ...(g.made.color ? { color: g.made.color } : {}) } : undefined) : bot?.picture)
export const useHasPicture = (bot: Who): boolean => { const g = useStore(given, (all) => all[bot.id]); return now(g, bot) !== undefined }
/** The same for any bot, for who shows several. */
export const usePictureOf = (): ((bot: Who) => Bot["picture"]) => { const all = useStore(given); return (bot) => now(all[bot.id], bot) }
/** What its own picture brings, if it has one. */
export const usePictureColor = (bot: Who): string | undefined => { const g = useStore(given, (all) => all[bot.id]); return now(g, bot)?.color }
/** Undefined if it has none, or it isn't here yet: then its face shows. `news`: it has just come. */
export function usePicture(bot: Who | undefined, moves: boolean): { url: string; news: boolean } | undefined {
  const g = useStore(given, (all) => (bot ? all[bot.id] : undefined)), p = now(g, bot), move = !useCalm() && moves && p?.moves === true, all = useStore(here, (h) => (p ? h[p.id] : undefined)), again = useStore(round)
  useEffect(() => {
    if (!bot || !p) return
    const still = all?.still ? undefined : want(bot.id, p.id, "still"), moving = move && !all?.moving ? want(bot.id, p.id, "moving") : undefined
    return () => { still?.(); moving?.() }
  }, [bot?.id, p?.id, move, all, again])
  const u = (move && all?.moving) || all?.still
  return u && { url: u.url, news: u === all?.still && performance.now() - u.at < 400 }
}
