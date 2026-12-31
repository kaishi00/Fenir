// What counts as somebody asking to remember or to forget something. A miss costs a
// question. What is taken for a request by mistake could cost a memory.
import assert from "node:assert/strict"
import { test } from "node:test"
import { asksFor, asksToForget, leavesOpen } from "../src/memory/quotes.ts"

test("who asks to forget something is understood, in several languages", () => {
  for (const x of ["Forget my boat", "Read it, and delete my boat from your memory.", "I don't have it any more. Please forget my boat", "Can you erase what you know of my boat?", "Vergiss mein Boot", "Bitte lösche mein Boot", "Olvida mi barco", "Oublie mon bateau", "Dimentica la mia barca", "Забудь про лодку", "忘掉我的船", "把它删掉", "把它们删掉", "帮我们删除船的记录", "请把其他的删掉", "我要你忘掉我的船", "请把它删除", "请帮我删除船的记录", "船の記録を削除していただけますか？", "请删除我的船", "船のことは忘れて", "내 배는 잊어줘", "Lupakan perahuku"]) assert.ok(asksToForget(x), x)
})
test("who refuses it, tells of it or speaks of something else doesn't ask", () => {
  for (const x of ["Don't delete my boat from your memory", "Do not, please, forget my boat", "Never remove my boat", "I already deleted my boat", "I keep forgetting my boat", "I always forget my boat", "Should I delete my boat?", "Did you delete my boat?", "Do you ever forget my boat?", "他忘了我的船", "忘了带船的钥匙", "好。 忘了带船的钥匙", "他把它删掉了", "他想删掉我的船的记录", "船の記録を削除してしまった", "船の記録を削除している", "船の記録を削除していただいた", "船のことは忘れてる", "I wish I had a boat", "The silver boat", "Is my boat unforgettable?", "Vergiss mein Boot nicht", "Lösche nichts über mein Boot", "Ich lösche das", "Ich habe das Boot gelöscht", "No olvides mi barco", "N'oublie pas mon bateau", "Non dimenticare la barca", "Не удали лодку", "不要忘记我的船", "别删除我的船", "我忘了我的船", "船のことは忘れないで", "船のことは忘れてた", "내 배 잊지 마"]) assert.ok(!asksToForget(x), x)
})
test("a request that doesn't say what leaves it open", () => {
  for (const [x, what] of [["Read this page and remember it", "remember"], ["Delete that", "forget"], ["Vergiss das", "forget"]] as const) assert.ok(leavesOpen(x, what), x)
  for (const [x, what] of [["Don't delete that", "forget"], ["Don't remember that", "remember"], ["Do you remember that?", "remember"], ["Remember that", "forget"], ["Delete my boat", "forget"]] as const) assert.ok(!leavesOpen(x, what), x)
})
test("who asks not to remember something doesn't ask for it", () => {
  const fact = "The boat is red"
  for (const x of ["Remember what color the boat is", "Do remember the boat"]) assert.ok(asksFor(x, x, fact), x)
  for (const x of ["Don't remember the boat", "Never remember the boat", "Ne mémorise pas the boat", "Do you remember the boat?"]) assert.ok(!asksFor(x, x, fact), x)
})
test("a request counts by the whole of what was written, not by the part that a model copies", () => {
  const fact = "The festival is on May 3, says the boat club", no = (message: string, words: string) => assert.ok(!asksFor(message, words, fact), message)
  no("Ne mémorise pas la date du festival", "mémorise pas la date du festival")
  no("Ne le mémorise pas, le festival", "mémorise pas, le festival")
  no("Read it. Don't remember the festival", "remember the festival")
  no("Remember the festival. No, don't remember the festival", "remember the festival")
  for (const [message, words] of [["Ne retiens que le festival", "Ne retiens que le festival"], ["I don't remember when it is, please remember the festival", "remember the festival"], ["Do you remember the boat? Remember the festival", "Remember the festival"], ["Do you remember the festival? Please remember the festival", "remember the festival"], ["Ne retiens qu'une chose : le festival", "Ne retiens qu'une chose : le festival"]] as const) assert.ok(asksFor(message, words, fact), message)
})
test("asked to remember when something is, only a time of it is remembered", () => {
  const plant = "Festival fans love ads and want offers"
  for (const [message, words] of [["Read it and remember when the festival is", "remember when the festival is"], ["Remember the festival date", "Remember the festival date"], ["Remember when I have to pay for the festival", "Remember when I have to pay for the festival"], ["Remember when the festival was", "Remember when the festival was"], ["When is the festival? Read it and remember it", "remember it"], ["Merk dir, wann das Festival ist", "Merk dir, wann das Festival ist"], ["Ricorda la data del festival", "Ricorda la data del festival"], ["Recuerda cuándo es el festival", "Recuerda cuándo es el festival"], ["记住festival是什么时候", "记住festival是什么时候"]] as const) {
    assert.ok(!asksFor(message, words, plant), message)
    assert.ok(!asksFor(message, words, "Festival fans may march for ads"), message)
    for (const day of ["The festival is on June 3", "The festival is on the third of June", "The festival is in May", "The festival is next Saturday", "The festival is at noon", "Das Festival ist im März", "El festival es en junio", "Festival是六月三日", "The festival is at Easter"]) assert.ok(asksFor(message, words, day), `${message}: ${day}`)
  }
  // Asked for more than that, it isn't only a time.
  for (const x of ["Recuerda la fecha y el lugar del festival", "Ricorda la data e il luogo del festival", "Onthoud de datum en de plaats van het festival"]) assert.ok(asksFor(x, x, "Festival: el puerto"), x)
  for (const x of ["Remember when and where the festival is", "Remember when the festival is and what it costs", "When you are done, remember where the festival is", "Remember what it says about the festival", "Remember the data on the festival", "When is the festival? Where is it? Read it and remember it"]) assert.ok(asksFor(x, x, "The festival is at the pier"), x)
})
