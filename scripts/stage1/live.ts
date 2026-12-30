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
  /** The most minutes to wait for anything, where nobody has to walk to a computer first. */
  patience?: number
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** An answer that never comes counts as none, or the wait would never end. */
const answerWithin = 30_000

async function until<T>(l: Live, minutes: number, what: string, look: () => Promise<T | undefined | false>): Promise<T> {
  const most = Math.min(minutes, l.patience ?? Infinity)
  let last = "nothing was asked yet"
  for (const end = Date.now() + most * 60_000; Date.now() < end; await pause(1000)) {
    let late: NodeJS.Timeout | undefined
    try {
      const found = await Promise.race([look(), new Promise<never>((_, no) => { late = setTimeout(() => no(new Error("no answer came")), answerWithin) })])
      if (found) return found
      last = "the server answered, and it hadn't happened"
    } catch (e) { last = (e as Error).message } finally { clearTimeout(late) } // the way to the server can be what is being cut
  }
  throw new Error(`Gave up waiting ${most} minutes for ${what}. At the last look: ${last}`)
}
/** Fenir did something it shouldn't. Any other error means that the check showed nothing. */
export class Broken extends Error {}
function must(ok: unknown, what: string): asserts ok {
  if (!ok) throw new Broken(what)
}
function needs(ok: unknown, what: string): asserts ok {
  if (!ok) throw new Error(what)
}

/** The result goes in a public file. The rest of it can hold a person's folder, so that is only shown. */
function said(l: Live, outcome: any): string {
  l.tell(`In full: ${JSON.stringify(outcome)}`)
  return `${outcome.kind}${outcome.exitCode === undefined ? "" : ` ${outcome.exitCode}`}`
}

function commands(l: Live) {
  const windows = l.runner.platform === "win32", at = `/v1/spaces/${l.space}/commands`
  const job = `stage1-${randomUUID().slice(0, 8)}`
  const started: string[] = []
  const queue = async (command: string): Promise<string> => {
    const { id } = await l.api("POST", at, { runner: l.runner.id, job, command, shell: windows ? "powershell" : "bash", level: "trusted", hosts: [], timeoutMs: 2 * 3600_000 })
    started.push(id)
    return id
  }
  const view = (id: string) => l.api("GET", `${at}/${id}`)
  return {
    view,
    /** What the check says. If it can't finish, nothing it started stays behind. */
    async check(f: () => Promise<string>): Promise<string> {
      try { return await f() } catch (e) {
        for (const id of started) await l.api("POST", `${at}/${id}/stop`).catch(() => l.tell("One of this check's commands may still be waiting or running on that computer."))
        throw e
      }
    },
    /** Leaves one line in a file, then runs on for a while. */
    async start(seconds: number): Promise<string> {
      const id = await queue(windows ? `Add-Content tally x\n1..${seconds} | ForEach-Object { Start-Sleep 1 }\n'finished'`
        : `echo x >> tally\ni=0; while [ $i -lt ${seconds} ]; do sleep 1; i=$((i+1)); done; echo finished`)
      await until(l, 2, "the command to start", async () => (await view(id)).state === "running")
      await pause(2000) // time to leave its line
      return id
    },
    /** How often it ran, read on the computer itself. */
    async ran(): Promise<number> {
      const id = await queue(windows ? "@(Get-Content tally -ErrorAction SilentlyContinue).Count" : "cat tally 2>/dev/null | wc -l")
      const v = await until(l, 5, "the computer to count the runs", async () => { const v = await view(id); return v.state === "settled" && v })
      const n = Number.parseInt(v.output?.head, 10)
      needs(Number.isInteger(n), `The runs couldn't be counted: ${said(l, v.outcome)}`)
      return n
    },
  }
}

export const unconfirmed = "its shutdown wasn't confirmed, so "

/** What a computer that went off shows, by what was seen or by how it failed. */
export const offShows = (saw: string): string[] => ["work.recover.no-redispatch", ...(/waiting while away|While the computer was away/.test(saw) ? ["work.disconnect.waits"] : [])]

/** The computer goes off while the command runs. What the server may say meanwhile depends on whether it confirmed its shutdown. */
export const goesOff = (l: Live, how: "restart" | "power"): Promise<string> => {
  const c = commands(l)
  return c.check(() => off(l, c, how))
}
async function off(l: Live, c: ReturnType<typeof commands>, how: "restart" | "power"): Promise<string> {
  const id = await c.start(l.seconds ?? 3600)
  l.tell(`${how === "restart" ? "Restart that computer now, the normal way. When it is back, start the runner again."
    : "Pull the plug of that computer now. After 2 minutes plug it back in, start it, and start the runner again."} If the server is on it too, start the server first and the runner 2 minutes later.`)
  const away = await until(l, 15, "the computer to go away", async () => { const v = await c.view(id); return v.connection !== "connected" && v })
  const confirmed = away.connection === "shut-down"
  needs(how === "restart" || !confirmed, "The computer confirmed a shutdown, so its power wasn't cut")
  if (confirmed) {
    must(away.state === "settled" && away.outcome.kind === "unknown", `After the shutdown the command was ${away.state}`)
  } else must(away.state === "running" && /may still be running/.test(away.waiting), `While the computer was away the command was ${away.state}`)
  l.tell("It is away. Waiting for it to come back.")
  const back = await until(l, 30, "the computer to come back and settle the command", async () => { const v = await c.view(id); return v.connection === "connected" && v.state === "settled" && v })
  must(back.outcome.kind === "unknown", `The command's outcome is ${said(l, back.outcome)}`)
  const first = await c.ran()
  l.tell("It is back. Watching for a second run.")
  await pause(l.watchMs ?? 90_000)
  const second = await c.ran(), after = await c.view(id)
  must(first <= 1 && second === first, `It ran ${first} times, then ${second}`)
  must(JSON.stringify(after.outcome) === JSON.stringify(back.outcome), "The outcome changed afterwards")
  const meanwhile = confirmed ? "unknown before it was back" : "waiting while away, then unknown"
  return `${how === "restart" && !confirmed ? unconfirmed : ""}${meanwhile}, ran ${first === 1 ? "once" : "not at all"}, never again`
}

/** The computer is out of reach for a while, and the command carries on or picks up. */
export const outOfReach = (l: Live, how: "sleep" | "network"): Promise<string> => {
  const c = commands(l)
  return c.check(() => away(l, c, how))
}
async function away(l: Live, c: ReturnType<typeof commands>, how: "sleep" | "network"): Promise<string> {
  const id = await c.start(l.seconds ?? 300)
  l.tell(how === "sleep" ? "Put that computer to sleep within 4 minutes. Wake it 10 minutes later."
    : "Move that computer from Wi-Fi to your phone's connection now, and leave it there.")
  let gone = false
  const v = await until(l, 60, "the result", async () => { const v = await c.view(id); gone ||= v.connection !== "connected"; return v.state === "settled" && v })
  must(v.outcome.kind === "ended" && v.outcome.exitCode === 0, `The command's outcome is ${said(l, v.outcome)}`)
  needs(how !== "sleep" || gone, "The computer was never away, so this shows nothing. Try again with a longer sleep")
  const n = await c.ran()
  must(n === 1, `It ran ${n} times`)
  return `finished, and its result arrived${gone ? " after the computer was out of reach" : ""}`
}

async function firstModel(l: Live): Promise<string> {
  const [first] = (await l.api("GET", "/v1/chatgpt/models")).models
  must(first, "The plan offers no model that Fenir knows")
  return first.id
}

export async function chatgptAnswers(l: Live, model?: string): Promise<string> {
  model ??= await firstModel(l)
  const r = await l.api("POST", "/v1/chatgpt/check", { model })
  needs(!r.wait, `The plan can't answer now: ${r.wait}`)
  must(r.usedTool, "It answered, but without using the tool")
  return `${model} answered and called a tool`
}

/** Signs in, asks, signs out, and does it again from a phone. */
export async function chatgpt(l: Live, model?: string): Promise<string> {
  const signedIn = async (): Promise<boolean> => (await l.api("GET", "/v1/chatgpt")).signedIn
  let revoked = true, said = ""
  for (const device of ["this computer", "your phone"]) {
    if (await signedIn()) {
      const out = await l.api("DELETE", "/v1/chatgpt")
      revoked &&= out.revoked
    }
    const { url } = await l.api("POST", "/v1/chatgpt/sign-in")
    l.tell(`Open this on ${device} and agree:\n\n${url}\n\nThe page it ends on may not load. That is expected.`)
    const address = await l.ask("Copy the whole address of that last page and paste it here (or press Enter if it said you are signed in): ")
    // The page may have reached the server by itself, and then it is done already.
    if (address.trim() && !(await signedIn())) {
      try { await l.api("POST", "/v1/chatgpt/sign-in/finish", { address: address.trim() }) } catch (e) { if (!(await signedIn())) throw e }
    }
    must(await signedIn(), "The sign-in wasn't saved")
    model ??= await firstModel(l)
    l.tell(said = await chatgptAnswers(l, model))
  }
  return `signed in from a computer and from a phone, ${said} each time, ${revoked ? "and signing out ended it at ChatGPT too" : "but ChatGPT couldn't be told about the sign-out"}`
}
