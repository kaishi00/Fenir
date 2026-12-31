// The server with a small web of the test's own behind it: Parallel is there, and a bot may open its pages although they
// are at home. fenir-server itself has no option for that, on purpose, so this starts it from code. It takes what
// house.ts gives fenir-server, and `--internet` with that web's address.
import type { AddressInfo } from "node:net"
import { parseArgs } from "node:util"
import { openPeople } from "../packages/server/src/people.ts"
import { serve } from "../packages/server/src/routes.ts"
import { openServer } from "../packages/server/src/storage.ts"

const { values } = parseArgs({ strict: false, options: { dir: { type: "string" }, port: { type: "string" }, web: { type: "string" }, internet: { type: "string" } } })
const { dir, port, web, internet } = values as Record<"dir" | "port" | "web" | "internet", string>
const server = openServer(dir), people = openPeople(server), at = new URL(internet)
const app = serve(server, { people, web, meaning: { first: false }, parallelAt: `${at.origin}/mcp?tools=web_search`, openAt: { address: at.hostname, port: Number(at.port) } })
app.listen(Number(port), "127.0.0.1", () => {
  console.log(`Nobody has set up Fenir yet. Set-up code: ${people.setUpCode()}`)
  console.log(`Listening on http://127.0.0.1:${(app.address() as AddressInfo).port}`)
})
