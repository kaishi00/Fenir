// Whether this browser is told of answers, and for whom. keep.js shows them. It shows only what is meant for the device
// that is written down here, so whoever leaves is forgotten here first, before anyone else hears of it.
import { object, text } from "@fenir/protocol"
import { ask, entered, NoAnswer, Refused } from "./server.ts"
import { kept, store } from "./store.ts"

/** `device`: made anew each time someone turns it on. `session` and `endpoint`: what the server was told last. */
type Telling = { person: string; device: string; preview: boolean; session: string; endpoint: string }
type Whose = { person: string; session: string }
const name = "fenir.notices"
function read(): Telling | undefined {
  try {
    const t = object(JSON.parse(kept.get(name)!), "notices")
    return { person: text(t.person, "person"), device: text(t.device, "device"), preview: t.preview === true, session: text(t.session, "session"), endpoint: text(t.endpoint, "endpoint") }
  } catch { return undefined }
}
export const telling = store<Telling | undefined>(read())
function put(t: Telling | undefined): void {
  if (!t) kept.drop(name)
  else if (!kept.set(name, JSON.stringify(t))) throw new Error("This browser doesn’t let Fenir keep anything, so it can’t tell you here.")
  telling.set(t)
}

const inTurn = <T>(f: () => Promise<T>): Promise<T> => navigator.locks.request(name, f) as Promise<T>
/** What keep.js goes by. */
const write = (device: string | undefined): Promise<void> => new Promise((done, fail) => {
  const r = indexedDB.open(name, 1)
  r.onupgradeneeded = () => r.result.createObjectStore("kept")
  r.onerror = () => fail(r.error)
  r.onsuccess = () => {
    const t = r.result.transaction("kept", "readwrite"), s = t.objectStore("kept")
    if (device) s.put(device, "device"); else s.clear()
    t.oncomplete = () => { r.result.close(); done() }
    t.onabort = () => { r.result.close(); fail(t.error) }
  }
})

export type Cannot = "insecure" | "home-screen" | "blocked" | "unsupported"
/** Why this browser can't be told anything. */
export function cannot(): Cannot | undefined {
  if (!isSecureContext) return "insecure"
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac OS/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window && "locks" in navigator)) return apple && !matchMedia("(display-mode: standalone)").matches ? "home-screen" : "unsupported"
  return Notification.permission === "denied" ? "blocked" : undefined
}

async function subscribe(r: ServiceWorkerRegistration): Promise<PushSubscription> {
  const { key } = object(await ask("GET", "/v1/notices/key"), "answer")
  try { return await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: text(key, "key") }) } catch (e) { throw new Error("This browser couldn’t reach its own service for notifications. Try again later.", { cause: e }) }
}
const tell = (t: Telling, s: PushSubscription) => ask("PUT", "/v1/notices/device", { id: t.device, transport: "web-push", address: s.toJSON(), preview: t.preview })

/** Only from a click, and nothing slow comes before the question, or Safari doesn't ask it. False if they said no. */
export async function turnOn({ person, session }: Whose): Promise<boolean> {
  const { times } = entered, here = () => { if (times !== entered.times) throw new Error("Someone else is here by now.") }
  if (await Notification.requestPermission() !== "granted") return false
  await navigator.serviceWorker.register("/keep.js")
  const r = await navigator.serviceWorker.ready
  await (await r.pushManager.getSubscription())?.unsubscribe() // new keys, so nothing that was for someone before can be opened
  const s = await subscribe(r)
  if (times !== entered.times) { await s.unsubscribe(); here() }
  const t = { person, session, device: crypto.randomUUID(), preview: true, endpoint: s.endpoint }
  put(t)
  try {
    await inTurn(() => write(t.device))
    here()
    await tell(t, s)
  } catch (e) { if (telling.get() === t) await quiet(); throw e }
  return true
}
export async function showPreview(preview: boolean): Promise<void> {
  const t = telling.get(), s = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()
  if (!t || !s) throw new Error("Notifications are off on this device by now.")
  await tell({ ...t, preview }, s)
  if (telling.get() === t) put({ ...t, preview })
}
export async function turnOff(): Promise<void> {
  const t = telling.get()
  await quiet()
  // The subscription is over, so without this the server finds out by itself the next time.
  if (t) await ask("DELETE", `/v1/notices/device/${t.device}`).catch((e) => { if (!(e instanceof NoAnswer || e instanceof Refused)) throw e })
}
export const sendTest = async (): Promise<string> => text(object(await ask("POST", `/v1/notices/device/${telling.get()?.device}/test`), "answer").result, "result")

/** From now on nothing comes up here, and what is on the screen goes. It needs no connection, and does nothing if there was nothing. */
export async function quiet(): Promise<void> {
  if (!telling.get() && !read()) return
  put(undefined)
  await inTurn(async () => {
    await write(undefined).catch(() => {})
    const r = await navigator.serviceWorker.getRegistration()
    for (const n of await r?.getNotifications() ?? []) n.close()
    await (await r?.pushManager.getSubscription())?.unsubscribe()
  }).catch(() => {})
}
/** A chat was read, here or on another device. */
export async function takeAway(chat: string): Promise<void> {
  if (!telling.get()) return
  const r = await navigator.serviceWorker.getRegistration()
  for (const n of await r?.getNotifications() ?? []) if (n.tag === chat) n.close()
}

/** When someone opens the app: browsers change a subscription without saying so, or lose it. */
export async function keepUp({ person, session }: Whose): Promise<void> {
  const t = telling.get()
  if (!t) return
  if (t.person !== person) return quiet()
  try {
    if (cannot() || Notification.permission !== "granted") return await turnOff()
    const r = await navigator.serviceWorker.getRegistration()
    if (!r) return
    const s = await r.pushManager.getSubscription() ?? await subscribe(r)
    if (s.endpoint === t.endpoint && t.session === session) return
    await tell(t, s)
    if (telling.get() === t) put({ ...t, session, endpoint: s.endpoint })
  } catch (e) { if (e instanceof Refused && e.status === 409) await quiet() } // otherwise the next time
}
