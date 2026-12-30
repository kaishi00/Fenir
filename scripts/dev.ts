// A server to try an app on, with canned answers and two people, each with two bots. It starts in a
// new folder each time, forgets everything when it stops, and only this computer reaches it.
//   pnpm dev [--port 8421] [--web <folder of built files>]
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import fs from "node:fs"
import type { AddressInfo } from "node:net"
import os from "node:os"
import path from "node:path"
import { parseArgs } from "node:util"
import { openChats } from "../packages/server/src/chats.ts"
import { openPeople } from "../packages/server/src/people.ts"
import { serve } from "../packages/server/src/routes.ts"
import { openServer } from "../packages/server/src/storage.ts"
import { standin } from "../packages/server/test/standin.ts"

const { values } = parseArgs({ options: { port: { type: "string", default: "8421" }, web: { type: "string" } } })
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-dev-")), password = "fenir on trial"
const server = openServer(dir), people = openPeople(server)
process.once("exit", () => { server.close(); fs.rmSync(dir, { recursive: true, force: true }) }) // also when it couldn't start
const { session } = await people.setUp(people.setUpCode()!, "Ana", password, "The start")
people.end(session.person, session.id)
const ben = await people.join(people.invite(session.person, "Ben", "member").code, password, "The start")
people.end(ben.session.person, ben.session.id)
// Fenir has no model yet, as for anyone new. Kiko answers at once.
const chats = openChats(server)
for (const { person } of [session, ben.session]) {
  const a = server.access(person, server.personalSpace(person))
  chats.makeBot(a, randomUUID(), { name: "Kiko", face: { shape: "fox", color: "amber" }, instructions: "Help with the garden.", model: { account: "stand-in", model: "stand-in" } })
}

const web = serve(server, { people, standin: standin(), ...(values.web === undefined ? {} : { web: values.web }) })
web.listen(Number(values.port), "127.0.0.1")
await once(web, "listening")
console.log(`Listening on http://127.0.0.1:${(web.address() as AddressInfo).port}
Sign in as Ana, the owner, or Ben, a member. The password of both is: ${password}
Each has two bots: Fenir, who has no model yet, and Kiko.
The model does what a message says: "say Hello", "slow Hello", "hang", "fail", "end early Hello", "limit" or "no count Hello".`)

for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => {
  web.close(() => process.exit())
  web.closeAllConnections()
})
