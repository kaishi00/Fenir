// A real server with the stand-in model and a tool that writes down each time it runs, so that a test can kill it.
import fs from "node:fs"
import type { AddressInfo } from "node:net"
import { setTimeout as pause } from "node:timers/promises"
import { openPeople } from "../src/people.ts"
import { serve } from "../src/routes.ts"
import { openServer } from "../src/storage.ts"
import { standin } from "./standin.ts"

const [, , dir, tally] = process.argv as [string, string, string, string], server = openServer(dir)
const web = serve(server, {
  people: openPeople(server), standin: standin({ slowMs: 20 }),
  tools: () => [{ name: "note", description: "Writes something down.", work: true, input: { type: "object", properties: { text: { type: "string" } } }, async run(_, __, { text }) { await pause(15); fs.appendFileSync(tally, `${text}\n`); await pause(15); return { text: `noted ${text}` } } }],
})
web.listen(0, "127.0.0.1", () => console.log(`Listening on ${(web.address() as AddressInfo).port}`))
