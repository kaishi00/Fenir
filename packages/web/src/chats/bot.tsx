// A bot's face, and choosing one. Bots are cut like the logo's ribbon, and people are round.
import { faceColors, shapes, type Bot, type Look, type Picture } from "@fenir/protocol"
import { useEffect, useRef, type CSSProperties } from "react"
import { drawings, stillOf } from "../faces/drawn.ts"
import { usePicture, usePictureColor, usePictureOf } from "../faces/pictures.ts"
import { useGlide } from "../motion.ts"
import { arrows } from "../settings/settings.tsx"
import { useDoing, whileSeen, type Doing } from "../status.tsx"
import { say } from "../words.ts"

const colors = ["#a490ff", "#62ceff", "#7fdcc4", "#d99cf5", "#f0b98a", "#9fb4ff"] // a bot keeps its own, whatever the scheme
const named: Record<NonNullable<Look["color"]>, string> = { iris: "#a490ff", ice: "#62ceff", blue: "#8fb0ff", mint: "#7fdcc4", lime: "#c5df7c", amber: "#f0b98a", rose: "#f79ab8", orchid: "#d99cf5" }
type Shown = Pick<Bot, "id" | "name" | "face"> & { picture?: Picture | undefined }
/** The one place that says what color a bot has: what the person picked, or what its own picture, its drawing or its letter brings. */
export function colorOf(bot: Shown | undefined): string {
  const { shape, color } = bot ? bot.face ?? { shape: "letter" as const, color: null } : { shape: "wolf" as const, color: null }
  const n = [...(bot?.id ?? "")].reduce((x, c) => (x * 31 + c.charCodeAt(0)) >>> 0, 7)
  return color ? named[color] : bot?.picture?.color ?? (shape === "letter" ? colors[n % colors.length]! : drawings[shape].color)
}
/** Makes a place this bot's: what is in it can take its color, and has one for words on that. See `.its` in frame.css. */
export function useInColorOf(): (bot: Shown | undefined) => CSSProperties {
  const picture = usePictureOf() // one that was just chosen counts before the server has it, as it does in the face
  return (bot) => ({ "--c": colorOf(bot && { ...bot, picture: picture(bot) }), "--on-c": "#080b14" }) as CSSProperties
}
const moving: readonly (Doing | undefined)[] = ["thinking", "writing", "working", "attention"]
/** `does`: what it is doing, which a drawn one goes along with. It sleeps when that is "idle", and is awake without it. In small places it moves only then.
 * `moves`: where it is what one looks at. Everywhere else a picture of the person's own that moves stands still. */
export function Face({ bot, size = "", moves = false, does }: { bot: Shown | undefined; size?: "small" | "large" | "huge" | ""; moves?: boolean; does?: Doing | undefined }) {
  const own = usePicture(bot, moves), shape = bot ? bot.face?.shape ?? "letter" : "wolf", doing = does ? { "data-does": does } : {}, all = useRef<HTMLSpanElement>(null)
  const lives = !own && shape !== "letter" && (moving.includes(does) || (does !== "idle" && (size === "large" || size === "huge")))
  useEffect(() => (lives ? whileSeen(all.current!) : undefined), [lives])
  if (own) return <span className={`face own-picture ${size}`} {...(own.news ? { "data-new": "" } : {})} {...doing}><img src={own.url} alt="" draggable={false} /></span>
  if (shape === "letter") return <span className={`face ${size}`} data-letter={[...(bot!.name || "?")][0]} style={{ background: colorOf({ ...bot!, picture: undefined }), color: "#080b14" }} {...doing} />
  return <span className={`face ${size}`} ref={all} {...doing}>{lives
    ? <svg viewBox="0 0 200 200" aria-hidden="true" dangerouslySetInnerHTML={{ __html: drawings[shape].parts }} />
    : <img src={stillOf(shape, does === "idle")} alt="" decoding="sync" draggable={false} />}</span>
}
/** Its face, as busy as it is in this chat. `here`: in the chat itself, where it stays awake. */
export function BusyFace({ chat, here = false, ...o }: { chat: string; here?: boolean } & Omit<Parameters<typeof Face>[0], "does">) {
  const { doing } = useDoing(chat)
  return <Face {...o} does={here && doing === "idle" ? undefined : doing} />
}

/** What a new one starts with: a drawing that none of these has, as long as there is one. */
export function unused(bots: Bot[]): Look {
  const all = shapes.slice(1)
  return { shape: all.find((s) => !bots.some((b) => b.face?.shape === s)) ?? all[bots.length % all.length]!, color: null }
}
/** What each is called, for who chooses one. */
const titles: Record<Look["shape"], () => string> = {
  letter: () => say("Letter", "a bot's face: the first letter of its name"),
  wolf: () => say("Wolf", "a picture to choose as a bot's face"),
  cat: () => say("Cat", "a picture to choose as a bot's face"),
  octopus: () => say("Octopus", "a picture to choose as a bot's face"),
  astronaut: () => say("Astronaut", "a picture to choose as a bot's face"),
  diver: () => say("Diver", "a picture to choose as a bot's face"),
  robot: () => say("Robot", "a picture to choose as a bot's face"),
  frog: () => say("Frog", "a picture to choose as a bot's face"),
  ghost: () => say("Ghost", "a picture to choose as a bot's face"),
  cabin: () => say("Cabin", "a picture to choose as a bot's face"),
  lighthouse: () => say("Lighthouse", "a picture to choose as a bot's face"),
  balloon: () => say("Balloon", "a picture to choose as a bot's face"),
  cactus: () => say("Cactus", "a picture to choose as a bot's face"),
  moon: () => say("Moon", "a picture to choose as a bot's face"),
  volcano: () => say("Volcano", "a picture to choose as a bot's face"),
  teapot: () => say("Teapot", "a picture to choose as a bot's face"),
  radio: () => say("Radio", "a picture to choose as a bot's face"),
}
const colorNames: Record<NonNullable<Look["color"]>, () => string> = {
  iris: () => say("Iris", "a color"),
  ice: () => say("Ice", "a color"),
  blue: () => say("Blue", "a color"),
  mint: () => say("Mint", "a color"),
  lime: () => say("Lime", "a color"),
  amber: () => say("Amber", "a color"),
  rose: () => say("Rose", "a color"),
  orchid: () => say("Orchid", "a color"),
}
const radio = (on: boolean) => ({ type: "button" as const, className: "pick", role: "radio", "aria-checked": on, tabIndex: on ? 0 : -1, ...(on ? { "data-chosen": "" } : {}) })
/** A color that was picked stays with the next one. */
export function Faces({ bot, face, onChoose }: { bot: Pick<Bot, "id" | "name">; face: Look; onChoose: (l: Look) => void }) {
  const all = useRef<HTMLDivElement>(null)
  useGlide(all)
  return <div className="faces"><div role="radiogroup" aria-label={say("Face", "a bot's picture")} ref={all} onKeyDown={arrows}>{[...shapes.slice(1), shapes[0]].map((shape) => {
    const called = titles[shape](), look: Look = { shape, color: face.color }
    return <button key={shape} {...radio(shape === face.shape)} aria-label={called} title={called} onClick={() => onChoose(look)}><Face bot={{ ...bot, face: look }} /></button>
  })}</div></div>
}
/** The color of what belongs to a bot. Its face brings one, and the person can pick another. */
export function Colors({ bot, face, onChoose }: { bot: Shown; face: Look; onChoose: (l: Look) => void }) {
  const all = useRef<HTMLDivElement>(null), brings = usePictureColor(bot) ?? colorOf({ ...bot, picture: undefined, face: { ...face, color: null } }), own = say("Its own", "the color that a bot's face brings")
  useGlide(all)
  return <div className="faces"><div role="radiogroup" aria-label={say("Color", "of a bot")} ref={all} onKeyDown={arrows}>
    <button {...radio(face.color === null)} aria-label={own} title={own} onClick={() => onChoose({ ...face, color: null })}><i data-own="" style={{ color: brings }} /></button>
    {faceColors.map((color) => <button key={color} {...radio(color === face.color)} aria-label={colorNames[color]()} title={colorNames[color]()} onClick={() => onChoose({ ...face, color })}><i style={{ background: named[color] }} /></button>)}
  </div></div>
}
