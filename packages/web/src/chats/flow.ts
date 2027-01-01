// How a chat moves: one's own words leave the message box and take on the bot's color, and the page glides up below them.
// What it's called and how long it takes is the phone's, so both apps move alike. None of it ever holds back a word.
import { calm, move } from "../motion.ts"
import { forward } from "../words.ts"

/** Where the message box was for messages that were just sent from it, so that they come out of it. */
export const flights = new Map<string, DOMRect>()

/** The way that is left, for a page and for the face under its last words. It shrinks picture by picture, so what comes in meanwhile only adds to it. */
type Way = { page: number; face: number; of: HTMLElement | null; on: boolean; at: number }
const ways = new WeakMap<HTMLElement, Way>()
export const wayLeft = (flow: HTMLElement): number => ways.get(flow)?.page ?? 0
const face = (flow: HTMLElement) => flow.querySelector<HTMLElement>(".walker .face")
function put(flow: HTMLElement, w: Way): void {
  flow.style.transform = w.page > 0.3 ? `translateY(${w.page}px)` : ""
  if (w.of) w.of.style.translate = w.face > 0.3 ? `0 ${-w.face}px` : ""
}
/** What is left is one face's own, and never the next one's. */
function facing(flow: HTMLElement, w: Way): void { const f = face(flow); if (f !== w.of) { w.of = f; w.face = 0 } }
/** Ends the page's way where it is now. Gives how far the page has to be scrolled so that nobody sees it. */
export function halt(flow: HTMLElement): number {
  const w = ways.get(flow), left = w?.page ?? 0
  if (w && left) { w.page = 0; put(flow, w) }
  return left
}
/** Measures it where it will be. */
export function atRest(flow: HTMLElement): void { if (flow.style.transform) flow.style.transform = "" }
/** `by`: so far it went up at once. `down`: so far the face went down in it. */
export function glide(flow: HTMLElement, by: number, down: number): void {
  const w = ways.get(flow) ?? { page: 0, face: 0, of: null, on: false, at: 0 }
  ways.set(flow, w)
  if (calm()) return
  facing(flow, w)
  w.page += by
  w.face += down
  put(flow, w)
  if (w.on || (!w.page && !w.face)) return
  w.on = true
  w.at = performance.now()
  const step = (now: number) => {
    const ms = Math.min(50, Math.max(0, now - w.at))
    w.at = now
    facing(flow, w)
    if (calm()) w.page = w.face = 0
    w.page *= Math.exp(-ms / 85)
    w.face *= Math.exp(-ms / 50)
    if (w.page < 0.3) w.page = 0
    if (w.face < 0.3) w.face = 0
    put(flow, w)
    w.on = flow.isConnected && (w.page > 0 || w.face > 0)
    if (w.on) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

/** From the side of the send button. */
const pours = () => [0, 150].map((n) => ({ clipPath: `circle(${n}% at ${forward() > 0 ? 100 : 0}% 100%)` }))
/** A bubble with those words that nobody reads twice: they are no text in it. `kept`: with the outline of one that is only here. */
function copy(of: HTMLElement, plain: boolean, kept = false): HTMLElement {
  const e = document.createElement("p")
  e.className = "said copy"
  e.toggleAttribute("data-plain", plain)
  e.toggleAttribute("data-kept", kept)
  e.dataset.words = of.dataset.words
  e.ariaHidden = "true"
  return e
}
/** The color pours into a bubble that is there, and its words change at the edge. */
export function pour(e: HTMLElement): void {
  if (calm()) return
  const below = copy(e, true, true)
  Object.assign(below.style, { left: `${e.offsetLeft}px`, top: `${e.offsetTop}px`, width: `${e.getBoundingClientRect().width}px` })
  e.before(below)
  const a = move(e, pours(), 340, { easing: "cubic-bezier(.4,.1,.3,1)" })
  if (a) a.onfinish = a.oncancel = () => below.remove(); else below.remove()
}
/** The words go in a curve from exactly where they stood in the box to wherever their place is at that moment. `kept`: they get no color yet. */
export function fly(e: HTMLElement, from: DOMRect, kept: boolean): void {
  const app = e.closest<HTMLElement>(".app")
  if (calm() || !app) return
  const all = document.createElement("div"), below = copy(e, true, kept), look = getComputedStyle(e)
  all.className = "flight"
  for (const n of ["--c", "--on-c"]) all.style.setProperty(n, look.getPropertyValue(n))
  all.style.width = `${e.getBoundingClientRect().width}px`
  all.append(below)
  if (!kept) { const above = copy(e, false); all.append(above); move(above, pours(), 340, { delay: 50, easing: "cubic-bezier(.4,.1,.3,1)" }) }
  app.append(all)
  e.style.opacity = "0"
  // Both have a margin of their own around the words.
  const x = forward() > 0 ? from.x + 17.5 - parseFloat(look.paddingLeft) : from.right - 17.5 + parseFloat(look.paddingRight) - e.getBoundingClientRect().width, y = from.y + 13 - parseFloat(look.paddingTop), began = performance.now()
  const step = (now: number) => {
    const t = calm() ? 1 : Math.max(0, Math.min(1, (now - began) / 420)), to = e.getBoundingClientRect(), up = 1 - (1 - t) ** 3.4, aside = t * t * (3 - 2 * t)
    if (t < 1 && e.isConnected) {
      all.style.transform = `translate(${x + (to.x - x) * aside}px,${y + (to.y - y) * up}px)`
      requestAnimationFrame(step)
      return
    }
    all.remove()
    e.style.opacity = ""
    // The bot takes it in.
    move(e.closest(".page, .side-task")?.querySelector(".top-face .face, .task-top .face"), [{ translate: "0 0" }, { translate: "0 6px", offset: 0.35 }, { translate: "0 0" }], 360)
  }
  step(began)
}
/** Words that come in lumps are shown evenly, the last one never more than 300 ms late. `there`: they were, before anyone looked. */
export function pace(all: HTMLElement, there: boolean): void {
  if (calm()) return
  const fresh = [...all.querySelectorAll<HTMLElement>(".word-in:not([data-in])")], each = Math.min(45, 300 / fresh.length)
  fresh.forEach((e, i) => { e.dataset.in = ""; if (there) e.style.animation = "none"; else if (i) e.style.animationDelay = `${Math.round(i * each)}ms` })
}
