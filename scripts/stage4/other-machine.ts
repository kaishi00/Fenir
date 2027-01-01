// Tries a real machine over SSH (docs/plans/stage-4-tasks.md, section 5), with a stand-in for the model.
// Fenir runs here in throwaway folders, and reaches the machine with this account's own SSH:
//   node scripts/stage4/other-machine.ts <host as this computer's SSH knows it> <folder there to write to> [restart]
// The folder has to be there, and only what is in it and in ~/.fenir/commands changes. With `restart` it only tries what comes of
// a command when the machine starts anew, and says when to do that.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import path from "node:path"
import { test } from "node:test"
import type { Did } from "@fenir/protocol"
import { openAsks } from "../../packages/runner/src/asks.ts"
import { runLoop } from "../../packages/runner/src/loop.ts"
import { openRecords } from "../../packages/runner/src/records.ts"
import { openMachines } from "../../packages/runner/src/ssh.ts"
import { folder, until } from "../../packages/runner/test/helpers.ts"
import { app } from "../../packages/server/test/app.ts"
import { openPairing } from "../../packages/server/src/pairing.ts"

const [host, dir, only] = process.argv.slice(2), long = 20 * 60_000, name = "machine", mark = randomUUID().slice(0, 8)
if (!host || !dir || /[^\w./~-]/.test(dir)) throw new Error("Usage: other-machine.ts <host> <folder there> [restart]")
const say = (line: string) => console.log(`\n>>> ${new Date().toISOString().slice(11, 19)} ${line}`)
/** Looks there without Fenir. */
const there = (command: string) => execFileSync("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", host, command], { encoding: "utf8", timeout: 60_000 }).trim()
type Card = Extract<Did, { kind: "command" }>

test(`${host} over SSH`, { timeout: 90 * 60_000 }, async (t) => {
  const a = await app(t, { memory: true }), ana = a.person("Ana", "owner"), bot = (await a.bots(ana))[0]!, pairing = openPairing(a.server), secret = pairing.handOver("local"), at = folder(t), stops: (() => Promise<void>)[] = []
  pairing.local(ana.person, "home", process.platform, "local")
  a.db(ana).prepare("UPDATE bots SET commands = 'trusted'").run()
  const runs = () => {
    const closing = new AbortController(), asks = openAsks({ address: a.base, secret, can: { machines: openMachines({ dir: at, shared: false }).doing } }), loop = runLoop({ address: a.base, secret, records: openRecords(path.join(at, "records")), closing: closing.signal, log: () => {} })
    stops.push(async () => { closing.abort(); await asks.close(); await loop })
  }
  runs()
  t.after(() => Promise.all(stops.map((stop) => stop())))
  const begin = async (command: string) => { const chat = await a.chat(ana, bot.id); a.ai.next.push({ name: "run", input: { command, machine: name } }); await a.send(ana, chat, "Go on"); return chat }
  const card = async (chat: string) => (await a.messages(ana, chat)).flatMap((m) => (m.from === "model" ? m.did ?? [] : [])).filter((d): d is Card => d.kind === "command").at(-1)
  const is = (chat: string, ...states: Card["state"][]) => until(`the command to be ${states.join(" or ")}`, async () => states.includes((await card(chat))?.state as Card["state"]), long)
  const file = (what: string) => `${dir}/${mark}-${what}`, count = (what: string) => Number(there(`cat ${file(what)} 2>/dev/null | wc -l`))
  const step = (what: string, f: () => Promise<void>) => t.test(what, async () => { const from = Date.now(); try { await f(); say(`OK: ${what} (${Math.round((Date.now() - from) / 1000)} s)`) } catch (e) { say(`FAILED: ${what}\n${(e as Error).stack}`); throw e } })
  /** Ends the SSH programs of this trial alone, which name its folder. */
  const cut = () => {
    if (process.platform === "win32") execFileSync("powershell", ["-NoProfile", "-Command", `Get-CimInstance Win32_Process -Filter "Name='ssh.exe'" | Where-Object { $_.CommandLine -like '*${path.basename(at)}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`])
    else execFileSync("pkill", ["-KILL", "-f", `UserKnownHostsFile=.*${path.basename(at)}`])
  }

  await step("a person sees who answers, and adds it", async () => {
    const { look } = await a.ok(ana, "POST", "/v1/machine-looks", { host })
    say(JSON.stringify({ ...look, key: undefined, line: undefined }))
    assert.equal(look.in, true, "This account's SSH isn't let in")
    assert.equal(look.before, "same")
    await a.ok(ana, "POST", "/v1/machines", { id: randomUUID(), name, host, key: look.key })
  })

  if (only !== "restart") {
    await step("a short command runs there, and its end is told", async () => {
      const chat = await begin(`uname -sm; pwd; echo Größe 茶; echo wrong >&2; exit 3`), said = (await a.answered(ana, chat)).text, c = await card(chat)
      say(said)
      assert.deepEqual([c!.state, c!.code], ["ended", 3])
      assert.match(c!.output!.head, /Größe 茶\nwrong\n/)
    })
    await step("one that is stopped ends there, with all that it started", async () => {
      const chat = await begin(`echo x >> ${file("stop")}; sleep 617 & sleep 618`)
      await until("it to run", async () => count("stop") === 1, long)
      await a.ok(ana, "POST", `/v1/chats/${chat}/commands/${(await card(chat))!.id}/stop`, {})
      await is(chat, "stopped")
      assert.equal(there("pgrep -f 'sleep 61[78]' | wc -l"), "0")
    })
    await step("ten minutes, with the connection cut and Fenir started anew meanwhile: it runs once, and its end arrives", async () => {
      const chat = await begin(`echo x >> ${file("long")}; for i in 1 2 3 4 5 6 7 8 9 10; do sleep 60; echo $i; done; echo over`)
      await until("it to run", async () => count("long") === 1, long)
      for (const when of [60, 180]) { await new Promise((r) => setTimeout(r, (when === 60 ? 60 : 120) * 1000)); cut(); say(`The connection was cut after ${when} s.`) }
      await new Promise((r) => setTimeout(r, 60_000))
      await a.stop(); await a.start(); runs()
      say("Fenir was started anew.")
      await is(chat, "ended", "unknown", "stopped", "refused")
      const c = (await card(chat))!
      say(JSON.stringify(c.output))
      assert.deepEqual([c.state, c.code, c.output!.head, count("long")], ["ended", 0, "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\nover\n", 1])
    })
  } else await step("the machine starts anew while a command runs: nobody knows how it ended, and it doesn't run again", async () => {
    const chat = await begin(`echo x >> ${file("anew")}; sleep 3600; echo over`)
    await until("it to run", async () => count("anew") === 1, long)
    say("RESTART the machine now. This goes on by itself once it is back.")
    await is(chat, "unknown", "ended", "stopped", "refused")
    const c = (await card(chat))!
    say(JSON.stringify(c))
    assert.equal(c.state, "unknown")
    // The bot had ended its answer long before, and hears of it when it looks.
    a.ai.next.push({ name: "run", input: { code: `f-${c.id.slice(0, 8)}` } })
    await a.send(ana, chat, "How did it end?")
    const q = async () => (await a.messages(ana, chat)).flatMap((m) => (m.from === "model" ? m.did ?? [] : [])).find((d) => d.kind === "approval" && d.answer === "open")
    await until("the question", async () => (await q()) !== undefined, 60 * 60_000)
    say(JSON.stringify(await q()))
    assert.equal(count("anew"), 1)
  })
  await step("nothing is left there", async () => { there(`rm -f ${dir}/${mark}-*`); say(there("ls -A ~/.fenir/commands 2>/dev/null | wc -l") + " folders of commands are left") })
})
