// What the server prints for whoever installs it.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { test, type TestContext } from "node:test"
import { folder, kill, until } from "../../runner/test/helpers.ts"

async function serve(t: TestContext, dir: string): Promise<{ said: string; end: () => Promise<unknown> }> {
  const web = path.join(dir, "web")
  fs.mkdirSync(web, { recursive: true })
  fs.writeFileSync(path.join(web, "index.html"), "<title>Fenir</title>")
  const p = spawn(process.execPath, [path.join(import.meta.dirname, "..", "src", "main.ts"), "serve", "--dir", path.join(dir, "server"), "--port", "0", "--no-runner", "--no-downloads", "--web", web])
  let said = ""
  for (const s of [p.stdout, p.stderr]) s.on("data", (d) => { said += d })
  const end = async () => { if (p.exitCode === null && p.signalCode === null) await kill(p) }
  t.after(end)
  await until("the server", () => { if (p.exitCode !== null) throw new Error(said); return said.includes("Listening") })
  return { said, end }
}

test("the server shows a link with its code until Fenir is set up, and the code lets nobody in after that", { tags: ["account.start-link"] }, async (t) => {
  const dir = folder(t), first = await serve(t, dir), link = new URL(/Set it up at (\S+)/.exec(first.said)![1]!)
  const setUp = (at: string, code: string, name: string) => fetch(`${at}/v1/set-up`, { method: "POST", headers: { connection: "close" }, body: JSON.stringify({ code, name, password: "a password of their own", device: "Test", keep: "secret" }) })
  assert.match(await (await fetch(link)).text(), /<title>Fenir/)
  assert.equal(link.pathname, "/start")
  const code = link.hash.slice(1)
  assert.equal((await setUp(link.origin, code, "Ana")).status, 200)
  assert.equal((await setUp(link.origin, code, "Ben")).status, 403)
  await first.end()

  const again = await serve(t, dir)
  assert.doesNotMatch(again.said, /Set it up|Set-up code/)
  assert.equal((await setUp(/http:\S+/.exec(again.said)![0], code, "Ben")).status, 403)
})
