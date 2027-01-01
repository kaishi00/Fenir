import assert from "node:assert/strict"
import { once } from "node:events"
import fs from "node:fs"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { test } from "node:test"
import { saying } from "@fenir/protocol"
import { folder } from "../../runner/test/helpers.ts"
import { openPeople } from "../src/people.ts"
import { serve } from "../src/routes.ts"
import { openServer } from "../src/storage.ts"
import { openWords } from "../src/words.ts"

test("the server says what went wrong in the language of the app that asked, each in their own", { tags: ["app.language"] }, async (t) => {
  const words = folder(t)
  fs.writeFileSync(path.join(words, "pl.json"), JSON.stringify({
    "Someone here is already called {name}.": "Ktoś tutaj nazywa się już {name}.",
    "Too many wrong passwords. Try again in {seconds, plural, one {# second} other {# seconds}}.": "Za dużo złych haseł. Spróbuj za {seconds, plural, one {# sekundę} few {# sekundy} other {# sekund}}.",
  }))
  const server = openServer(folder(t)), people = openPeople(server), web = serve(server, { people, words }).listen(0, "127.0.0.1")
  await once(web, "listening")
  t.after(() => { web.closeAllConnections(); web.close(); server.close() })
  const ana = await people.setUp(people.setUpCode()!, "Ana", "Ana's own password", "Ana's PC")
  const said = async (language: string, name = "Ana") => {
    const res = await fetch(`http://127.0.0.1:${(web.address() as AddressInfo).port}/v1/invites`, { method: "POST", headers: { connection: "close", authorization: `Bearer ${ana.secret}`, "accept-language": language }, body: JSON.stringify({ name, role: "member" }) })
    return (await res.json() as { error: string }).error
  }
  assert.equal(await said("pl"), "Ktoś tutaj nazywa się już Ana.")
  assert.equal(await said("en"), "Someone here is already called Ana.")
  assert.equal(await said("pl-PL,pl;q=0.9,en;q=0.8"), "Ktoś tutaj nazywa się już Ana.")
  assert.equal(await said("de"), "Someone here is already called Ana.", "a language that isn't there is English")
  assert.equal(await said("pl", ""), "The name needs 1 to 100 characters on one line.", "a text that isn't translated is English")
})

test("a text of the server has its values and plurals in the language, and is English to everyone else", { tags: ["app.language"] }, (t) => {
  const there = folder(t), text = "Try again in {n, plural, one {# second} other {# seconds}}."
  fs.writeFileSync(path.join(there, "pl.json"), JSON.stringify({ [text]: "Spróbuj za {n, plural, one {# sekundę} few {# sekundy} other {# sekund}}." }))
  const words = openWords(there), told = (n: number, language?: string) => words.inTheirs(language, saying(text, { n }))
  assert.deepEqual([1, 3, 5].map((n) => told(n, "pl")), ["Spróbuj za 1 sekundę.", "Spróbuj za 3 sekundy.", "Spróbuj za 5 sekund."])
  assert.deepEqual([told(1), told(5, "en")], ["Try again in 1 second.", "Try again in 5 seconds."])
  // The best first, and never one that isn't wanted.
  assert.deepEqual(["pl;q=0, en", "pl;q=0.3, en;q=0.9", "en;q=0.2, pl;q=0.7"].map((l) => told(1, l)), ["Try again in 1 second.", "Try again in 1 second.", "Spróbuj za 1 sekundę."])
  // With what someone typed in it, which is no text of ours.
  assert.equal(words.inTheirs("pl", "{oops is no network."), "{oops is no network.")
  // What a model gets of it, and a log.
  assert.equal(String(saying(text, { n: 2 })), "Try again in 2 seconds.")
})
