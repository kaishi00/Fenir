// fenir-server: serves one household from one data folder.
//   node main.ts serve
//   node main.ts add-person <name> <owner|member|guest>     prints the person's key, once
import path from "node:path"
import os from "node:os"
import type { AddressInfo } from "node:net"
import { parseArgs } from "node:util"
import { openPairing } from "./pairing.ts"
import { serve } from "./routes.ts"
import { openServer, type Role } from "./storage.ts"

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
  },
})

if (action === "add-person") {
  const [name, role] = rest
  if (!name || !["owner", "member", "guest"].includes(role ?? "")) throw new Error("Usage: add-person <name> <owner|member|guest>")
  const server = openServer(values.dir)
  console.log(openPairing(server).newKey(server.addPerson(name, role as Role)))
  server.close()
} else if (action === "serve") {
  const goneAfterMs = Number(values["gone-after"]) * 1000
  if (!(goneAfterMs > 0 && goneAfterMs <= 86_400_000)) throw new Error("--gone-after takes a number of seconds, up to a day")
  const web = serve(openServer(values.dir), { goneAfterMs, ...(values.web === undefined ? {} : { web: values.web }) })
  web.listen(Number(values.port), values.host, () => console.log(`Listening on http://${values.host}:${(web.address() as AddressInfo).port}`))
} else throw new Error("Usage: serve | add-person <name> <role>")
