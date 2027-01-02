// Small stores, each for one thing, so that a change draws only what shows it.
import { useSyncExternalStore } from "react"

export type Store<T> = { get(): T; set(next: T): void; on(f: () => void): () => void }

export function store<T>(first: T): Store<T> {
  let now = first
  const all = new Set<() => void>()
  return {
    get: () => now,
    set(next) {
      if (Object.is(next, now)) return
      now = next
      for (const f of [...all]) f()
    },
    on(f) { all.add(f); return () => { all.delete(f) } },
  }
}

/** Draws again only when what `pick` gives is another value. */
export function useStore<T, P = T>(s: Store<T>, pick: (all: T) => P = (all) => all as unknown as P): P {
  return useSyncExternalStore(s.on, () => pick(s.get()))
}

/** What this browser keeps between visits. Some don't allow it, and then everything works but for that. */
export const kept = {
  get(name: string): string | null { try { return localStorage.getItem(name) } catch { return null } },
  /** False if it can't: full, or not allowed. */
  set(name: string, value: string): boolean { try { localStorage.setItem(name, value); return true } catch { return false } },
  drop(name: string): void { try { localStorage.removeItem(name) } catch { /* not allowed */ } },
}

/** What holds of the screen or the system, such as "(prefers-reduced-motion: reduce)". Chromium tells of a change only if nobody read the new answer before, so the one that listens is never read. */
export function media(query: string): { readonly matches: boolean; on(f: () => void): () => void } {
  const now = matchMedia(query), turns = matchMedia(query)
  return { get matches() { return now.matches }, on(f) { turns.addEventListener("change", f); return () => turns.removeEventListener("change", f) } }
}
