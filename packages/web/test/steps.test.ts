// The steps that Back takes back, without a browser, and whose they are.
import assert from "node:assert/strict"
import { beforeEach, test } from "node:test"

type Entry = { state: unknown; path: string }
const entries: Entry[] = [{ state: null, path: "/" }], heard: Record<string, (() => void)[]> = {}
let at = 0
const go = (by: number) => { if (!entries[at + by]) return; at += by; for (const f of heard.popstate ?? []) f() }
Object.assign(globalThis, {
  location: { get pathname() { return entries[at]!.path } },
  history: { get state() { return entries[at]!.state }, go, pushState: (state: unknown, _: string, path: string) => { entries.splice(++at, Infinity, { state: structuredClone(state), path }) }, replaceState: (state: unknown, _: string, path: string) => { entries[at] = { state: structuredClone(state), path } } },
  addEventListener: (e: string, f: () => void) => void (heard[e] ??= []).push(f),
})
const { layOver, noStep, onBack, stepsOf, toPage, watchSide } = await import("../src/steps.ts")
let side: { open: string; task?: string | undefined } = { open: "" }, turned = () => {}, page = "/"
const show = (s: typeof side) => { side = s; turned() }, press = () => { for (const f of heard.click!) f() }, open = (path: string) => { press(); page = path; toPage(path) }, beside = (o: string, task?: string) => { press(); show({ open: o, ...(task ? { task } : {}) }) }
watchSide({ get: () => side, show, on: (f) => { turned = f } })
onBack(() => { const other = page !== location.pathname; page = location.pathname; return other })
beforeEach(() => { entries.splice(0, Infinity, { state: null, path: "/" }); at = 0; page = "/"; noStep(() => show({ open: "" })); stepsOf("ana") })

test("each step back closes one thing or leads to one page", { tags: ["app.back"] }, () => {
  open("/a")
  beside("tasks")
  beside("task", "t1")
  press()
  let menu = true
  layOver(() => { menu = false })
  go(-1)
  assert.deepEqual([menu, side, page], [false, { open: "task", task: "t1" }, "/a"])
  go(-1)
  assert.deepEqual([side.open, page], ["tasks", "/a"])
  go(-1)
  assert.deepEqual([side.open, page], ["", "/a"])
  go(-1)
  assert.equal(page, "/")
  go(1)
  go(1)
  assert.deepEqual([side.open, page], ["tasks", "/a"])
})

test("forward opens again what back closed, and not what was closed in another way", { tags: ["app.back"] }, async () => {
  const later = () => new Promise((r) => setTimeout(r, 5))
  let shown = false, gone = () => {}, there = true
  const lay = () => { if (!there) return; shown = true; gone = layOver(() => { shown = false }, lay) }
  open("/a")
  press()
  lay()
  for (let i = 0; i < 2; i++) {
    go(-1)
    assert.equal(shown, false)
    go(1)
    await later()
    assert.deepEqual([shown, at, entries.length], [true, 2, 3])
  }
  // Closed by its X or Escape.
  shown = false
  gone()
  go(-1)
  assert.equal(page, "/")
  go(1)
  go(1)
  await later()
  assert.deepEqual([shown, page], [false, "/a"])
  // What opened it is gone.
  press()
  lay()
  go(-1)
  there = false
  go(1)
  await later()
  assert.equal(shown, false)
  go(-1)
  assert.equal(page, "/")
  // Another person.
  there = true
  open("/b")
  lay()
  go(-1)
  stepsOf("")
  stepsOf("ben")
  go(1)
  await later()
  assert.equal(shown, false)
})

test("a panel that was closed on a later page isn't opened again by going back", { tags: ["app.back"] }, () => {
  open("/a")
  beside("profile")
  open("/b")
  beside("")
  go(-1)
  assert.deepEqual([side.open, page], ["", "/a"])
  go(-1)
  assert.equal(page, "/")
})

test("one that only went because the page did is there again", { tags: ["app.back"] }, () => {
  open("/a")
  beside("tasks")
  open("/b")
  noStep(() => show({ open: "" })) // as on a phone, where it lies over the page
  go(-1)
  assert.deepEqual([side.open, page], ["tasks", "/a"])
})

test("nothing that stood beside one person's pages is opened for the next", { tags: ["app.back"] }, () => {
  open("/a")
  beside("task", "one of Ana's")
  open("/b")
  noStep(() => show({ open: "" }))
  stepsOf("")
  stepsOf("ben")
  for (const by of [-1, -1, -1, 1, 1, 1]) { go(by); assert.deepEqual(side, { open: "" }) }
})
