// What draws formulas, colors and diagrams is large, so it comes with the first answer that needs it and never before.
import { useEffect, useState } from "react"

const came = new Set<string>()
/** Around each import in the built app (vite.config.ts): fetches all the files it needs first. */
Object.assign(globalThis, { async fenirLoad<T>(files: string[], load: () => Promise<T>): Promise<T> {
  await Promise.all(files.filter((f) => !came.has(f)).map(async (f) => {
    const got = await fetch(`/${f}`)
    if (!got.ok) throw new Error(`${f} didn't come`)
    await got.arrayBuffer()
    came.add(f)
  }))
  return load()
} })

const all = new Map<string, { have?: unknown }>()
/** Those that need something that hasn't come, by its name. */
const waiting = new Map<string, Set<() => void>>()
/** Undefined until it is there, and null once it couldn't come. Then the next one that needs it asks again, for all that wait, and so does this one when there is a connection. */
export function useLoaded<T>(name: string, load: () => Promise<T>): T | undefined | null {
  const [failed, setFailed] = useState(false), [, again] = useState(0), have = all.get(name)?.have as T | undefined
  useEffect(() => {
    if (have) return
    const others = waiting.get(name) ?? new Set()
    waiting.set(name, others)
    const told = () => { setFailed(!all.get(name)?.have); again((n) => n + 1) }
    const ask = () => {
      if (all.has(name)) return
      const mine: { have?: unknown } = {}
      all.set(name, mine)
      void load().then((x) => { mine.have = x }, () => { all.delete(name) }).then(() => { for (const tell of [...others]) tell() })
    }
    others.add(told)
    if (all.get(name)?.have) told()
    else ask()
    addEventListener("online", ask)
    return () => { others.delete(told); removeEventListener("online", ask) }
  }, [name, load, have])
  return have ?? (failed ? null : undefined)
}
