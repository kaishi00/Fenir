// A bot's face, and choosing one. Bots are cut like the logo's ribbon, and people are round.
import { faceColors, shapes, type Bot, type Look } from "@fenir/protocol"
import { useRef, type CSSProperties } from "react"
import { usePicture } from "../faces/pictures.ts"
import { useGlide } from "../motion.ts"
import { arrows } from "../settings/settings.tsx"
import { useDoing, type Doing } from "../status.tsx"

const colors = ["#a490ff", "#62ceff", "#7fdcc4", "#d99cf5", "#f0b98a", "#9fb4ff"] // a bot keeps its own, whatever the scheme
const named: Record<Look["color"], string> = { iris: "#a490ff", ice: "#62ceff", blue: "#8fb0ff", mint: "#7fdcc4", lime: "#c5df7c", amber: "#f0b98a", rose: "#f79ab8", orchid: "#d99cf5" }
/** Cut with straight lines, like the logo. A hole is a second outline in the same one. */
const drawn: Record<Exclude<Look["shape"], "letter">, string> = {
  wolf: "M12 6L36 28H64L88 6 84 54 63 73 50 94 37 73 16 54z",
  fox: "M4 8L36 34H64L96 8 90 52 50 96 10 52zM20 53L43 65 47 83zM80 53L57 65 53 83z",
  cat: "M14 6L36 26H64L86 6V64L66 90H34L14 64zM33 42L40 53 33 64 26 53zM67 42L74 53 67 64 60 53z",
  owl: "M12 4L36 18H64L88 4V60L50 98 12 60zM34 32L46 44 34 56 22 44zM66 32L78 44 66 56 54 44zM50 58L57 68 50 80 43 68z",
  bear: "M8 10H32L40 20H60L68 10H92V36L84 44V68L66 92H34L16 68V44L8 36zM36 60H64L50 78z",
  hare: "M22 0L42 8 46 42H54L58 8 78 0 72 46 82 62 66 90 50 98 34 90 18 62 28 46z",
  fish: "M2 50L32 20H56L74 42 98 20V80L74 58 56 80H32zM26 40H37V51H26z",
  leaf: "M92 6V52L64 82H36L18 100 4 86 19 68V40L52 6zM74 25L34 58 42 66z",
  flame: "M54 2L82 42V68L64 96H36L18 68V48L32 32 40 48z",
  moon: "M64 4L30 14 10 46 20 80 52 98 84 86 94 66 66 66 46 46 48 22z",
  peak: "M0 88L36 16 53 50 64 34 100 88z",
}
type Shown = Pick<Bot, "id" | "name" | "face" | "picture">
export function colorOf(bot: Shown | undefined): string {
  const n = [...(bot?.id ?? "")].reduce((x, c) => (x * 31 + c.charCodeAt(0)) >>> 0, 7), color = bot ? bot.face?.color : "blue"
  return color ? named[color] : colors[n % colors.length]!
}
/** Makes a place this bot's: what is in it can take its color, and has one for words on that. See `.its` in frame.css. */
export const inColorOf = (bot: Shown | undefined) => ({ "--c": colorOf(bot), "--on-c": "#080b14" }) as CSSProperties
/** `does`: what it is doing, which its face goes along with. `moves`: where it is what one looks at. Everywhere else a picture that moves stands still. */
export function Face({ bot, size = "", does, moves = false }: { bot: Shown | undefined; size?: "small" | "large" | "huge" | ""; does?: Doing; moves?: boolean }) {
  const own = usePicture(bot, moves), shape = bot ? bot.face?.shape ?? "letter" : "wolf", style = { background: colorOf(bot), color: "#080b14" }, doing = does ? { "data-does": does } : {}
  if (own) return <span className={`face own-picture ${size}`} {...(own.news ? { "data-new": "" } : {})} {...doing}><img src={own.url} alt="" draggable={false} /></span>
  if (shape === "letter") return <span className={`face ${size}`} data-letter={[...(bot!.name || "?")][0]} style={style} {...doing} />
  return <span className={`face ${size}`} style={style} {...doing}><svg viewBox="0 0 100 100" fill="currentColor" fillRule="evenodd" aria-hidden="true"><path d={drawn[shape]} /></svg></span>
}

/** Its face, as busy as it is in this chat. */
export const BusyFace = ({ chat, ...o }: { chat: string } & Omit<Parameters<typeof Face>[0], "does">) => <Face {...o} does={useDoing(chat).doing} />

/** What a new one starts with: a shape and a color that none of these has, as long as there are any. */
export function unused(bots: Bot[]): Look {
  const free = <T,>(all: readonly T[], taken: (T | undefined)[]) => all.find((x) => !taken.includes(x)) ?? all[bots.length % all.length]!
  return { shape: free(shapes.slice(1), bots.map((b) => b.face?.shape)), color: free(faceColors, bots.map((b) => b.face?.color)) }
}
const capital = (x: string) => x[0]!.toUpperCase() + x.slice(1)
/** `name`: whose, for the letter. */
export function Faces({ name, face, onChoose }: { name: string; face: Look; onChoose: (l: Look) => void }) {
  const one = useRef<HTMLDivElement>(null), two = useRef<HTMLDivElement>(null)
  useGlide(one)
  useGlide(two)
  const radio = (on: boolean) => ({ type: "button" as const, className: "pick", role: "radio", "aria-checked": on, tabIndex: on ? 0 : -1, ...(on ? { "data-chosen": "" } : {}) })
  return <div className="faces">
    <div role="radiogroup" aria-label="Shape" ref={one} onKeyDown={arrows}>{shapes.map((shape) => <button key={shape} {...radio(shape === face.shape)} aria-label={capital(shape)} title={capital(shape)} onClick={() => onChoose({ ...face, shape })}><Face bot={{ id: "", name, face: { ...face, shape } }} /></button>)}</div>
    <div role="radiogroup" aria-label="Color" ref={two} onKeyDown={arrows}>{faceColors.map((color) => <button key={color} {...radio(color === face.color)} aria-label={capital(color)} title={capital(color)} onClick={() => onChoose({ ...face, color })}><i style={{ background: named[color] }} /></button>)}</div>
  </div>
}
