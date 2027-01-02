// Other machines, for tests: what the recordings can't have, since that needs something to reach.
import type { Page } from "@playwright/test"
import type { Machine, MachineLook } from "@fenir/protocol"
import { coding, type Open } from "./coding.ts"

export const key = `ssh-ed25519 ${"A".repeat(68)}`, other = `ssh-ed25519 ${"B".repeat(68)}`
export const nas: Machine = { id: "00000000-0000-4000-8000-000000000002", name: "nas", host: "nas.local", user: "eve", key, system: "Linux x86_64", fingerprint: "SHA256:Zk3v0d8mPq5sT1uXyR7wB2nC4fG6hJ9kL0aE8iO5rQs" }
export const line = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIJ8sT0kQe2wVx5n7rYbGm3cHd9fKpLz4uXaWqEo6iRtB fenir@server"
export const looks = { in: { key, fingerprint: nas.fingerprint, in: true, system: "Linux x86_64" }, out: { key, fingerprint: nas.fingerprint, in: false, line }, other: { key: other, fingerprint: "SHA256:9yQn1c7Lw3Vb5Xz0Dj2Fh4Kt6Mr8Ps1Ug3Ie5Oa7Ty", in: true } } satisfies Record<string, MachineLook>

/** Fenir's own, and one that was paired. */
export const own = { id: "r0", name: "Fenir’s own computer", platform: "linux", kind: "local", connection: "connected" }
export const macbook = { id: "r1", name: "macbook", platform: "darwin", kind: "remote", connection: "connected" }

/** The page, with these machines. `look`: what each look at one finds, `computers`: what is paired, `sent`: what was asked of the server. */
export async function machines(page: Page, open: Open, all: Machine[], look: () => MachineLook, ideas: object[] = [], computers: () => object[] = () => []) {
  await coding(page, open, { path: "/settings/account" })
  const sent: { at: string; body: any }[] = []
  await page.route("**/v1/machine-suggestions", (r) => r.fulfill({ json: { suggestions: ideas } }))
  await page.route("**/v1/machine-looks", (r) => { sent.push({ at: "look", body: r.request().postDataJSON() }); return r.fulfill({ json: { look: look() } }) })
  await page.route("**/v1/machines/*/look", (r) => r.fulfill({ json: { look: look() } }))
  await page.route("**/v1/machines/*/key", (r) => { const { key } = r.request().postDataJSON(); sent.push({ at: "key", body: key }); return r.fulfill({ json: { machine: { ...all[0]!, key } } }) })
  await page.route("**/v1/runners", (r) => r.fulfill({ json: { runners: computers() } }))
  await page.route("**/v1/runners/*", (r) => {
    if (r.request().method() === "DELETE") { sent.push({ at: "remove", body: r.request().url().split("/").at(-1) }); return r.fulfill({ json: {} }) }
    sent.push({ at: "code", body: r.request().postDataJSON() })
    return r.fulfill({ json: { code: "K7QM2XWD" } })
  })
  await page.route("**/v1/machines", (r) => {
    if (r.request().method() === "GET") return r.fulfill({ json: { machines: all } })
    const body = r.request().postDataJSON()
    sent.push({ at: "add", body })
    return r.fulfill({ json: { machine: { ...nas, id: body.id, name: body.name, host: body.host } } })
  })
  await page.goto(new URL("/settings/machines", page.url()).href)
  return sent
}
