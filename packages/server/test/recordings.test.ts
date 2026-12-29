import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { describe, test } from "node:test"
import { apply, emptyState, parseBots, parseChats, parseMessages, readUpdates } from "@fenir/protocol"
import { play, type Recording } from "../../../contract/recording.ts"
import { folder as recordings, names, record, written } from "../../../contract/record.ts"
import { folder, kill, until } from "../../runner/test/helpers.ts"

test("there is a file for each scenario, and no other", () => {
  assert.deepEqual(fs.readdirSync(recordings).sort(), names.map((n) => `${n}.json`).sort())
})

describe("recordings", { concurrency: 2 }, () => {
  for (const name of names)
    test(`${name} is what the server does, and playing it ends in what the server reports`, async (t) => {
      const saved = fs.readFileSync(path.join(recordings, `${name}.json`), "utf8"), { recording, state } = await record(name, folder(t))
      assert.deepEqual(recording, JSON.parse(saved), "if the change is meant, run: pnpm record")
      assert.equal(saved, written(recording))
      const { bots, chats, messages, reload } = play(JSON.parse(saved) as Recording)
      const filled = (all: typeof messages) => Object.fromEntries(Object.entries(all).filter(([, m]) => m.length))
      assert.deepEqual([bots, chats, filled(messages), reload], [state.bots, state.chats, filled(state.messages), []])
    })
})

test("an app that isn't a browser signs in, chats and catches up with nothing but the protocol", { tags: ["chat.reconnect"] }, async (t) => {
  const dir = folder(t), p = spawn(process.execPath, [path.join(import.meta.dirname, "..", "..", "..", "scripts", "dev.ts"), "--port", "0"], { stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, TMPDIR: dir, TEMP: dir, TMP: dir } })
  t.after(() => kill(p))
  let out = ""
  p.stdout.on("data", (d) => { out += d })
  await until("the server", () => /password of both is: .*\n/.test(out))
  const base = /http:\S+/.exec(out)![0], password = /is: (.*)\n/.exec(out)![1]!

  let secret = ""
  const ask = async (method: string, at: string, body?: unknown): Promise<any> => {
    const res = await fetch(base + at, { method, headers: { connection: "close", ...(secret ? { authorization: `Bearer ${secret}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    assert.equal(res.status, 200, `${method} ${at}`)
    return res.json()
  }
  secret = (await ask("POST", "/v1/sign-in", { name: "Ben", password, device: "A script", keep: "secret" })).secret
  const [fenir] = parseBots(await ask("GET", "/v1/bots")), { models } = await ask("GET", "/v1/models"), at = "/v1/chats"
  let state = emptyState, place: string | undefined
  /** Keeps up until `enough`. */
  async function listen(enough: () => unknown): Promise<void> {
    const stop = new AbortController()
    const res = await fetch(`${base}/v1/updates${place === undefined ? "" : `?after=${encodeURIComponent(place)}`}`, { headers: { authorization: `Bearer ${secret}` }, signal: stop.signal })
    for await (const u of readUpdates(res.body!)) {
      state = apply(state, u.update)
      place = u.place ?? place
      if (enough()) break
    }
    stop.abort()
  }
  await listen(() => place)
  const long = "Hello from the other side. ".repeat(8).trim() // two seconds of it
  const id = randomUUID(), last = () => { const m = state.messages[id]?.at(-1); return m?.from === "model" ? m : undefined }
  await ask("POST", at, { id, bot: fenir!.id, model: models[0].ref })
  await ask("POST", `${at}/${id}/messages`, { id: randomUUID(), text: `slow ${long}` })
  await listen(() => (last()?.text.length ?? 0) > 9)
  assert.equal(last()!.state, "writing")
  await listen(() => last()?.state === "done")
  assert.equal(last()!.text, long)
  assert.deepEqual(state.messages[id], parseMessages(await ask("GET", `${at}/${id}/messages`)))
  assert.deepEqual(Object.values(state.chats), parseChats(await ask("GET", at)).filter((c) => c.id === id))
})
