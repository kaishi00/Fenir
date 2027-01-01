// What a reload of the page would cut off. Nothing here stops a person: newer.ts waits for it, or asks first.
import { store } from "./store.ts"

/** How many requests that change something are on their way, and things that are being put on this device. Both end by themselves. */
export const underway = store(0)
/** How many recordings are going on, or aren't in their message box yet. They are only on the page. */
export const recording = store(0)
/** Counts one. Call what it gives once it is over. */
export function begin(what: typeof underway): () => void {
  let over = false
  what.set(what.get() + 1)
  return () => { if (!over) { over = true; what.set(what.get() - 1) } }
}
export function during<T>(p: Promise<T>): Promise<T> {
  const end = begin(underway)
  return p.finally(end)
}
