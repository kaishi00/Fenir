// fenir-server: serves one household from one data folder.
//   node main.ts serve
//   node main.ts reset-password [name or id]     prints a link's end that sets a new password, once
//   node main.ts allow-http                      lets browsers in the home in without HTTPS again
//   node main.ts local-runner [household]        prints a secret for a runner on this computer that has another account: the owner's, or the one for everyone else
//   node main.ts claude-sign-in <name or id>     Claude Code's own sign-in, for this person's chats
import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import { isIPv6, type AddressInfo } from "node:net"
import { createInterface } from "node:readline/promises"
import { parseArgs } from "node:util"
import { EngineError, providerIds } from "@fenir/engine"
import { claudeNote, openClaude } from "./claude.ts"
import { openAwake } from "./awake.ts"
import { announce } from "./away/announce.ts"
import { openCommands } from "./commands.ts"
import { ask, said } from "./newer/apply.ts"
import { itRuns } from "./newer/copies.ts"
import { openJobs } from "./away/jobs.ts"
import { openKeeper } from "./newer/keeper.ts"
import { installed, keys } from "./newer/release.ts"
import { openLocal } from "./local.ts"
import { logMb, openLog } from "./log.ts"
import { openVm } from "./vm.ts"
import { openNames } from "./web/names.ts"
import { openOwn, type Found } from "./web/own.ts"
import { homeAddresses, listenAtHome } from "./at-home.ts"
import { opens, place } from "./opens.ts"
import { openPairing } from "./pairing.ts"
import { openPeople, plain, type People, type Person } from "./people.ts"
import { serve } from "./routes.ts"
import { openServer } from "./storage.ts"

const { values, positionals: [action, ...rest] } = parseArgs({
  allowPositionals: true,
  options: {
    dir: { type: "string", default: path.join(os.homedir(), ".fenir", "server") },
    // "home": this computer and the devices in its home. An address: only there, and whoever can reach that.
    host: { type: "string", default: "home" },
    port: { type: "string", default: "8420" },
    // A folder of built files, the web app.
    web: { type: "string" },
    // Seconds without a word before a computer counts as out of reach.
    "gone-after": { type: "string", default: "60" },
    // Another address for a provider, as in anthropic=http://127.0.0.1:9000. For trying Fenir without the real one.
    "provider-at": { type: "string", multiple: true, default: [] },
    // Another place that notifications may go to, as in http://127.0.0.1:9000. For trying Fenir without a browser's own service.
    "push-at": { type: "string", multiple: true, default: [] },
    // A relay for iPhones without HTTPS, as in http://127.0.0.1:9001. For trying Fenir without the real one.
    "relay-at": { type: "string", multiple: true, default: [] },
    // Seconds in which an app can say that an answer was read, before the person's devices are told of it.
    settle: { type: "string", default: "10" },
    // Where Claude Code is, if the server doesn't find it by its name.
    claude: { type: "string", default: "claude" },
    // Fetches nothing by itself, such as the small model that finds memories by meaning. The owner can still turn that on.
    "no-downloads": { type: "boolean", default: false },
    // Runs no commands on this computer. Paired ones still do.
    "no-runner": { type: "boolean", default: false },
  },
})

/** The one person that is meant. If there are several, it lists them. */
function whoIn(people: People, who: string): Person | undefined {
  const all = people.all(), byId = all.filter((p) => p.id === who)
  const found = byId.length ? byId : all.filter((p) => plain(p.name) === plain(who))
  if (!found.length) throw new Error(`Nobody here is called ${who}`)
  if (found.length === 1) return found[0]
  console.log(`Several people are called ${who}. Use the id:\n${found.map((p) => `${p.id} ${p.name}, ${p.role}`).join("\n")}`)
}

/** Nobody has to know what to write after the command: the only person there is, or it asks. */
async function whoOf(people: People): Promise<Person | undefined> {
  const all = people.all()
  if (all.length === 1) return all[0]
  if (!all.length) throw new Error("Nobody has set up Fenir yet, so there is no password.")
  console.log(`Who forgot their password?\n${all.map((p, i) => `${i + 1} ${p.name}, ${p.role}`).join("\n")}`)
  if (!process.stdin.isTTY) throw new Error("Say whose password it is: reset-password <name or id>")
  const lines = createInterface({ input: process.stdin, output: process.stdout }), left = new AbortController()
  lines.on("close", () => left.abort()) // with Ctrl and D, after which no answer comes
  try {
    while (true) {
      const said = (await lines.question("Their number: ", { signal: left.signal }).catch((e) => { if (!left.signal.aborted) throw e }))?.trim()
      if (said === undefined) return
      if (/^\d+$/.test(said) && all[Number(said) - 1]) return all[Number(said) - 1]
    }
  } finally { lines.close() }
}

if (action === "reset-password") {
  const who = rest.join(" ").trim()
  const server = openServer(values.dir), people = openPeople(server)
  try {
    const p = who ? whoIn(people, who) : await whoOf(people)
    if (p) {
      const code = people.reset(p.id), it = await place(Number(values.port)), { way, address, onlyHttps } = JSON.parse(server.setting("away", () => "{}")) as { way?: string; address?: string; onlyHttps?: boolean }
      console.log(opens({
        ready: `With this, ${p.name} can choose a new password. It works once, within an hour.`,
        to: (at) => `${at}/join#${code}`, scan: "Or scan this with a phone's camera:", after: ["If Fenir's app asks for a code, it is the part after the #."],
      }, !onlyHttps ? it : way === "address" && address?.startsWith("https:") ? { ...it, homes: [new URL(address).origin] } : { ...it, homes: [], closed: true }))
    }
  } finally { server.close() }
} else if (action === "allow-http") {
  const server = openServer(values.dir)
  try { server.changeSetting("away", JSON.stringify({ ...JSON.parse(server.setting("away", () => "{}")) as object, onlyHttps: false })) } finally { server.close() }
  console.log("Fenir opens without HTTPS in your home again.")
} else if (action === "local-runner") {
  const [kind = "local"] = rest
  if (kind !== "local" && kind !== "household") throw new Error("Usage: local-runner [household]")
  const server = openServer(values.dir)
  try { console.log(openPairing(server).handOver(kind)) } finally { server.close() }
} else if (action === "claude-sign-in") {
  const who = rest.join(" ").trim()
  if (!who) throw new Error("Usage: claude-sign-in <name or id>")
  const server = openServer(values.dir), claude = openClaude(server, [values.claude])
  try {
    const p = whoIn(openPeople(server), who)
    if (p && !claude.on()) {
      console.error("The owner hasn't turned on Claude plans.")
      process.exitCode = 1
    } else if (p) {
      console.log(`${claudeNote}\n\nThis signs ${p.name} in. ${p.name} has to do it with their own Claude plan.\n`)
      const done = await claude.signIn(server.access(p.id, server.personalSpace(p.id)))
      console.log(done ? `${p.name} is signed in. Their models show up in Fenir's settings.` : `${p.name} isn't signed in.`)
      if (!done) process.exitCode = 1
    }
  } catch (e) {
    if (!(e instanceof EngineError)) throw e
    console.error(e.message)
    process.exitCode = 1
  } finally { claude.close(); server.close() }
} else if (action === "serve") {
  const goneAfterMs = Number(values["gone-after"]) * 1000
  if (!(goneAfterMs > 0 && goneAfterMs <= 86_400_000)) throw new Error("--gone-after takes a number of seconds, up to a day")
  if (values.web !== undefined && !fs.existsSync(path.join(values.web, "index.html"))) throw new Error(`There is no index.html in ${values.web}`)
  const atHome = values.host === "home"
  const settleMs = Number(values.settle) * 1000
  if (!(settleMs >= 0 && settleMs <= 3600_000)) throw new Error("--settle takes a number of seconds, up to an hour")
  const at = values["provider-at"].map((x) => [x.slice(0, x.indexOf("=")), x.slice(x.indexOf("=") + 1)] as const)
  for (const [id, address] of at) if (!providerIds.some((p) => p === id) || !URL.canParse(address)) throw new Error(`--provider-at takes one of ${providerIds.join(", ")}, = and an address`)
  if (!values["push-at"].every((x) => URL.canParse(x))) throw new Error("--push-at takes an address")
  if (!values["relay-at"].every((x) => URL.canParse(x))) throw new Error("--relay-at takes an address")
  const server = openServer(values.dir), people = openPeople(server), log = openLog(values.dir, { mb: () => logMb(server) })
  log.follow()
  const pairing = openPairing(server), local = openLocal(server, pairing), own = openOwn({ names: () => openNames(server).doors(), saved: { get: () => JSON.parse(server.setting("own-address", () => "{}")) as Found, set: (all) => server.changeSetting("own-address", JSON.stringify(all)) } }), vm = openVm(server, pairing, { own })
  // Only a release can be replaced by a newer one, and only one that Fenir signed.
  const keeper = installed() && keys.length ? openKeeper(server, { install: (newer, now) => ask(values.dir, newer, now), said, folder: path.join(values.dir, "update"), looks: !values["no-downloads"] }) : undefined
  // One that a test starts says nothing on the network. It is often killed, and would stay in people's lists for minutes.
  const awake = installed() ? openAwake(server) : undefined
  const web = serve(server, { people, vm, own, log, ...(awake ? { awake } : {}), ...(keeper ? { newer: keeper } : {}), goneAfterMs, providers: Object.fromEntries(at), claude: [values.claude], pushAt: values["push-at"], relayAt: values["relay-at"], settleMs, away: { ...(process.env.NODE_TEST_CONTEXT ? {} : { announce }), ...(atHome ? { home: () => homeAddresses((web.address() as AddressInfo).port) } : {}) }, tailscale: { jobs: openJobs(values.dir) }, meaning: { first: !values["no-downloads"] }, hearing: { first: !values["no-downloads"] }, ...(values.web === undefined ? {} : { web: values.web }) })
  // It is asked here, on this computer, whatever other addresses the server has.
  const here = ({ "0.0.0.0": "127.0.0.1", "::": "[::1]", home: "127.0.0.1" } as Record<string, string>)[values.host] ?? (isIPv6(values.host) ? `[${values.host}]` : values.host)
  const runs = !values["no-runner"] && ["127.0.0.1", "localhost", "[::1]"].includes(here)
  const startLocal = (owner: string) => {
    if (!runs) return
    if (vm.there) vm.start(owner, here, (web.address() as AddressInfo).port)
    else if (pairing.handed("household")) { pairing.local(owner, os.hostname(), process.platform, "household"); openCommands(server).lookAgain() }
    local.start(owner, `http://${here}:${(web.address() as AddressInfo).port}`)
  }
  if (!runs && !values["no-runner"]) console.log(`Fenir runs no commands on this computer, because it only answers at ${values.host}`)
  if (!runs) pairing.localOff()
  people.onSetUp(startLocal)
  people.onSetUp(() => awake?.start())
  web.once("listening", () => {
    const code = people.setUpCode()
    if (code) console.log(`Nobody has set up Fenir yet. Set-up code: ${code}`)
    // The code stays behind the #, which a browser never sends.
    if (code && values.web !== undefined) console.log(`Set it up at http://${here}:${(web.address() as AddressInfo).port}/start#${code}`)
    console.log(`Listening on http://${atHome ? here : values.host}:${(web.address() as AddressInfo).port}`)
    const owner = people.all().find((p) => p.role === "owner")
    if (owner && !code) { startLocal(owner.id); awake?.start() }
    try { itRuns(values.dir) } catch (e) { console.error(`What an update has to know couldn't be saved: ${(e as Error).message}`) }
    void keeper?.start()
  })
  if (atHome) listenAtHome(web, Number(values.port))
  else web.listen(Number(values.port), values.host)
  // Ends what it started, such as Claude Code while it waits for someone to sign in, and tidies up after it. The process ends by itself then, or soon.
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(signal, () => { keeper?.close(); awake?.close(); local.close(); vm.close(); web.close(); web.closeAllConnections(); setTimeout(() => process.exit(0), 3000).unref() })
} else throw new Error("Usage: serve | reset-password [name or id] | allow-http | local-runner | claude-sign-in <name or id>")
