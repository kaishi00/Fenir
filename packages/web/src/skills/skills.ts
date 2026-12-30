// The person's skills. The list is one of the saved ones (settings/lists.ts), so it is there at once. What one holds comes when it is opened.
import { object, parseSkill, parseSkillWhole, type Skill, type SkillFits, type SkillWhole } from "@fenir/protocol"
import { useEffect, useState } from "react"
import { line } from "../chats/connection.ts"
import { app, askMine, Over } from "../chats/state.ts"
import { getting, me } from "../me.ts"
import { NoAnswer, Refused } from "../server.ts"
import { lists, put, refresh, useList } from "../settings/lists.ts"
import { store, useStore } from "../store.ts"

/** Those that were opened, until this person leaves. */
const wholes = store<Record<string, SkillWhole>>({})
let whose = me()?.person
getting.on(() => { if (me()?.person !== whose) { whose = me()?.person; wholes.set({}); changing.clear() } })

export const skillIn = (x: unknown): Skill => parseSkill(object(x, "answer").skill)
/** Puts in what a change was answered with. */
export const putSkill = (s: Skill): void => put("skills", (all) => (all.some((x) => x.id === s.id) ? all.map((x) => (x.id === s.id ? s : x)) : [...all, s]))
export const dropSkill = (id: string): void => { put("skills", (all) => all.filter((x) => x.id !== id)); const { [id]: _, ...rest } = wholes.get(); wholes.set(rest) }

const changing = new Map<string, number>()
type Settings = Partial<Pick<Skill, "bots" | "off" | "pinned">>
/** Shows at once. If the server says no, or nothing, it is as it was. */
export async function setSkill(id: string, how: Settings): Promise<void> {
  const mine = (changing.get(id) ?? 0) + 1, was = lists.get().skills?.find((s) => s.id === id)
  changing.set(id, mine)
  if (was) putSkill({ ...was, ...how })
  try {
    const now = skillIn(await askMine("PATCH", `/v1/skills/${id}`, how))
    if (changing.get(id) === mine) putSkill(now) // else a later press counts
  } catch (e) {
    if (!(e instanceof Over)) {
      const now = lists.get().skills?.find((s) => s.id === id)
      if (now && was && changing.get(id) === mine) putSkill({ ...now, ...Object.fromEntries(Object.keys(how).map((k) => [k, was[k as keyof Settings]])) })
      refresh("skills")
    }
    throw e
  }
}
/** What to say of a change that didn't work. */
export const whyNot = (e: unknown): string => (e instanceof NoAnswer ? `${e.message} Nothing was changed, as far as this device knows. Try again when it’s back.` : (e as Error).message)

/** One with all it holds. `whole` is undefined until it came for the first time, and `gone` says that there is none. */
export function useSkill(id: string): { skill: Skill | undefined; whole: SkillWhole | undefined; gone: boolean; load: () => void } {
  const all = useList("skills"), skill = all?.find((s) => s.id === id), whole = useStore(wholes, (w) => (Object.hasOwn(w, id) ? w[id] : undefined)), on = useStore(line, (l) => l.on), [nowhere, setNowhere] = useState(false), [times, setTimes] = useState(0), version = skill?.version
  useEffect(() => {
    if (whole && whole.version === version && !times) return
    let mine = true
    void askMine("GET", `/v1/skills/${id}`).then((x) => {
      if (!mine) return
      setNowhere(false)
      wholes.set({ ...wholes.get(), [id]: parseSkillWhole(object(x, "answer").skill) })
    }, (e) => { if (mine && e instanceof Refused && e.status === 404) setNowhere(true); else if (!(e instanceof NoAnswer || e instanceof Refused || e instanceof Over)) console.error(e) }) // or when the connection is back
    return () => { mine = false }
  }, [id, version, on, times])
  return { skill: skill ?? whole, whole, gone: nowhere && !skill, load: () => setTimes((n) => n + 1) }
}

/** The instructions alone, without the header. */
export const bodyOf = (text: string): string => text.replace(/^\uFEFF?---[ \t]*\r?\n[^]*?\r?\n---[ \t]*(?:\r?\n|$)/, "").trim()

const and = (all: string[]) => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`)
const said: Record<string, string> = { programs: "running programs", search_web: "searching the web", make_file: "making files" }
const missing = (f: SkillFits) => and(f.missing.map((m) => said[m] ?? `a tool called ${m}`))
/** What there is to know about whether it works here. Empty if nothing. */
export const needsOf = (f: SkillFits): string => f.how === "not-yet" ? `Your bots can’t use it yet. It needs ${missing(f)}, which Fenir doesn’t have.`
  : f.how === "partly" ? `Its instructions work. What it does by ${missing(f)} doesn’t, since Fenir can’t do that yet.`
  : f.how === "unclear" ? "It doesn’t say what it needs, so something in it may not work here." : ""
export const names = (bots: string[]): string => { const all = app.get().data.bots; return and(bots.flatMap((b) => (Object.hasOwn(all, b) ? [all[b]!.name] : []))) }

export const size = (n: number): string => (n < 1000 ? `${n} bytes` : n < 1_000_000 ? `${Math.round(n / 1000)} KB` : `${(n / 1_000_000).toFixed(1)} MB`)
export async function base64(b: Blob): Promise<string> {
  const url = await new Promise<string>((done, fail) => { const r = new FileReader(); r.onload = () => done(r.result as string); r.onerror = () => fail(r.error); r.readAsDataURL(b) })
  return url.slice(url.indexOf(",") + 1)
}
/** Hands the person a file. */
export function give(name: string, zip: string): void {
  const a = document.createElement("a"), url = URL.createObjectURL(new Blob([Uint8Array.from(atob(zip), (c) => c.charCodeAt(0))], { type: "application/zip" }))
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
