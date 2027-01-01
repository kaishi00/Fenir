// The keys that work on every page, as this system's keyboard sends them.
import assert from "node:assert/strict"
import { test } from "node:test"
import { fits, mac, presses, shownOf, type Key } from "../src/frame/press.ts"

const sent = (key: string, code: string, held: { main?: boolean; alt?: boolean; shift?: boolean } = {}) => ({ key, code, ctrlKey: !mac && !!held.main, metaKey: mac && !!held.main, altKey: !!held.alt, shiftKey: !!held.shift }) as KeyboardEvent
const does = (e: KeyboardEvent) => (Object.keys(presses) as Key[]).filter((k) => fits(e, presses[k]))

test("each key does one thing on this system, and is shown as it is written on its keyboard", { tags: ["app.keys"] }, () => {
  assert.equal(mac, process.platform === "darwin")
  const main = { main: true }
  assert.deepEqual([
    does(sent("k", "KeyK", main)), does(sent("O", "KeyO", { main: true, shift: true })), does(sent("ArrowDown", "ArrowDown", { alt: true })), does(sent("ArrowUp", "ArrowUp", { alt: true })),
    does(sent(",", "Comma", main)), does(sent("/", "Slash", main)), does(sent("b", "KeyB", main)), does(sent(mac ? "∫" : "b", "KeyB", { main: true, alt: true })),
  ], [["find"], ["new"], ["next"], ["before"], ["settings"], ["keys"], ["list"], ["profile"]])
  assert.deepEqual([shownOf(presses.find), shownOf(presses.new), shownOf(presses.next)], mac ? [["⌘", "K"], ["⌘", "⇧", "O"], ["⌥", "↓"]] : [["Ctrl", "K"], ["Ctrl", "Shift", "O"], ["Alt", "↓"]])
})

test("writing, marking text and what the browser keeps for itself do nothing here", { tags: ["app.keys"] }, () => {
  for (const e of [sent("k", "KeyK"), sent(",", "Comma"), sent("/", "Slash"), sent("ArrowDown", "ArrowDown"), sent("ArrowDown", "ArrowDown", { alt: true, shift: true }), sent("ArrowUp", "ArrowUp", { main: true }), ...["n", "t", "w"].map((k) => sent(k, `Key${k.toUpperCase()}`, { main: true }))]) assert.deepEqual(does(e), [], `${e.code} ${e.altKey} ${e.shiftKey}`)
  // The other system's key for it.
  assert.deepEqual(does({ ...sent("k", "KeyK"), ctrlKey: mac, metaKey: !mac } as KeyboardEvent), [])
  // A keyboard without Latin letters.
  assert.deepEqual(does(sent("л", "KeyK", { main: true })), ["find"])
})
