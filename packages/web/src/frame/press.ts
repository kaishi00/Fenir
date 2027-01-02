// What to press for the keys that work on every page, which is another key on a Mac. keys.ts says what each does.
export const mac = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? "")
export type Key = "find" | "new" | "next" | "before" | "up" | "down" | "settings" | "keys" | "list" | "profile"
/** `main`: with Ctrl, or Command on a Mac. `code`: where the key is, for a keyboard without Latin letters. */
export type Press = { main?: true; alt?: true; shift?: true; key: string; code?: string; shown?: string }
export const presses: Readonly<Record<Key, Press>> = {
  find: { main: true, key: "k", code: "KeyK" },
  new: { main: true, shift: true, key: "o", code: "KeyO" },
  next: { alt: true, key: "ArrowDown", code: "ArrowDown", shown: "↓" },
  before: { alt: true, key: "ArrowUp", code: "ArrowUp", shown: "↑" },
  up: { alt: true, shift: true, key: "ArrowUp", code: "ArrowUp", shown: "↑" },
  down: { alt: true, shift: true, key: "ArrowDown", code: "ArrowDown", shown: "↓" },
  settings: { main: true, key: "," },
  list: { main: true, key: "b", code: "KeyB" },
  profile: { main: true, alt: true, key: "b", code: "KeyB" },
  keys: { main: true, key: "/" },
}
/** As they are written on the keyboard. */
export const shownOf = ({ main, alt, shift, key, shown = key.toUpperCase() }: Press): string[] => [...(main ? [mac ? "⌘" : "Ctrl"] : []), ...(alt ? [mac ? "⌥" : "Alt"] : []), ...(shift ? [mac ? "⇧" : "Shift"] : []), shown]
export function fits(e: KeyboardEvent, p: Press): boolean {
  if ((mac ? e.metaKey : e.ctrlKey) !== !!p.main || (mac ? e.ctrlKey : e.metaKey) || e.altKey !== !!p.alt) return false
  if (!p.code) return e.key === p.key // where that key needs Shift is up to the keyboard
  // With Alt a Mac types another letter, and other alphabets have none of these.
  return e.shiftKey === !!p.shift && (/^[a-z]$/i.test(e.key) ? e.key.toLowerCase() === p.key : e.code === p.code)
}
