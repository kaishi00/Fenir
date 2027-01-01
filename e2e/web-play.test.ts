// Ana sends a video and a recording from one device and plays them on another, with the real server.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { parseModels } from "@fenir/protocol"
import { clip } from "./clips.ts"
import { answers, expect, house, write } from "./house.ts"
import { provider } from "./provider.ts"

test("Ana sends a video and a recording, and plays them on another device, from where she wants", { tags: ["file.play"] }, async (t) => {
  const p = await provider()
  t.after(() => p.close())
  const h = await house(t), client = await h.owner("Ana")
  await client.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", provider: "openai", name: "Home server", address: p.address })
  const [fenir] = (await client.ok("GET", "/v1/bots")).bots
  await client.ok("PATCH", `/v1/bots/${fenir.id}`, { model: parseModels(await client.ok("GET", "/v1/models")).models[0]!.ref })
  const page = await h.enter("Ana")
  await page.goto(`${h.base}/new/${fenir.id}`)
  await page.locator("input[type=file]").setInputFiles([{ name: "garden.webm", mimeType: "video/webm", buffer: clip("clip.webm") }, { name: "note.wav", mimeType: "audio/wav", buffer: clip("voice.wav") }])
  await expect(page.getByText("Writing out recordings is turned off on this Fenir, so Fenir only gets the names of these.")).toBeVisible()
  await write(page, "What do you hear?")
  await expect(answers(page)).toHaveCount(1)
  assert.match(JSON.stringify((await client.ok("GET", "/v1/files")).files.map((f: { type: string }) => f.type).sort()), /audio\/wav.*video\/webm/)

  const phone = await h.enter("Ana"), asked: (string | undefined)[] = []
  phone.on("request", (r) => { if (r.url().endsWith("/content")) asked.push(r.headers()["range"]) })
  await phone.goto(page.url())
  const video = phone.locator("video"), sound = phone.locator("audio")
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth)).toBe(192)
  assert.match(asked[0] ?? "", /^bytes=0-/)
  await video.evaluate((v: HTMLVideoElement) => { v.muted = true; v.currentTime = 2; return v.play() })
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(2.2)
  await sound.evaluate((a: HTMLAudioElement) => { a.muted = true; return a.play() })
  await expect.poll(() => sound.evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(.2)
})
