// A server in a process of its own, to be killed. Its model writes down each time it is asked.
//   node holding.ts <folder> <file to write in> [hold]
// With `hold`, "before", "after" and "halfway" at the start of a message say where it waits forever.
import fs from "node:fs"
import type { AddressInfo } from "node:net"
import { serve } from "../../src/routes.ts"
import { openServer } from "../../src/storage.ts"
import { standin } from "../standin.ts"

const [dir, asked, hold] = process.argv.slice(2) as [string, string, string?]
const ai = standin(), forever = () => new Promise<never>(() => {})
const web = serve(openServer(dir), { standin: { ...ai, async ask(r) {
  const text = r.messages.findLast((m) => m.from === "person")!.text, at = hold && text.split(" ")[0]
  if (at === "before") return forever() // as if it was killed just before it sent anything
  fs.appendFileSync(asked, `${text}\n`)
  if (at === "after") return forever()
  if (at !== "halfway") return ai.ask(r)
  r.write("As far as ")
  setTimeout(() => r.write("this"), 100)
  return forever()
} } })
web.listen(0, "127.0.0.1", () => console.log(`Listening on http://127.0.0.1:${(web.address() as AddressInfo).port}`))
