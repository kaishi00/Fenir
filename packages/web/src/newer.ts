// Moves an open page to a new version of the app. keep.js fetches it beside the old one, which would otherwise stay
// for as long as the page is open, and leave out whatever only the new one knows.
import { recording, underway } from "./busy.ts"
import { line } from "./chats/connection.ts"
import { onlyHere } from "./chats/drafts.ts"
import { app, unkept } from "./chats/state.ts"
import { work } from "./frame/tabs.ts"
import { place } from "./places.ts"
import { store } from "./store.ts"

/** For so long away, nobody is in the middle of something there, such as taking a photo for a message. */
const awayMs = 600_000
let is = false, touched = false, left = 0
/** The fields that someone wrote in. */
const wrote = new Set<Element>()
/** When something last began that a reload would lose. */
let began = 0
for (const s of [recording, unkept]) s.on(() => { if (s.get()) began = performance.now() })
/** Whether any of them is still there. */
const writes = () => { for (const e of wrote) if (!e.isConnected) wrote.delete(e); return wrote.size > 0 }
/** Whether a new one is here and the page is still the old one, because someone is busy on it (old.tsx says so). */
export const behind = store(false)
/** Whether loading the page again would lose something that is only on it. */
export const wouldLose = () => writes() || unkept.get() || onlyHere() || recording.get() > 0
/** Until nothing is on its way, and whoever sent it knows how it ended. Each request ends by itself. */
const settled = async () => { while (underway.get()) await new Promise<void>((go) => { const off = underway.on(() => { off(); setTimeout(go) }) }) }
const load = () => { if (is && !underway.get() && !recording.get() && !onlyHere() && !unkept.get() && !app.get().unsent.some((u) => u.how === "sending")) location.reload(); else behind.set(is) }
/** Someone is done with one thing and begins the next, without going to another place: a step of the set-up, or coming in. */
export const moveOn = () => { if (is && !writes()) load() }

/** Whether someone was told that loading the page would lose something, and hasn't answered yet (old.tsx). */
export const asks = store(false)
/** Fetches the newest version now, and opens it. After 20 seconds the page loads again either way, with what there is. False if something
 * would be lost: then it asks. `anyway`: they said yes to that. It counts for what was there then, so what begins while this waits is asked about too. */
export async function getNew(anyway = false): Promise<boolean> {
  const at = anyway && performance.now(), all = navigator.serviceWorker
  await settled()
  if (!is) {
    const came = new Promise((go) => { all?.addEventListener("controllerchange", go, { once: true }); setTimeout(go, 20_000) }), r = await all?.getRegistration().catch(() => undefined)
    if (r && await r.update().then(() => true, () => false)) await came
    await settled()
  }
  if (wouldLose() && (at === false || began > at)) { asks.set(true); return false }
  location.reload()
  return true
}

export function keepNew(): void {
  const all = navigator.serviceWorker
  if (!all) return
  for (const e of ["pointerdown", "keydown", "wheel", "input"]) addEventListener(e, () => { touched = true }, { passive: true, capture: true, once: true })
  let had = !!all.controller // the first one ever is no newer than this page
  all.addEventListener("controllerchange", () => { if (!had) { had = true; return } is = true; if (touched) behind.set(true); else load() })
  // What is written in a message box is kept on the device. Anything else, such as half a reminder, is only on the page.
  addEventListener("input", (e) => { if (e.target instanceof Element && !e.target.closest(".composer, [data-kept], [type=search]")) { wrote.add(e.target); began = performance.now() } else setTimeout(() => { if (onlyHere()) began = performance.now() }) }, { passive: true, capture: true })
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
