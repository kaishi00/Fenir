// The colors and corners of the app. Each person picks their own.
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react"
import { Titled } from "../chats/why.tsx"
import { change, isLight, look } from "../look/look.ts"
import { alike, asText, fromText, ownScheme, paint, schemes, type Colors, type Look } from "../look/schemes.ts"
import { allSizes, resizeTo, size, textSizes, zoomNow } from "../look/size.ts"
import { useGlide, usePhone } from "../motion.ts"
import { useStore } from "../store.ts"
import { choose, languages, number, say, speaking } from "../words.ts"
import { arrows, Choice, Said } from "./settings.tsx"

const meanings = (): [keyof Colors, string][] => [["back", say("Tint of the background")], ["turn", say("Your turn")], ["work", say("Fenir is working")]]

export function LookPage() {
  const now = useStore(look), page = useRef<HTMLDivElement>(null), tiles = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState<string>(), [said, setSaid] = useState("")
  useGlide(page)
  useGlide(tiles)
  const set = (part: Partial<Look>) => { setDraft(undefined); setSaid(""); change({ ...now, ...part }) }
  function paste(text: string) {
    const next = fromText(text, now)
    setDraft(text)
    setSaid(next ? say("That works. It’s on.") : say("That isn’t a complete theme yet, so nothing changed."))
    if (next) change(next)
  }
  return <div className="look" ref={page}>
    <section className="part">
      <p className="muted">{say("Only you see this. Everyone here picks their own.")}</p>
      <div className="schemes" role="radiogroup" aria-label={say("Colors", "of the app")} ref={tiles} onKeyDown={arrows}>
        {[...Object.keys(schemes), ownScheme].map((name) => {
          const chosen = now.scheme === name
          return <button key={name} className="pick" role="radio" aria-checked={chosen} tabIndex={chosen ? 0 : -1} {...(chosen ? { "data-chosen": "" } : {})} onClick={() => set({ scheme: name })}>
            <Preview colors={name === ownScheme ? now.own : schemes[name]!} light={isLight(now)} />{name === ownScheme ? say("Your own") : name}
          </button>
        })}
      </div>
      {now.scheme === ownScheme && <div className="own" data-glide="own">
        {meanings().map(([id, name]) => <label key={id}><input type="color" value={now.own[id]} onChange={(e) => set({ own: { ...now.own, [id]: e.target.value } })} />{name}</label>)}
        <p className="small muted">{alike(now.own) ? say("“Your turn” and “Fenir is working” look almost the same. Pick two that are further apart.") : say("Fenir makes them lighter or darker where text needs it.")}</p>
      </div>}
    </section>
    <section className="part" data-glide="more">
      <div className="option"><h2>{say("Brightness", "whether the app is light or dark")}</h2><Choice label={say("Brightness", "whether the app is light or dark")} all={[["auto", say("Like my device")], ["dark", say("Dark", "how bright the app is")], ["light", say("Light", "how bright the app is")]]} chosen={now.brightness} onChoose={(brightness) => set({ brightness })} /></div>
      <div className="option"><h2>{say("Corners", "of what is drawn in the app")}</h2><Choice label={say("Corners", "of what is drawn in the app")} all={[["cut", say("Cut", "the shape of corners")], ["round", say("Round", "the shape of corners")], ["square", say("Square", "the shape of corners")]]} chosen={now.corners} onChoose={(corners) => set({ corners })} /></div>
    </section>
    <SizePart />
    <LanguageChoice />
    <section className="part" data-glide="share">
      <details>
        <summary>{say("Share this theme")}</summary>
        <p className="small muted" id="theme-help">{say("A theme is this short text. Copy it to someone, or paste one here to try it.")}</p>
        <textarea className="theme" dir="ltr" aria-label={say("Theme as text")} aria-describedby="theme-help" spellCheck={false} value={draft ?? asText(now)} onChange={(e) => paste(e.target.value)} />
        <Said>{said}</Said>
      </details>
    </section>
  </div>
}

/** How large things are on this device. A list to choose from, since a button would move away from under the pointer with each press. */
function SizePart() {
  const now = useStore(size), phone = usePhone(), real = useSyncExternalStore((f) => { addEventListener("resize", f); return () => removeEventListener("resize", f) }, zoomNow)
  const percent = (n: number) => number(n / 100, { style: "percent", maximumFractionDigits: 0 })
  const all = say("Everything", "what is made larger or smaller"), text = say("Text", "what is made larger or smaller"), chats = say("Width of chats")
  const one = (name: string, part: "all" | "text", steps: readonly number[], why: string) => <div className="option sized"><Titled name={name}>{why}</Titled>
    <select className="input" aria-label={say("Size: {what}", { what: name })} value={now[part]} onChange={(e) => resizeTo({ [part]: Number(e.target.value) })}>{steps.map((n) => <option key={n} value={n}>{percent(n)}</option>)}</select></div>
  return <section className="part" data-glide="size">
    <h2>{say("Size, on this device")}</h2>
    {one(all, "all", allSizes, say("Words, pictures, buttons and the space between them. Your browser’s own zoom still works, on top of this."))}
    {real * 100 < now.all - 0.5 && <p className="small muted" role="status">{say("This window has room for {size}. A wider one gets all of it.", { size: percent(real * 100) })}</p>}
    {one(text, "text", textSizes, say("Only the words, everywhere in Fenir. Everything around them stays as large as it is."))}
    {!phone && <div className="option sized"><Titled name={chats}>{say("With “Like the window”, a chat gets wider with its window until lines would be hard to read. “Full” uses all the room there is.")}</Titled>
      <Choice label={chats} all={[["narrow", say("Narrow", "how wide a chat is")], ["room", say("Like the window", "how wide a chat is")], ["full", say("Full", "how wide a chat is")]]} chosen={now.chat} onChoose={(chat) => resizeTo({ chat })} /></div>}
  </section>
}

/** In another language the whole page is a new one, and whoever chose it goes on where they were. */
let picked: string | undefined
/** Only where there is something to choose. A language that Fenir no longer has can be left too. */
function LanguageChoice() {
  const { language, chosen } = useStore(speaking), [problem, setProblem] = useState(""), id = useId()
  const input = useRef<HTMLSelectElement>(null)
  useEffect(() => { if (picked !== undefined) input.current?.focus(); picked = undefined }, [])
  if (languages.length < 2 && language === "en" && !chosen) return null
  async function pick(to: string) {
    setProblem("")
    picked = to
    const went = await choose(to || null)
    if (picked !== to) return // another one was chosen meanwhile
    if (went) { if (speaking.get().language === language) picked = undefined; return } // the same page stays
    picked = undefined
    setProblem(say("That language couldn’t be loaded. Try again when there is a connection."))
  }
  return <section className="part" data-glide="language">
    <div className="field"><label htmlFor={id}>{say("Language, on this device")}</label>
      <select className="input" id={id} ref={input} value={chosen ?? ""} onChange={(e) => void pick(e.target.value)}>
        <option value="">{say("Like my device")}</option>
        {languages.map(([one, name]) => <option key={one} value={one} lang={one}>{name}</option>)}
        {chosen && !languages.some(([one]) => one === chosen) && <option value={chosen}>{chosen}</option>}
      </select></div>
    <p className="problem" role="alert">{problem}</p>
  </section>
}

function Preview({ colors, light }: { colors: Colors; light: boolean }) {
  const c = paint(colors, light)
  return <span className="preview" style={{ "--preview-back": c["--bg"], "--preview-line": c["--raised-more"], "--preview-turn": c["--turn"], "--preview-work": c["--work"] }} aria-hidden="true">
    <svg viewBox="168 128 744 768"><use href="#logo" /></svg><span><i /><i /><i /></span>
  </span>
}
