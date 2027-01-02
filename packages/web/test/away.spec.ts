// How phones reach Fenir from outside, as the owner chooses it, and the code that a phone scans, against what a real server was recorded saying.
import { parseAppLink } from "@fenir/protocol"
import jsqr from "jsqr"
import type { Locator, Page } from "@playwright/test"
import { button, expect, invite, problem, test } from "./app.ts"

const page0 = { signedIn: true, path: "/settings/away" }

test("the owner chooses how phones reach Fenir", { tag: "@away.reach" }, async ({ page, open }) => {
  const server = await open("away", page0), way = (name: RegExp) => page.getByRole("radio", { name })
  await expect(page.getByText("Until you choose, they reach it only in your own network.")).toBeVisible()
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(0)

  // The arrow keys only move, since each choice changes who can get here.
  await way(/^Automatic/).focus()
  await page.keyboard.press("ArrowDown")
  await expect(way(/^A relay of your own/)).toBeFocused()
  expect(server.asked.filter((a) => a.startsWith("PUT"))).toEqual([])

  server.slowMs = 300
  await way(/^Automatic/).click()
  await expect(way(/^Automatic/)).toContainText("Saving") // at once
  await expect(way(/^Automatic/)).toBeChecked()
  await expect(way(/^Automatic/)).toBeFocused()
  await expect(page.getByText("Connected to relay.fenir.example.")).toBeVisible()
  server.slowMs = 0

  await way(/^A relay of your own/).click()
  await expect(way(/^Automatic/)).toBeChecked() // until there is an address
  await expect(page.getByLabel("The relay’s address")).toBeFocused()
  await page.keyboard.type("relay.example.com")
  await page.keyboard.press("Enter")
  await expect(problem(page)).toContainText("That isn't an address for a relay.")
  await page.getByLabel("The relay’s address").fill("https://relay.example.com")
  await page.keyboard.press("Enter")
  await expect(way(/^A relay of your own/)).toBeChecked()
  await expect(way(/^A relay of your own/)).toBeFocused()
  await expect(page.getByText("Connected to relay.example.com.")).toBeVisible()

  server.skipTo("POST /v1/invites")
  await way(/^Tailscale/).click()
  await page.getByLabel("Fenir’s address").fill("https://fenir.example.com")
  await button(page, "Use it").click()
  await expect(way(/^Tailscale/)).toBeChecked()
  await button(page, "Change the address").click()
  await expect(page.getByLabel("Fenir’s address")).toHaveValue("https://fenir.example.com/")
  await button(page, "Cancel").click()
  await way(/^Without a relay/).click()
  await expect(way(/^Without a relay/)).toBeChecked()
  await way(/^Only at home/).click()
  await expect(page.getByText("Phones reach Fenir only at home now.")).toBeVisible()
})

test("a relay that can't be reached is said, and Fenir's own can't be chosen before it is there", async ({ page, open }) => {
  const away = { way: "relay", key: "5e".repeat(32), relay: "https://relay.example.com/", address: null, at: [], up: false, trouble: null, ready: false }
  await page.route("**/v1/away", (r) => r.fulfill({ json: away }))
  const server = await open("away", page0)
  await expect(page.getByText("Fenir isn’t connected to relay.example.com yet.")).toBeVisible()
  await expect(page.getByRole("radio", { name: /^Automatic/ })).toHaveAttribute("aria-disabled", "true")
  await page.getByRole("radio", { name: /^Automatic/ }).click({ force: true })
  expect(server.asked.filter((a) => a.startsWith("PUT"))).toEqual([])
})

test("someone who isn't the owner reads how it is, and changes nothing", async ({ page, open }) => {
  await open("invite-and-join", { signedIn: true, after: "POST /v1/join #2", path: "/settings/away" })
  await expect(page.locator("b", { hasText: "Only at home" })).toBeVisible()
  await expect(page.getByRole("radio")).toHaveCount(0)
})

test("the owner sees where a browser at home opens Fenir, and can let in only HTTPS from a page that has it", { tag: "@home.https" }, async ({ page, open }) => {
  const away = { way: "home", key: "5e".repeat(32), relay: null, address: null, at: [], up: false, trouble: null, ready: false, home: ["http://192.168.1.20:8420"], onlyHttps: false }, sent: unknown[] = []
  await page.route("**/v1/away", (r) => r.fulfill({ json: away }))
  await page.route("**/v1/away/https", (r) => { sent.push(r.request().postDataJSON()); away.onlyHttps = r.request().postDataJSON().only; return r.fulfill({ json: away }) })
  await open("away", page0)
  const only = page.getByRole("switch", { name: "Only over HTTPS" })
  await expect(page.getByText("http://192.168.1.20:8420", { exact: true })).toBeVisible()
  await expect(only).toHaveAttribute("aria-disabled", "true") // this page has none
  await only.click({ force: true })
  expect(sent).toEqual([])

  // It was turned on elsewhere, and can be taken back from wherever one still gets in.
  away.onlyHttps = true
  await page.reload()
  await expect(only).toBeChecked()
  await expect(page.getByText("http://192.168.1.20:8420", { exact: true })).toHaveCount(0)
  await only.click()
  await expect(only).not.toBeChecked()
  await expect(page.getByText("Fenir opens without HTTPS in your home again.")).toBeVisible()
  expect(sent).toEqual([{ only: false }])
})

test("Tailscale is set up step by step, and the owner only says yes on its pages", { tag: "@away.tailscale" }, async ({ page, open }) => {
  const away = { way: null as string | null, key: "5e".repeat(32), relay: null, address: null as string | null, at: [], up: false, trouble: null, ready: false }, puts: string[] = []
  const t = { can: true, on: false, address: null as string | null, step: null as string | null, link: null as string | null, trouble: null as string | null, problem: null as string | null }, at = "https://fenir.tail1.ts.net/"
  await page.route("**/v1/away", (r) => r.fulfill({ json: away }))
  await page.route("**/v1/away/tailscale", (r) => { if (r.request().method() === "PUT") { puts.push("on"); Object.assign(t, { on: true, step: t.address ? null : "install", trouble: null }) } return r.fulfill({ json: t }) })
  await open("away", page0)
  const way = page.getByRole("radio", { name: /^Tailscale/ }), now = async (x: Partial<typeof t>) => { Object.assign(t, { link: null, trouble: null, problem: null }, x); await page.reload() }
  await expect(page.getByRole("radio", { name: /^An address of your own/ })).toBeVisible()
  await way.click()
  await expect(way).toBeChecked()
  await expect(page.getByText("Fenir is installing Tailscale on its computer.")).toBeVisible()
  expect(puts).toEqual(["on"])
  await now({ trouble: "failed", problem: "no network" })
  await expect(page.getByText("That didn’t work yet. Fenir tries again by itself.")).toBeVisible()
  await expect(page.getByText("no network")).toBeVisible()
  await now({ step: "sign-in", link: "https://login.tailscale.com/a/1" })
  await expect(page.getByRole("link", { name: "Sign in to Tailscale" })).toHaveAttribute("href", "https://login.tailscale.com/a/1")
  await now({ step: "https", link: "https://login.tailscale.com/f/serve?node=1" })
  await expect(page.getByRole("link", { name: "Turn on HTTPS at Tailscale" })).toBeVisible()
  Object.assign(away, { way: "address", address: at })
  await now({ step: null, address: at })
  await expect(page.getByText(at, { exact: true })).toBeVisible()
  await expect(way).toBeChecked()
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(1)
  await now({ trouble: "stopped" })
  await button(page, "Turn it on again").click()
  await expect(page.getByText(at, { exact: true })).toBeVisible()
  expect(puts).toEqual(["on", "on"])
})

/** What a camera reads from the page. */
async function read(page: Page, code: Locator): Promise<string | undefined> {
  const png = `data:image/png;base64,${(await code.screenshot({ scale: "css" })).toString("base64")}`
  const { data, width, height } = await page.evaluate(async (src) => {
    const i = new Image()
    i.src = src
    await i.decode()
    const c = new OffscreenCanvas(i.width, i.height).getContext("2d")!
    c.drawImage(i, 0, 0)
    return { data: [...c.getImageData(0, 0, i.width, i.height).data], width: i.width, height: i.height }
  }, png)
  return (jsqr as unknown as typeof jsqr.default)(new Uint8ClampedArray(data), width, height)?.data
}

test("a phone that scans an invitation knows which Fenir it is for and how to get there", { tag: "@away.scan" }, async ({ page, open }) => {
  await page.clock.setFixedTime(1767603900000) // the recording's
  await open("away", { signedIn: true, after: "PUT /v1/away #3", path: "/settings/people" })
  await invite(page, "Ben")
  const code = page.getByRole("img", { name: "The code for Ben to scan" })
  await expect(code).toBeVisible()
  const link = await read(page, code)
  expect(parseAppLink(link ?? "")).toEqual({ key: "5e".repeat(32), relay: "https://relay.example.com/", at: ["203.0.113.7:45203", "192.168.1.20:45203"], address: null, code: "code-1" })
})
