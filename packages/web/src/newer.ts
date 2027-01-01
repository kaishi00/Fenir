// Moves an open page to a new version of the app. keep.js fetches it beside the old one, which would otherwise stay
// for as long as the page is open, and leave out whatever only the new one knows.
import { line } from "./chats/connection.ts"
import { app, unkept } from "./chats/state.ts"
import { work } from "./frame/tabs.ts"
import { place } from "./places.ts"

/** For so long away, nobody is in the middle of something there, such as taking a photo for a message. */
const awayMs = 600_000
let is = false, touched = false, left = 0
/** The fields that someone wrote in. */
const wrote = new Set<Element>()
/** Whether any of them is still there. */
const writes = () => { for (const e of wrote) if (!e.isConnected) wrote.delete(e); return wrote.size > 0 }
const load = () => { if (is && !unkept.get() && !app.get().unsent.some((u) => u.how === "sending")) location.reload() }

/** Fetches the newest version now, and opens it. After 20 seconds the page loads again either way, with what there is. */
export async function getNew(): Promise<void> {
  if (is) return location.reload() // it is here already
  const all = navigator.serviceWorker, came = new Promise((go) => { all?.addEventListener("controllerchange", go, { once: true }); setTimeout(go, 20_000) })
  const r = await all?.getRegistration().catch(() => undefined)
  if (r && await r.update().then(() => true, () => false)) await came
  location.reload()
}

export function keepNew(): void {
  const all = navigator.serviceWorker
  if (!all) return
  for (const e of ["pointerdown", "keydown", "wheel"]) addEventListener(e, () => { touched = true }, { passive: true, capture: true, once: true })
  let had = !!all.controller // the first one ever is no newer than this page
  all.addEventListener("controllerchange", () => { if (!had) { had = true; return } is = true; if (!touched) load() })
  // What is written in a message box is kept on the device. Anything else, such as half a reminder, is only on the page.
  addEventListener("input", (e) => { if (e.target instanceof Element && !e.target.closest(".composer")) wrote.add(e.target) }, { passive: true, capture: true })
  // Someone who goes elsewhere is done with what was here. With several pages, another one still has it.
  place.on(() => { if (is && work.get().panes.length === 1) setTimeout(() => { if (!writes()) load() }) }) // once a message that goes with it is on its way
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") left = Date.now()
    else if (Date.now() - left > awayMs && !writes() && !["settings", "bot", "memory"].includes(place.get().id)) load()
  })
  // Once the page is there, since it only helps the next time.
  setTimeout(() => void all.register("/keep.js").then((r) => {
    // A server that was away may have come back with a new version. Where a browser blocks this, `r` can be nothing.
    let on = line.get().on
    line.on(() => { const now = line.get().on; if (now && !on) void r?.update().catch(() => {}); on = now })
  }).catch(() => {}), 2000)
}
