// Going in: the logo flies to its place in the app, which is already there and can be used underneath.
import { away, calm, move } from "../motion.ts"
import { forward } from "../words.ts"
import { rectOf, room } from "../look/size.ts"

/** Takes a copy of the gate before it goes. Call what it gives once the app is there. */
export function lift(gate: HTMLElement): () => void {
  const from = gate.querySelector<HTMLElement>(".mark")
  if (calm() || !from) return () => {}
  const { scrollTop } = gate
  const start = rectOf(from), copy = gate.cloneNode(true) as HTMLElement, logo = from.cloneNode(true) as HTMLElement
  // A copied canvas is empty, so its picture goes along.
  const canvas = from.querySelector("canvas")!, picture = logo.querySelector("canvas")!
  if (canvas.width && canvas.dataset.drawn !== undefined) {
    picture.width = canvas.width
    picture.height = canvas.height
    picture.getContext("2d")!.drawImage(canvas, 0, 0)
  }
  for (const e of [copy, logo]) { e.inert = true; e.ariaHidden = "true"; e.classList.add("leaving") }
  for (const e of copy.querySelectorAll("[id]")) e.removeAttribute("id")
  copy.querySelector<HTMLElement>(".mark")!.style.visibility = "hidden"
  Object.assign(logo.style, { position: "fixed", left: `${start.x}px`, top: `${start.y}px` })

  return () => {
    document.body.append(copy, logo)
    copy.scrollTop = scrollTop
    move(copy, [{ backgroundColor: "var(--bg)" }, { backgroundColor: "transparent" }], 220, { fill: "both" })
    move(copy.querySelector(".form"), [{ transform: "none", opacity: 1 }, { transform: `translateX(${48 * forward()}px)`, opacity: 0 }], 180, { easing: away, fill: "forwards" })
    setTimeout(() => copy.remove(), 230)

    const home = document.querySelector<HTMLElement>(".brand .mark"), end = home ? rectOf(home) : undefined
    const there = end?.width ? end : { x: forward() > 0 ? 14 : room().width - 49, y: 12, width: 35, height: 35 } // on a phone it leaves by the corner
    const x = there.x + there.width / 2 - (start.x + start.width / 2), y = there.y + there.height / 2 - (start.y + start.height / 2)
    if (home) home.style.visibility = "hidden"
    const flight = move(logo, [{ transform: "none", opacity: 1 }, { transform: `translate(${x}px,${y}px) scale(${there.height / Math.min(start.width, start.height * 1.02)})`, opacity: end?.width ? 1 : 0 }], 560, { easing: "cubic-bezier(.45,0,.12,1)", fill: "forwards" })
    const landed = () => { logo.remove(); if (home) home.style.visibility = "" }
    if (flight) { flight.onfinish = landed; flight.oncancel = landed } else landed()
    document.querySelectorAll(".list > *").forEach((e, i) => { if (!e.classList.contains("brand")) move(e, [{ transform: `translateX(${-18 * forward()}px)` }, { transform: "none" }], 320, { delay: i * 8 }) })
    move(document.querySelector(".page .scroll > .in"), [{ transform: "translateY(18px)" }, { transform: "none" }], 360)
  }
}
