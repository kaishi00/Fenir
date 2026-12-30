// Keeps the app itself on this device, so that it opens at once on a slow connection or without one.
// What it shows then is the saved copy (chats/saves.ts). Nothing of a person is in here: /v1 is never touched.
// A new version is fetched while the old one is in use, and is there the next time Fenir is opened.
const name = "__NAME__", files = "__FILES__"

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(name).then((c) => c.addAll(files.map((f) => new Request(f, { cache: f.startsWith("/assets/") ? "default" : "reload" })))).then(() => self.skipWaiting()))
})
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((all) => Promise.all(all.filter((n) => n !== name).map((n) => caches.delete(n)))).then(() => self.clients.claim()))
})
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname === "/v1" || url.pathname.startsWith("/v1/")) return
  e.respondWith(caches.match(e.request.mode === "navigate" ? "/index.html" : url.pathname).then((have) => have ?? fetch(e.request)))
})
