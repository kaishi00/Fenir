// What the server asks of a browser, without one.
import type { Browsers } from "@fenir/browser"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { doInBrowser } from "../src/browser-asks.ts"

test("a picture of which a piece didn't get to the server is sent again, and the page is still watched", { tags: ["browser.sharp"] }, async () => {
  const jpeg = Buffer.alloc(7 << 20, 5), end = new AbortController(), got: Record<string, unknown>[] = []
  let fails = 2, watches = 0
  const b = { watch: async (_: string, __: string, send: (p: unknown) => Promise<void>) => { watches++; await send({ jpeg, title: "Town" }) } } as unknown as Browsers
  await doInBrowser(b, { do: "watch", bot: "nova", chat: randomUUID() }, { signal: end.signal, part: async (x) => {
    if (--fails === 0) throw new Error("The connection broke")
    got.push(x as Record<string, unknown>)
    if ("title" in got.at(-1)!) end.abort()
  } })
  assert.deepEqual(got.map((p) => [p.nr, p.title]), [[0, undefined], [0, undefined], [1, undefined], [2, "Town"]])
  assert.equal(watches, 1, "a page that nobody watches gets another size")
  assert.ok(Buffer.from(got.slice(1).map((p) => p.piece ?? p.jpeg).join(""), "base64").equals(jpeg))
})
