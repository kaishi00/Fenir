// The checks that need a person: they restart, unplug or carry away a paired
// computer while a command runs on it, and this watches what the server says.
import { randomUUID } from "node:crypto"

export type Api = (method: string, at: string, body?: unknown) => Promise<any>
export type Live = {
  api: Api
  space: string
  runner: { id: string; platform: string }
  /** Tells the person what to do. */
  tell(line: string): void
  /** Asks the person for a line of text. */
  ask(question: string): Promise<string>
  /** How long to look for a second run after the computer is back. */
  watchMs?: number
  /** How long a command runs that has to outlast what the person does. */
  seconds?: number
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function until<T>(minutes: number, what: string, look: () => Promise<T | undefined | false>): Promise<T> {
  for (const end = Date.now() + minutes * 60_000; Date.now() < end; await pause(1000)) {
    // The way to the server can be what is being cut.
    const found = await look().catch(() => undefined)
    if (found) return found
  }
  throw new Error(`Gave up waiting ${minutes} minutes for ${what}`)
}
function must(ok: unknown, what: string): asserts ok {
  if (!ok) throw new Error(what)
}

function commands(l: Live) {
  const windows = l.runner.platform === "win32", at = `/v1/spaces/${l.space}/commands`
  const job = `stage1-${randomUUID().slice(0, 8)}`
  const queue = async (command: string): Promise<string> =>
    (await l.api("POST", at, { runner: l.runner.id, job, command, shell: windows ? "powershell" : "bash", level: "trusted", hosts: [], timeoutMs: 2 * 3600_000 })).id
  const view = (id: string) => l.api("GET", `${at}/${id}`)
  return {
    view,
    /** Leaves one line in a file, then runs on for a while. */
    async start(seconds: number): Promise<string> {
      const id = await queue(windows ? `Add-Content tally x\n1..${seconds} | ForEach-Object { Start-Sleep 1 }\n'finished'`
        : `echo x >> tally\ni=0; while [ $i -lt ${seconds} ]; do sleep 1; i=$((i+1)); done; echo finished`)
      await until(2, "the command to start", async () => (await view(id)).state === "running")
      await pause(2000) // time to leave its line
      return id
    },
    /** How often it ran, read on the computer itself. */
    async ran(): Promise<number> {
      const id = await queue(windows ? "@(Get-Content tally -ErrorAction SilentlyContinue).Count" : "cat tally 2>/dev/null | wc -l")
      const v = await until(5, "the computer to count the runs", async () => { const v = await view(id); return v.state === "settled" && v })
      const n = Number.parseInt(v.output?.head, 10)
      must(Number.isInteger(n), `The runs couldn't be counted: ${JSON.stringify(v.outcome)}`)
      return n
    },
  }
}

/** The computer goes off while the command runs. `how` decides what the server may say meanwhile. */
export async function goesOff(l: Live, how: "restart" | "power"): Promise<string> {
  const c = commands(l), id = await c.start(3600)
  l.tell(how === "restart" ? "Restart that computer now, the normal way. When it is back, start the runner again."
    : "Pull the plug of that computer now. After 2 minutes plug it back in, start it, and start the runner again. If the server is on it too, start the server first and the runner 2 minutes later.")
  const away = await until(15, "the computer to go away", async () => { const v = await c.view(id); return v.connection !== "connected" && v })
  if (how === "restart") {
    must(away.connection === "shut-down", "The computer went away without confirming its shutdown")
    must(away.state === "settled" && away.outcome.kind === "unknown", `After the shutdown the command was ${away.state}`)
  } else must(away.state === "running" && /may still be running/.test(away.waiting), `While the computer was away the command was ${away.state}`)
  l.tell("It is away. Waiting for it to come back.")
  const back = await until(30, "the computer to come back and settle the command", async () => { const v = await c.view(id); return v.connection === "connected" && v.state === "settled" && v })
  must(back.outcome.kind === "unknown", `The command's outcome is ${JSON.stringify(back.outcome)}`)
  const first = await c.ran()
  l.tell("It is back. Watching for a second run.")
  await pause(l.watchMs ?? 90_000)
  const second = await c.ran(), after = await c.view(id)
  must(first <= 1 && second === first, `It ran ${first} times, then ${second}`)
  must(JSON.stringify(after.outcome) === JSON.stringify(back.outcome), "The outcome changed afterwards")
  return `${how === "restart" ? "unknown before it was back" : "waiting while away, then unknown"}, ran ${first === 1 ? "once" : "not at all"}, never again`
}

/** The computer is out of reach for a while, and the command carries on or picks up. */
export async function outOfReach(l: Live, how: "sleep" | "network"): Promise<string> {
  const seconds = l.seconds ?? (how === "sleep" ? 120 : 240)
  const c = commands(l), id = await c.start(seconds)
  l.tell(how === "sleep" ? "Put that computer to sleep now. Wake it after 10 minutes."
    : "Move that computer from Wi-Fi to your phone's connection now, and leave it there.")
  let away = false
  const v = await until(60, "the result", async () => { const v = await c.view(id); away ||= v.connection !== "connected"; return v.state === "settled" && v })
  must(v.outcome.kind === "ended" && v.outcome.exitCode === 0, `The command's outcome is ${JSON.stringify(v.outcome)}`)
  must(how !== "sleep" || away, "The computer was never away, so this shows nothing. Try again with a longer sleep")
  const n = await c.ran()
  must(n === 1, `It ran ${n} times`)
  return `finished, and its result arrived${away ? " after the computer was out of reach" : ""}`
}

export async function chatgptAnswers(l: Live, model: string): Promise<string> {
  const r = await l.api("POST", "/v1/chatgpt/check", { model })
  must(!r.wait, `The plan can't answer now: ${r.wait}`)
  must(r.usedTool, "It answered, but without using the tool")
  return `${model} answered and called a tool`
}

/** Signs in, asks, signs out, and does it again from a phone. */
export async function chatgpt(l: Live, model: string): Promise<string> {
  let revoked = true
  for (const device of ["this computer", "your phone"]) {
    if ((await l.api("GET", "/v1/chatgpt")).signedIn) revoked &&= (await l.api("DELETE", "/v1/chatgpt")).revoked
    const { url } = await l.api("POST", "/v1/chatgpt/sign-in")
    l.tell(`Open this on ${device} and agree:\n\n${url}\n\nThe page it ends on may not load. That is expected.`)
    const address = await l.ask("Copy the whole address of that last page and paste it here (or press Enter if it said you are signed in): ")
    if (address.trim()) await l.api("POST", "/v1/chatgpt/sign-in/finish", { address: address.trim() })
    must((await l.api("GET", "/v1/chatgpt")).signedIn, "The sign-in wasn't saved")
    l.tell(await chatgptAnswers(l, model))
  }
  return `signed in from a computer and from a phone, ${model} answered and called a tool each time, ${revoked ? "and signing out ended it at ChatGPT too" : "but ChatGPT couldn't be told about the sign-out"}`
}
