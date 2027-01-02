// Hearing recordings: the owner's switch for it, and which languages a person speaks.
import { parseHearing } from "@fenir/protocol"
import { useEffect, useId, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { askMine } from "../chats/state.ts"
import { Titled } from "../chats/why.tsx"
import { Field, Submit } from "../gate/fields.tsx"
import { Icon } from "../icon.tsx"
import { useGlide } from "../motion.ts"
import { languageOf, speak } from "./languages.ts"
import { put, refresh, useList } from "./lists.ts"
import { localeNow, number, say } from "../words.ts"
import { unfolds, useSend } from "./adder.tsx"
import { Allow } from "./models.tsx"
import { Said } from "./settings.tsx"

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
    <Allow name={say("Write out what is said")} brief={say("It runs on Fenir’s computer, after a download of about 40 MB and 30 to 40 MB more for each language.")} note={say("For voice messages, and for sound and video that people add. Bots also get a few pictures out of a video with it. It runs on Fenir’s computer, so no recording goes elsewhere for it. What it needs is downloaded with the first recording, about 40 MB and 30 to 40 MB more for each language.")} on={h.on} path="/v1/hearing"
      onLost={() => refresh("hearing")} onDone={(on) => { put("hearing", (now) => ({ ...now, on })); refresh("hearing") }} />
    {h.fetching && <p className="small muted">{say("Downloading, {got} of {all} MB.", { got: mb(h.fetching.got), all: mb(h.fetching.size) })}</p>}
    {h.on && h.problem && <p className="small broken" role="alert">{h.problem}</p>}
    {h.on && <Allow name={say("Let bots hear recordings")} brief={say("Models that can hear get the sound too, so it goes to their provider.")} note={say("Most models only read what was written out. Some can also hear, such as Gemini, and GPT-6.3 Astra with an API key. A ChatGPT plan takes no sound. They then get the sound of voice messages, recordings and videos beside the words, for tone, music and noises. It goes to the provider of the model that answers, like pictures do. Without this, only the words go.")} on={h.sounds} path="/v1/hearing" body={(sounds) => ({ sounds })}
      onLost={() => refresh("hearing")} onDone={(sounds) => put("hearing", (now) => ({ ...now, sounds }))} />}
    {h.on && <Keeps now={h.keeps} />}
  </section>
}
/** How much memory has to be free before a person's further recording begins. Empty is no limit. */
function Keeps({ now }: { now: number | null }) {
  const [open, setOpen] = useState(false), [said, setSaid] = useState(""), opener = useRef<HTMLButtonElement>(null)
  const done = (words: string) => { flushSync(() => { setOpen(false); setSaid(words) }); requestAnimationFrame(() => opener.current?.focus()) }
  return <>{open ? <KeepsForm now={now} onDone={done} /> : <><p>{now === null ? say("More at once for one person: no limit") : say("More at once for one person: while {n, number} MB of memory are free", { n: now })}</p>
    <div><button type="button" className="button" ref={opener} onClick={() => { setOpen(true); setSaid("") }}>{say("Change this limit")}</button></div></>}
    <Said>{said}</Said></>
}
function KeepsForm({ now, onDone }: { now: number | null; onDone: (words: string) => void }) {
  const [typed, setTyped] = useState<string>(), shown = typed ?? (now === null ? "" : String(now)), field = useRef<HTMLInputElement>(null), more = useId(), fits = !shown.trim() || (Number.isSafeInteger(Number(shown)) && Number(shown) > 0)
  const { busy, problem, setProblem, send } = useSend(async () => { const next = parseHearing(await askMine("PUT", "/v1/hearing", { keeps: shown.trim() ? Number(shown) : null })); put("hearing", () => next) }, () => onDone(say("Saved. It counts from now on.")))
  return <form className="unfolds" ref={unfolds} onSubmit={(e) => { if (fits) return send(e); e.preventDefault(); setProblem(say("This is a whole number from 1 on, or empty for no limit.")); field.current?.focus() }}>
    <p className="small muted" id={more}>{say("One recording of each person is always written out, and so is what somebody just spoke. Each takes about 400 MB of memory. Further ones wait until this much is free. Leave it empty and none waits, but then the computer can run out of memory.")}</p>
    <Field label={say("MB that must be free for one more")} ref={field} value={shown} onChange={setTyped} inputMode="numeric" autoComplete="off" aria-describedby={more} />
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy ? say("Saving", "what was typed in") : undefined} beside={!busy && <button type="button" className="text-button" onClick={() => onDone("")}>{say("Cancel", "a button that changes nothing")}</button>}>{say("Save this limit")}</Submit>
  </form>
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
  return <section className="part"><Titled name={say("Languages you speak")}>{say("When you speak a message or add a recording, Fenir finds out which of these it is in, and writes out what is said. The fewer there are, the surer it is.")}</Titled>
    {mine.length > 0 && <ul className="speaks" ref={list} aria-label={say("Languages you speak")}>{mine.map((l) => <li key={l} data-glide={l}>{languageOf(l)}
      {mine.length > 1 && <button type="button" className="tool" aria-label={say("Take out {language}", { language: languageOf(l) })} title={say("Take it out")} onClick={() => { void set(mine.filter((x) => x !== l)); more.current?.focus() }}><Icon name="close" size={15} /></button>}</li>)}</ul>}
    {others.length > 0 && <select className="input" ref={more} aria-label={say("Add a language")} value="" onChange={(e) => void set([...mine, e.target.value])}><option value="" disabled>{say("Add a language")}</option>{others.map(([l, name]) => <option key={l} value={l}>{name}</option>)}</select>}
    <p className="problem" role="alert">{problem}</p>
  </section>
}
