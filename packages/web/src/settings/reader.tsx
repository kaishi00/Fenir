// Which model does the work beside the chats: it writes long ones down in short, and finds what is worth remembering.
import { object, parseModel, type ModelRef } from "@fenir/protocol"
import { useRef, useState } from "react"
import { ModelMenu } from "../chats/model.tsx"
import { app, asMe, Over, same } from "../chats/state.ts"
import { Titled } from "../chats/why.tsx"
import { NoAnswer } from "../server.ts"
import { useStore } from "../store.ts"
import { say } from "../words.ts"
import { put, refresh, useList } from "./lists.ts"

export function Beside() {
  const reader = useList("reader"), models = useStore(app, (a) => a.models), [asked, setAsked] = useState<{ model: ModelRef | null }>(), [problem, setProblem] = useState(""), next = useRef<{ model: ModelRef | null }>(undefined), saving = useRef(false), all = useRef<HTMLElement>(null), stays = useRef(false)
  if (!reader || !models || (!models.models.length && !reader.model && !stays.current)) return null
  stays.current = true // it doesn’t go away under whoever is using it
  const { model } = asked ?? reader, gone = !!model && !models.loading.length && !models.models.some((m) => same(m.ref, model))
  async function choose(model: ModelRef | null): Promise<void> {
    setProblem("")
    setAsked(next.current = { model })
    if (saving.current) return
    saving.current = true
    const ask = asMe()
    while (next.current) { // one that came in between never goes, and the last one always does
      const want = next.current
      next.current = undefined
      try {
        const x = object(await ask("PUT", "/v1/reader", want), "answer").model
        put("reader", () => ({ model: x === null ? null : parseModel(x) }))
      } catch (e) {
        if (e instanceof Over) return
        if (!next.current) setProblem(e instanceof NoAnswer ? `${e.message} It may not be saved. When the connection is back, this shows what counts.` : `${(e as Error).message} It stays as it was.`)
      }
    }
    refresh("reader") // an answer can be lost, or come after another device changed it
    saving.current = false
    setAsked(undefined)
  }
  return <section className="part" ref={all}><Titled name={say("Model for summaries and memory")}>When a chat gets long, a model writes its older part down in short. It also finds what your bots should remember. Each chat’s own model does that, unless you pick one for it here, such as a cheaper one. If that one is too small for long chats, it only finds what to remember.</Titled>
    <div className="all-models"><ModelMenu bot={undefined} chat={undefined} picked={model} otherwise="Each chat’s own model" goes="for the work beside your chats" side="left" onPick={(c) => { if (c) void choose({ account: c.account, model: c.model }) }} onProblem={setProblem} /></div>
    {gone && <p className="small muted">It can’t be used right now, so each chat’s own model does it.</p>}
    {model && !gone && <p className="small muted">{say("If it is too small for long chats, it only finds what to remember.")}</p>}
    {model && <div><button type="button" className="text-button" onClick={() => { void choose(null); all.current?.querySelector<HTMLElement>(".all-models button")?.focus() }}>Use each chat’s own model again</button></div>}
    <p className="small muted" role="status">{asked ? "Saving" : ""}</p>
    <p className="problem small" role="alert">{problem}</p>
  </section>
}
