// Sound and video in a chat, as other apps sent them.
import type { Page } from "@playwright/test"
import type { HeardState } from "@fenir/protocol"
import { clip } from "../../../e2e/clips.ts"
import type { Player } from "./player.ts"

const kinds = { "Garden in May.webm": ["clip.webm", "video/webm"], "A note.wav": ["voice.wav", "audio/wav"], "Old camera.avi": [undefined, "video/mp4"] } as const
/** A message with these, which play as far as they can. */
export async function say(page: Page, server: Player, heard: HeardState[] = []): Promise<void> {
  await page.route("**/v1/files/clip-*/content", async (r) => {
    const name = Object.values(kinds)[Number(/clip-(\d)/.exec(r.request().url())![1])]![0], all = name ? clip(name) : Buffer.from("nothing that plays"), [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(r.request().headers()["range"] ?? "") ?? []
    const start = Number(from ?? 0), end = to ? Number(to) : all.length - 1
    await r.fulfill({ status: from === undefined ? 200 : 206, headers: { "accept-ranges": "bytes", "content-type": name?.endsWith("wav") ? "audio/wav" : "video/webm", ...(from === undefined ? {} : { "content-range": `bytes ${start}-${end}/${all.length}` }) }, body: all.subarray(start, end + 1) })
  })
  server.tell({ kind: "message", message: { id: "clips", chat: "chat-2", n: 100, created: 1767704620000, text: "Look at these", from: "person", files: Object.entries(kinds).map(([name, [, type]], i) => ({ id: `clip-${i}`, name, type, size: 21_602, state: "ready" as const, ...(heard[i] ? { heard: heard[i] } : {}) })) } })
}
