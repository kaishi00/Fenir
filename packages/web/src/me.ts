// Who is signed in here. What is saved shows at once, and the server says whether it still holds.
import { object, text } from "@fenir/protocol"
import { wear } from "./look/look.ts"
import { go } from "./places.ts"
import { ask, NoAnswer, signedOut } from "./server.ts"
import { kept, store } from "./store.ts"

export type Me = { person: string; name: string; role: string; session: string }
export type Getting =
  /** Not known yet. `lost`: the server can't be reached. */
  | { at: "looking"; lost: boolean }
  | { at: "in"; me: Me }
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

/** Everything on this device that belongs to whoever was signed in. Their look isn't secret, and waits for them. */
function forget(): void {
  kept.drop("fenir.me")
  wear(undefined)
}
export function enter(m: Me): void {
  if (me() && me()!.person !== m.person) forget()
  kept.set("fenir.me", JSON.stringify(m))
  kept.set("fenir.names", JSON.stringify([m.name, ...names().filter((n) => n !== m.name)].slice(0, 6)))
  wear(m.person)
  getting.set({ at: "in", me: m })
}
function leave(ended: boolean): void {
  forget()
  go({ id: "home" }) // the next person starts there, not where this one was
  getting.set({ at: "out", setUp: true, ended })
}

/** The server is the only one that ends a session. A lost connection doesn't. */
signedOut.tell = () => { if (me()) leave(true) }
export async function signOut(): Promise<void> {
  try { await ask("DELETE", "/v1/sign-in") } catch (e) { if (me()) throw e } // or it had ended already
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
  await ask("POST", path, { ...what, device: device(), keep: "cookie" })
  return parseMe(await ask("GET", "/v1/me"))
}

let looking = false
/** Asks who is signed in, and whether this Fenir is new. */
export async function look(): Promise<void> {
  if (looking) return
  looking = true
  const from = getting.get()
  try {
    const mine = ask("GET", "/v1/me").then(parseMe, (e) => { if (e instanceof NoAnswer) throw e; return undefined })
    if (from.at === "in") {
      const m = await mine
      if (m && getting.get() === from) enter(m)
      return
    }
    const [m, house] = await Promise.all([mine, ask("GET", "/v1/house").then((x) => object(x, "house").setUp === true)])
    if (getting.get().at === "in") return // they signed in meanwhile
    if (m) enter(m)
    else if (from.at === "looking" || !house) getting.set({ at: "out", setUp: house, ended: false })
  } catch {
    if (getting.get().at === "looking") getting.set({ at: "looking", lost: true })
  } finally { looking = false }
}

// Another tab signed out, or signed in as someone else. Starting again leaves nothing of the last person behind.
addEventListener("storage", (e) => { if (e.key === "fenir.me" && read("fenir.me", parseMe)?.person !== me()?.person) location.reload() })
addEventListener("online", () => void look())
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void look() })
