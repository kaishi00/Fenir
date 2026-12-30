// What the settings show from the server: devices, people and invitations. The copy from last time is there at
// once, and the server is asked only while one looks at it, and again only when it says that something changed.
import { id, integer, list, object, text } from "@fenir/protocol"
import { useEffect } from "react"
import { line, onUpdate } from "../chats/connection.ts"
import { getting, me } from "../me.ts"
import { ask, NoAnswer, Refused } from "../server.ts"
import { kept, store, useStore } from "../store.ts"

export type Device = { id: string; device: string; seen: number }
export type Person = { id: string; name: string; role: string }
export type Invite = Person & { expires: number }
type All = { devices: Device[]; people: Person[]; invites: Invite[] }
type Name = keyof All

const person = (x: unknown): Person => { const p = object(x, "person"); return { id: id(p.id), name: text(p.name, "name"), role: text(p.role, "role") } }
const parse: { [N in Name]: (x: unknown) => All[N][number] } = {
  devices: (x) => { const d = object(x, "device"); return { id: id(d.id), device: text(d.device, "device"), seen: integer(d.seen, "seen") } },
  people: person,
  invites: (x) => ({ ...person(x), expires: integer(object(x, "invite").expires, "expires") }),
}
const file = "fenir.lists"
/** Only of the person who is in. Whoever leaves takes it along (me.ts). */
function saved(): Partial<All> {
  try {
    const all = object(JSON.parse(kept.get(file)!), "lists")
    if (all.person !== me()?.person) return {}
    return Object.fromEntries((Object.keys(parse) as Name[]).flatMap((n) => (all[n] === undefined ? [] : [[n, list(all[n], n, parse[n] as (x: unknown) => Person)]])))
  } catch { return {} }
}
const lists = store<Partial<All>>(saved())
let whose = me()?.person
getting.on(() => { if (me()?.person !== whose) { whose = me()?.person; old = new Set(names); running = new Set(); lists.set(saved()) } })

function show<N extends Name>(name: N, all: All[N]): void {
  lists.set({ ...lists.get(), [name]: all })
  kept.set(file, JSON.stringify({ ...saved(), [name]: all, person: whose })) // another tab may have saved the others
}
/** What someone changed here. An answer that was on its way doesn't know of it, and is asked for again. */
export function put<N extends Name>(name: N, f: (now: All[N]) => All[N]): void {
  changes.set(name, (changes.get(name) ?? 0) + 1)
  show(name, f(lists.get()[name] ?? [] as unknown as All[N]))
}
export const get = async <N extends Name>(name: N): Promise<All[N]> => list(object(await ask("GET", `/v1/${name}`), "answer")[name], name, parse[name] as (x: unknown) => Person) as unknown as All[N]
export function refresh(name: Name): void { old.add(name); void load(name) }

const names = Object.keys(parse) as Name[], shown = new Map<Name, number>(), changes = new Map<Name, number>()
let old = new Set<Name>(names), running = new Set<Name>(), tries = 0
async function load(name: Name): Promise<void> {
  if (running.has(name) || !old.has(name) || !shown.get(name)) return
  running.add(name)
  old.delete(name)
  const mine = running, before = changes.get(name)
  let wait = 0
  try {
    const all = await get(name)
    if (running !== mine) return // someone else is here, or the same person again
    tries = 0
    if (changes.get(name) === before) show(name, all); else old.add(name)
  } catch (e) {
    if (running !== mine) return
    if (!(e instanceof Refused) || e.status >= 500) { old.add(name); wait = Math.min(30_000, 2000 * 2 ** tries++) } // or it comes when the connection is back
    if (!(e instanceof Refused || e instanceof NoAnswer)) console.error(e)
  } finally { mine.delete(name) }
  // It may also have changed again meanwhile, and then the next answer is the one that counts.
  if (old.has(name) && (line.get().on || !wait)) setTimeout(() => void load(name), wait)
}
onUpdate((u) => {
  // From here on changes are told. What was loaded before may have missed some.
  if (u.kind === "start" || u.kind === "start-over" || u.kind === "far-behind") for (const name of names) refresh(name)
  if (u.kind !== "changed") return
  const now: Name[] = u.what === "devices" ? ["devices"] : u.what === "people" ? ["people", "invites"] : []
  for (const name of now) refresh(name)
})
line.on(() => { if (line.get().on) for (const name of names) void load(name) })

/** Undefined until it came for the first time. */
export function useList<N extends Name>(name: N, wanted = true): All[N] | undefined {
  useEffect(() => {
    if (!wanted) return
    shown.set(name, (shown.get(name) ?? 0) + 1)
    refresh(name) // not everything that changes them is told
    return () => { shown.set(name, shown.get(name)! - 1) }
  }, [name, wanted])
  return useStore(lists, (all) => all[name])
}
