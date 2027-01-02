// What is open, without a browser: the tabs, the pages beside each other, and what is kept of them.
import assert from "node:assert/strict"
import { beforeEach, test } from "node:test"

const kept = new Map<string, string>(), address = { pathname: "/" }, to = (_: unknown, __: string, path: string) => { address.pathname = path }
Object.assign(globalThis, {
  location: address, history: { pushState: to, replaceState: to }, addEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {} }),
  sessionStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
})
const { close, comeBack, forgetOpen, openIn, work } = await import("../src/frame/tabs.ts"), { go, pathOf, placeOf } = await import("../src/places.ts")
const chat = (n: number) => placeOf(`/chat/chat-${n}`), open = () => work.get().panes.map((p) => p.tabs.map(pathOf))

beforeEach(() => { forgetOpen(); go({ id: "home" }); kept.clear() })

test("chats open in tabs and beside each other, and one that is open already is shown where it is", { tags: ["app.tabs"] }, () => {
  go(chat(1))
  openIn(chat(2), "tab")
  openIn(chat(3), "after")
  assert.deepEqual(open(), [["/chat/chat-1", "/chat/chat-2"], ["/chat/chat-3"]])
  go(chat(1))
  assert.deepEqual([work.get().on, work.get().panes[0]!.at, address.pathname], [0, 0, "/chat/chat-1"])
  close(1, 0)
  assert.deepEqual(open(), [["/chat/chat-1", "/chat/chat-2"]])
})

test("what was open comes back for the same person, and never for another", { tags: ["app.tabs"] }, () => {
  comeBack("ana")
  go(chat(1))
  openIn(chat(2), "after")
  const before = open(), load = () => work.set({ panes: [{ id: 99, tabs: [placeOf(address.pathname)], at: 0, part: 1 }], on: 0 }), saved = kept.get("fenir.open")!
  const again = (person: string) => { comeBack(""); load(); kept.set("fenir.open", saved); comeBack(person); return open() }
  assert.deepEqual(again("ana"), before)
  assert.deepEqual(again("ben"), [["/chat/chat-2"]]) // only the address, which a sign-in as someone else takes away too
  forgetOpen()
  assert.equal(kept.size, 0)
})
