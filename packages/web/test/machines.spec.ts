// Other machines: adding one, what it takes to let Fenir in, and what is said when another one answers in its place.
import type { MachineLook } from "@fenir/protocol"
import { button, expect, problem, test } from "./app.ts"
import { coding } from "./coding.ts"
import { key, line, looks, macbook, machines, nas, other, own } from "./machining.ts"

test("a machine is looked at, let in and added by the name that bots call it", { tag: "@machine.add" }, async ({ page, open }) => {
  let found: MachineLook = looks.out
  const sent = await machines(page, open, [], () => found, [{ host: "backup", at: "192.168.1.5" }, { host: "pi" }])
  await button(page, "Add a machine").click()
  await button(page, "backup").click()
  await expect(page.getByLabel("Address")).toHaveValue("backup")
  await button(page, "Look at it").click()
  await expect(page.getByText(line)).toBeVisible()
  await expect(page.getByText(nas.fingerprint)).toBeVisible()
  expect(sent).toEqual([{ at: "look", body: { host: "backup" } }])
  found = looks.in
  await button(page, "Look again").click()
  await expect(page.getByLabel("Name, as you call it to your bots")).toHaveValue("backup")
  await expect(page.getByLabel("Name, as you call it to your bots")).toBeFocused()
  await page.getByLabel("Name, as you call it to your bots").fill("nas")
  await button(page, "Add it").click()
  await expect(page.getByText("nas is added. You can tell a bot to run something there now.")).toBeVisible()
  expect(sent.at(-1)).toMatchObject({ at: "add", body: { name: "nas", host: "backup", key } })
  await expect(page.getByRole("listitem").filter({ hasText: "nas" })).toContainText("Ready")
})

test("Fenir's own computer says what a command there can do before it is added, and which bots can't use it after", { tag: "@machine.here" }, async ({ page, open }) => {
  await machines(page, open, [{ ...nas, here: true }], () => ({ ...looks.in, here: true }))
  await expect(page.getByRole("listitem").filter({ hasText: "nas" })).toContainText("Bots that stay in a box can’t use it.")
  await button(page, "Add a machine").click()
  await page.getByLabel("Address").fill("localhost")
  await button(page, "Look at it").click()
  await expect(page.getByText("This is the computer that Fenir runs on.")).toBeVisible()
  await expect(page.getByText("can do all that this account can, also to Fenir itself")).toBeVisible()
  await expect(button(page, "Add it")).toBeVisible()
})

test("what was seen counts for the address that it was seen at", { tag: "@machine.add" }, async ({ page, open }) => {
  await machines(page, open, [], () => ({ ...looks.in, before: "other" }))
  await button(page, "Add a machine").click()
  await page.getByLabel("Address").fill("nas.local")
  await page.getByLabel("Port, if it isn’t 22").fill("ssh")
  await button(page, "Look at it").click()
  await expect(problem(page)).toHaveText("The port is a number, 22 if you leave it empty.")
  await page.getByLabel("Port, if it isn’t 22").fill("2222")
  await button(page, "Look at it").click()
  await expect(page.getByText("knows another machine under this address")).toBeVisible()
  await page.getByLabel("Address").fill("pi.local")
  await expect(button(page, "Add it")).toHaveCount(0)
  await expect(button(page, "Look at it")).toBeVisible()
})

test("another identity is shown beside the one from before, and only a press confirms it", { tag: "@machine.identity" }, async ({ page, open }) => {
  const sent = await machines(page, open, [nas], () => looks.other)
  await expect(page.getByText("Shows another identity")).toBeVisible()
  await expect(page.getByText(nas.fingerprint)).toBeVisible()
  await expect(page.getByText(looks.other.fingerprint)).toBeVisible()
  expect(sent).toEqual([])
  await button(page, "It’s the same machine").click()
  await expect(page.getByText("Ready")).toBeVisible()
  expect(sent).toEqual([{ at: "key", body: other }])
})

test("a look goes on to its end also where the browser only just learned who is here", { tag: "@machine.identity" }, async ({ page, open }) => {
  await machines(page, open, [nas], () => looks.in)
  await expect(page.getByText("Ready")).toBeVisible()
  // What this device saved is there only after the page, and the look ends only after that.
  await page.addInitScript(() => {
    const now = IDBFactory.prototype.open
    IDBFactory.prototype.open = function (...x) {
      const late = {} as { -readonly [K in keyof IDBOpenDBRequest]: IDBOpenDBRequest[K] }
      setTimeout(() => { const r = now.apply(this, x); for (const k of ["onupgradeneeded", "onsuccess", "onerror"] as const) r[k] = (e: any) => { Object.assign(late, { result: r.error ? undefined : r.result, error: r.error }); late[k]?.call(r, e) } }, 600)
      return late
    }
  })
  await page.route("**/v1/machines/*/look", async (r) => { await new Promise((go) => setTimeout(go, 1500)); await r.fulfill({ json: { look: looks.in } }) })
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await expect(page.getByText("Looking")).toBeVisible()
  await expect(page.getByText("Ready")).toBeVisible()
})

test("removing one says first what that means", { tag: "@machine.ask" }, async ({ page, open }) => {
  await machines(page, open, [nas], () => looks.in)
  await page.route("**/v1/machines/*", (r) => r.fulfill({ json: {} }))
  await button(page, "Remove nas").first().click()
  await expect(page.getByText("If you add it again, your bots ask again.")).toBeVisible()
  await button(page, "Remove nas").last().click()
  await expect(page.getByText("nas is removed.")).toBeVisible()
  await expect(button(page, "Add a machine")).toBeFocused()
})

test("a bot asks before a command there, and the answer says where it ran", { tag: "@machine.ask" }, async ({ page, open }) => {
  const s = await coding(page, open)
  await s.did([{ kind: "approval", id: "approval-1", of: "machine", value: "nas", title: "Fenir wants to run a command on nas.", command: "docker compose pull", may: ["once", "chat", "always"], answer: "open" }], true)
  const card = page.getByRole("group", { name: "Fenir asks first" })
  await expect(card).toContainText("docker compose pull")
  await expect(card).toContainText("It can do all that the account there can.")
  await expect(button(card, "Always on this machine")).toBeVisible()
  await s.did([{ kind: "command", id: "c1", text: "docker compose pull", machine: "nas", boxed: false, sites: [], state: "running", code: null, why: "nas is out of reach. It goes on there, and Fenir gets the result when it is back.", output: null }], true)
  await expect(page.getByRole("button", { name: /^Running on nas/ })).toBeVisible()
  await expect(page.getByText("nas is out of reach.")).toBeVisible()
  // Once it is to be stopped, and the machine can't say that it is, the person can stop waiting for that.
  let sent: unknown
  await page.route("**/commands/c1/stop", (r) => { sent = r.request().postDataJSON(); return r.fulfill({ json: {} }) })
  await s.did([{ kind: "command", id: "c1", text: "docker compose pull", machine: "nas", boxed: false, sites: [], state: "running", code: null, why: "nas is out of reach. It is stopped there as soon as it is back.", output: null, stopping: true }], true)
  await button(page, "Stop waiting for docker compose pull").click()
  await expect.poll(() => sent).toEqual({ wait: false })
})

test("a computer is added with a name and a code, and the page sees when it is there", { tag: "@computers.pair" }, async ({ page, open }) => {
  let there: object[] = [own]
  const sent = await machines(page, open, [], () => looks.in, [], () => there)
  await expect(page.getByText(own.name)).toHaveCount(0) // it is no extra one
  await button(page, "Add a computer").click()
  await page.getByLabel("Name, as you call it to your bots").fill(" macbook ")
  await page.getByLabel("Fenir’s address").fill("http://192.168.1.10")
  await button(page, "Go on").click()
  await expect(problem(page)).toHaveText("The address begins with https://, such as https://fenir.example.com.")
  expect(sent).toEqual([])
  await page.getByLabel("Fenir’s address").fill("https://fenir.example.com/chats")
  await button(page, "Go on").click()
  await expect(page.getByText("node packages/runner/src/main.ts pair https://fenir.example.com K7QM2XWD")).toBeVisible()
  expect(sent).toEqual([{ at: "code", body: { name: "macbook" } }])
  there = [own, macbook]
  await expect(page.getByText("macbook is added. You can tell a bot to run something there now.")).toBeVisible({ timeout: 10_000 })
  await expect(button(page, "Add a computer")).toBeFocused()
  await expect(page.getByRole("listitem").filter({ hasText: "macbook" })).toContainText("Ready")
  there = [own, { ...macbook, connection: "disconnected" }]
  await expect(page.getByRole("listitem").filter({ hasText: "macbook" })).toContainText("Asleep", { timeout: 10_000 })
  await button(page, "Remove macbook").first().click()
  await expect(page.getByText("nobody will hear how it ended")).toBeVisible()
  await button(page, "Remove macbook").last().click()
  await expect(page.getByText("macbook is removed.")).toBeVisible()
  expect(sent.at(-1)).toEqual({ at: "remove", body: "r1" })
})
