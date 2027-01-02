// Tries a real Mac or PC as an extra computer of Fenir's (docs/plans/stage-4-tasks.md, section 6), with a stand-in for the model.
// The server runs here, in throwaway folders, and the other computer reaches it over https:
//   node scripts/stage4/other-computer.ts <name> <darwin|win32> <this computer's name in the tailnet> [<port>]
// It says what to do on the other computer, waits for it, and ends with what passed. `tailscale serve` has the port meanwhile.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { until } from "../../packages/runner/test/helpers.ts"
import { home, write } from "../../packages/server/test/coding.ts"

const [name, platform, host, port = "8450"] = process.argv.slice(2), mac = platform === "darwin", long = 15 * 60_000
if (!name || !host || (!mac && platform !== "win32")) throw new Error("Usage: other-computer.ts <name> <darwin|win32> <host> [<port>]")
const run = (command: string) => ({ name: "run", input: { command, machine: name } }), say = (line: string) => console.log(`\n>>> ${line}`)
const serve = (...to: string[]) => execFileSync("tailscale", ["serve", `--https=${port}`, ...to], { stdio: "pipe" })

test(`${name} as an extra computer`, { timeout: 90 * 60_000 }, async (t) => {
  const h = await home(t, { setup: "echo ready > .set-up; echo .set-up >> .git/info/exclude" }), shows = () => serve("--bg", h.a.base)
  shows()
  t.after(() => { try { serve("off") } catch { say(`Port ${port} of tailscale serve is still on.`) } })
  const { code } = await h.a.ok(h.ana, "POST", "/v1/runners/code", { name })
  say(`On ${name}, in Fenir's folder: node packages/runner/src/main.ts pair https://${host}:${port} ${code}   and then: ... run`)
  const is = async () => (await h.a.ok(h.ana, "GET", "/v1/runners")).runners.find((r: { name: string }) => r.name === name)?.connection as string | undefined
  const step = (what: string, f: () => Promise<void>) => t.test(what, async () => { try { await f() } catch (e) { say(`FAILED: ${what}\n${(e as Error).stack}`); throw e } })
  const there = (yes: boolean) => until(`${name} to be ${yes ? "there" : "away"}`, async () => ((await is()) === "connected") === yes, long)
  await there(true)
  say("Connected.")
  const chat = async (command: string) => { h.a.ai.next.push(run(command)); await h.a.send(h.ana, h.chat, "Go on"); return (await h.a.answered(h.ana, h.chat)).text }
  const cards = async (of: string) => (await h.cards("command", of)).filter((c) => c.machine === name), state = async (of: string) => (await cards(of)).at(-1)?.state

  await step("a chat's command runs there, in the box", async () => {
    const said = await chat(mac ? "uname -s; pwd; echo here > a.txt; cat a.txt" : "[Environment]::OSVersion.VersionString; (Get-Location).Path; 'here' > a.txt; Get-Content a.txt")
    say(said)
    assert.match(said, mac ? /Darwin[^]*here/ : /Windows[^]*here/)
    assert.equal((await cards(h.chat)).at(-1)!.boxed, true)
  })

  await h.add()
  await step("a task's files go there and come back: changed, new, deleted, big, with other letters", async () => {
    const task = await h.task(write("new.txt", "new\n"), write("Größe 茶.txt", "tea\n"),
      run(mac ? "cat tea.txt new.txt 'Größe 茶.txt' && echo more >> new.txt && rm tea.txt && mkdir -p a/b && head -c 6000000 /dev/urandom > a/b/big.bin && printf '#!/bin/sh\\n' > go.sh && chmod +x go.sh && mv 'Größe 茶.txt' 'Kanne 茶.txt'"
        : "Get-Content tea.txt, new.txt, 'Größe 茶.txt'; [IO.File]::AppendAllText(\"$PWD\\new.txt\", \"more`n\"); Remove-Item tea.txt; New-Item -ItemType Directory a\\b | Out-Null; $b = New-Object byte[] 6000000; (New-Object Random).NextBytes($b); [IO.File]::WriteAllBytes(\"$PWD\\a\\b\\big.bin\", $b); Move-Item 'Größe 茶.txt' 'Kanne 茶.txt'"))
    await until("its end", async () => (await h.of(task)).ended !== null, long)
    say(h.results(task).slice(0, -1).at(-1)!)
    const at = h.work(task), files = (await h.changes(task)).files.map((f) => f.path).sort()
    assert.deepEqual(files, ["Kanne 茶.txt", "a/b/big.bin", ...(mac ? ["go.sh"] : []), "new.txt", "tea.txt"].sort())
    assert.equal(fs.readFileSync(path.join(at, "new.txt"), "utf8"), "new\nmore\n")
    assert.equal(fs.statSync(path.join(at, "a/b/big.bin")).size, 6_000_000)
    if (mac) assert.ok(fs.statSync(path.join(at, "go.sh")).mode & 0o100)
  })

  const slow = (s: number, then: string) => run(mac ? `sleep ${s}; ${then}` : `Start-Sleep ${s}; ${then}`), makes = (file: string) => (mac ? `echo x >> ${file}` : `Add-Content ${file} x`)
  await step("Fenir starts anew while a command runs there, which goes on and is counted once", async () => {
    const task = await h.task(slow(20, makes("once.txt")))
    await until("it to run", async () => (await state(task)) === "running", long)
    h.steps.push({ name: "run", input: { code: `f-${(await cards(task)).at(-1)!.id.slice(0, 8)}` } }) // it waits for it
    await h.restart()
    shows()
    await until("its end", async () => (await h.of(task)).ended !== null, long)
    say(h.results(task).slice(0, -1).at(-1)!)
    assert.equal(fs.readFileSync(path.join(h.work(task), "once.txt"), "utf8").trim(), "x")
  })

  await step("the connection there is cut while a command runs, which goes on and is counted once", async () => {
    const task = await h.task(slow(90, makes("cut.txt")))
    await until("it to run", async () => (await state(task)) === "running", long)
    say("KILL: end the runner there at once (kill -9, or Stop-Process), not its command. Start it again when this says so.")
    await there(false)
    say("START it again.")
    await there(true)
    say("Back.")
    await until("its end", async () => (await h.of(task)).ended !== null, long)
    say(h.results(task).slice(0, -1).at(-1)!)
    assert.equal(fs.readFileSync(path.join(h.work(task), "cut.txt"), "utf8").trim(), "x")
  })

  await step("one for a computer that is away waits, and starts once when it is back", async () => {
    say("STOP: end the runner there with Ctrl-C or SIGTERM. Start it again when this says so.")
    await there(false)
    const task = await h.task(run(makes("away.txt")))
    await until("the command", async () => (await cards(task)).length === 1, long)
    say(String((await cards(task))[0]!.why))
    assert.match((await cards(task))[0]!.why!, /asleep or away/)
    say("START the runner again.")
    await there(true)
    await until("its end", async () => (await h.of(task)).ended !== null, long)
    assert.equal(fs.readFileSync(path.join(h.work(task), "away.txt"), "utf8").trim(), "x")
  })

  await step("one that is stopped ends there", async () => {
    const task = await h.task(slow(600, makes("never.txt")))
    await until("it to run", async () => (await state(task)) === "running", long)
    await h.a.ok(h.ana, "POST", `/v1/chats/${task}/commands/${(await cards(task)).at(-1)!.id}/stop`, {})
    await until("its end", async () => (await state(task)) === "stopped", long)
    say(`CHECK: nothing with "sleep 600" or "Start-Sleep 600" runs there any more, and its folder ends in ${task}.`)
    await h.ended(task)
    await h.a.ok(h.ana, "DELETE", `/v1/chats/${task}`)
  })

  await step("once it is removed, its runner ends", async () => {
    const { runners } = await h.a.ok(h.ana, "GET", "/v1/runners")
    await h.a.ok(h.ana, "DELETE", `/v1/runners/${runners.find((r: { name: string }) => r.name === name).id}`)
    await new Promise((r) => setTimeout(r, 15_000)) // it hears of it when it next asks
    say("CHECK: the runner there says that it was removed, and has ended.")
    h.a.ai.next.push(run("pwd"))
    await h.a.send(h.ana, h.chat, `Go on ${randomUUID()}`)
    assert.match((await h.a.answered(h.ana, h.chat)).text, /There is no machine of this name/)
  })
})
