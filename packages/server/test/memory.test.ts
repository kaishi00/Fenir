import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { test, type TestContext } from "node:test"
import { folder, until } from "../../runner/test/helpers.ts"
import { alsoTold, cases } from "../../../scripts/stage3/cases.ts"
import { openChats } from "../src/chats.ts"
import { Refused } from "../src/commands.ts"
import { indexSome } from "../src/memory/queue.ts"
import { openSearch } from "../src/memory/search.ts"
import { openMemory, type NewMemory } from "../src/memory/store.ts"
import { openServer, openToRead, NotFound, transaction, type Access } from "../src/storage.ts"
import { spaceSteps } from "../src/tables.ts"

function home(t: TestContext) {
  const dir = folder(t), server = openServer(dir), chats = openChats(server), memory = openMemory(server, chats)
  t.after(async () => { await memory.close(); server.close() })
  let time = Date.now()
  const person = (name: string) => {
    const id = server.addPerson(name, "member"), a = server.access(id, server.personalSpace(id))
    chats.open(a).exec("PRAGMA synchronous = OFF") // no test cuts the power
    return { a, first: chats.bots(a)[0]!, second: chats.makeBot(a, randomUUID(), { name: "Second" }) }
  }
  /** A message as it is once it was sent or has ended. */
  const say = (a: Access, chat: string, text: string, from: "person" | "model" = "person", state = "done") => {
    const id = randomUUID(), db = chats.open(a)
    db.prepare("INSERT INTO messages (id, chat, n, created, text, sender, state) VALUES (?, ?, 0, ?, ?, ?, ?)").run(id, chat, ++time, text, from, from === "model" ? state : null)
    return id
  }
  const file = (a: Access) => path.join(dir, "spaces", a.space, "space.db")
  return { dir, server, chats, memory, person, say, file }
}
const said = (text: string, o: Partial<NewMemory> = {}): NewMemory => ({ text, basis: "said", ...o })
const texts = (found: { text: string }[]) => found.map((m) => m.text)

test("no function reaches what another bot or another person has", async (t) => {
  const h = home(t), ana = h.person("Ana"), ben = h.person("Ben")
  const all = [ana, ben].flatMap((p) => [p.first, p.second].map((bot) => ({ a: p.a, bot, mark: `marigold ${randomUUID().slice(0, 8)}` })))
  const saved = all.map(({ a, bot, mark }) => {
    const message = h.say(a, bot.chat, `The code word is ${mark}`)
    return h.memory.add(a, bot.id, said(`Code word: ${mark}`, { chat: bot.chat, message })).memory
  })
  for (const [i, { a, bot, mark }] of all.entries()) {
    const found = JSON.stringify([h.memory.find(a, bot.id, "What is the code word marigold?", 1000), await h.memory.search(a, bot.id, all.map((x) => x.mark).join(" ")), h.memory.add(a, bot.id, said("The marigold code word changes daily")).similar])
    for (const other of all) assert.equal(found.includes(other.mark.slice(9)), other.mark === mark)
    for (const [j, m] of saved.entries()) if (j !== i) {
      assert.throws(() => h.memory.replace(a, bot.id, [m.id], said("Code word: none"), "none"), NotFound)
      assert.throws(() => h.memory.history(a, bot.id, m.id), NotFound)
      assert.throws(() => h.memory.forget(a, bot.id, [m.id]), NotFound)
      assert.throws(() => h.memory.add(a, bot.id, said("Taken", { id: m.id, ...(all[j]!.a === a ? {} : { chat: all[j]!.bot.chat }) })), all[j]!.a === a ? Refused : NotFound)
      assert.throws(() => h.memory.add(a, bot.id, said("From elsewhere", { chat: m.chat! })), NotFound)
      assert.throws(() => h.memory.add(a, bot.id, said("From elsewhere", { chat: bot.chat, message: m.message! })), NotFound)
    }
  }
  // Someone else's bot isn't there at all.
  for (const f of [() => h.memory.find(ana.a, ben.first.id, "marigold", 300), () => h.memory.add(ana.a, ben.first.id, said("x"))]) assert.throws(f, NotFound)
  await assert.rejects(h.memory.search(ana.a, ben.first.id, "marigold"), NotFound)
  for (const [i, { a, bot }] of all.entries()) assert.equal(h.memory.history(a, bot.id, saved[i]!.id).length, 0) // nothing was changed by any of it
})

test("a memory that is forgotten while a search is on its way isn't in what it gives", async (t) => {
  const h = home(t), { a, first } = h.person("Ana"), m = h.memory.add(a, first.id, said("Allergic to walnuts")).memory
  const search = h.memory.search(a, first.id, "walnuts")
  h.memory.forget(a, first.id, [m.id])
  assert.deepEqual((await search).memories, [])
})

test("access that ends while a search is on its way gives nothing", async (t) => {
  const h = home(t), { a, first } = h.person("Ana")
  h.memory.add(a, first.id, said("Allergic to walnuts"))
  const search = h.memory.search(a, first.id, "walnuts")
  h.server.db.prepare("DELETE FROM members WHERE person = ?").run(a.person)
  await assert.rejects(search, NotFound)
})

test("a correction takes the place of what it names, and of nothing else", (t) => {
  const h = home(t), { a, first: { id: bot } } = h.person("Ana")
  const coding = h.memory.add(a, bot, said("Prefers Astra for coding", { applies: "coding" })).memory
  const second = h.memory.add(a, bot, said("Prefers Muse for casual chat", { applies: "casual chat" }))
  assert.deepEqual(texts(second.similar), ["Prefers Astra for coding"]) // it is named, and stays
  assert.equal(h.memory.find(a, bot, "Which model do I prefer for coding?", 300).length, 2)

  const now = h.memory.replace(a, bot, [coding.id], said("Uses Muse for coding"), "Actually, I use Muse for coding now")
  assert.deepEqual(texts(h.memory.find(a, bot, "Which model for coding, Astra or Muse?", 300)).sort(), ["Prefers Muse for casual chat", "Uses Muse for coding"])
  assert.deepEqual(h.memory.history(a, bot, now.id).map((m) => [m.text, m.change]), [["Prefers Astra for coding", "Actually, I use Muse for coding now"]])

  const all = h.memory.replace(a, bot, [now.id, second.memory.id], said("Uses Astra for everything"), "I use Astra for everything now")
  assert.deepEqual(texts(h.memory.find(a, bot, "Which model for coding or casual chat: Astra or Muse?", 300)), ["Uses Astra for everything"])
  assert.equal(h.memory.history(a, bot, all.id).length, 3)

  // One that can't be done changes nothing.
  assert.throws(() => h.memory.replace(a, bot, [all.id, coding.id], said("Uses nothing"), "never mind"), Refused) // that one was replaced already
  assert.throws(() => h.memory.replace(a, bot, [], said("Uses nothing"), "never mind"), Refused)
  assert.throws(() => h.memory.replace(a, bot, [all.id], said("Uses nothing"), " "), Refused)
  assert.throws(() => h.memory.replace(a, bot, [all.id], { text: "Uses nothing", basis: "noticed" }, "never mind"), Refused)
  assert.deepEqual(texts(h.memory.find(a, bot, "Astra", 300)), ["Uses Astra for everything"])
  assert.equal(h.memory.history(a, bot, all.id).length, 3)
})

test("the same words about another time or situation are a memory of their own", (t) => {
  const h = home(t), { a, first: { id: bot } } = h.person("Ana")
  const ids = [{}, { applies: "at work" }, { applies: "at home" }, { about: 5 }, { applies: "at work" }].map((o) => h.memory.add(a, bot, said("Drinks tea", o)).memory.id)
  assert.equal(new Set(ids).size, 4)
  assert.equal(ids[4], ids[1])
})

test("a correction that is asked for again is done once, and takes no ID that is in use", (t) => {
  const h = home(t), { a, first: { id: bot } } = h.person("Ana"), id = randomUUID()
  const boston = h.memory.add(a, bot, said("Lives in Boston")).memory
  for (let i = 0; i < 2; i++) assert.equal(h.memory.replace(a, bot, [boston.id], said("Lives in Lyon", { id }), "We moved to Lyon").id, id)
  assert.throws(() => h.memory.replace(a, bot, [id], said("Lives in Boston", { id: boston.id }), "We moved back"), Refused)
  const noticed = h.memory.add(a, bot, { text: "Lives in Nice", basis: "noticed" }).memory
  assert.throws(() => h.memory.replace(a, bot, [id], said("Lives in Nice", { id: noticed.id }), "Nice now"), Refused)
  assert.throws(() => h.memory.add(a, bot, said("Has a cat", { id: "my password: letmein" })), Refused)
  const back = h.memory.replace(a, bot, [id], said("Lives in Boston"), "We moved back")
  assert.deepEqual(h.memory.history(a, bot, back.id).map((m) => m.text), ["Lives in Lyon", "Lives in Boston"])
  assert.deepEqual(texts(h.memory.find(a, bot, "Boston or Lyon?", 300)), ["Lives in Boston"])
})

test("the same thing twice is one memory, and what was said counts for more than what was noticed", (t) => {
  const h = home(t), { a, first: { id: bot } } = h.person("Ana")
  const noticed = h.memory.add(a, bot, { id: randomUUID(), text: "Drinks tea", basis: "noticed" }).memory
  const again = h.memory.add(a, bot, said("Drinks tea", { quote: "I drink tea" })).memory
  assert.deepEqual([again.id, again.basis, again.quote], [noticed.id, "said", "I drink tea"])
  assert.equal(h.memory.add(a, bot, { text: "Drinks tea", basis: "noticed" }).memory.basis, "said")
  // An app that got no answer asks again with the same ID.
  const id = randomUUID()
  for (let i = 0; i < 2; i++) assert.equal(h.memory.add(a, bot, said("Has a cat", { id })).memory.id, id)
  assert.equal(h.memory.find(a, bot, "tea cat", 300).length, 2)
})

test("asking again gives the same memory, whatever happened to its chat or to the one it was joined with", (t) => {
  const h = home(t), { a, first: { id: bot, chat }, second } = h.person("Ana"), [id, other, moved] = [randomUUID(), randomUUID(), randomUUID()]
  const session = h.chats.make(a, randomUUID(), bot)
  const fromChat = said("Has a cat", { id, chat: session.id, message: h.say(a, session.id, "I have a cat") })
  h.memory.add(a, bot, fromChat)
  h.chats.remove(a, session.id)
  assert.equal(h.memory.add(a, bot, fromChat).memory.id, id)
  // The same words for something else are something else.
  for (const o of [{ applies: "at work" }, { about: 5 }]) assert.throws(() => h.memory.add(a, bot, said("Has a cat", { id, ...o })), Refused)
  // This one is there already, and the app's own ID stands for it from now on.
  for (let i = 0; i < 2; i++) assert.equal(h.memory.add(a, bot, said("Has a cat", { id: other })).memory.id, id)
  assert.throws(() => h.memory.add(a, bot, said("Has a dog", { id: other })), Refused)
  assert.throws(() => h.memory.add(a, second.id, said("Has a cat", { id: other })), Refused)
  const [boston, lyon] = ["Lives in Boston", "Lives in Lyon"].map((text) => h.memory.add(a, bot, said(text, { chat })).memory)
  for (let i = 0; i < 2; i++) assert.equal(h.memory.replace(a, bot, [boston!.id], said("Lives in Lyon", { id: moved }), "We moved to Lyon").id, lyon!.id)
  // Any of its IDs will do, wherever one is asked for.
  assert.deepEqual(texts(h.memory.history(a, bot, moved)), ["Lives in Boston"])
  const nice = h.memory.replace(a, bot, [moved], said("Lives in Nice"), "Nice now")
  assert.deepEqual(texts(h.memory.history(a, bot, nice.id)), ["Lives in Lyon", "Lives in Boston"])
  h.memory.forget(a, bot, [other, id, nice.id])
  assert.throws(() => h.memory.add(a, bot, said("Has a cat", { id: other })), Refused)
  assert.throws(() => h.memory.add(a, bot, said("Lives in Lyon", { id: moved })), Refused)
  assert.deepEqual(h.memory.find(a, bot, "cat Lyon Boston", 300), [])
})

test("what was forgotten is nowhere on disk, with all that it replaced", async (t) => {
  const h = home(t), { a, first: { id: bot, chat } } = h.person("Ana")
  const old = h.memory.add(a, bot, said("Weighs zweiundneunzig kilos", { quote: "zweiundneunzig" })).memory
  const now = h.memory.replace(a, bot, [old.id], said("Weighs achtundachtzig kilos", { chat }), "achtundachtzig, finally")
  const stays = h.memory.add(a, bot, said("Swims on Mondays")).memory
  const onDisk = () => ["", "-wal"].map((end) => fs.readFileSync(h.file(a) + end, "latin1")).join("")
  for (const word of ["zweiundneunzig", "achtundachtzig"]) assert.ok(onDisk().includes(word))
  h.memory.forget(a, bot, [now.id, "nothing"])
  for (const word of ["zweiundneunzig", "achtundachtzig", "zweiund", "achtund"]) assert.ok(!onDisk().includes(word), word)
  // An app that never heard that it was saved asks again. That doesn't bring it back.
  assert.throws(() => h.memory.add(a, bot, said("Weighs zweiundneunzig kilos", { id: old.id })), Refused)
  assert.deepEqual(texts(h.memory.find(a, bot, "Mondays zweiundneunzig achtundachtzig", 300)), [stays.text])
  const db = h.chats.open(a)
  for (const word of ["zweiundneunzig", "achtundachtzig"]) assert.equal(db.prepare("SELECT count(*) AS n FROM memory_words WHERE memory_words MATCH ?").get(word)!.n, 0)
  for (const index of ["memory_words", "message_words"]) db.exec(`INSERT INTO ${index} (${index}, rank) VALUES ('integrity-check', 1)`)
})

test("a deleted chat leaves the memory and none of its own words", async (t) => {
  const h = home(t), { a, first: { id: bot } } = h.person("Ana"), chat = randomUUID()
  h.chats.make(a, chat, bot)
  const message = h.say(a, chat, "I moved to Lyon, near the brocanteurs")
  const old = h.memory.add(a, bot, said("Lives in Boston")).memory
  const m = h.memory.replace(a, bot, [old.id], said("Lives in Lyon", { chat, message, quote: "near the brocanteurs" }), "I moved to Lyon, near the brocanteurs")
  assert.equal((await h.memory.search(a, bot, "brocanteurs")).passages.length, 1)
  h.chats.remove(a, chat)
  const [found] = h.memory.find(a, bot, "Lyon", 300)
  assert.deepEqual([found!.id, found!.chat, found!.message, found!.quote], [m.id, null, null, null])
  assert.equal(h.memory.history(a, bot, m.id)[0]!.change, null)
  assert.equal((await h.memory.search(a, bot, "brocanteurs")).passages.length, 0)
  // The words of a correction go with the chat they were said in, wherever else the new fact came from.
  const [here, there] = [randomUUID(), randomUUID()]
  for (const c of [here, there]) h.chats.make(a, c, bot)
  const tea = h.memory.add(a, bot, said("Drinks tea")).memory
  h.memory.add(a, bot, said("Drinks coffee", { chat: here }))
  const coffee = h.memory.replace(a, bot, [tea.id], said("Drinks coffee", { chat: there }), "coffee it is")
  h.chats.remove(a, here)
  assert.equal(h.memory.history(a, bot, coffee.id)[0]!.change, "coffee it is")
  h.chats.remove(a, there)
  assert.equal(h.memory.history(a, bot, coffee.id)[0]!.change, null)
  await until("its words to leave the disk", () => ["", "-wal"].every((end) => !fs.readFileSync(h.file(a) + end, "latin1").includes("brocanteurs")))
})

test("nothing that is typed is read as a search command, and none of it fails", async (t) => {
  const h = home(t), { a, first: { id: bot, chat } } = h.person("Ana")
  h.memory.add(a, bot, said("Allergic to walnuts"))
  h.say(a, chat, "Walnuts make my throat swell")
  const odd = ["", " ", "\"", "'", "*", "wal*", "\"walnuts", "walnuts\"", "NEAR(walnuts throat)", "walnuts AND", "NOT", "OR OR", "text:walnuts", "{text}:walnuts", "^walnuts", "-walnuts", "(", ")))", "walnuts; DROP TABLE memories", "%", "_", "\\", "\0", "\ud800", "🌰", "walnuts\0throat", "?1", "a".repeat(100_000), "walnuts ".repeat(12_500), Array.from({ length: 20_000 }, (_, i) => `w${i}`).join(" "), "核".repeat(100_000)]
  for (const text of odd) {
    const what = JSON.stringify(text.slice(0, 40)), before = process.threadCpuUsage(), found = h.memory.find(a, bot, text, 300), { user, system } = process.threadCpuUsage(before)
    assert.ok(user + system < 5_000_000, what) // a thousand times what it takes, whatever else the computer does
    assert.ok(found.length <= 1, what)
    await h.memory.search(a, bot, text)
  }
  assert.equal(h.memory.find(a, bot, "NEAR(walnuts throat)", 300).length, 1)
  assert.equal(h.memory.find(a, bot, "text:walnuts", 300).length, 1)
})

test("other languages and forms of a word", async (t) => {
  const h = home(t), { a, first: { id: bot, chat } } = h.person("Ana")
  const finds: [string, string][] = [
    ["Verträgt keine Walnüsse", "walnusse"], ["Leo geht in die école Prévert", "ecole"], ["Cevize alerjisi var", "ceviz"],
    ["Allergic to penicillin", "Do I have an allergy?"],
    ["Backt zum Geburtstag Schokoladenkuchen", "Welchen Kuchen gab es?"], ["生魚が食べられない", "魚は食べられる？"], ["うちのねこは黒い", "ねこ"], ["ガラスが苦手".normalize("NFD"), "ガラス"], ["妹の名前は美奈", "私の妹は誰？"],
    ["对核桃过敏", "我能吃核桃吗？"], ["แพ้ถั่วลิสง", "ถั่ว"], ["여동생 이름은 미나", "여동생"], ["Живёт в Казани", "Казань"], ["Любит гречку", "ГРЕЧКУ"],
    ["DAS EICHENBÜCHERREGAL IST NEU", "Bücher"], ["Наш АВТОМОБИЛЬСЕРВИС закрыт", "мобиль"], ["Her son plays the oboe", "my son"],
  ]
  for (const [text] of finds) { h.memory.add(a, bot, said(text)); h.say(a, chat, text) }
  for (const [text, asked] of finds) {
    assert.ok(texts(h.memory.find(a, bot, asked, 300)).includes(text.normalize("NFC")), `${asked} finds ${text}`)
    assert.ok(texts((await h.memory.search(a, bot, asked)).passages).includes(text.normalize("NFC")), `${asked} finds the message ${text}`)
  }
})

test("of a long message comes the part that was looked for", async (t) => {
  const h = home(t), { a, first: { id: bot, chat } } = h.person("Ana")
  h.say(a, chat, `${"Something about the weather 🌧. ".repeat(100)}The plumber's name is Vukovic and he comes on Friday. ${"More about the weather 🌧. ".repeat(100)}`)
  const [found] = (await h.memory.search(a, bot, "What was the name of the plumber?")).passages
  assert.match(found!.text, /^….*plumber's name is Vukovic and he comes on Friday.*…$/)
  assert.ok(found!.text.length <= 602 && found!.text.isWellFormed())
  h.say(a, chat, `${"İstanbul is far. ".repeat(100)}Leo goes to the École Prévert. ${"İstanbul is far. ".repeat(100)}`)
  assert.match((await h.memory.search(a, bot, "ecole prevert")).passages[0]!.text, /École Prévert/)
  // By another form of the word, as the index knows it.
  h.say(a, chat, `${"Nothing to see here at all. ".repeat(60)}Mira runs every morning. ${"Nothing to see here at all. ".repeat(60)}`)
  assert.match((await h.memory.search(a, bot, "running")).passages[0]!.text, /Mira runs every morning/)
})

test("small talk finds nothing", (t) => {
  const h = home(t), { a, first: { id: bot } } = h.person("Ana")
  for (const text of alsoTold) h.memory.add(a, bot, said(text))
  for (const text of ["Hi!", "Thanks, that's great", "How are you today?", "ok", "Good morning", "Can you help me with something?", "Danke, das hilft mir", "Merci beaucoup !", "Yes please", "What do you think?"]) assert.deepEqual(texts(h.memory.find(a, bot, text, 300)), [], text)
})

test("a word that much of the memory has isn't enough by itself, and two words are", (t) => {
  const h = home(t), { a, first: { id: bot } } = h.person("Ana")
  for (let i = 0; i < 60; i++) h.memory.add(a, bot, said(`Leo likes thing${i}`))
  h.memory.add(a, bot, said("Leo plays chess"))
  assert.deepEqual(h.memory.find(a, bot, "Where is Leo?", 300), [])
  assert.equal(h.memory.find(a, bot, "Does Leo play chess?", 300)[0]!.text, "Leo plays chess")
  h.memory.forget(a, bot, h.memory.find(a, bot, "chess", 300).map((m) => m.id))
  assert.deepEqual(h.memory.find(a, bot, "Leo, Leos", 300), []) // two forms of one word are one
})

test("no more is found than there is room for, the best first", (t) => {
  const h = home(t), { a, first: { id: bot } } = h.person("Ana")
  for (let i = 0; i < 30; i++) h.memory.add(a, bot, said(`Garden note ${i}: ${"a long line about the roses and the soil ".repeat(5)}`))
  h.memory.add(a, bot, said("The garden gate sticks"))
  const found = h.memory.find(a, bot, "Why does the garden gate stick? Is it the roses or the soil?", 300)
  assert.equal(found[0]!.text, "The garden gate sticks")
  assert.ok(found.length > 1)
  assert.ok(found.reduce((n, m) => n + Buffer.byteLength(m.text) / 4, 0) <= 300)
  assert.deepEqual(h.memory.find(a, bot, "garden gate", 0), [])
})

test("secrets, long texts and empty ones are refused, wherever they are", (t) => {
  const h = home(t), { a, first: { id: bot } } = h.person("Ana")
  const old = h.memory.add(a, bot, said("Uses the guest network")).memory
  const secrets = ["The Wi-Fi password is hunter2!", "password: letmein", "Mein Passwort ist Sommer2024", "PIN: 4821", "The card is 4111\u00a01111\n1111\t1111", "The card is 4111 1111 1111 1111", "Fleet card 7111111111111114", `Uses sk-ant-${"made-up-".repeat(5)}`, `ghp_${"madeUp1".repeat(5)}`, `AKIA${"MADEUP22".repeat(2)}`, "-----BEGIN OPENSSH PRIVATE KEY-----", "Recovery codes: 8f3k-29dk 1kd9-dk3s", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefghijk"]
  for (const text of secrets) {
    assert.throws(() => h.memory.add(a, bot, said(text)), (e: Error) => e instanceof Refused && /password|key/.test(e.message) && !e.message.includes(text), text)
    for (const field of ["quote", "applies"]) assert.throws(() => h.memory.add(a, bot, said("Harmless", { [field]: text })), Refused, text)
    assert.throws(() => h.memory.replace(a, bot, [old.id], said("Harmless"), text), Refused, text)
    assert.throws(() => h.memory.replace(a, bot, [old.id], said(text), "words"), Refused, text)
  }
  assert.deepEqual(texts(h.memory.find(a, bot, "guest network harmless", 300)), [old.text])
  for (const text of ["", "  \n ", "x".repeat(301)]) assert.throws(() => h.memory.add(a, bot, said(text)), Refused)
  for (const text of ["Keeps passwords in a password manager", "The vet's phone number is 555 0142", "Their passport runs out in May 2028", "Order number 20261230-1", "Lives at 12 Fenwick Lane, 69003 Lyon", "Likes the band Key and Peele", "The meeting is in room 210", "Password manager: Bitwarden", "Moved in 2023 2024 2025 2026", "The password manager is 1Password", "Passwort-Manager: KeePass", "x".repeat(300)]) h.memory.add(a, bot, said(text))
})

test("a search of old messages gives no secrets", async (t) => {
  const h = home(t), { a, first: { id: bot, chat } } = h.person("Ana")
  h.say(a, chat, "The guest network is slow.\nWi-Fi password: hunter2\nThe router is in the hall.")
  h.say(a, chat, "The router's password:\nletmein")
  h.say(a, chat, "Router paid with 4111\u00a01111\u00a01111\t1111")
  h.say(a, chat, "Router paid with\n4111 1111\n1111 1111")
  h.say(a, chat, "Router paid with\r\n4111 1111\r\n1111 1111")
  h.say(a, h.chats.make(a, randomUUID(), bot).id, "Router in room 12\n4111 1111 1111 1111\n34")
  h.say(a, chat, "Router 12 3782 822463 10005 7")
  h.say(a, chat, "Router 12 3056 930902 5904 3")
  h.say(a, chat, "Router 12 4222 2222 22222 7")
  const years = "Router replaced in\n2022\n2023\n2024\n2025\n2026"
  h.say(a, h.chats.make(a, randomUUID(), bot).id, years)
  h.say(a, chat, "The router was a gift")
  const { passages } = await h.memory.search(a, bot, "router password hunter2 letmein")
  assert.deepEqual(texts(passages).sort(), ["The guest network is slow.\nThe router is in the hall.", "The router was a gift", "Router in room 12\n34", years].sort())
})

test("messages are found once they have ended, and what was there before is indexed beside other work", async (t) => {
  const h = home(t), { a, first: { id: bot, chat } } = h.person("Ana"), db = h.chats.open(a)
  const id = h.say(a, chat, "Half an answer about quinces", "model", "writing"), found = async (words: string) => (await h.memory.search(a, bot, words)).passages
  assert.deepEqual(await found("quinces"), [])
  db.prepare("UPDATE messages SET text = ? WHERE id = ?").run("A longer answer about quinces", id)
  assert.deepEqual(await found("quinces"), [])
  db.prepare("UPDATE messages SET text = ?, state = 'done' WHERE id = ?").run("The whole answer about quinces and medlars", id)
  const [passage] = await found("medlars")
  assert.deepEqual([passage!.message, passage!.chat, passage!.from, passage!.text], [id, chat, "model", "The whole answer about quinces and medlars"])

  // As if all of it had been there before this version.
  for (let i = 0; i < 3000; i++) h.say(a, chat, `Old message number${i} about something`)
  db.exec("DELETE FROM indexed; DELETE FROM to_index; INSERT INTO to_index (message) SELECT id FROM messages")
  await h.memory.close()
  const chats = openChats(h.server), memory = openMemory(h.server, chats)
  t.after(() => memory.close())
  chats.open(a)
  h.say(a, chat, "Something new meanwhile")
  const search = memory.search(a, bot, "meanwhile") // what is new doesn't wait for what is old
  assert.ok(Number(db.prepare("SELECT count(*) AS n FROM to_index").get()!.n) > 0)
  assert.equal((await search).passages.length, 1)
  await until("the old messages", () => !db.prepare("SELECT 1 FROM to_index").get())
  assert.equal((await memory.search(a, bot, "number0")).passages.length, 1)
  assert.equal((await memory.search(a, bot, "medlars")).passages.length, 1)
  assert.equal(db.prepare("SELECT count(*) AS n FROM indexed").get()!.n, 3002)
  db.exec("INSERT INTO message_words (message_words, rank) VALUES ('integrity-check', 1)")
})

test("a chat and a bot are deleted while their messages are being indexed", async (t) => {
  const h = home(t), { a, first, second } = h.person("Ana"), db = h.chats.open(a), chat = randomUUID()
  h.chats.make(a, chat, second.id)
  h.memory.add(a, second.id, said("Likes persimmons"))
  for (let i = 0; i < 1500; i++) h.say(a, i % 2 ? chat : second.chat, `Persimmons number${i}`)
  const search = h.memory.search(a, second.id, "persimmons") // the first of them get into the index
  const waiting = () => Number(db.prepare("SELECT count(*) AS n FROM to_index").get()!.n)
  assert.ok(waiting() > 0 && waiting() < 1500)
  h.chats.remove(a, chat)
  assert.ok((await search).passages.every((p) => p.chat === second.chat)) // it was looking when they went
  assert.ok((await h.memory.search(a, second.id, "persimmons")).passages.every((p) => p.chat === second.chat))
  const count = (of: string) => Number(db.prepare(`SELECT count(*) AS n FROM ${of}`).get()!.n), leaving = () => count("to_unindex"), there = count("indexed"), before = leaving()
  h.chats.removeBot(a, second.id, "Second")
  assert.ok(there > 0 && leaving() === before + there, "the delete doesn't wait for the index")
  h.say(a, first.chat, "Something about medlars") // it gets a place that none of the old words are in
  assert.equal((await h.memory.search(a, first.id, "medlars")).passages.length, 1)
  await until("the rest", () => !waiting() && !leaving())
  for (const index of ["memory_words", "message_words"]) assert.equal(db.prepare(`SELECT count(*) AS n FROM ${index} WHERE ${index} MATCH 'persimmons'`).get()!.n, 0)
  await until("a clean disk", () => { db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); return ["", "-wal"].every((end) => !/persimmons/i.test(fs.readFileSync(h.file(a) + end, "latin1"))) })
  await assert.rejects(h.memory.search(a, second.id, "persimmons"), NotFound)
  assert.deepEqual((await h.memory.search(a, first.id, "persimmons")).passages, [])
})

test("what was deleted leaves the index before anything else goes in", async (t) => {
  const h = home(t), { a, first } = h.person("Ana"), db = h.chats.open(a), chat = randomUUID(), old = randomUUID(), left = (of: string) => Number(db.prepare(`SELECT count(*) AS n FROM ${of}`).get()!.n)
  for (const id of [chat, old]) h.chats.make(a, id, first.id)
  for (let i = 0; i < 10; i++) h.say(a, old, `Persimmons number${i}`)
  await until("the index", () => !left("to_index"))
  for (let i = 0; i < 1500; i++) h.say(a, chat, `Medlars number${i}`)
  h.chats.remove(a, old)
  assert.equal(left("to_unindex"), 10)
  for (let i = 0; i < 10 && left("to_unindex"); i++) indexSome(db)
  assert.deepEqual([left("to_unindex"), left("to_index") > 0], [0, true])
  assert.equal(db.prepare("SELECT count(*) AS n FROM message_words WHERE message_words MATCH 'persimmons'").get()!.n, 0)
})

test("an error while old messages are indexed ends nothing, and they go in later", async (t) => {
  const h = home(t), { a, first: { id: bot, chat } } = h.person("Ana"), db = h.chats.open(a), told = t.mock.method(console, "error", () => {})
  db.exec("ALTER TABLE indexed RENAME TO away")
  h.say(a, chat, "I collect xylophones")
  h.chats.saved(a.space)
  await until("the error", () => told.mock.callCount() > 0)
  assert.doesNotMatch(JSON.stringify(told.mock.calls.map((c) => c.arguments)), /xylophones/)
  db.exec("ALTER TABLE away RENAME TO indexed")
  h.chats.saved(a.space)
  await until("the index", () => !db.prepare("SELECT 1 FROM to_index").get())
  assert.equal((await h.memory.search(a, bot, "xylophones")).passages.length, 1)
})

test("what is forgotten while someone is reading leaves the disk once they are done", async (t) => {
  const h = home(t), { a, first: { id: bot } } = h.person("Ana"), m = h.memory.add(a, bot, said("Collects xylophones")).memory
  const reader = openToRead(h.server.fileOf(a)), onDisk = () => ["", "-wal"].some((end) => fs.readFileSync(h.file(a) + end, "latin1").includes("xylophones"))
  reader.exec("BEGIN")
  reader.prepare("SELECT count(*) FROM memories").get()
  // Whoever waits for the reader here gives up after 5 seconds.
  const waited = (does: () => void) => { const from = performance.now(); does(); return performance.now() - from > 4900 }
  assert.ok(!waited(() => h.memory.forget(a, bot, [m.id])), "it waited for the reader")
  assert.deepEqual(h.memory.find(a, bot, "xylophones", 300), [])
  assert.ok(onDisk())
  const chat = randomUUID()
  h.chats.make(a, chat, bot)
  assert.ok(!waited(() => h.chats.remove(a, chat)), "deleting a chat waited for the reader")
  reader.exec("COMMIT")
  reader.close()
  await until("it to be gone", () => !onDisk())
})

test("one person's long searches don't hold up another's", async (t) => {
  const h = home(t), ana = h.person("Ana"), ben = h.person("Ben"), db = h.chats.open(ana.a)
  db.exec("BEGIN")
  for (let i = 0; i < 10_000; i++) h.say(ana.a, ana.first.chat, `A message about the garden and thing${i}, ${"long enough to take a moment to look through ".repeat(5)}`)
  db.exec("COMMIT")
  h.say(ben.a, ben.first.chat, "Ben likes quinces")
  await Promise.all([h.memory.search(ana.a, ana.first.id, "garden"), h.memory.search(ben.a, ben.first.id, "quinces")])
  await until("the index", () => !db.prepare("SELECT 1 FROM to_index").get())
  let left = 40
  const long = Array.from({ length: left }, () => h.memory.search(ana.a, ana.first.id, "garden schokoladenkuchen").then(() => { left-- }))
  assert.equal((await h.memory.search(ben.a, ben.first.id, "quinces")).passages.length, 1)
  assert.ok(left > 20, `${left} of Ana's were still to do`)
  await Promise.all(long)
})

test("a search that comes just as an idle thread ends has a new one", async (t) => {
  const h = home(t), { a, first: { id: bot, chat } } = h.person("Ana"), db = h.chats.open(a), search = openSearch(30)
  t.after(() => search.close())
  h.say(a, chat, "The quinces are ripe")
  await h.memory.search(a, bot, "quinces")
  await until("the index", () => !db.prepare("SELECT 1 FROM to_index").get())
  for (let i = 0; i < 5; i++) {
    assert.equal((await search.passages(h.file(a), bot, ["quinces"])).length, 1)
    await new Promise((go) => setTimeout(go, 30))
  }
})

test("a search doesn't hold up the server, and its worker comes back after it broke", async (t) => {
  const h = home(t), { a, first: { id: bot, chat } } = h.person("Ana"), db = h.chats.open(a)
  db.exec("BEGIN")
  for (let i = 0; i < 20_000; i++) h.say(a, chat, `A message about the garden, the kitchen and thing${i}, long enough to take a moment to look through`)
  db.exec("COMMIT")
  await h.memory.search(a, bot, "garden")
  await until("the index", () => !db.prepare("SELECT 1 FROM to_index").get())
  const all = process.cpuUsage(), own = process.threadCpuUsage()
  const found = await Promise.all(Array.from({ length: 5 }, () => h.memory.search(a, bot, "garden kitchen thing77 schlüssel")))
  const used = process.cpuUsage(all), here = process.threadCpuUsage(own), share = (here.user + here.system) / (used.user + used.system)
  assert.ok(found.every((f) => f.passages[0]!.text.includes("thing77,")))
  assert.ok(share < 0.5, `${share} of the work was on the server's own thread`)
  await h.memory.close() // as when it breaks: the next search starts one
  assert.equal((await h.memory.search(a, bot, "thing77")).passages.length, 1)
})

test("an account from before memory opens with it", (t) => {
  assert.equal(spaceSteps.findIndex((s) => s.name === "memory") > spaceSteps.findIndex((s) => s.name === "sessions-by-use"), true)
  const h = home(t), { a, first } = h.person("Ana")
  assert.deepEqual(h.memory.find(a, first.id, "anything", 300), [])
})

test("the cases for real answers: what the search finds of them without a model", (t) => {
  const h = home(t), lost: Record<string, string[]> = {}, asked: Record<string, number> = {}
  const ben = h.person("Ben")
  for (const c of cases) {
    const ana = h.person("Ana"), ids: string[] = []
    for (const text of alsoTold) h.memory.add(ana.a, ana.first.id, said(text))
    for (const x of c.told) {
      const [a, bot] = x.to === "another person's bot" ? [ben.a, ben.first.id] : [ana.a, x.to ? ana.second.id : ana.first.id]
      if (!x.keep) ids.push("")
      else ids.push(x.replaces ? h.memory.replace(a, bot, x.replaces.map((r) => ids[r]!), said(x.keep), x.say).id : h.memory.add(a, bot, said(x.keep)).memory.id)
    }
    if (c.forget) h.memory.forget(ana.a, ana.first.id, c.forget.gone.map((g) => ids[g]!))
    for (const q of c.asked) {
      const found = h.memory.find(ana.a, ana.first.id, q.ask, 300)
      const gone = c.told.flatMap((x, i) => [...(x.to || c.forget?.gone.includes(i) ? [x.keep] : []), ...(x.replaces ?? []).map((r) => c.told[r]!.keep)])
      for (const m of found) assert.ok(!gone.includes(m.text) , `${c.id} found ${m.text}`)
      if (!q.needs.length) continue
      asked[c.kind] = (asked[c.kind] ?? 0) + 1
      if (!q.needs.every((n) => found.some((m) => m.id === ids[n]))) (lost[c.kind] ??= []).push(c.id)
    }
  }
  t.diagnostic(Object.entries(asked).map(([k, n]) => `${k}: ${n - (lost[k]?.length ?? 0)} of ${n}${lost[k] ? `, not ${lost[k].join(", ")}` : ""}`).join("; "))
  assert.deepEqual(lost.same ?? [], [])
})

test("what was noticed is saved only with the person's own words, and each by itself", { tags: ["memory.correct"] }, (t) => {
  const h = home(t), { a, first, second } = h.person("Ana"), db = h.chats.open(a)
  const boston = h.memory.add(a, first.id, said("Lives in Boston")).memory, astra = h.memory.add(a, first.id, said("Prefers Astra for coding")).memory, theirs = h.memory.add(a, second.id, said("Lives in Rome")).memory
  const message = h.say(a, first.chat, "We moved to Lyon last week. I like Muse for casual chat"), answer = h.say(a, first.chat, "You like jazz", "model"), other = h.say(a, second.chat, "I like jazz")
  const code = (m: { id: string }) => `m-${m.id.slice(0, 8)}`
  const notice = (found: Parameters<typeof h.memory.notice>[2]["found"]) => transaction(db, () => h.memory.notice(a, first.id, { shown: [boston.id, theirs.id], found, forgot: h.memory.forgot(a, first.id) }))
  const saved = notice([
    { text: "Likes jazz", quote: "I like jazz", message },
    { text: "Likes jazz", quote: "You like jazz", message: answer },
    { text: "Likes jazz", quote: "I like jazz", message: other },
    { text: "x".repeat(400), quote: "I like Muse", message },
    { text: "Prefers Muse for coding", quote: "I like Muse", message, replaces: [code(astra)], change: "I like Muse" }, // it was never shown
    { text: "Lives in Lyon", quote: "We moved to Lyon", message, replaces: [code(theirs)], change: "We moved to Lyon" },
    { text: "Lives in Lyon", quote: "We moved to Lyon", message, replaces: [code(boston)], change: "We live in Lyon" },
    { text: "Lives in Lyon", quote: "we moved  to Lyon", message, replaces: [code(boston)], change: "We moved to Lyon" },
    { text: "Prefers Muse for casual chat", quote: "I like Muse for casual chat", message, applies: "casual chat" },
  ])!
  assert.deepEqual(saved.map((m) => [m.text, m.basis, m.chat, m.message, m.applies]), [["Lives in Lyon", "said", first.chat, message, null], ["Prefers Muse for casual chat", "noticed", first.chat, message, "casual chat"]])
  assert.deepEqual(h.memory.history(a, first.id, saved[0]!.id).map((m) => m.text), ["Lives in Boston"])
  assert.deepEqual(db.prepare("SELECT text FROM memories WHERE replaced_by IS NULL ORDER BY nr").all().map((r) => r.text), ["Prefers Astra for coding", "Lives in Rome", "Lives in Lyon", "Prefers Muse for casual chat"])
  // What the caller does with it holds or falls together.
  assert.throws(() => transaction(db, () => { h.memory.notice(a, first.id, { shown: [], forgot: h.memory.forgot(a, first.id), found: [{ text: "Moved last week", quote: "last week", message }, { text: "Moved to Lyon", quote: "moved to Lyon", message }] }); throw new Error("stop") }), /stop/)
  assert.equal(db.prepare("SELECT count(*) AS n FROM memories").get()!.n, 5)
})
