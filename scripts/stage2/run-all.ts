// Tries stage 2 with real models, real plans and a real phone, and saves what happened in contract/checks.json.
//   node scripts/stage2/run-all.ts models              the owner's ChatGPT and Grok plans, keys and addresses, one after the other
//   node scripts/stage2/run-all.ts cache               how much of a chat each of those reads again at its lower price
//   node scripts/stage2/run-all.ts together            two people at once, with models of their own, if they have any, and a shared one
//   node scripts/stage2/run-all.ts reconnect | mobile  with a phone
//   node scripts/stage2/run-all.ts notified            with a phone that Fenir may tell of answers
//   node scripts/stage2/run-all.ts claude              two people's Claude plans, on Fenir's own computer
// All need FENIR_SERVER (its address), FENIR_NAME and FENIR_PASSWORD (the owner's). `together` and `claude`
// also need FENIR_OTHER and FENIR_OTHER_PASSWORD. README.md beside this has the steps.
import path from "node:path"
import { parseArgs } from "node:util"
import readline from "node:readline/promises"
import { parseModels } from "@fenir/protocol"
import type { System } from "../../contract/behaviors.ts"
import { openClaude } from "../../packages/server/src/claude.ts"
import { openServer } from "../../packages/server/src/storage.ts"
import { keep, signIn } from "../checks.ts"
import { account, accounts, claudePlans, grok, mobile, notified, plans, reconnect, reuse, together, type Live } from "./live.ts"

const names = { openai: "OpenAI", anthropic: "Anthropic", google: "Google", openrouter: "OpenRouter" }
const { values, positionals: [check] } = parseArgs({ allowPositionals: true, options: {
  model: { type: "string" }, results: { type: "string", default: path.join(import.meta.dirname, "..", "..", "contract", "checks.json") },
  // The server's folder and what it printed, on the same computer. For `together`, to search them, and for `claude`.
  dir: { type: "string" }, log: { type: "string" }, claude: { type: "string", default: "claude" },
} })
const two = check === "together" || check === "claude"
if (!["models", "grok", "cache", "together", "reconnect", "mobile", "notified", "claude"].includes(check ?? "")) throw new Error("Usage: models | grok | cache | together | reconnect | mobile | notified | claude")
if (check === "claude" && !values.dir) throw new Error("claude runs on Fenir's own computer and needs --dir, the server's folder")

const { FENIR_SERVER: address, FENIR_NAME: name, FENIR_PASSWORD: password, FENIR_OTHER: other = "", FENIR_OTHER_PASSWORD: others = "" } = process.env
if (!address || !name || !password || (two && !(other && others))) throw new Error(`Set FENIR_SERVER, FENIR_NAME and FENIR_PASSWORD${two ? ", and FENIR_OTHER and FENIR_OTHER_PASSWORD" : ""} first`)
const input = readline.createInterface({ input: process.stdin, output: process.stdout })
const closed = new AbortController() // a question that nobody can answer any more ends the check, which then signs out
input.once("close", () => closed.abort(new Error("Nobody is there to answer")))
const device = "Stage 2 checks", mine = await signIn(address, name, password, device), theirs = two ? await signIn(address, other, others, device).catch(async (e) => { await mine.end(); throw e }) : undefined
const owner = { name, api: mine.api }, l: Live = { owner, other: theirs ? { name: other, api: theirs.api } : owner, model: values.model, tell: (line) => console.log(`\n${line}`), ask: (q) => input.question(`\n${q}`, { signal: closed.signal }) }
try {
  if (check === "models" || check === "cache") {
    const cache = check === "cache", titled = (what: string) => (cache ? `What is read again: ${what}` : what)
    const all = await accounts(owner)
    const { models } = parseModels(await owner.api("GET", "/v1/models")), theirs = plans.filter((p) => models.some((m) => m.ref.account === p.id))
    for (const plan of theirs) await keep(values.results, "Server", titled(`A ${plan.name} plan`), () => (cache ? reuse : account)(l, plan), () => (cache ? ["tokens.reuse"] : ["chat.reply", "tokens.every-request"]))
    if (!all.length && !theirs.length) {
      console.log("There is no key or address yet. Add one in Fenir under Settings, Models.")
      process.exitCode = 1
    }
    const seen = new Map<string, number>()
    for (const a of all) {
      const what = `${a.kind === "key" ? "A key" : "An address"} for ${names[a.provider]}${a.kind === "key" ? "" : "'s format"}`, nr = (seen.get(what) ?? 0) + 1
      seen.set(what, nr)
      await keep(values.results, "Server", titled(nr > 1 ? `${what} (${nr})` : what), () => (cache ? reuse : account)(l, a), () => (cache ? ["tokens.reuse"] : ["chat.reply", a.kind === "key" ? "models.keys" : "models.custom", "tokens.every-request"]))
    }
  } else if (check === "grok") await keep(values.results, "Server", "Grok plan sign-in", () => grok(l), () => ["grok.sign-in"])
  else if (check === "together") await keep(values.results, "Server", "Two people at once", () => together(l, values), () => ["household.isolation", "models.shared", "settings.live"])
  else if (check === "reconnect") await keep(values.results, "Phone", "Locked, and from Wi-Fi to mobile data, during an answer", () => reconnect(l), () => ["chat.reconnect"])
  else if (check === "mobile") await keep(values.results, "Phone", "Opened and written on over mobile data", () => mobile(l), () => ["app.saved-copy", "app.slow-connection"])
  else if (check === "notified") await keep(values.results, "Phone", "Told of answers while locked", () => notified(l), () => ["notify.answer"])
  else {
    const server = openServer(values.dir!), claude = openClaude(server, [values.claude]), system: System = process.platform === "darwin" ? "Mac" : "Server"
    try { await keep(values.results, system, "Two people's Claude plans", () => claudePlans(l, (person) => claude.whose(server.access(person, server.personalSpace(person)))), () => ["claude.sign-in"]) } finally { claude.close(); server.close() }
  }
} finally {
  input.close()
  await Promise.all([mine.end(), theirs?.end()])
}
