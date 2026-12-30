// fenir-server: serves one household from one data folder.
//   node main.ts serve
//   node main.ts reset-password <name or id>     prints a link's end that sets a new password, once
import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import type { AddressInfo } from "node:net"
import { parseArgs } from "node:util"
import { providerIds } from "@fenir/engine"
import { openPeople, plain } from "./people.ts"
import { serve } from "./routes.ts"
import { openServer } from "./storage.ts"

const { values, positionals: [action, ...rest] } = parseArgs({
  allowPositionals: true,
  options: {
    dir: { type: "string", default: path.join(os.homedir(), ".fenir", "server") },
    // Other computers reach it through something that adds HTTPS, such as Tailscale Serve.
    host: { type: "string", default: "127.0.0.1" },
    port: { type: "string", default: "8420" },
    // A folder of built files, the web app.
    web: { type: "string" },
    // Seconds without a word before a computer counts as out of reach.
    "gone-after": { type: "string", default: "60" },
    // Another address for a provider, as in anthropic=http://127.0.0.1:9000. For trying Fenir without the real one.
    "provider-at": { type: "string", multiple: true, default: [] },
  },
})

if (action === "reset-password") {
  const who = rest.join(" ").trim()
  if (!who) throw new Error("Usage: reset-password <name or id>")
  const server = openServer(values.dir), people = openPeople(server)
  try {
    const all = people.all(), byId = all.filter((p) => p.id === who)
    const found = byId.length ? byId : all.filter((p) => plain(p.name) === plain(who))
    if (!found.length) throw new Error(`Nobody here is called ${who}`)
    if (found.length > 1) console.log(`Several people are called ${who}. Use the id:\n${found.map((p) => `${p.id} ${p.name}, ${p.role}`).join("\n")}`)
    else console.log(`Open this at Fenir's address within an hour to set a new password for ${found[0]!.name}. It works once:\n/join#${people.reset(found[0]!.id)}`)
  } finally { server.close() }
} else if (action === "serve") {
  const goneAfterMs = Number(values["gone-after"]) * 1000
  if (!(goneAfterMs > 0 && goneAfterMs <= 86_400_000)) throw new Error("--gone-after takes a number of seconds, up to a day")
  if (values.web !== undefined && !fs.existsSync(path.join(values.web, "index.html"))) throw new Error(`There is no index.html in ${values.web}`)
  const at = values["provider-at"].map((x) => [x.slice(0, x.indexOf("=")), x.slice(x.indexOf("=") + 1)] as const)
  for (const [id, address] of at) if (!providerIds.some((p) => p === id) || !URL.canParse(address)) throw new Error(`--provider-at takes one of ${providerIds.join(", ")}, = and an address`)
  const server = openServer(values.dir), people = openPeople(server)
  const web = serve(server, { people, goneAfterMs, providers: Object.fromEntries(at), ...(values.web === undefined ? {} : { web: values.web }) })
  web.listen(Number(values.port), values.host, () => {
    const code = people.setUpCode()
    if (code) console.log(`Nobody has set up Fenir yet. Set-up code: ${code}`)
    console.log(`Listening on http://${values.host}:${(web.address() as AddressInfo).port}`)
  })
} else throw new Error("Usage: serve | reset-password <name or id>")
