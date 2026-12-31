// Real Chromium, in its box. Linux only, as the box is.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { describe, test } from "node:test"
import { setTimeout as pause } from "node:timers/promises"
import type { Picture } from "../src/index.ts"
import { linux, person, ref, until } from "./rig.ts"

const real = { skip: !linux, concurrency: 3, timeout: 120_000 }
const signIn = `<title>Shop</title><h1>Sign in</h1><form action="/in"><label>Name <input id=n name=n></label><label>Password <input type=password name=p id=p></label><label>Code <input name=c autocomplete=one-time-code></label><button>Sign in</button></form>`

describe("a bot uses a page", real, () => {
  test("reads, types, chooses and clicks by reference", { tags: ["browser.use"] }, async (t) => {
    const p = await person(t, { "/": `<title>Order</title><label>Town <input id=t></label><select aria-label=Size><option>Small<option>Large</select><button onclick="document.querySelector('p').textContent='Sent to '+t.value+', '+document.querySelector('select').value">Send</button><p>Nothing yet</p>` })
    const b = p.browsers
    let d = await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    assert.equal(d.done, "yes")
    assert.match(d.page!.text, /^Page \d+: Order\nhttp:\/\/site\.test\/\n/)
    const { number: page, text } = d.page!
    // All three were decided from the same reading.
    d = await b.act("nova", "c1", { do: "type", ref: ref(text, /Town/), text: "Oslo", page })
    assert.match(d.page!.text, /textbox "Town" \[e\d+\]: Oslo/)
    assert.equal((await b.act("nova", "c1", { do: "choose", ref: ref(text, /Size/), option: "Large", page })).done, "yes")
    d = await b.act("nova", "c1", { do: "click", ref: ref(text, /Send/), page })
    assert.match(d.page!.text, /New or different:\n\d+: Sent to Oslo, Large\nGone:\nNothing yet/)
    assert.match((await b.act("nova", "c1", { do: "find", words: "oslo sent" })).page!.text, /Sent to Oslo/)
  })

  test("a reference from another page is refused, and nothing is clicked", { tags: ["browser.use"] }, async (t) => {
    const p = await person(t, { "/": `<a href="/two">Next</a>`, "/two": `<a href="/bought">Buy</a>` })
    const first = await p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/" }), page = first.page!.number, link = ref(first.page!.text, /Next/)
    const second = await p.browsers.act("nova", "c1", { do: "click", ref: link, page })
    assert.match(second.page!.text, /Buy/)
    const again = await p.browsers.act("nova", "c1", { do: "click", ref: link, page })
    assert.equal(again.done, "no")
    assert.match(again.why!, /changed since you read it/)
    assert.equal((await p.browsers.act("nova", "c1", { do: "click", ref: link })).done, "no")
    assert.ok(!p.web.seen.includes("/bought"))
  })

  test("another screen of the same document is another page, a place on it isn't", { tags: ["browser.use"] }, async (t) => {
    const p = await person(t, { "/": `<button onclick="history.pushState(0,'','/screen2')">Next</button><button onclick="location.hash='below'">Below</button><button onclick="fetch('/bought')">Buy</button>` }), b = p.browsers
    const d = await b.act("nova", "c1", { do: "open", address: "http://site.test/" }), { number: page, text } = d.page!
    assert.equal((await b.act("nova", "c1", { do: "click", ref: ref(text, /Below/), page })).page!.number, page)
    assert.ok((await b.act("nova", "c1", { do: "click", ref: ref(text, /Next/), page })).page!.number > page)
    assert.equal((await b.act("nova", "c1", { do: "click", ref: ref(text, /Buy/), page })).done, "no")
    assert.ok(!p.web.seen.includes("/bought"))
  })

  test("what a page fetches while it opens is waited for", { tags: ["browser.use"] }, async (t) => {
    const p = await person(t, (q, r) => { if (q.url === "/late") setTimeout(() => r.end("Arrived"), 900); else r.end(`<p id=x>Loading</p><script>fetch("/late").then(r=>r.text()).then(t=>x.textContent=t)</script>`) })
    assert.match((await p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/" })).page!.text, /Arrived/)
  })

  test("what was asked of a closed tab opens nothing, and what can't be done starts nothing", { tags: ["browser.use"] }, async (t) => {
    const p = await person(t, { "/": "<h1>One</h1>" }), b = p.browsers
    assert.match((await b.act("nova", "c1", { do: "read" })).why!, /No page is open/)
    await b.act("nova", "c1", { do: "open", address: "file:///etc/passwd" })
    assert.deepEqual(b.running(), [])
    const page = (await b.act("nova", "c1", { do: "open", address: "http://site.test/" })).page!.number
    await b.act("nova", "c1", { do: "close", tab: 1, page })
    assert.equal((await b.act("nova", "c1", { do: "open", address: "http://site.test/again", page })).done, "no")
    assert.ok(!p.web.seen.includes("/again"))
    assert.equal((await b.act("nova", "c1", { do: "open", address: "http://site.test/again" })).done, "yes")
  })

  test("only web addresses open", { tags: ["browser.use"] }, async (t) => {
    const p = await person(t, {})
    for (const address of ["file:///etc/passwd", "chrome://settings", "javascript:alert(1)", "data:text/html,x", "view-source:http://site.test/", "about:blank"]) {
      const d = await p.browsers.act("nova", "c1", { do: "open", address })
      assert.deepEqual([d.done, d.page], ["no", undefined], address)
    }
  })

  test("what is in a password, code or card field is never read", { tags: ["browser.secrets"] }, async (t) => {
    const p = await person(t, { "/": `<input type=password value="s3cret-pass" aria-label=Password><input autocomplete=cc-number value="4242424242424242" aria-label=Card><input name=smsCode maxlength=6 value=771203 aria-label=Code><input name=zip_code maxlength=5 value=12345 aria-label=Zip><b id=l>Verification code</b><input aria-labelledby=l value=labelled-9><p>You typed s3cret-pass and 4242 4242 4242 4242</p><iframe srcdoc="<input type=password aria-label=Inner value=inner-pass>"></iframe><div id=h></div><script>h.attachShadow({mode:"open"}).innerHTML='<input type=password aria-label=Shadow value=shadow-pass>'</script>` })
    const { page } = await p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/" })
    assert.doesNotMatch(page!.text, /s3cret|4242|771203|inner-pass|shadow-pass|labelled-9/)
    assert.match(page!.text, /"Shadow" \[\w+\]: \[hidden\]/)
    assert.match(page!.text, /"Zip" \[\w+\]: 12345/)
  })

  test("each chat has its own tabs, a pop-up belongs to the page that opened it", { tags: ["browser.use"] }, async (t) => {
    const p = await person(t, { "/": `<title>First</title><button onclick="window.open('/pop')">Open</button>`, "/pop": "<title>Popped</title>" }), b = p.browsers
    const d = await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.act("nova", "c2", { do: "open", address: "http://other.test/" })
    const popped = await b.act("nova", "c1", { do: "click", ref: ref(d.page!.text, /Open/), page: d.page!.number })
    assert.match(popped.page!.text, /Popped[^]*Tabs: 1 http:\/\/site\.test\/, 2 http:\/\/site\.test\/pop \(in front\)/)
    assert.doesNotMatch((await b.act("nova", "c2", { do: "read" })).page!.text, /Tabs|Popped/)
    const back = await b.act("nova", "c1", { do: "close", tab: 2, page: popped.page!.number })
    assert.match(back.page!.text, /First/)
  })
})

describe("a person takes over", { ...real, tags: ["browser.takeover"] }, () => {
  test("a click that waits never lands, and the bot sees the new page first", async (t) => {
    const p = await person(t, { "/": `<h1>One</h1><button onclick="fetch('/clicked')">Go</button>`, "/two": `<h1>Two</h1><button onclick="fetch('/clicked')">Pay</button>` }), b = p.browsers
    const d = await b.act("nova", "c1", { do: "open", address: "http://site.test/" }), page = d.page!.number, go = ref(d.page!.text, /Go/)
    await b.takeOver("nova", "c1")
    let answered = 0
    const waiting = [b.act("nova", "c1", { do: "click", ref: go, page }), b.act("nova", "c1", { do: "read" })].map((x) => x.then((r) => { answered++; return r }))
    assert.equal(await b.input("nova", "c1", { do: "go", address: "http://site.test/two" }), true)
    await until("the other page", () => p.web.seen.includes("/two"))
    await pause(500)
    assert.equal(answered, 0, "the bot hears nothing while the person has it")
    await b.handBack("nova", "c1")
    const [click, read] = await Promise.all(waiting)
    assert.equal(click!.done, "no")
    assert.match(click!.why!, /not done\. The person took over/)
    assert.match(click!.page!.text, /heading1 "Two"/)
    assert.match(read!.page!.text, /heading1 "Two"/)
    assert.equal((await b.act("nova", "c1", { do: "click", ref: go, page })).done, "no", "the old reference stays void")
    assert.ok(!p.web.seen.includes("/clicked"))
    assert.equal((await b.act("nova", "c1", { do: "click", ref: ref(click!.page!.text, /Pay/), page: click!.page!.number })).done, "yes")
    assert.ok(p.web.seen.includes("/clicked"))
  })

  test("a page that hangs keeps nothing for after the hand back", async (t) => {
    const p = await person(t, { "/": `<h1>Form</h1><input id=x autofocus onkeydown="for (const end = Date.now() + 14000; Date.now() < end;);" oninput="fetch('/late')">` }), b = p.browsers
    const d = await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.takeOver("nova", "c1")
    const begun = Date.now()
    assert.equal(await b.input("nova", "c1", { do: "text", text: "walnut" }), true, "it goes on")
    await b.handBack("nova", "c1")
    const after = await b.act("nova", "c1", { do: "read" })
    assert.ok(Date.now() - begun < 13_500, "the page was still hanging")
    assert.ok(after.page!.number > d.page!.number)
    assert.match(after.page!.text, /didn't answer anymore and was opened again/)
    assert.match(after.page!.text, /Form/)
    await pause(begun + 16_000 - Date.now())
    assert.ok(!p.web.seen.includes("/late"))
  })

  test("a key of the bot that hangs is over before the person can do anything", async (t) => {
    const p = await person(t, { "/": `<h1>Form</h1><input id=x autofocus onkeydown="for (const end = Date.now() + 14000; Date.now() < end;); fetch('/late')">` }), b = p.browsers
    const d = await b.act("nova", "c1", { do: "open", address: "http://site.test/" }), begun = Date.now()
    const key = b.act("nova", "c1", { do: "key", key: "a", page: d.page!.number })
    await pause(300)
    await b.takeOver("nova", "c1")
    assert.equal(await b.input("nova", "c1", { do: "go", address: "http://site.test/two" }), true)
    await until("the other page", () => p.web.seen.includes("/two"))
    assert.ok(Date.now() - begun < 13_500, "the page was still hanging")
    await b.handBack("nova", "c1")
    assert.equal((await key).done, "unknown")
    await pause(begun + 16_000 - Date.now())
    assert.ok(!p.web.seen.includes("/late"))
  })

  test("one that is under way when it is taken is given up, and doesn't come later", async (t) => {
    const p = await person(t, { "/": `<button id=x disabled onclick="fetch('/clicked')">Go</button><script>window.onmessage=0;addEventListener("mousemove",()=>x.disabled=false)</script>` }), b = p.browsers
    const d = await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    const click = b.act("nova", "c1", { do: "click", ref: ref(d.page!.text, /Go/), page: d.page!.number })
    await pause(400)
    await b.takeOver("nova", "c1")
    await b.input("nova", "c1", { do: "move", x: 600, y: 600 }) // now it could be clicked
    await pause(1500)
    assert.ok(!p.web.seen.includes("/clicked"))
    await b.handBack("nova", "c1")
    assert.equal((await click).done, "no")
    assert.ok(!p.web.seen.includes("/clicked"))
  })

  test("a page that still loads doesn't come into what the person does", async (t) => {
    let late: (() => void) | undefined
    const p = await person(t, (q, r) => { if (q.url === "/slow") late = () => r.end("<h1>Slow</h1>"); else r.end("<h1>Fast</h1>") }), b = p.browsers
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    const open = b.act("nova", "c1", { do: "open", address: "http://site.test/slow", page: (await b.act("nova", "c1", { do: "read" })).page!.number })
    await until("the request", () => late)
    await b.takeOver("nova", "c1")
    late!()
    await pause(500)
    await b.handBack("nova", "c1")
    const d = await open
    assert.equal(d.done, "unknown")
    assert.match(d.page!.text, /Fast/)
  })

  test("nothing the person typed reaches the bot", { tags: ["browser.secrets"] }, async (t) => {
    const p = await person(t, (q, r) => {
      const u = new URL(q.url!, "http://x"), said = (k: string) => u.searchParams.get(k)
      r.end(u.pathname === "/in" ? `<title>Hello ${said("n")}</title><h1>Signed in as ${said("n")}</h1><p>With ${said("p")} and ${said("c")}</p><button>Go on</button>` : signIn)
    }), b = p.browsers
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.takeOver("nova", "c1")
    const read = b.act("nova", "c1", { do: "read" })
    const say = async (text: string) => { for (const c of text) await b.input("nova", "c1", { do: "text", text: c }) }
    for (const text of ["gia@home.test", "hunter2 x"]) { await b.input("nova", "c1", { do: "key", key: "Tab" }); await say(text) }
    await b.input("nova", "c1", { do: "key", key: "Tab" }); await say("4938"); await b.input("nova", "c1", { do: "key", key: "Backspace" }); await say("817")
    await b.input("nova", "c1", { do: "key", key: "Enter" })
    await until("the sign-in", () => p.web.seen.some((u) => u.startsWith("/in?")))
    assert.match(p.web.seen.find((u) => u.startsWith("/in?"))!, /n=gia%40home\.test&p=hunter2\+x&c=493817/)
    await pause(300)
    await b.handBack("nova", "c1")
    const { page } = await read
    assert.match(page!.text, /Go on/)
    assert.doesNotMatch(page!.text, /gia|hunter2|493817/)
    assert.doesNotMatch(fs.readFileSync(path.join(p.dir, "browser", "nova", "tabs.json"), "utf8"), /gia|hunter2|493817/)
    // Neither in the bot's other chats, which have the same sign-in.
    const other = await b.act("nova", "c2", { do: "open", address: p.web.seen.find((u) => u.startsWith("/in?"))!.replace(/^/, "http://site.test") })
    assert.doesNotMatch(other.page!.text, /gia|hunter2|493817/)
  })

  test("what is left after the person edited it is hidden too", { tags: ["browser.secrets"] }, async (t) => {
    const p = await person(t, { "/": "<input id=x autofocus aria-label=Any>" }), b = p.browsers
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.takeOver("nova", "c1")
    await b.input("nova", "c1", { do: "text", text: "XXmarigold" })
    for (const key of ["Home", "Delete", "Delete"]) await b.input("nova", "c1", { do: "key", key })
    await b.handBack("nova", "c1")
    assert.match((await b.act("nova", "c1", { do: "read" })).page!.text, /"Any" \[\w+\]: \[hidden\]/)
  })

  test("closing lets go of whoever waits for the person", async (t) => {
    const p = await person(t, { "/": "<h1>One</h1>" }), b = p.browsers
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.act("nova", "c2", { do: "open", address: "http://site.test/" })
    await b.takeOver("nova", "c1"); await b.takeOver("nova", "c2")
    const one = b.act("nova", "c1", { do: "read" }), two = b.act("nova", "c2", { do: "read" })
    await b.dropChat("nova", "c1")
    assert.deepEqual(await one, { done: "no", why: "This chat is gone." })
    await b.close()
    assert.equal((await two).done, "no")
  })

  test("the person's input counts only while they have it", async (t) => {
    const p = await person(t, { "/": "<input autofocus aria-label=Any>" }), b = p.browsers
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    assert.equal(await b.input("nova", "c1", { do: "text", text: "x" }), false)
    await b.takeOver("nova", "c1")
    assert.equal(await b.input("nova", "c1", { do: "text", text: "x" }), true)
    assert.equal(b.turn("nova", "c2"), "bot")
  })

  test("a bot that waits too long hears that the person still has it", async (t) => {
    const p = await person(t, { "/": "<h1>One</h1>" }, { waitMs: 300 }), b = p.browsers
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.takeOver("nova", "c1")
    const d = await b.act("nova", "c1", { do: "read" })
    assert.deepEqual([d.done, d.waits, d.page], ["no", true, undefined])
  })

  test("a question of the page goes to the person", async (t) => {
    const p = await person(t, { "/": `<button style="position:fixed;inset:0;width:100%" onclick="fetch(confirm('Really pay?')?'/paid':'/not')">Pay</button>` }), b = p.browsers
    const d = await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    const byBot = await b.act("nova", "c1", { do: "click", ref: ref(d.page!.text, /Pay/), page: d.page!.number })
    assert.match(byBot.page!.text, /The page asked: "Really pay\?"\. It was answered with no\./)
    await until("the no", () => p.web.seen.includes("/not"))
    const seen: Picture[] = [], end = new AbortController()
    await b.watch("nova", "c1", (x) => void seen.push(x), end.signal)
    await b.takeOver("nova", "c1")
    await b.input("nova", "c1", { do: "down", x: 100, y: 100 })
    void b.input("nova", "c1", { do: "up", x: 100, y: 100 })
    await until("the question", () => seen.at(-1)?.asks === "Really pay?")
    assert.equal(await b.input("nova", "c1", { do: "answer", yes: true }), true)
    await until("the yes", () => p.web.seen.includes("/paid"))
    end.abort()
  })

  test("a page that asks for words gets them, and pasted lines don't send a form", async (t) => {
    const p = await person(t, { "/": `<body style="margin:0"><form action="/sent"><input id=n autofocus></form><textarea id=l style="position:fixed;top:200px;left:0;width:300px;height:100px"></textarea><button style="position:fixed;top:400px;left:0;width:300px;height:100px" onclick="fetch('/named/'+prompt('Your name?','Ana')+'/'+l.value.split('\\n').length)">Name</button>` }), b = p.browsers
    const seen: Picture[] = [], end = new AbortController(), press = async (y: number) => { await b.input("nova", "c1", { do: "down", x: 100, y }); void b.input("nova", "c1", { do: "up", x: 100, y }) }
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.watch("nova", "c1", (x) => void seen.push(x), end.signal)
    await b.takeOver("nova", "c1")
    await press(10)
    assert.equal(await b.input("nova", "c1", { do: "text", text: "one\ntwo" }), true)
    await press(250)
    assert.equal(await b.input("nova", "c1", { do: "text", text: "one\ntwo" }), true)
    await press(450)
    await until("the question", () => seen.at(-1)?.words === "Ana")
    await b.input("nova", "c1", { do: "answer", yes: true, text: "Bea" })
    await until("the name", () => p.web.seen.includes("/named/Bea/2"))
    assert.ok(!p.web.seen.some((x) => x.startsWith("/sent")))
    end.abort()
  })
})

test("a bot that is deleted while it does something leaves that unknown, and no profile", { ...real, tags: ["browser.use"] }, async (t) => {
  const p = await person(t, (q, r) => { if (q.url === "/") r.end("x") }), b = p.browsers, d = await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
  const slow = b.act("nova", "c1", { do: "open", address: "http://site.test/slow", page: d.page!.number })
  await until("the request", () => p.web.seen.includes("/slow"))
  await b.dropBot("nova")
  assert.equal((await slow).done, "unknown")
  assert.equal(fs.existsSync(path.join(p.dir, "browser", "nova")), false)
})

describe("watching", { ...real, tags: ["browser.takeover"] }, () => {
  test("pictures come while the page changes, a slow one gets the newest, and it ends", async (t) => {
    const p = await person(t, { "/": `<title>Clock</title><h1 id=x></h1><script>let n=0;setInterval(()=>x.textContent=++n,30)</script>` }), b = p.browsers
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    const quick: Picture[] = [], slow: Picture[] = [], end = new AbortController()
    await b.watch("nova", "c1", (x) => void quick.push(x), end.signal)
    await b.watch("nova", "c1", async (x) => { slow.push(x); await pause(400) }, end.signal)
    await until("pictures", () => quick.filter((x) => x.jpeg).length > 20 && slow.length > 3, 20_000)
    assert.ok(slow.length < quick.length / 2)
    const last = quick.at(-1)!
    assert.deepEqual([last.jpeg!.subarray(0, 2).toString("hex"), last.address, last.title, last.turn], ["ffd8", "http://site.test/", "Clock", "bot"])
    end.abort()
    await pause(300)
    const then = quick.length
    await pause(500)
    assert.equal(quick.length, then)
  })
})

describe("starting and stopping", real, () => {
  test("sign-ins and pages survive a stop, and another bot has neither", { tags: ["browser.use"] }, async (t) => {
    const p = await person(t, (q, r) => { if (q.url === "/in") r.setHeader("set-cookie", "who=gia; Max-Age=9999"); r.end(`<h1>${/who=gia/.test(q.headers.cookie ?? "") ? "Known" : "Stranger"}</h1>`) }, { idleMs: 600 })
    await p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/in" })
    const d = await p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/", page: (await p.browsers.act("nova", "c1", { do: "read" })).page!.number })
    assert.match(d.page!.text, /Known/)
    await until("the idle stop", () => !p.browsers.running().length)
    const later = await p.browsers.act("nova", "c1", { do: "read" })
    assert.match(later.page!.text, /site\.test\/\n.*opened again[^]*Known/)
    assert.ok(later.page!.number > d.page!.number, "what was read before the stop is void")
    await p.browsers.close()
    const b = p.open()
    assert.match((await b.act("nova", "c1", { do: "read" })).page!.text, /Known/)
    assert.match((await b.act("remy", "c1", { do: "open", address: "http://site.test/" })).page!.text, /Stranger/)
  })

  test("a killed browser leaves its action unknown, and the next one starts anew", { tags: ["browser.use"] }, async (t) => {
    let asked = 0
    const p = await person(t, (q, r) => { if (q.url === "/hang") asked++; else r.end("<h1>Here</h1>") }), b = p.browsers
    const d = await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    const open = b.act("nova", "c1", { do: "open", address: "http://site.test/hang", page: d.page!.number })
    await until("the request", () => asked)
    execFileSync("pkill", ["-9", "-f", `user-data-dir=${p.dir}`])
    const cut = await open
    assert.equal(cut.done, "unknown")
    assert.equal(asked, 1)
    assert.match((await b.act("nova", "c1", { do: "read" })).page!.text, /Here/)
  })

  test("whose turn it is survives a stop", { tags: ["browser.takeover"] }, async (t) => {
    const p = await person(t, { "/": "<h1>One</h1>" }, { waitMs: 200 })
    await p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await p.browsers.takeOver("nova", "c1")
    await p.browsers.close()
    const b = p.open()
    assert.equal(b.turn("nova", "c1"), "person")
    assert.equal((await b.act("nova", "c1", { do: "read" })).waits, true)
    await b.handBack("nova", "c1")
    assert.match((await b.act("nova", "c1", { do: "read" })).page!.text, /One/)
  })

  test("two that start together get their turn when only one can run", async (t) => {
    const p = await person(t, { "/": "<h1>One</h1>" }, { most: 1 }), b = p.browsers
    const all = await Promise.all(["nova", "remy"].map((bot) => b.act(bot, "c1", { do: "open", address: "http://site.test/" })))
    assert.deepEqual(all.map((d) => d.done), ["yes", "yes"])
    assert.equal(b.running().length, 1)
  })

  test("only so many run at once, and the one that was idle longest makes room", async (t) => {
    const p = await person(t, { "/": "<h1>One</h1>" }, { most: 1 }), b = p.browsers
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.act("remy", "c1", { do: "open", address: "http://site.test/" })
    assert.deepEqual(b.running(), ["remy"])
    assert.match((await b.act("nova", "c1", { do: "read" })).page!.text, /One/)
  })
})

describe("a site where the browser is signed in", { ...real, tags: ["browser.ask"] }, () => {
  test("a bot reads there, and clicks or types only with a yes for that very host", async (t) => {
    const page = `<title>Bank</title><label>Note <input id=n></label><button onclick="fetch('/paid')">Pay</button><script>onkeydown=()=>fetch('/key')</script>`
    const p = await person(t, { "/": page }), b = p.browsers
    let d = await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    assert.equal((await b.act("nova", "c1", { do: "type", ref: ref(d.page!.text, /Note/), text: "before", page: d.page!.number })).done, "yes", "nobody signed in yet")
    await b.takeOver("nova", "c1")
    await b.input("nova", "c1", { do: "text", text: "x" })
    await b.handBack("nova", "c1")
    await until("what the person typed", () => p.web.seen.includes("/key"))
    p.web.seen.length = 0
    d = await b.act("nova", "c1", { do: "read" })
    const { number: at, text } = d.page!, all = [{ do: "click", ref: ref(text, /Pay/) }, { do: "type", ref: ref(text, /Note/), text: "y" }, { do: "key", key: "a" }] as const
    for (const what of all) for (const may of [undefined, [], ["other.test"], ["www.site.test"]]) {
      const no = await b.act("nova", "c1", { ...what, page: at, ...(may ? { may } : {}) })
      assert.deepEqual([no.done, no.site, no.page], ["no", "site.test", undefined], what.do)
    }
    assert.deepEqual(p.web.seen, [])
    assert.equal((await b.act("nova", "c1", { ...all[0], page: at, may: ["site.test"] })).done, "yes", "the same reading still counts")
    assert.deepEqual(p.web.seen, ["/paid"])
    // It stays so after a stop, and only for this bot.
    await b.close()
    const c = p.open(), again = await c.act("nova", "c2", { do: "open", address: "http://site.test/" }), other = await c.act("vega", "c3", { do: "open", address: "http://site.test/" })
    assert.equal((await c.act("nova", "c2", { do: "click", ref: ref(again.page!.text, /Pay/), page: again.page!.number })).site, "site.test")
    assert.equal((await c.act("vega", "c3", { do: "click", ref: ref(other.page!.text, /Pay/), page: other.page!.number })).done, "yes")
  })

  test("a sign-in counts also when its next page comes only after the browser was given back", async (t) => {
    let go = () => {}
    const p = await person(t, (q, r) => {
      if (q.headers.host === "other.test") return void r.end(`<button onclick="fetch('/paid')">Pay</button>`)
      if (q.url !== "/go") return void r.end(`<a href="/go" style="position:fixed;inset:0">Sign in</a>`)
      go = () => { r.writeHead(302, { location: "http://other.test/" }); r.end() }
    }), b = p.browsers
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.takeOver("nova", "c1")
    for (const what of ["down", "up"] as const) await b.input("nova", "c1", { do: what, x: 200, y: 200 })
    await until("the sign-in", () => p.web.seen.includes("/go"))
    await b.handBack("nova", "c1")
    go()
    let d = await b.act("nova", "c1", { do: "read" })
    for (const end = Date.now() + 5000; !/Pay/.test(d.page!.text) && Date.now() < end;) d = await b.act("nova", "c1", { do: "read" })
    assert.equal((await b.act("nova", "c1", { do: "click", ref: ref(d.page!.text, /Pay/), page: d.page!.number })).site, "other.test")
    assert.ok(!p.web.seen.includes("/paid"))
  })

  test("where a sign-in led to counts too, a password that the bot typed, and a frame in another page", async (t) => {
    const p = await person(t, (q, r) => {
      if (q.headers.host === "site.test") return void r.end(q.url === "/go" ? `<script>location="http://other.test/"</script>` : `<a href="/go" style="position:fixed;inset:0">Sign in</a>`)
      if (q.headers.host === "third.test") return void r.end(`<iframe src="http://other.test/frame"></iframe>`)
      r.end(q.url === "/in" ? "<input type=password aria-label=Secret>" : `<button onclick="fetch('/paid')">Pay</button>`)
    }), b = p.browsers
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.takeOver("nova", "c1")
    for (const what of ["down", "up"] as const) await b.input("nova", "c1", { do: what, x: 200, y: 200 })
    await until("the site after the sign-in", () => p.web.seen.filter((x) => x === "/").length > 1)
    await b.handBack("nova", "c1")
    const d = await b.act("nova", "c1", { do: "read" })
    assert.equal((await b.act("nova", "c1", { do: "click", ref: ref(d.page!.text, /Pay/), page: d.page!.number })).site, "other.test")
    // Another bot has signed in nowhere, until it types a password.
    const f = await b.act("vega", "c2", { do: "open", address: "http://other.test/in" })
    assert.equal((await b.act("vega", "c2", { do: "type", ref: ref(f.page!.text, /Secret/), text: "s3cret", page: f.page!.number })).done, "yes")
    const g = await b.act("vega", "c2", { do: "open", address: "http://third.test/", page: f.page!.number }).then(() => b.act("vega", "c2", { do: "read" }))
    assert.equal((await b.act("vega", "c2", { do: "click", ref: ref(g.page!.text, /Pay/), page: g.page!.number })).site, "other.test")
    assert.ok(!p.web.seen.includes("/paid"))
  })

  test("a password that the bot sends counts for the site it leads to, and what comes after that doesn't", async (t) => {
    const p = await person(t, (q, r) => {
      if (q.url!.startsWith("/in")) return void r.writeHead(302, { location: "http://other.test/" }).end()
      r.end(q.headers.host === "site.test" ? `<form action="/in"><input type="PASSWORD" aria-label=Secret><label><input type=checkbox>Stay</label><button>Enter</button></form>` : `<button onclick="fetch('/paid')">Pay</button><a href="http://third.test/">Leave</a>`)
    }), b = p.browsers, may = ["site.test", "other.test"]
    let d = await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    const { number: page, text } = d.page!
    assert.equal((await b.act("nova", "c1", { do: "type", ref: ref(text, /Secret/), text: "s3cret", page })).done, "yes")
    assert.equal((await b.act("nova", "c1", { do: "click", ref: ref(text, /checkbox/), page, may })).done, "yes")
    d = await b.act("nova", "c1", { do: "click", ref: ref(text, /Enter/), page, may })
    assert.equal((await b.act("nova", "c1", { do: "click", ref: ref(d.page!.text, /Pay/), page: d.page!.number })).site, "other.test")
    d = await b.act("nova", "c1", { do: "click", ref: ref(d.page!.text, /Leave/), page: d.page!.number, may })
    assert.equal((await b.act("nova", "c1", { do: "click", ref: ref(d.page!.text, /Pay/), page: d.page!.number })).done, "yes")
  })

  test("what a person types into a frame counts for the frame's site", async (t) => {
    const p = await person(t, (q, r) => { r.end(q.headers.host === "site.test" ? `<iframe src="http://other.test/" style="position:fixed;inset:0;width:100%;height:100%"></iframe>` : `<input style="position:fixed;inset:0;width:100%"><button>Pay</button>`) }), b = p.browsers
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.takeOver("nova", "c1")
    for (const what of ["down", "up"] as const) await b.input("nova", "c1", { do: what, x: 200, y: 200 })
    await b.input("nova", "c1", { do: "text", text: "ana" })
    await b.handBack("nova", "c1")
    const d = await b.act("nova", "c1", { do: "open", address: "http://other.test/", page: (await b.act("nova", "c1", { do: "read" })).page!.number })
    assert.equal((await b.act("nova", "c1", { do: "click", ref: ref(d.page!.text, /Pay/), page: d.page!.number })).site, "other.test")
  })
})
