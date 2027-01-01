// Hearing recordings: the owner's switch for it, and which languages a person speaks.
import { useEffect, useRef, useState } from "react"
import { Icon } from "../icon.tsx"
import { useGlide } from "../motion.ts"
import { languageOf, speak } from "./languages.ts"
import { put, refresh, useList } from "./lists.ts"
import { localeNow, number, say } from "../words.ts"
import { Allow } from "./models.tsx"

const mb = (bytes: number) => number(Math.round(bytes / 1e6))

export function Hearing() {
  const h = useList("hearing"), waits = !!h?.fetching
  useEffect(() => {
    if (!waits) return
    const timer = setInterval(() => refresh("hearing"), 1000)
    return () => clearInterval(timer)
  }, [waits])
  if (!h) return null
  return <section className="part"><h2>{say("Recordings", "sound and video, a heading")}</h2>
    <Allow name={say("Write out what is said in recordings")} note={say("For voice messages, and for sound and video that people add. Bots also get a few pictures out of a video with it. It runs on Fenir’s computer, so no recording goes elsewhere for it. What it needs is downloaded with the first recording, about 40 MB and 30 to 40 MB more for each language.")} on={h.on} path="/v1/hearing"
      onLost={() => refresh("hearing")} onDone={(on) => { put("hearing", (now) => ({ ...now, on })); refresh("hearing") }} />
    {h.fetching && <p className="small muted">{say("Downloading, {got} of {all} MB.", { got: mb(h.fetching.got), all: mb(h.fetching.size) })}</p>}
    {h.on && h.problem && <p className="small broken" role="alert">{h.problem}</p>}
  </section>
}

/** Each person's own. */
export function Speaks() {
  const h = useList("hearing"), [asked, setAsked] = useState<string[]>(), [problem, setProblem] = useState(""), list = useRef<HTMLUListElement>(null), more = useRef<HTMLSelectElement>(null), turn = useRef<Promise<void>>(Promise.resolve())
  useGlide(list)
  if (!h?.on) return null
  const mine = asked ?? h.mine, others = h.languages.filter((l) => !mine.includes(l)).map((l) => [l, languageOf(l)] as const).sort((a, b) => a[1].localeCompare(b[1], localeNow()))
  async function set(next: string[]) {
    setAsked(next)
    setProblem("")
    const saved = turn.current.then(() => speak(next)), last = turn.current = saved.catch(() => {}) // one after the other, as they were pressed
    try { await saved } catch (e) { setProblem(`${(e as Error).message} ${say("Your languages stay as they were.")}`); refresh("hearing") } finally { if (turn.current === last) setAsked(undefined) }
  }
  return <section className="part"><h2>{say("Languages you speak")}</h2>
    <p className="muted">{say("When you speak a message or add a recording, Fenir finds out which of these it is in, and writes out what is said. The fewer there are, the surer it is.")}</p>
    {mine.length > 0 && <ul className="speaks" ref={list} aria-label={say("Languages you speak")}>{mine.map((l) => <li key={l} data-glide={l}>{languageOf(l)}
      {mine.length > 1 && <button type="button" className="tool" aria-label={say("Take out {language}", { language: languageOf(l) })} title={say("Take it out")} onClick={() => { void set(mine.filter((x) => x !== l)); more.current?.focus() }}><Icon name="close" size={15} /></button>}</li>)}</ul>}
    {others.length > 0 && <select className="input" ref={more} aria-label={say("Add a language")} value="" onChange={(e) => void set([...mine, e.target.value])}><option value="" disabled>{say("Add a language")}</option>{others.map(([l, name]) => <option key={l} value={l}>{name}</option>)}</select>}
    <p className="problem" role="alert">{problem}</p>
  </section>
}
