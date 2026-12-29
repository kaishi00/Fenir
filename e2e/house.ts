// A household as it really runs: the server as its own process with its own data, the built web app, and
// a browser of their own for each person. Nothing in here is a stand-in.
import { spawn } from "node:child_process"
import { once } from "node:events"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { TestContext } from "node:test"
import { chromium, devices, expect, type Browser, type Page } from "@playwright/test"

const root = path.join(import.meta.dirname, "..")
export { expect }

export async function house(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-e2e-"))
  const server = spawn(process.execPath, [path.join(root, "packages/server/src/main.ts"), "serve", "--dir", dir, "--port", "0", "--web", path.join(root, "packages/web/dist")], { stdio: ["ignore", "pipe", "inherit"] })
  let said = "", browser: Browser | undefined
  const closed = once(server, "close")
  t.after(async () => {
    await browser?.close()
    server.kill()
    await closed
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const url = await new Promise<string>((ready, fail) => {
    server.stdout.on("data", (d) => { said += d; const at = /Listening on (\S+)\n/.exec(said); if (at) ready(at[1]!) })
    server.once("close", () => fail(new Error("The server stopped before it listened")))
  })
  return {
    url,
    setUpCode: () => /Set-up code: (\S+)/.exec(said)![1]!,
    /** Another device: a browser that shares nothing with the others. */
    async device(kind: "computer" | "phone" = "computer"): Promise<Page> {
      browser ??= await chromium.launch()
      const context = await browser.newContext(kind === "phone" ? devices["Pixel 7"] : { viewport: { width: 1280, height: 800 } })
      context.setDefaultTimeout(10_000)
      return context.newPage()
    },
  }
}

/** Asks the server as the person who is signed in on this page. */
export const asked = (page: Page, method: string, where: string, body?: unknown): Promise<{ status: number; answer: any }> =>
  page.evaluate(async ([method, where, body]) => {
    const res = await fetch(where, { method, ...(body === undefined ? {} : { body }) })
    return { status: res.status, answer: await res.json() }
  }, [method, where, body === undefined ? undefined : JSON.stringify(body)] as const)

export const home = (page: Page, name: string) => expect(page.getByRole("heading", { name: `What’s on your mind, ${name}?` })).toBeVisible()
