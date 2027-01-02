// What the settings, the page for skills and others show from the server: devices, people, invitations, the web, how Fenir is reached, repositories, machines, what bots may do for each other, what they can wait for, how much room files take, where models come from and what they took. The copy from
// last time is there at once, and the server is asked only while one looks at it, and again only when it says that something changed.
import { id, integer, list, object, parseAccounts, parseAway, parseCarried, parseExceptions, parseHearing, parseInbox, parseMachines, parseMeaning, parseModel, parseNewer, parseOutside, parsePortion, parseRepositories, parseSchedules, parseSkillLimits, parseTailscale, parseSkills, parseSpaces, parseSpent, parseWeb, parseWelcome, text, type Account, type HowReached, type Carried, type HearingState, type InInbox, type Machine, type MeaningState, type ModelRef, type NewerState, type Outside, type OverTailscale, type Portion, type Repository, type Schedule, type Skill, type SkillLimits, type Spaces, type Spent, type Update, type Web, type Welcome, type Zones } from "@fenir/protocol"
import { useEffect } from "react"
import { line, onUpdate } from "../chats/connection.ts"
import { getting, me } from "../me.ts"
import { ask, NoAnswer, Refused } from "../server.ts"
import { kept, store, useStore } from "../store.ts"

export type Device = { id: string; device: string; seen: number }
export type Person = { id: string; name: string; role: string }
export type Invite = Person & { expires: number }
/** A person's own ChatGPT or Grok plan. `others`: whether the owner lets everyone use one of their own. */
export type Plan = { allowed: boolean; signedIn: boolean; others: boolean; note: string }
/** A person's own Claude plan, through Claude Code on Fenir's computer. `on`: whether the owner lets anyone use one. */
export type Claude = { on: boolean; signedIn: boolean; note: string }
/** Which model reads the chats beside them. Null: each chat's own. */
export type Reader = { model: ModelRef | null }
/** What can still come, the next one first, the person's time zone, and after how many failures in a row a scheduled task is paused. */
export type Reminders = { schedules: Schedule[]; zone: Zones; fails: number | null; checks: string[] }
/** Whether Fenir keeps its computer awake. Null if that isn't for this person, or not possible. */
export type Awake = { on: boolean | null }
type All = {
  reader: Reader
  devices: Device[]
  people: Person[]
  invites: Invite[]
  accounts: Account[]
  chatgpt: Plan
  grok: Plan
  claude: Claude
  tokens: Spent[]
  months: Spent[]
  profile: string
  room: Carried[]
  meaning: MeaningState
  hearing: HearingState
  newer: NewerState
  awake: Awake
  welcome: Welcome
  away: HowReached
  tailscale: OverTailscale
  schedules: Reminders
  repositories: Repository[]
  machines: Machine[]
  events: Outside
  handing: ReturnType<typeof parseExceptions>
  web: Web
  space: Spaces
  portion: Portion
  skills: Skill[]
  "skill-limits": SkillLimits
  inbox: { runs: InInbox[]; next: string | null }
}
type Name = keyof All

/** A computer that runs commands: Fenir's own, or one of the person's that was paired. */
export type Runner = { id: string; name: string; platform: string; kind: string; on: boolean }
type Lists = All & { runners: Runner[] }
type List = keyof Lists
const person = (x: unknown): Person => { const p = object(x, "person"); return { id: id(p.id), name: text(p.name, "name"), role: text(p.role, "role") } }
const all = <T,>(name: List, one: (x: unknown) => T) => (x: unknown): T[] => list(object(x, "answer")[name], name, one)
const plan = (x: unknown): Plan => { const p = object(x, "plan"); return { allowed: p.allowed === true, signedIn: p.signedIn === true, others: p.others === true, note: text(p.note, "note") } }
/** Reads what the server answers, and the saved copy of it. */
const read: { [N in List]: (x: unknown) => Lists[N] } = {
  devices: all("devices", (x) => { const d = object(x, "device"); return { id: id(d.id), device: text(d.device, "device"), seen: integer(d.seen, "seen") } }),
  people: all("people", person),
  invites: all("invites", (x) => ({ ...person(x), expires: integer(object(x, "invite").expires, "expires") })),
  accounts: parseAccounts,
  reader: (x) => { const { model } = object(x, "answer"); return { model: model === null ? null : parseModel(model) } },
  tokens: (x) => { const t = object(x, "answer"); return parseSpent({ days: t.days ?? t.tokens }) },
  months: (x) => { const m = object(x, "answer"); return parseSpent({ days: m.days ?? m.months }) },
  profile: (x) => { const p = object(x, "answer"); return text(p.text ?? p.profile, "text") },
  room: (x) => { const r = object(x, "answer"); return parseCarried({ bots: r.bots ?? r.room }) },
  meaning: parseMeaning,
  hearing: parseHearing,
  web: parseWeb,
  away: parseAway,
  tailscale: parseTailscale,
  welcome: parseWelcome,
  newer: parseNewer,
  awake: (x) => { const { on } = object(x, "answer"); return { on: typeof on === "boolean" ? on : null } },
  space: (x) => { const s = object(x, "answer"); return parseSpaces(s.space ?? s) },
  portion: parsePortion,
  skills: parseSkills,
  "skill-limits": parseSkillLimits,
  events: parseOutside,
  schedules: parseSchedules,
  inbox: parseInbox,
  repositories: parseRepositories,
  handing: parseExceptions,
  machines: parseMachines,
  runners: all("runners", (x) => { const r = object(x, "runner"); return { id: text(r.id, "id"), name: text(r.name, "name"), platform: text(r.platform, "platform"), kind: text(r.kind, "kind"), on: r.on === true || r.connection === "connected" } }),
  chatgpt: plan,
  grok: plan,
  claude: (x) => { const c = object(x, "plan"); return { on: c.on === true, signedIn: c.signedIn === true, note: text(c.note, "note") } },
}
const file = "fenir.lists"
/** The ones whose saved copy is what the server answers, and not a list in it. */
const plain = new Set<Name>([
  "chatgpt",
  "grok",
  "claude",
  "reader",
  "meaning",
  "hearing",
  "web",
  "newer",
  "awake",
  "welcome",
  "away",
  "tailscale",
  "schedules",
  "inbox",
  "portion",
  "skill-limits",
  "handing",
  "events",
])
/** Only of the person who is in. Whoever leaves takes it along (me.ts). */
function saved(): Partial<Lists> {
  try {
    const copy = object(JSON.parse(kept.get(file)!), "lists")
    if (copy.person !== me()?.person) return {}
    return Object.fromEntries((Object.keys(read) as Name[]).flatMap((n) => {
      if (copy[n] === undefined) return []
      // One that an older version of this app saved can have had another shape. The others still count.
      try { return [[n, read[n](plain.has(n) ? copy[n] : copy)]] } catch { return [] }
    }))
  } catch { return {} }
}
export const lists = store<Partial<Lists>>(saved())
let whose = me()?.person
getting.on(() => { if (me()?.person !== whose) { whose = me()?.person; old = new Set(names); running = new Set(); lists.set(saved()) } })

function show<N extends List>(name: N, all: Lists[N]): void {
  lists.set({ ...lists.get(), [name]: all })
  // Whoever has these two can send something to this person's bots, so no copy of them stays on a device.
  const mine = name === "events" ? { ...all as Outside, sources: (all as Outside).sources.map((s) => ({ ...s, address: "", secret: "" })) } : all
  kept.set(file, JSON.stringify({ ...saved(), [name]: mine, person: whose })) // another tab may have saved the others
}
/** Puts in what a change was answered with. What was never loaded stays so, until it comes as a whole. An answer that was on its way doesn't know of the change, and is asked for again. */
export function put<N extends List>(name: N, f: (now: Lists[N]) => Lists[N]): void {
  changes.set(name, (changes.get(name) ?? 0) + 1)
  const now = lists.get()[name] as Lists[N] | undefined
  if (now !== undefined) show(name, f(now))
}
export const get = async <N extends List>(name: N): Promise<Lists[N]> => read[name](await ask("GET", name === "tailscale" ? "/v1/away/tailscale" : name === "tokens" || name === "months" ? `/v1/tokens?since=${name === "tokens" ? daysAgo(longest - 1) : "0&by=month"}&zone=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}` : `/v1/${name}`)) as Lists[N]
/** How many days of tokens the settings have day by day. All from before come by month, in `months`, and only when somebody looks that far back. */
export const longest = 30
/** When that day began here. */
export const daysAgo = (n: number): number => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - n).getTime() }
/** As it is now, for what nobody has on screen. */
export async function current<N extends Name>(name: N): Promise<All[N]> {
  const mine = running, before = changes.get(name), all = await get(name)
  if (running === mine && changes.get(name) === before) show(name, all)
  return all
}
export function refresh(name: Name): void { old.add(name); void load(name) }

const names = Object.keys(read) as Name[], shown = new Map<List, number>(), changes = new Map<List, number>()
let old = new Set<List>(names), running = new Set<List>()
const tries = new Map<List, number>()
export const refreshRunners = (): void => { old.add("runners"); void load("runners") }
async function load(name: List): Promise<void> {
  if (running.has(name) || !old.has(name) || !shown.get(name)) return
  running.add(name)
  old.delete(name)
  const mine = running, before = changes.get(name)
  let wait = 0
  try {
    const all = await get(name)
    if (running !== mine) return // someone else is here, or the same person again
    tries.delete(name)
    if (changes.get(name) === before) show(name, all); else old.add(name)
  } catch (e) {
    if (running !== mine) return
    if (!(e instanceof Refused) || e.status >= 500) { const n = tries.get(name) ?? 0; tries.set(name, n + 1); old.add(name); wait = Math.min(30_000, 2000 * 2 ** n) } // or it comes when the connection is back
    if (!(e instanceof Refused || e instanceof NoAnswer)) console.error(e)
  } finally { mine.delete(name) }
  // It may also have changed again meanwhile, and then the next answer is the one that counts.
  if (old.has(name) && (line.get().on || !wait)) setTimeout(() => void load(name), wait)
}
/** Whether what goes with each message, or how much room a model has, can be another one now: with another model, other skills or rights, or once the provider counted. */
export const changesRoom = (u: Update): boolean => u.kind === "bot" || u.kind === "chat" || (u.kind === "message" && u.message.from === "model" && u.message.state !== "writing") || (u.kind === "changed" && ["skills", "models", "web", "files"].includes(u.what))
onUpdate((u) => {
  // From here on changes are told. What was loaded before may have missed some.
  if (u.kind === "start" || u.kind === "start-over" || u.kind === "far-behind") for (const name of names) refresh(name)
  if (u.kind === "message" && u.message.from === "model" && u.message.state !== "writing") { refresh("tokens"); refresh("web") } // how often it searched
  if (changesRoom(u)) refresh("room")
  if (u.kind === "bot" || u.kind === "bot-gone" || (u.kind === "changed" && ["devices", "people", "web", "away"].includes(u.what))) refresh("welcome")
  if (u.kind === "bot-gone") for (const name of ["schedules", "inbox", "handing"] as const) refresh(name)
  if (u.kind === "bot") refresh("handing") // it may have been allowed something in a chat
  if (u.kind === "changed" && u.what === "machines") refreshRunners()
  if (u.kind !== "changed") return
  const now: Name[] = u.what === "devices" ? ["devices"] : u.what === "people" ? ["people", "invites", "space", "portion"] : u.what === "models" ? ["accounts", "chatgpt", "grok", "claude", "reader", "meaning"] : u.what === "profile" ? ["profile"] : u.what === "schedules" ? ["schedules", "inbox"] : u.what === "repositories" || u.what === "machines" || u.what === "events" ? [u.what] : u.what === "handing" ? ["handing"] : u.what === "skills" ? ["skills", "skill-limits"] : u.what === "web" ? ["web"] : u.what === "away" ? ["away", "tailscale"] : u.what === "files" ? ["space", "hearing"] : []
  for (const name of now) refresh(name)
})
line.on(() => { if (line.get().on) for (const name of names) void load(name) })

/** Undefined until it came for the first time. */
export function useList<N extends List>(name: N, wanted = true): Lists[N] | undefined {
  useEffect(() => {
    if (!wanted) return
    shown.set(name, (shown.get(name) ?? 0) + 1)
    if (!running.has(name)) { old.add(name); void load(name) } // not everything that changes them is told. One that is on its way, for another place that shows it, is as new.
    return () => { shown.set(name, shown.get(name)! - 1) }
  }, [name, wanted])
  return useStore(lists, (all) => all[name])
}
