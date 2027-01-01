// Making a bot. What is filled in stays on this device until it is made.
import { most, object, parseBot, personalities, shapes, type Bot, type Choice, type Look } from "@fenir/protocol"
import { useId, useRef, useState } from "react"
import { go, place } from "../places.ts"
import { NoAnswer } from "../server.ts"
import { arrows } from "../settings/settings.tsx"
import { useGlide } from "../motion.ts"
import { useStore } from "../store.ts"
import { OwnPicture } from "../faces/chooser.tsx"
import { sendPictures, useHasPicture } from "../faces/pictures.ts"
import { Colors, Face, Faces, unused } from "./bot.tsx"
import { letGoOf, type, useEdit, written } from "./edits.ts"
import { useBots } from "./lists.tsx"
import { ModelMenu } from "./model.tsx"
import { newId } from "../ids.ts"
import { app, asMe, Over, putBots } from "./state.ts"
import { costs, hints, Room, tokensIn } from "./texts.tsx"

type Start = (typeof personalities)[number]["id"]
/** `texts`: the starting points as the person wrote over them, so that looking at another one loses nothing. */
type Draft = { id: string; name: string; face: Look; instructions: string; start: Start; texts: { [S in Start]?: string }; model: Choice | null }
/** `face`: what it has instead of one that there isn't any more, since a draft can be older than the app. */
const read = (x: string | undefined, face: Look): Draft | undefined => {
  try { const d = object(JSON.parse(x!), "draft") as Draft; return shapes.includes(d.face?.shape) ? d : { ...d, face } } catch { return undefined }
}

export function Make() {
  const bots = useBots(), listed = useStore(app, (a) => a.listed || Object.keys(a.data.bots).length > 0)
  return listed ? <Form bots={bots} /> : <p className="muted" role="status">Loading your bots</p>
}
/** Whether two values say the same, in whatever order. */
const alike = (a: unknown, b: unknown): boolean => a === b || (!!a && !!b && typeof a === "object" && typeof b === "object" && Object.entries(a).every(([k, v]) => alike(v, (b as Record<string, unknown>)[k])))
function Form({ bots }: { bots: Bot[] }) {
  const { value } = useEdit("new"), [empty] = useState((): Draft => ({ id: newId(), name: "", face: unused(bots), instructions: "", start: "fenir", texts: {}, model: null })), d = read(value, empty.face) ?? empty
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState(""), [modelProblem, setModelProblem] = useState(""), name = useRef<HTMLInputElement>(null), starts = useRef<HTMLDivElement>(null), id = useId()
  const has = useHasPicture({ id: d.id }), making = useRef<Promise<boolean>>(undefined)
  useGlide(starts)
  const put = (o: Partial<Draft>) => { setProblem(""); type("new", JSON.stringify({ ...d, ...o })) }
  const start = personalities.find((p) => p.id === d.start) ?? personalities[0], who = d.texts[start.id] ?? start.text, model = d.model ?? bots[0]?.model ?? null, called = d.name.trim()
  const long = d.instructions.trim().length > most.instructions || who.trim().length > most.personality
  async function make(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    if (!called) { setProblem("Give it a name first."); name.current?.focus(); return }
    if (long) { setProblem("One of the texts is too long."); return }
    setBusy(true)
    setProblem("")
    try {
      // A picture that was chosen and is still being made goes with it. If it can’t be, the person sees that first.
      if (await making.current === false) { setBusy(false); return }
      // With the same id each time, so that one whose answer was lost isn't made twice.
      const ask = asMe()
      let bot = parseBot((await ask("POST", "/v1/bots", { id: d.id, name: called, personality: who, instructions: d.instructions, face: d.face, ...(model ? { model } : {}) }) as { bot: unknown }).bot)
      // What was written meanwhile, or after a try whose answer was lost, goes after it.
      for (let had: Record<string, unknown> = { ...bot }; ;) {
        const now = read(written("new"), d.face) ?? d
        const all: Record<string, unknown> = { name: now.name.trim() || called, personality: (now.texts[now.start] ?? personalities.find((p) => p.id === now.start)!.text).trim(), instructions: now.instructions.trim(), face: now.face, ...(now.model ? { model: now.model } : {}) }
        const news = Object.entries(all).filter(([k, v]) => !alike(v, had[k]))
        if (!news.length) break
        bot = parseBot((await ask("PATCH", `/v1/bots/${d.id}`, Object.fromEntries(news)) as { bot: unknown }).bot)
        had = all
      }
      putBots([bot])
      sendPictures() // which shows already
      letGoOf("new")
      if (place.get().id === "bot") go({ id: "chat", chat: bot.chat })
    } catch (e) {
      if (e instanceof Over) return
      setProblem(e instanceof NoAnswer ? `${e.message} What you wrote is kept here. Try again when it’s back.` : (e as Error).message)
      setBusy(false)
    }
  }
  return <form className="make" onSubmit={(e) => void make(e)}>
    <h2 className="unseen">New bot</h2>
    <div className="make-who">
      <Face bot={{ id: d.id, name: called, face: d.face }} size="huge" moves />
      <input ref={name} className="input bare" aria-label="Name" placeholder="Name your bot" value={d.name} maxLength={most.name} autoComplete="off" onChange={(e) => put({ name: e.target.value })} />
      <div className="make-face">{!has && <Faces bot={{ id: d.id, name: called }} face={d.face} onChoose={(face) => put({ face })} />}<OwnPicture bot={{ id: d.id, name: called }} making={making} held={() => type("new", JSON.stringify(read(written("new"), d.face) ?? d)) /* as it is by now */} /><Colors bot={{ id: d.id, name: called, face: d.face }} face={d.face} onChoose={(face) => put({ face })} /></div>
    </div>
    <section className="long"><label className="label" htmlFor={`${id}-what`}>What it’s for</label>
      <textarea id={`${id}-what`} className="input" value={d.instructions} placeholder={hints.instructions} onChange={(e) => put({ instructions: e.target.value })} />
      <p className="small muted">Its job, in your own words. It can stay empty, and you can change it any time.{d.instructions.length > most.instructions * 0.8 && <> <Room text={d.instructions} max={most.instructions} /></>}</p></section>
    <section className="long"><h2 className="label" id={`${id}-who`}>Personality</h2>
      <div className="which starts" role="radiogroup" aria-labelledby={`${id}-who`} ref={starts} onKeyDown={arrows}>{personalities.map((p) => { const on = p === start; return <button key={p.id} type="button" className="pick" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} {...(on ? { "data-chosen": "" } : {})} onClick={() => put({ start: p.id })}><b>{p.name}</b><span className="small muted">{p.about}</span></button> })}</div>
      <label className="unseen" htmlFor={`${id}-text`}>Personality, in words</label>
      <textarea id={`${id}-text`} className="input" value={who} placeholder={hints.personality} onChange={(e) => put({ texts: { ...d.texts, [start.id]: e.target.value } })} />
      <p className="small muted">This is what it reads about itself. Write over anything. <Room text={who} max={most.personality} /></p></section>
    <section><h2 className="label">Model</h2>
      <div className="all-models"><ModelMenu bot={undefined} chat={undefined} picked={model} goes="for everything with this bot" side="left" onPick={(m) => put({ model: m })} onProblem={setModelProblem} /></div>
      <p className="problem small" role="alert">{modelProblem}</p></section>
    <div className="make-end"><button className="button first" aria-disabled={busy}>{busy ? "Making it" : called ? `Make ${called}` : "Make it"}</button><p className="small muted">{costs(tokensIn(d.instructions, who))}</p></div>
    <p className="problem" role="alert">{problem}</p>
  </form>
}
