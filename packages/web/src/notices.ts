// Whether this browser is told of answers, and for whom. keep.js shows them. It shows only what is meant for the device
// that is written down here, so whoever leaves is forgotten here first, before anyone else hears of it.
import { object, text } from "@fenir/protocol"
import { ask, entered, NoAnswer, Refused } from "./server.ts"
import { kept, store } from "./store.ts"
import { speaking } from "./words.ts"

/** `device`: made anew each time someone turns it on. `session` and `endpoint`: what the server was told last, or empty if it may not know. */
type Telling = { person: string; device: string; preview: boolean; session: string; endpoint: string }
type Whose = { person: string; session: string }
/** `over`: it is there from when someone leaves until all of theirs is gone, also if the page closes in between. */
const name = "fenir.notices", over = "fenir.notices.over"
function read(): Telling | undefined {
  if (kept.get(over)) return undefined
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
// Another tab turned it on or off.
addEventListener("storage", (e) => { if (e.key === name || e.key === over || e.key === null) telling.set(read()) })

const inTurn = <T>(f: () => Promise<T>): Promise<T> => navigator.locks.request(name, f) as Promise<T>
/** What keep.js goes by. */
const shelf = (f: (s: IDBObjectStore) => void): Promise<void> => new Promise((done, fail) => {
  const r = indexedDB.open(name, 1)
  r.onupgradeneeded = () => r.result.createObjectStore("kept")
  r.onerror = () => fail(r.error)
  r.onsuccess = () => {
    const t = r.result.transaction("kept", "readwrite")
    f(t.objectStore("kept"))
    t.oncomplete = () => { r.result.close(); done() }
    t.onabort = () => { r.result.close(); fail(t.error) }
  }
})
/** Whether it is still for them. Everything that waited asks this in its turn, before it writes anything down. */
const still = (t: Telling) => telling.get()?.device === t.device
/** Only in its turn. */
const bind = (t: Telling) => shelf((s) => { s.put(t.device, "device"); s.put(t.preview, "preview"); s.put(speaking.get().language, "language") })
/** The worker writes in the language of the app, also when that changes. */
speaking.on(() => { const t = telling.get(); if (t && "locks" in navigator) void inTurn(async () => { if (still(t)) await shelf((s) => s.put(speaking.get().language, "language")) }).catch(() => {}) })
/** Only in its turn too: Chrome drops a notification for good if it is asked for them while it is just showing that one. */
const notifications = async (): Promise<Notification[]> => await (await navigator.serviceWorker.getRegistration())?.getNotifications() ?? []
/** All that are on the screen, by the same rule as in keep.js. `over`: it is for someone else, was read, or isn't the newest of its chat. `words`: it shows some, and they are hidden by now. */
async function onScreen() {
  const all = await notifications()
  if (!all.length) return []
  let kept: IDBRequest[] = []
  await shelf((s) => { kept = ["device", "preview", "read", "newest"].map((k) => s.get(k)) })
  const [device, preview, read, newest] = kept.map((r) => r.result)
  return all.map((n) => ({
    n, words: preview === false && n.body !== n.data?.plain,
    over: !device || n.data?.device !== device || (typeof n.data.at === "number" && n.data.at <= (read?.[n.data.chat] ?? 0)) || (newest?.[n.tag] && newest[n.tag].key !== n.data.key && (n.data.at ?? 0) <= newest[n.tag].at),
  }))
}
/** Takes away what shouldn't be there any more. An iPhone does that only 30 seconds after it came up, and doesn't say so. What is left is tried again then, or when Fenir is opened the next time. */
async function tidy(again = true): Promise<void> {
  const gone = async () => (await onScreen()).filter((x) => x.over || x.words)
  for (const { n } of await gone()) n.close()
  if (again && (await gone()).length) setTimeout(() => void inTurn(() => tidy(false)).catch(() => {}), 31_000)
}

/** Nothing of whoever was told here stays. One part that fails doesn't keep the others, and all of it is tried again. False: something is left. */
async function clean(): Promise<boolean> {
  last = {}
  let whole = true
  for (const f of [
    () => shelf((s) => s.clear()),
    async () => { for (const n of await notifications()) n.close() },
    tidy, // looks whether they went
    async () => { await (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription())?.unsubscribe() },
  ]) try { await f() } catch { whole = false }
  if (whole) kept.drop(over)
  return whole
}
let last: Record<string, number> = {}
if (kept.get(over) && "locks" in navigator && "serviceWorker" in navigator) void inTurn(clean).catch(() => {})
else if ("locks" in navigator && "serviceWorker" in navigator) void inTurn(tidy).catch(() => {})

export type Cannot = "insecure" | "home-screen" | "blocked" | "unsupported"
/** An iPhone or iPad, which says that it is a Mac. */
export const onApple = (): boolean => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac OS/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
/** Why this browser can't be told anything. */
export function cannot(): Cannot | undefined {
  if (!isSecureContext) return "insecure"
  if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window && "locks" in navigator)) return onApple() && !matchMedia("(display-mode: standalone)").matches ? "home-screen" : "unsupported"
  return Notification.permission === "denied" ? "blocked" : undefined
}

const serverKey = async (): Promise<string> => text(object(await ask("GET", "/v1/notices/key"), "answer").key, "key")
async function subscribe(r: ServiceWorkerRegistration, applicationServerKey: string): Promise<PushSubscription> {
  try { return await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey }) } catch (e) { throw new Error("This browser couldn’t reach its own service for notifications. Try again later.", { cause: e }) }
}
const tell = (t: Telling, s: PushSubscription) => ask("PUT", "/v1/notices/device", { id: t.device, transport: "web-push", address: s.toJSON(), preview: t.preview })

/** The worker that shows them, once it runs. The browser's own promise for that waits for ever if it can't be set up. */
async function worker(): Promise<ServiceWorkerRegistration> {
  const no = "Fenir couldn’t get this browser ready for notifications. Try again."
  const r = await navigator.serviceWorker.register("/keep.js").catch((e) => { throw new Error(no, { cause: e }) }), w = r.installing ?? r.waiting, off = new AbortController()
  await new Promise<void>((done, fail) => {
    const look = () => { if (r.active) done(); else if (!w || w.state === "redundant") fail(new Error(no)) }
    w?.addEventListener("statechange", look, { signal: off.signal })
    look()
  }).finally(() => off.abort())
  return r
}

/** Only from a click, and nothing slow comes before the question, or Safari doesn't ask it. False if they said no. */
export async function turnOn({ person, session }: Whose): Promise<boolean> {
  const { times } = entered, here = () => { if (times !== entered.times) throw new Error("Someone else is here by now.") }
  if (await Notification.requestPermission() !== "granted") return false
  const r = await worker(), key = await serverKey(), t = { person, session: "", device: crypto.randomUUID(), preview: true, endpoint: "" }
  let s: PushSubscription
  try {
    // In one turn, because the worker lets go of a subscription that is nobody's, and a push from before can come at any time.
    s = await inTurn(async () => {
      // New keys too, so nothing that was for someone before can be opened.
      here()
      if (!await clean()) throw new Error("This browser still holds on to notifications from before. Try again.")
      here()
      const s = await subscribe(r, key)
      try { here() } catch (e) { await clean(); throw e }
      put(t)
      await bind(t)
      return s
    })
    here()
    await tell(t, s)
  } catch (e) { if (telling.get() === t) await quiet(); throw e }
  if (telling.get() === t) put({ ...t, session, endpoint: s.endpoint })
  return true
}
/** Hiding holds here at once, whatever the server says, also for what is on the screen or on its way. */
export async function showPreview(preview: boolean): Promise<void> {
  const t = telling.get(), r = await navigator.serviceWorker.getRegistration(), s = await r?.pushManager.getSubscription()
  if (!t || !r || !s || !still(t)) throw new Error("Notifications are off on this device by now.")
  const now = { ...t, preview: t.preview && preview, endpoint: "" } // if no answer comes, the server is told this again the next time
  put(now)
  if (!preview) {
    await inTurn(async () => {
      if (!still(t)) return
      await bind(now)
      // The new one first: closing the one before can take a moment, and would take away one with the same tag. Its words go in any case.
      try {
        for (const { n, over, words } of await onScreen()) if (words && !over) {
          const key = crypto.randomUUID()
          await shelf((s) => { const q = s.get("newest"); q.onsuccess = () => s.put({ ...q.result, [n.tag]: { key, at: n.data.at ?? 0 } }, "newest") })
          await r.showNotification(n.title, { body: n.data.plain, tag: n.tag, data: { ...n.data, key }, icon: n.icon, silent: true })
        }
      } finally { await tidy() }
    })
    if (!still(t)) return
  }
  await tell({ ...t, preview }, s)
  if (telling.get() !== now) return
  put({ ...t, preview })
  if (preview) await inTurn(async () => { if (still(t)) await bind({ ...t, preview }) })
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
  if (!telling.get() && !read() && !kept.get(over)) return
  kept.set(over, "1")
  put(undefined)
  await inTurn(clean).catch(() => {})
}
/** Up to when each chat was read, here or on another device. What was read goes, and doesn't come up any more if it is still on its way. */
export async function takeAway(read: Record<string, number>): Promise<void> {
  if (!telling.get()) return
  const more = Object.fromEntries(Object.entries(read).filter(([chat, at]) => at > (last[chat] ?? 0)))
  if (!Object.keys(more).length) return
  await inTurn(async () => {
    if (!telling.get()) return
    await shelf((s) => {
      const r = s.get("read")
      r.onsuccess = () => s.put(Object.fromEntries(Object.entries({ ...r.result as typeof read | undefined, ...more }).sort((a, b) => b[1] - a[1]).slice(0, 200)), "read")
    })
    for (const n of await notifications()) if (typeof n.data?.at === "number" && n.data.at <= (more[n.data.chat] ?? 0)) n.close() // not all of `more` may have been kept
    await tidy()
    last = { ...last, ...more } // if any of it failed, it is tried again with the next change
  }).catch(() => {})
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
    const had = await r.pushManager.getSubscription()
    const key = had ? "" : await serverKey()
    const s = await inTurn(async () => {
      if (!still(t)) return
      const s = had ?? await subscribe(r, key)
      if (!still(t) || (s.endpoint === t.endpoint && t.session === session)) return
      await bind(t) // turning it on may have been cut off before this
      return s
    })
    if (!s || !still(t)) return
    await tell(t, s)
    if (telling.get() === t) put({ ...t, session, endpoint: s.endpoint })
  } catch (e) { if (e instanceof Refused && e.status === 409) await quiet() } // otherwise the next time
}
