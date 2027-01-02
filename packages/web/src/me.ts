// Who is signed in here. What is saved shows at once, and the server says whether it still holds.
import { object, text } from "@fenir/protocol"
import { wear } from "./look/look.ts"
import { quiet, telling } from "./notices.ts"
import { go } from "./places.ts"
import { ask, entered, NoAnswer, Refused, signedOut } from "./server.ts"
import { kept, store } from "./store.ts"

export type Me = { person: string; name: string; role: string; session: string }
export type Getting =
  /** Not known yet. `lost`: the server can't be reached. */
  | { at: "looking"; lost: boolean }
  | { at: "in"; me: Me }
  /** Set up just now, and nothing answers yet. */
  | { at: "begins"; me: Me }
  /** `ended`: this device was signed out from somewhere else. */
  | { at: "out"; setUp: boolean; ended: boolean }

function parseMe(x: unknown): Me {
  const m = object(x, "me")
  return { person: text(m.person, "person"), name: text(m.name, "name"), role: text(m.role, "role"), session: text(m.session, "session") }
}
const read = <T>(name: string, parse: (x: unknown) => T): T | undefined => { try { return parse(JSON.parse(kept.get(name)!)) } catch { return undefined } }

/** Names that signed in here before. Only from this device: the server tells nobody who lives here. */
export const names = (): string[] => read("fenir.names", (x) => (x as unknown[]).map((n) => text(n, "name"))) ?? []

const saved = read("fenir.me", parseMe)
export const getting = store<Getting>(saved ? { at: "in", me: saved } : names().length ? { at: "out", setUp: true, ended: false } : { at: "looking", lost: false })
export const me = (): Me | undefined => { const g = getting.get(); return g.at === "in" ? g.me : undefined }
wear(saved?.person)
/** What someone began to type in this tab to set Fenir up, before another one came in. */
const dropTyped = () => { try { sessionStorage.removeItem("fenir.set-up") } catch { /* not allowed */ } }
if (saved) dropTyped()

/** Whether someone who just set Fenir up is still to add a model, so that loading the page again goes on there, or has `added` one and is to get to their first chat. */
export const firstStep = {
  added: (m: Me): boolean => read("fenir.first", (x) => (x as { person?: unknown }).person === m.person && (x as { added?: unknown }).added === true) ?? false,
  of: (m: Me): boolean => read("fenir.first", (x) => (x as { person?: unknown }).person === m.person) ?? false,
  set: (m: Me, added = false) => void kept.set("fenir.first", JSON.stringify({ person: m.person, added })),
}

/** Everything on this device that belongs to whoever was signed in. Their look isn't secret, and waits for them. */
function forget(): void {
  kept.drop("fenir.me")
  wear(undefined)
}
/** The set-up code in the link that the installer shows, such as /start#ABC. In the one to scan, what Fenir's app needs comes after a dot. */
export const codeToStart = (): string => (location.pathname === "/start" ? location.hash.slice(1).split(".")[0]! : "")
/** One that was used or is out of date goes from the address, and from what the browser remembers of this page. */
export const dropStart = (): void => { if (codeToStart()) history.replaceState(null, "", "/") }
export function enter(m: Me): void {
  dropStart()
  if (me()?.session !== m.session) entered.times++
  if (me() && me()!.person !== m.person) { forget(); void quiet() }
  kept.drop("fenir.first")
  dropTyped()
  kept.set("fenir.me", JSON.stringify(m))
  kept.set("fenir.names", JSON.stringify([m.name, ...names().filter((n) => n !== m.name)].slice(0, 6)))
  wear(m.person)
  getting.set({ at: "in", me: m })
}
function leave(ended: boolean): void {
  entered.times++
  forget()
  void quiet()
  // The next person starts at home, not where this one was. A link with a code that is open stays.
  if (!["/join", "/start"].includes(location.pathname)) go({ id: "home" })
  getting.set({ at: "out", setUp: true, ended })
  void house().then(here).catch(() => {}) // it may be a new one
}
const house = async (): Promise<boolean> => object(await ask("GET", "/v1/house"), "house").setUp === true
/** Whether this Fenir is set up. It matters only while nobody is in. */
function here(setUp: boolean): void {
  if (setUp) dropStart()
  const now = getting.get()
  if (now.at === "looking" || (now.at === "out" && now.setUp !== setUp)) getting.set({ at: "out", setUp, ended: now.at === "out" && now.ended && setUp })
}

/** The server is the only one that ends a session. A lost connection doesn't. */
signedOut.tell = () => { if (me()) leave(true); else if (getting.get().at === "begins") getting.set({ at: "out", setUp: true, ended: true }) }
export async function signOut(): Promise<void> {
  // First of all, and without a connection too: from here on nothing of theirs comes up on this device.
  const told = telling.get() !== undefined
  await Promise.race([quiet(), new Promise((go) => setTimeout(go, 3000))])
  try { await ask("DELETE", "/v1/sign-in") } catch (e) {
    // The server may have done it, and only its answer was lost. If so, asking who is here signs out.
    if (me() && e instanceof NoAnswer) await ask("GET", "/v1/me").catch(() => {})
    if (me()) { if (told) (e as Error).message += " Notifications are off here already."; throw e }
  }
  if (me()) leave(false)
}

const deviceNames: [RegExp, string][] = [[/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/Windows/, "Windows"], [/Mac OS/, "Mac"], [/CrOS/, "ChromeOS"], [/Linux/, "Linux"]]
const browsers: [RegExp, string][] = [[/Edg/, "Edge"], [/OPR/, "Opera"], [/Firefox|FxiOS/, "Firefox"], [/Chrome|CriOS/, "Chrome"], [/Safari/, "Safari"]]
/** What this browser is called in the list of someone's devices. */
export function device(agent = navigator.userAgent): string {
  const of = (all: [RegExp, string][]) => all.find(([is]) => is.test(agent))?.[1]
  return `${of(browsers) ?? "Browser"} on ${of(deviceNames) ?? "a computer"}`
}

/** Signs in one way or another, and gives who it is. */
export async function come(path: "/v1/set-up" | "/v1/sign-in" | "/v1/join", what: Record<string, string>): Promise<Me> {
  const now = JSON.stringify([path, what])
  if (through !== now) try { await ask("POST", path, { ...what, device: device(), keep: "cookie" }) } catch (e) {
    // Only the answer may be lost, and a code works once. If nobody was in and now someone is, it went through,
    // now or the time before, when no answer came at all.
    if (!(e instanceof NoAnswer || unsure === now) || me()) throw e
    unsure = now
    const m = await ask("GET", "/v1/me").then(parseMe, () => undefined)
    if (m) return m
    throw e
  }
  through = now
  const m = parseMe(await ask("GET", "/v1/me"))
  through = ""
  return m
}
/** What the server let in without saying yet who it is. Trying again asks only that: a code works once. */
let through = ""
/** What got no answer, so it may have gone through. */
let unsure = ""

/** While someone new still chooses their first model, they aren't in yet, though the server knows them. */
export const waiting = { on: false }
let looking = false
/** Asks who is signed in, and whether this Fenir is new. */
export async function look(): Promise<void> {
  if (looking || waiting.on) return
  looking = true
  const from = getting.get()
  try {
    const mine = ask("GET", "/v1/me").then(parseMe, (e) => { if (e instanceof Refused && e.status === 401) return undefined; throw e })
    if (from.at === "in") {
      const m = await mine
      if (m && getting.get() === from) enter(m)
      return
    }
    const asked = house()
    asked.catch(() => {}) // counts only if nobody is signed in
    const m = await mine
    if (m && firstStep.of(m) && getting.get().at !== "in") return getting.set({ at: "begins", me: m })
    if (m && getting.get().at !== "in") return enter(m)
    here(await asked)
  } catch {
    if (getting.get().at === "looking") getting.set({ at: "looking", lost: true })
  } finally { looking = false }
}

const theirs = ["fenir.drafts", "fenir.edits", "fenir.memories", "fenir.lists", "fenir.files"]
/** Drops what this browser kept of the person who was in. */
export const dropAll = (): void => { for (const n of [...theirs, "fenir.log"]) kept.drop(n) }
/** Drops what this browser kept for anyone but the one who is in. What is kept says whose it is, because another tab can still write while it goes. */
export const tidy = (): void => { for (const n of theirs) if (read(n, (x) => (x as { person?: string }).person) !== me()?.person) kept.drop(n) }

// Another tab signed out, or signed in as someone else. Starting again leaves nothing of the last person behind.
addEventListener("storage", (e) => { if (e.key === "fenir.me" && read("fenir.me", parseMe)?.person !== me()?.person) { entered.times++; kept.drop("fenir.log"); if (me() && location.pathname !== "/join") history.replaceState(null, "", "/") /* where they were is theirs too, but for an invitation */; location.reload() } })
addEventListener("online", () => void look())
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void look() })
