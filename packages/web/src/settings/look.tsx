// The colors and corners of the app. Each person picks their own.
import { useRef, useState } from "react"
import { change, isLight, look } from "../look/look.ts"
import { alike, asText, fromText, ownScheme, paint, schemes, type Colors, type Look } from "../look/schemes.ts"
import { useGlide } from "../motion.ts"
import { useStore } from "../store.ts"
import { arrows, Choice, Said } from "./settings.tsx"

const meanings: [keyof Colors, string][] = [["back", "Tint of the background"], ["turn", "Your turn"], ["work", "Fenir is working"]]

export function LookPage() {
  const now = useStore(look), page = useRef<HTMLDivElement>(null), tiles = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState<string>(), [said, setSaid] = useState("")
  useGlide(page)
  useGlide(tiles)
  const set = (part: Partial<Look>) => { setDraft(undefined); setSaid(""); change({ ...now, ...part }) }
  function paste(text: string) {
    const next = fromText(text, now)
    setDraft(text)
    setSaid(next ? "That works. It’s on." : "That isn’t a complete theme yet, so nothing changed.")
    if (next) change(next)
  }
  return <div className="look" ref={page}>
    <section className="part">
      <p className="muted">Only you see this. Everyone here picks their own.</p>
      <div className="schemes" role="radiogroup" aria-label="Colors" ref={tiles} onKeyDown={arrows}>
        {[...Object.keys(schemes), ownScheme].map((name) => {
          const chosen = now.scheme === name
          return <button key={name} className="pick" role="radio" aria-checked={chosen} tabIndex={chosen ? 0 : -1} {...(chosen ? { "data-chosen": "" } : {})} onClick={() => set({ scheme: name })}>
            <Preview colors={name === ownScheme ? now.own : schemes[name]!} light={isLight(now)} />{name === ownScheme ? "Your own" : name}
          </button>
        })}
      </div>
      {now.scheme === ownScheme && <div className="own" data-glide="own">
        {meanings.map(([id, name]) => <label key={id}><input type="color" value={now.own[id]} onChange={(e) => set({ own: { ...now.own, [id]: e.target.value } })} />{name}</label>)}
        <p className="small muted">{alike(now.own) ? "“Your turn” and “Fenir is working” look almost the same. Pick two that are further apart." : "Fenir makes them lighter or darker where text needs it."}</p>
      </div>}
    </section>
    <section className="part" data-glide="more">
      <div className="option"><h2>Brightness</h2><Choice label="Brightness" all={[["auto", "Like my device"], ["dark", "Dark"], ["light", "Light"]]} chosen={now.brightness} onChoose={(brightness) => set({ brightness })} /></div>
      <div className="option"><h2>Corners</h2><Choice label="Corners" all={[["cut", "Cut"], ["round", "Round"], ["square", "Square"]]} chosen={now.corners} onChoose={(corners) => set({ corners })} /></div>
    </section>
    <section className="part" data-glide="share">
      <details>
        <summary>Share this theme</summary>
        <p className="small muted" id="theme-help">A theme is this short text. Copy it to someone, or paste one here to try it.</p>
        <textarea className="theme" aria-label="Theme as text" aria-describedby="theme-help" spellCheck={false} value={draft ?? asText(now)} onChange={(e) => paste(e.target.value)} />
        <Said>{said}</Said>
      </details>
    </section>
  </div>
}

function Preview({ colors, light }: { colors: Colors; light: boolean }) {
  const c = paint(colors, light)
  return <span className="preview" style={{ "--preview-back": c["--bg"], "--preview-line": c["--raised-more"], "--preview-turn": c["--turn"], "--preview-work": c["--work"] }} aria-hidden="true">
    <svg viewBox="168 128 744 768"><use href="#logo" /></svg><span><i /><i /><i /></span>
  </span>
}
