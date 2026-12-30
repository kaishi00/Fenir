// What draws formulas, colors and diagrams is large, so it comes with the first answer that needs it and never before.
import { useEffect, useState } from "react"

const all = new Map<string, { asked: Promise<unknown>; have?: unknown }>()
/** Undefined until it is there. If it can't come, the next one that needs it asks again, and so does this one when there is a connection. */
export function useLoaded<T>(name: string, load: () => Promise<T>): T | undefined {
  const [, again] = useState(0), have = all.get(name)?.have as T | undefined
  useEffect(() => {
    if (have) return
    let here = true
    const ask = () => {
      let one = all.get(name)
      if (!one) {
        const mine: { asked: Promise<unknown>; have?: unknown } = { asked: load().then((x) => { mine.have = x }, () => { all.delete(name) }) }
        all.set(name, one = mine)
      }
      void one.asked.then(() => { if (here && all.get(name)?.have) again((n) => n + 1) })
    }
    ask()
    addEventListener("online", ask)
    return () => { here = false; removeEventListener("online", ask) }
  }, [name, load, have])
  return have
}
