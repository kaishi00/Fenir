// Keeps the app itself on this device, so that it opens at once on a slow connection or without one.
// What it shows then is the saved copy (chats/saves.ts). Nothing of a person is in here: /v1 is never touched.
// A new version is fetched while the old one is in use, and is there the next time Fenir is opened.
const name = "__NAME__", files = "__FILES__"

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(name).then((c) => c.addAll(files.map((f) => new Request(f, { cache: f.startsWith("/assets/") ? "default" : "reload" }))).then(() => words(c))).then(() => self.skipWaiting()))
})
/** The language that was kept so far, as it is in this version. A version comes without it rather than not at all. */
async function words(c) {
  const spoken = new Set()
  for (const n of await caches.keys()) for (const { url } of await (await caches.open(n)).keys()) if (new URL(url).pathname.startsWith("/words/")) spoken.add(new URL(url).pathname)
  await Promise.all([...spoken].map((f) => fetch(new Request(f, { cache: "reload" })).then((got) => isWords({ pathname: f }, got) && c.put(f, got)).catch(() => {})))
}
/** The server answers with the page itself for a file it doesn't have. */
const isWords = (url, got) => got.ok && url.pathname.startsWith("/words/") && got.headers.get("content-type")?.startsWith("application/json")
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((all) => Promise.all(all.filter((n) => n !== name).map((n) => caches.delete(n)))).then(() => self.clients.claim()))
})
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname === "/v1" || url.pathname.startsWith("/v1/")) return
  e.respondWith(caches.match(e.request.mode === "navigate" ? "/index.html" : url.pathname).then((have) => have ?? fetch(e.request).then((got) => {
    // What draws formulas and diagrams comes with the first of them, and stays too. So does a language.
    if (got.ok && (url.pathname.startsWith("/assets/") || isWords(url, got))) { const copy = got.clone(); e.waitUntil(caches.open(name).then((c) => c.put(url.pathname, copy)).catch(() => {})) }
    return got
  })))
})

// Notifications. The app writes which device this browser is for whoever is signed in (notices.ts), and only what is
// meant for that one is ever shown. Both take turns, so nothing comes up once someone has left. It also writes up to
// when each chat was read and whether the words of an answer may show, because a push can come late.
const inTurn = (f) => navigator.locks.request("fenir.notices", f)
const shelf = (mode, f) => new Promise((done, fail) => {
  const r = indexedDB.open("fenir.notices", 1)
  r.onupgradeneeded = () => r.result.createObjectStore("kept")
  r.onerror = () => fail(r.error)
  r.onsuccess = () => {
    const t = r.result.transaction("kept", mode), got = f(t.objectStore("kept"))
    t.oncomplete = () => { r.result.close(); done(got.result) }
    t.onabort = () => { r.result.close(); fail(t.error) }
  }
})

const kept = () => shelf("readonly", (s) => { const all = ["device", "preview", "ids", "read", "shown", "newest", "language"].map((k) => s.get(k)); return { get result() { return all.map((r) => r.result) } } })
/**
 * Takes away what shouldn't be there any more, by the same rule as in notices.ts, and says how many there were. An iPhone
 * doesn't know that one with the same tag takes the place of the one before.
 */
async function tidy() {
  const [device, preview, , read = {}, , newest = {}] = await kept()
  const gone = (await self.registration.getNotifications()).filter(({ tag, body, data: d }) => !device || d?.device !== device || (d.at && d.at <= (read[d.chat] ?? 0)) || (newest[tag] && newest[tag].key !== d.key && (d.at ?? 0) <= newest[tag].at) || (preview === false && body !== d.plain))
  for (const n of gone) n.close()
  return gone.length
}

self.addEventListener("push", (e) => {
  // The words first: whoever signs out waits for their turn, and never for a slow connection.
  e.waitUntil(kept().then((all) => speaker(all[6]), () => speaker()).then((say) => inTurn(async () => {
    try { await show(e, say) } finally {
      // Not earlier, or a slow close could take the new one too. An iPhone refuses in the first 30 seconds, and doesn't say so. The push
      // doesn't wait for the second try, so the one after it isn't held up. If the worker has ended by then, the next push or the app does it.
      if (await tidy() && await tidy()) setTimeout(() => void inTurn(tidy).catch(() => {}), 31_000)
    }
  })))
})
/** What a notification says in the app's own words, in the language of the app here (notices.ts). In English if that can't be had. */
async function speaker(language) {
  let words = {}
  if (language && language !== "en") try {
    const f = `/words/${language}.json`, got = await caches.match(f) ?? await fetch(f, { signal: AbortSignal.timeout(4000) })
    if (isWords({ pathname: f }, got)) words = await got.json()
  } catch { /* English does */ }
  return (text, about) => words[about ? `${text} // ${about}` : text] || text
}
/** Told apart also where nothing of the chat may show. A new kind gets its own words here. */
const plainly = (why, say) => why === "test" ? say("Notifications work on this device.") : why === "answered" ? say("New answer") : why === "reminder" ? say("Reminder", "a notification that the person asked for") : why === "question" ? say("A question waits for you. Open the chat to answer it.") : why === "needs-you" ? say("There’s no whole answer. Open the chat to go on.") : say("There is something new.")
async function show(e, say) {
  const [mine, preview, ids = [], read = {}, shown = {}, newest = {}] = await kept()
  // Nobody here wants any. A subscription that is still there was left behind.
  if (!mine) { const old = await self.registration.pushManager.getSubscription(); await old?.unsubscribe(); return }
  let told
  try { told = e.data.json() } catch { return }
  if (told.device !== mine) return // for someone who had this browser before. The subscription there is now may be a new one, so it stays
  const { chat, at } = told, again = ids.includes(told.id), tag = told.slot ?? chat ?? "test" // a reminder keeps a place of its own beside what else its chat has
  if (chat && (at <= (read[chat] ?? 0) || at < (shown[tag] ?? 0))) return // it was read by now, or a newer one overtook it
  const key = crypto.randomUUID(), plain = plainly(told.why, say)
  await self.registration.showNotification(told.bot, { body: (preview !== false && told.preview) || plain, tag, data: { device: mine, chat, at, plain, key }, icon: "/icon-192.png", ...(again ? { silent: true } : { renotify: true }) })
  await shelf("readwrite", (s) => {
    if (chat) s.put(Object.fromEntries(Object.entries({ ...shown, [tag]: at }).sort((a, b) => b[1] - a[1]).slice(0, 200)), "shown")
    delete newest[tag]
    s.put(Object.fromEntries([...Object.entries(newest), [tag, { key, at: at ?? 0 }]].slice(-200)), "newest")
    return s.put([...ids.filter((x) => x !== told.id), told.id].slice(-100), "ids")
  })
}
self.addEventListener("notificationclick", (e) => {
  e.notification.close()
  e.waitUntil(tapped(e.notification.data?.chat))
})
/** Opens the chat, in a window that is there if there is one. */
async function tapped(chat) {
  const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true }), w = all.find((c) => c.focused) ?? all.find((c) => c.visibilityState === "visible") ?? all[0]
  if (!w) return void await self.clients.openWindow(chat ? `/chat/${chat}` : "/")
  await w.focus().catch(() => {})
  if (chat) w.postMessage({ open: chat })
}
