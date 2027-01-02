// Real Chromium, in its box. Linux only, as the box is. In Fenir's app the same runs on its own pages, on every system.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { describe, test } from "node:test"
import { setTimeout as pause } from "node:timers/promises"
import { startChromium } from "../src/box.ts"
import type { Done, Picture, Waits } from "../src/index.ts"
import { arrive, inApp, leave, linux, person, ref, until } from "./rig.ts"

const real = { skip: !linux && !inApp, concurrency: 3, timeout: 120_000 }
/** What `start` starts otherwise, for a test that changes something about it. */
const chromiumOf = ({ place }: Awaited<ReturnType<typeof person>>, bot: string, own: string) => startChromium({ ...place, wayOut: typeof place.wayOut === "string" ? place.wayOut : place.wayOut(bot) }, own)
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
    assert.match(again.why!, /it is page \d+ now, and you gave page \d+/)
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

  test("a tab that a click opens is waited for, and the bot hears of one that doesn't answer", { tags: ["browser.use"] }, async (t) => {
    const p = await person(t, (q, r) => { if (q.url === "/slow") setTimeout(() => r.end("<title>Slow</title>It came"), 1200); else if (q.url !== "/never") r.end(`<title>First</title><button onclick="window.open('/slow')">Soon</button><a href=/never target=_blank>Never</a>`) }), b = p.browsers
    const d = await b.act("nova", "c1", { do: "open", address: "http://site.test/" }), page = d.page!.number
    const never = await b.act("nova", "c1", { do: "click", ref: ref(d.page!.text, /Never/), page })
    assert.match(never.page!.text, /another tab[^]*hasn't answered yet/)
    assert.match((await b.act("nova", "c1", { do: "click", ref: ref(d.page!.text, /Soon/), page })).page!.text, /It came/)
  })

  test("a tab that opens empty and goes to its site after that is waited for too", { tags: ["browser.use"] }, async (t) => {
    const p = await person(t, (q, r) => { if (q.url === "/slow") setTimeout(() => r.end("<title>Slow</title>It came"), 1200); else r.end(`<button onclick="const w=window.open('');w.location='/slow'">Soon</button><button onclick="const w=window.open('about:blank');setTimeout(()=>w.location='/slow',100)">Later</button>`) }), b = p.browsers
    for (const [which, chat] of [[/Soon/, "c1"], [/Later/, "c2"]] as const) {
      const { page } = await b.act("nova", chat, { do: "open", address: "http://site.test/" })
      const d = await b.act("nova", chat, { do: "click", ref: ref(page!.text, which), page: page!.number })
      assert.match(d.page!.text, /It came/, String(which))
    }
  })

  for (const slow of ["a new page", "the page that loads"]) test(`a bot that is stopped stops at once, also while ${slow} doesn't react`, { tags: ["work.stop"], skip: inApp }, async (t) => {
    const p = await person(t, () => {}, { start: async (bot, own) => {
      const context = await chromiumOf(p, bot, own), { newPage, newCDPSession } = context
      if (slow === "a new page") context.newPage = async () => { await pause(4000); return newPage.call(context) }
      else context.newCDPSession = async (of) => {
        const cdp = await newCDPSession.call(context, of), send = cdp.send.bind(cdp) as (...a: unknown[]) => Promise<never>
        return Object.assign(cdp, { send: (...a: unknown[]) => a[0] === "Page.stopLoading" ? pause(4000) : send(...a) })
      }
      return context
    } }), stop = new AbortController(), d = p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/" }, stop.signal)
    await pause(2500)
    const from = Date.now()
    stop.abort()
    assert.notEqual((await d).done, "yes")
    assert.ok(Date.now() - from < 1200, `it took ${Date.now() - from} ms`)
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

  test("a page that is slow to answer is still read, with what anybody may read", async (t) => {
    const p = await person(t, { "/": `<input aria-label="Zip" value=12345><input type=password aria-label="Password" value=walnut-42><script>const busy = () => { for (const end = Date.now() + 2200; Date.now() < end;); setTimeout(busy, 200) }; addEventListener("load", () => setTimeout(busy, 10))</script>` }), b = p.browsers
    const text = (await b.act("nova", "c1", { do: "open", address: "http://site.test/" })).page!.text + (await b.act("nova", "c1", { do: "read" })).page!.text
    assert.doesNotMatch(text, /"Zip"[^\n]*hidden/)
    assert.match(text, /"Zip" \[\w+\]: 12345/)
    assert.doesNotMatch(text, /walnut/)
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
    // From an old look nothing is closed, and it hears which page that was and which it is now.
    const now = popped.page!.number, late = await b.act("nova", "c1", { do: "close", tab: 2, page: now - 1 })
    assert.deepEqual([late.done, late.why], ["no", `This was not done, because it is page ${now} now, and you gave page ${now - 1}. Decide again from what it shows now.`])
    assert.match(late.page!.text, /Tabs: 1 [^]*, 2 /)
    assert.match((await b.act("nova", "c1", { do: "open", address: "http://site.test/", tab: "new" })).why!, new RegExp(`with its number as \`page\`\\. It is ${now} now`))
    const back = await b.act("nova", "c1", { do: "close", tab: 2, page: now })
    assert.match(back.page!.text, /First/)
  })

  test("a bot opens as many tabs as it wants, and they are all there after a restart, but a page can't go on opening them", { tags: ["browser.use"] }, async (t) => {
    const p = await person(t, (q, r) => { r.end(q.url === "/many" ? `<title>Many</title><button onclick="for (let i = 0; i < 12; i++) window.open('/pop' + i)">Open</button>` : `<title>Page ${q.url}</title>`) })
    let b = p.browsers
    let d = await b.act("nova", "c1", { do: "open", address: "http://site.test/t1" })
    for (let i = 2; i <= 10; i++) d = await b.act("nova", "c1", { do: "open", address: `http://site.test/t${i}`, tab: "new", page: d.page!.number })
    assert.match(d.page!.text, /Page \/t10[^]*Tabs: 1 [^]*, 10 http:\/\/site\.test\/t10 \(in front\)/)
    await b.close()
    b = p.open()
    d = await b.act("nova", "c1", { do: "read" })
    d = await b.act("nova", "c1", { do: "tab", tab: 2, page: d.page!.number })
    assert.match(d.page!.text, /Page \/t2\n[^]*, 10 http:\/\/site\.test\/t10/)
    d = await b.act("nova", "c2", { do: "open", address: "http://site.test/many" })
    await b.act("nova", "c2", { do: "click", ref: ref(d.page!.text, /Open/), page: d.page!.number })
    // A busy computer can take seconds to open them all. Once the last one that may stay is there, one too many gets its time to show.
    const read = async () => (await b.act("nova", "c2", { do: "read" })).page!.text
    for (const end = Date.now() + 30_000; Date.now() < end && !/, 9 http/.test(await read());) await pause(200)
    await pause(1500)
    const after = await read()
    assert.match(after, /, 9 http/)
    assert.doesNotMatch(after, /, 10 http/)
  })

  test("a long text is typed in one step, into a field and into an editor", { tags: ["browser.use"] }, async (t) => {
    const p = await person(t, { "/": `<textarea aria-label=Text oninput="document.title = this.value.length + this.value.slice(-9, -1)"></textarea>`, "/editor": `<div contenteditable role=textbox aria-label=Text oninput="document.title = this.innerText.replaceAll('\\n', '').length + this.innerText.trim().slice(-5)"></div>` }), b = p.browsers
    const d = await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    const typed = await b.act("nova", "c1", { do: "type", ref: ref(d.page!.text, /Text/), text: "Grüße ☕\n".repeat(25_000), page: d.page!.number })
    assert.match(typed.page!.text, /^Page \d+: 200000 ?Grüße ☕/)
    const e = await b.act("nova", "c1", { do: "open", address: "http://site.test/editor", page: typed.page!.number })
    const long = await b.act("nova", "c1", { do: "type", ref: ref(e.page!.text, /Text/), text: `${"Grüße ☕ ".repeat(2500)}Ende.`, page: e.page!.number })
    assert.match(long.page!.text, /^Page \d+: 20005Ende\./)
  })
})

test("a text that doesn't fit into its field isn't sent cut off, and the bot hears how much is in it", { ...real, tags: ["browser.use"] }, async (t) => {
  const p = await person(t, { "/": `<form onsubmit="event.preventDefault(); document.title = 'Sent'"><textarea aria-label=Long maxlength=3002></textarea><input aria-label=Short maxlength=5></form>` }), b = p.browsers
  for (const [name, text, fits] of [["Long", "☕🍰".repeat(1500), 3001], ["Short", "Hello you", 5]] as const) {
    let d = await b.act("nova", name, { do: "open", address: "http://site.test/" })
    d = await b.act("nova", name, { do: "type", ref: ref(d.page!.text, new RegExp(name)), text, enter: true, page: d.page!.number })
    assert.equal(d.done, "no")
    assert.match(d.why!, new RegExp(`first ${fits} of ${text.length} characters`))
    assert.doesNotMatch(d.page!.text, /Sent|\ufffd/)
  }
  // Lines that end as on Windows take one sign each there.
  const q = await person(t, { "/": `<textarea aria-label=Long maxlength=3002 oninput="document.title = 'Has ' + this.value.length"></textarea>` })
  let d = await q.browsers.act("nova", "c1", { do: "open", address: "http://site.test/" })
  d = await q.browsers.act("nova", "c1", { do: "type", ref: ref(d.page!.text, /Long/), text: "a\r\n".repeat(1450), page: d.page!.number })
  assert.deepEqual([d.done, /Has \d+/.exec(d.page!.text)?.[0]], ["yes", "Has 2900"])
})

test("a long text arrives whole also when the page is busy for a while with its beginning", { ...real, tags: ["browser.use"] }, async (t) => {
  const { browsers: b } = await person(t, { "/": `<textarea aria-label=Long oninput="if (!this.busy) setTimeout(() => { for (const end = Date.now() + 6000; Date.now() < end;); }); this.busy = true; document.title = 'Has ' + this.value.length"></textarea>` })
  let d = await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
  d = await b.act("nova", "c1", { do: "type", ref: ref(d.page!.text, /Long/), text: "ab ".repeat(1500), page: d.page!.number })
  assert.deepEqual([d.done, /Has \d+/.exec(d.page!.text)?.[0]], ["yes", "Has 4500"], d.why)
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
    // It hangs until this test lets it go, so that a slow computer has all the time that it needs.
    const go = Promise.withResolvers<void>()
    const p = await person(t, async (q, r) => { if (q.url === "/held") await go.promise; r.end(`<h1>Form</h1><input id=x autofocus onkeydown="const x = new XMLHttpRequest(); x.open('GET', '/held', false); x.send()" oninput="fetch('/late')">`) }), b = p.browsers
    t.after(() => go.resolve())
    const d = await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.takeOver("nova", "c1")
    const begun = Date.now(), within = async <T>(what: string, x: Promise<T>) => { const r = await Promise.race([x.then((done) => ({ done })), pause(60_000, undefined, { ref: false })]); assert.ok(r, `${what} waited for the page that hangs, ${Date.now() - begun} ms after the key`); return r.done }
    assert.equal(await within("the key", b.input("nova", "c1", { do: "text", text: "walnut" })), true, "it goes on")
    await until("that it hangs", () => p.web.seen.includes("/held"), 60_000)
    await within("the hand back", b.handBack("nova", "c1"))
    const after = await within("the bot", b.act("nova", "c1", { do: "read" }))
    assert.ok(after.page!.number > d.page!.number)
    assert.match(after.page!.text, /didn't answer anymore and was opened again/)
    assert.match(after.page!.text, /Form/)
    go.resolve()
    await pause(2000)
    assert.ok(!p.web.seen.includes("/late"))
  })

  test("what the person only still has after an app was gone is given back for that app, unless they did something with it since", { tags: ["browser.app"] }, async (t) => {
    const p = await person(t, { "/": `<h1>Form</h1><input id=x autofocus>` }), b = p.browsers, turn = () => b.turn("nova", "c1")
    let epoch = 0
    /** As from an app that was gone by then, in which the person had it. */
    const comes = async (gone?: string) => { await b.takeOver("nova", "c1"); await arrive(b, "nova", await leave(b, "nova"), ++epoch, gone) }
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await comes("app")
    await b.handBack("nova", "c1", { from: "another" })
    assert.equal(turn(), "person")
    // It goes on elsewhere and comes back, and nobody did anything.
    await arrive(b, "nova", await leave(b, "nova"), ++epoch)
    await b.handBack("nova", "c1", { from: "app" })
    assert.equal(turn(), "bot")
    await comes()
    await b.handBack("nova", "c1", { from: "app" })
    assert.equal(turn(), "person", "it was asked there, and they had it")
    const does: [string, () => unknown][] = [["typed", () => b.input("nova", "c1", { do: "text", text: "a" })], ["took it", () => b.takeOver("nova", "c1")], ["touched the page", () => b.touch("nova", "c1", { press: true })]]
    for (const [how, run] of does) {
      await comes("app")
      const doing = run() // still under way
      await b.handBack("nova", "c1", { from: "app" })
      await doing
      assert.equal(turn(), "person", how)
    }
    // What doesn't count is nothing that they did.
    for (const what of ["tab", "close"] as const) {
      await comes("app")
      assert.equal(await b.input("nova", "c1", { do: what, tab: 9 }), false)
      await b.handBack("nova", "c1", { from: "app" })
      assert.equal(turn(), "bot", what)
    }
    await comes("app")
    assert.equal(await b.input("nova", "c1", { do: "tab", tab: 1 }), true)
    await b.handBack("nova", "c1", { from: "app" })
    assert.equal(turn(), "person")
    await b.handBack("nova", "c1")
    // Also after it was stopped and started again.
    await comes("app")
    await b.close()
    const again = p.open()
    await again.handBack("nova", "c1", { from: "app" })
    assert.equal(again.turn("nova", "c1"), "bot")
  })

  test("a key of the bot that hangs is over before the person can do anything", async (t) => {
    const p = await person(t, { "/": `<h1>Form</h1><input id=x autofocus onkeydown="for (const end = Date.now() + 25000; Date.now() < end;); fetch('/late')">` }), b = p.browsers
    const d = await b.act("nova", "c1", { do: "open", address: "http://site.test/" }), begun = Date.now()
    const key = b.act("nova", "c1", { do: "key", key: "a", page: d.page!.number })
    await pause(300)
    await b.takeOver("nova", "c1")
    const took = Date.now() - begun
    assert.equal(await b.input("nova", "c1", { do: "go", address: "http://site.test/two" }), true)
    await until("the other page", () => p.web.seen.includes("/two"))
    assert.ok(Date.now() - begun < 24_000, `the page was still hanging, ${Date.now() - begun} ms after that. Until the person had it or gave it back: ${took} ms`)
    await b.handBack("nova", "c1")
    assert.equal((await key).done, "unknown")
    await pause(begun + 27_000 - Date.now())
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

  test("a bot waits for as long as the person has it, says so, and hears that they still do once it is let go", { tags: ["browser.takeover"] }, async (t) => {
    const p = await person(t, { "/": "<h1>One</h1>" }), b = p.browsers, go = new AbortController(), said: (Waits | null)[] = []
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.takeOver("nova", "c1")
    const first = b.act("nova", "c1", { do: "read" }, go.signal, (on) => { said.push(on) })
    await until("word of it", () => said.length)
    go.abort()
    const d = await first
    assert.deepEqual([d.done, d.waits, d.page, said], ["no", true, undefined, ["person", null]])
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

  test("a page that asks for words gets them, and pasted lines don't send a form", { skip: inApp && "Electron has no prompt()" }, async (t) => {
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
    await b.watch("nova", "c1", async (x) => { slow.push(x); const n = quick.length; await until("more pictures", () => quick.length >= n + 4 || end.signal.aborted) }, end.signal) // slow beside the other, however fast this computer draws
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

  /** How large the picture itself is. */
  const dots = (jpeg: Buffer): [number, number] => { for (let i = 2; ; i += 2 + jpeg.readUInt16BE(i + 2)) if (jpeg[i + 1]! >= 0xc0 && jpeg[i + 1]! <= 0xc2) return [jpeg.readUInt16BE(i + 7), jpeg.readUInt16BE(i + 5)] }
  const large = (p: Picture | undefined) => p?.jpeg && [p.width, p.height, ...dots(p.jpeg)].join()
  const apart = { skip: inApp && "There a page is as large as its place in the window", tags: ["browser.sharp"] }

  test("the page takes the size that it is shown in, and its picture is as sharp as that screen", apart, async (t) => {
    const p = await person(t, { "/": "<h1 id=x></h1><script>onresize=()=>x.textContent=innerWidth+' by '+innerHeight</script>" }), b = p.browsers, seen: Picture[] = [], end = new AbortController()
    const { page } = await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.watch("nova", "c1", (x) => void seen.push(x), end.signal)
    await until("a picture", () => large(seen.at(-1)) === "1280,800,1280,800")
    await b.size("nova", "c1", { width: 900, height: 1100, sharp: 1.5 })
    await until("a sharp one", () => large(seen.at(-1)) === "900,1100,1350,1650")
    // No narrower than a window can be: then it is shown smaller, and has no more dots than are seen.
    await b.size("nova", "c1", { width: 400, height: 600, sharp: 2 })
    await until("a narrow one", () => large(seen.at(-1)) === "500,750,800,1200")
    // Also on a screen with more than 4K has.
    await b.size("nova", "c1", { width: 5120, height: 2880, sharp: 1 })
    await until("a large one", () => large(seen.at(-1)) === "5120,2880,5120,2880")
    await b.size("nova", "c1", { width: 900, height: 1100, sharp: 1.5 })
    // The bot's own numbers still count, and nothing counts as another page.
    let d = await b.act("nova", "c1", { do: "read" })
    for (const end = Date.now() + 20_000; !/900 by 1100/.test(d.page!.text) && Date.now() < end; d = await b.act("nova", "c1", { do: "read" })) await pause(100) // a busy page hears of it later
    assert.match(d.page!.text, /900 by 1100/)
    assert.equal(d.page!.number, page!.number)
    end.abort()
  })

  test("each tab takes the size when it comes to the front, whoever opened it, and the usual one once nobody watches", apart, async (t) => {
    const p = await person(t, { "/": "<h1 id=x></h1><script>(onresize=()=>x.textContent=innerWidth+' by '+innerHeight)()</script>" }), b = p.browsers, seen: Picture[] = [], end = new AbortController()
    await b.watch("nova", "c1", (x) => void seen.push(x), end.signal)
    await b.size("nova", "c1", { width: 900, height: 1100, sharp: 1 }) // no page is there yet
    await b.takeOver("nova", "c1")
    await b.input("nova", "c1", { do: "go", address: "http://site.test/" })
    await until("the first tab", () => seen.at(-1)?.tab === 1 && /site/.test(seen.at(-1)!.address) && large(seen.at(-1)) === "900,1100,900,1100")
    await b.input("nova", "c1", { do: "new" })
    await until("another", () => seen.at(-1)?.tab === 2 && large(seen.at(-1)) === "900,1100,900,1100")
    await b.size("nova", "c1", { width: 1000, height: 700, sharp: 1 })
    await until("its new size", () => large(seen.at(-1)) === "1000,700,1000,700")
    await b.input("nova", "c1", { do: "tab", tab: 1 })
    await until("the first again", () => seen.at(-1)?.tab === 1 && large(seen.at(-1)) === "1000,700,1000,700")
    end.abort()
    await b.handBack("nova", "c1")
    let d = await b.act("nova", "c1", { do: "read" })
    for (const end = Date.now() + 20_000; !/1280 by 800/.test(d.page!.text) && Date.now() < end; d = await b.act("nova", "c1", { do: "read" })) await pause(100)
    assert.match(d.page!.text, /1280 by 800/)
  })

  const noise = "<body style='margin:0'><canvas id=x width=4000 height=3000 style='width:2000px'></canvas><script>const c=x.getContext('2d'),d=c.createImageData(4000,3000);for(let i=0;i<d.data.length;i++)d.data[i]=i%4==3?255:Math.random()*256;c.putImageData(d,0,0)</script>"
  test("a picture with much detail keeps all of its dots", apart, async (t) => {
    const p = await person(t, { "/": noise }), b = p.browsers, seen: Picture[] = [], end = new AbortController()
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.size("nova", "c1", { width: 2000, height: 1500, sharp: 2 })
    await b.watch("nova", "c1", (x) => void seen.push(x), end.signal)
    await until("all of it", () => { const x = seen.at(-1)?.jpeg; return x && dots(x)[0] === 4000 && x.length > 5 << 20 })
    end.abort()
  })

  test("the page stays as it is while its bot does something, and takes the size after that", apart, async (t) => {
    const go = Promise.withResolvers<void>()
    const p = await person(t, async (q, r) => { if (q.url === "/held") await go.promise; r.end(`<script>onresize=()=>fetch("/resized")</script><button onclick="fetch('/held')">Wait</button>`) }), b = p.browsers, seen: Picture[] = [], end = new AbortController()
    const { page } = await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.watch("nova", "c1", (x) => void seen.push(x), end.signal)
    const click = b.act("nova", "c1", { do: "click", ref: ref(page!.text, /Wait/), page: page!.number })
    await until("the step", () => p.web.seen.includes("/held"))
    await b.size("nova", "c1", { width: 900, height: 1100, sharp: 1 })
    await pause(500)
    assert.ok(!p.web.seen.includes("/resized"))
    go.resolve()
    assert.equal((await click).done, "yes")
    await until("its size", () => p.web.seen.includes("/resized") && large(seen.at(-1)) === "900,1100,900,1100")
    end.abort()
  })

  test("a slow connection gets rougher pictures while the page moves, and a sharp one once it rests", apart, async (t) => {
    const p = await person(t, { "/": `<h1 id=x></h1><script>let n=0;const t=setInterval(()=>{x.textContent=++n;if(n>120)clearInterval(t)},30)</script>` }), b = p.browsers, seen: Picture[] = [], end = new AbortController()
    await b.size("nova", "c1", { width: 1000, height: 800, sharp: 2 })
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.watch("nova", "c1", async (x) => { seen.push(x); await pause(300) }, end.signal)
    await until("a rougher one", () => large(seen.at(-1)) === "1000,800,1000,800")
    await until("a sharp one", () => large(seen.at(-1)) === "1000,800,2000,1600", 20_000)
    await pause(1500)
    assert.equal(large(seen.at(-1)), "1000,800,2000,1600")
    end.abort()
  })

  test("a picture for the bot costs no more when its page is shown larger", { ...apart, tags: ["browser.look"] }, async (t) => {
    const p = await person(t, { "/": "<body style='background:red'><h1>Large</h1>" }), b = p.browsers, end = new AbortController()
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.watch("nova", "c1", () => {}, end.signal)
    await b.size("nova", "c1", { width: 1600, height: 1600, sharp: 2 })
    let picture: Done["picture"]
    await until("a picture", async () => (picture = (await b.act("nova", "c1", { do: "look" })).picture), 60_000) // a busy computer can need longer for one this large than an action waits
    assert.deepEqual([picture!.width, picture!.height, ...dots(Buffer.from(picture!.jpeg, "base64"))], [1012, 1012, 1012, 1012])
    end.abort()
  })

  test("whoever looks again never gets a picture from before, when the page may have been another one", async (t) => {
    const p = await person(t, { "/": "<body style='background:red'>", "/other": "<body style='background:blue'>" }), b = p.browsers, end = new AbortController()
    const first: Picture[] = [], again: Picture[] = []
    const { page } = await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.watch("nova", "c1", (x) => void first.push(x), end.signal)
    await until("a picture", () => first.some((x) => x.jpeg))
    end.abort()
    await b.act("nova", "c1", { do: "open", address: "http://site.test/other", page: page!.number })
    const later = new AbortController(), old = first.findLast((x) => x.jpeg)!.jpeg!
    await b.watch("nova", "c1", (x) => void again.push(x), later.signal)
    await until("a new picture", () => again.some((x) => x.jpeg))
    later.abort()
    assert.ok(again.every((x) => !x.jpeg?.equals(old)))
    // A page on which nothing moves is pictured again too.
    const last = new AbortController(), still: Picture[] = []
    await b.watch("nova", "c1", (x) => void still.push(x), last.signal)
    await until("a picture of the same", () => still.some((x) => x.jpeg))
    last.abort()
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

  test("a killed browser leaves its action unknown, and the next one starts anew", { skip: inApp && "It ends with the app", tags: ["browser.use"] }, async (t) => {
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
    const p = await person(t, { "/": "<h1>One</h1>" })
    await p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await p.browsers.takeOver("nova", "c1")
    await p.browsers.close()
    const b = p.open()
    assert.equal(b.turn("nova", "c1"), "person")
    const said: (Waits | null)[] = [], read = b.act("nova", "c1", { do: "read" }, undefined, (on) => { said.push(on) })
    await until("that it waits", () => said.length)
    await b.handBack("nova", "c1")
    assert.match((await read).page!.text, /One/)
  })

  test("two that start together get their turn when only one can run", async (t) => {
    const p = await person(t, { "/": "<h1>One</h1>" }, { most: 1, restMs: 0 }), b = p.browsers
    const all = await Promise.all(["nova", "remy"].map((bot) => b.act(bot, "c1", { do: "open", address: "http://site.test/" })))
    assert.deepEqual(all.map((d) => d.done), ["yes", "yes"])
    assert.equal(b.running().length, 1)
  })

  test("one that finds no room waits until there is some, and says so", { tags: ["browser.turns"] }, async (t) => {
    const p = await person(t, (q, r) => { if (q.url !== "/slow") r.end("<h1>One</h1>") }, { most: 1, restMs: 0 }), b = p.browsers, said: (Waits | null)[] = []
    const slow = b.act("nova", "c1", { do: "open", address: "http://site.test/slow" })
    await until("the page", () => p.web.seen.includes("/slow"))
    assert.equal((await b.act("remy", "c1", { do: "open", address: "http://site.test/" }, undefined, (on) => { said.push(on) })).done, "yes")
    assert.deepEqual(said, ["turn", null])
    await slow
  })

  test("one that was used a moment ago is let be until it has rested, and whoever waits is told only once", { tags: ["browser.turns"] }, async (t) => {
    const p = await person(t, { "/": "<h1>One</h1>" }, { most: 1, restMs: 2000 }), b = p.browsers, address = "http://site.test/", said: (Waits | null)[] = [], begun = Date.now()
    await b.act("nova", "c1", { do: "open", address })
    const second = b.act("remy", "c1", { do: "open", address }), third = b.act("mira", "c1", { do: "open", address }, undefined, (on) => { said.push(on) })
    assert.equal((await second).done, "yes")
    assert.ok(Date.now() - begun >= 2000)
    assert.equal((await third).done, "yes")
    assert.deepEqual(said, ["turn", null])
  })

  test("one whose person is asked something is let be until they answered, or for as long as that may take", { tags: ["browser.turns", "browser.attach"] }, async (t) => {
    const p = await person(t, { "/": "<h1>One</h1>" }, { most: 1, restMs: 200, holdMs: 4000 }), b = p.browsers, address = "http://site.test/", answered = new AbortController(), said: (Waits | null)[] = []
    await b.act("nova", "c1", { do: "open", address })
    const held = b.hold("nova", "c1", answered.signal), second = b.act("remy", "c1", { do: "open", address }, undefined, (on) => { said.push(on) })
    await pause(1500)
    assert.deepEqual(said, ["turn"])
    answered.abort()
    await held
    assert.equal((await second).done, "yes")
    const begun = Date.now()
    void b.hold("remy", "c1", new AbortController().signal)
    assert.equal((await b.act("nova", "c1", { do: "read" })).done, "yes")
    assert.ok(Date.now() - begun >= 4000)
  })

  test("two that wait one behind the other are both told in time, and one that was given up on doesn't start", { tags: ["browser.turns"] }, async (t) => {
    const p = await person(t, (q, r) => { if (q.url !== "/slow") r.end("<h1>One</h1>") }, { most: 1, restMs: 0 }), b = p.browsers, address = "http://site.test/", stop = new AbortController()
    const slow = b.act("nova", "c1", { do: "open", address: "http://site.test/slow" }), said: string[] = [], behind = b.act("mira", "c1", { do: "open", address }, stop.signal)
    stop.abort()
    await until("the page", () => p.web.seen.includes("/slow"))
    assert.match((await behind).why!, /stopped/)
    const begun = Date.now() // not before: how long a browser takes to start says nothing about the wait
    const both = ["remy", "sol"].map((bot) => b.act(bot, "c1", { do: "open", address }, undefined, (on) => { said.push(`${bot} ${on}`) }))
    await until("both to be told", () => said.length === 2)
    assert.ok(Date.now() - begun < 3700)
    await slow
    assert.deepEqual((await Promise.all(both)).map((d) => d.done), ["yes", "yes"])
    assert.ok(!b.running().includes("mira"))
  })

  test("only so many run at once, and the one that was idle longest makes room", async (t) => {
    const p = await person(t, { "/": "<h1>One</h1>" }, { most: 1, restMs: 0 }), b = p.browsers
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.act("remy", "c1", { do: "open", address: "http://site.test/" })
    assert.deepEqual(b.running(), ["remy"])
    assert.match((await b.act("nova", "c1", { do: "read" })).page!.text, /One/)
  })
})

describe("files", { ...real, tags: ["browser.files"] }, () => {
  const report = Buffer.from(Array.from({ length: 1_500_000 }, (_, i) => i * 7 % 251))
  const files = (q: import("node:http").IncomingMessage, r: import("node:http").ServerResponse) => {
    const as = (name: string) => r.setHeader("content-type", "application/octet-stream").setHeader("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
    if (q.url === "/report") return void as("März ☕.bin").end(report)
    if (q.url === "/slow") { as("slow.txt").write("one "); setTimeout(() => r.end("two"), 1500); return }
    if (q.url === "/endless") { as("endless.bin"); const more = () => { while (!r.destroyed && r.write(Buffer.alloc(1 << 20))); }; r.on("drain", more); return more() }
    if (q.url === "/sent") { const all: Buffer[] = []; q.on("data", (d) => all.push(d)).on("end", () => { const b = Buffer.concat(all).toString("latin1"); r.end(`<h1>Got ${b.length > 1_500_000 ? "all" : "little"} of ${Buffer.from(/filename="([^"]*)"/.exec(b)?.[1] ?? "", "latin1")}</h1>`) }); return }
    r.end(`<p><a href=/report>Report</a><p><a href=/slow>Slow</a><p><a href=/endless>Endless</a><form method=post action=/sent enctype=multipart/form-data><input type=file name=f aria-label="Your paper"><button>Send</button></form><button onclick="document.querySelector('input').click()">Pick one</button>`)
  }
  const whole = async (b: import("../src/index.ts").Browsers, id: string) => { const all: Buffer[] = []; await b.take("nova", "c1", id, async (p) => { all.push(p) }); return Buffer.concat(all) }

  test("what a page offers is there once, whole and with its name", async (t) => {
    const p = await person(t, files), b = p.browsers, { page } = await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    const d = await b.act("nova", "c1", { do: "click", ref: ref(page!.text, /Report/), page: page!.number })
    assert.deepEqual(d.files?.map((f) => [f.name, f.size]), [["März ☕.bin", report.length]])
    assert.ok(report.equals(await whole(b, d.files![0]!.id)))
    await assert.rejects(whole(b, d.files![0]!.id))
    assert.equal((await b.act("nova", "c1", { do: "read" })).files, undefined)
    assert.deepEqual(fs.readdirSync(path.join(p.dir, "browser", "nova", "downloads")), [])
    // One that takes its time is waited for.
    let slow = await b.act("nova", "c1", { do: "click", ref: ref(page!.text, /Slow/), page: d.page!.number })
    // On a busy computer it can take longer than that, and comes with what the bot does next.
    for (const end = Date.now() + 30_000; !slow.files && Date.now() < end;) slow = await b.act("nova", "c1", { do: "read" })
    assert.equal((await whole(b, slow.files![0]!.id)).toString(), "one two")
    // An address that is a file itself, too.
    const direct = await b.act("nova", "c1", { do: "open", address: "http://site.test/report", page: d.page!.number })
    assert.deepEqual([direct.done, direct.files?.length], ["yes", 1])
  })

  test("one that is announced late, as on a busy computer, still comes with the click", { skip: inApp }, async (t) => {
    const p = await person(t, files, { start: async (bot, own) => {
      const context = await chromiumOf(p, bot, own)
      context.on("page", (page) => {
        const own = page as unknown as { emit(...a: unknown[]): boolean }, emit = own.emit.bind(own)
        own.emit = (...a) => (a[0] === "download" ? !!setTimeout(() => emit(...a), 800) : emit(...a))
      })
      return context
    } }), b = p.browsers, { page } = await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    assert.equal((await b.act("nova", "c1", { do: "click", ref: ref(page!.text, /Report/), page: page!.number })).files?.length, 1)
  })

  test("another chat or bot can't take it, and it goes with its chat", async (t) => {
    const p = await person(t, files), b = p.browsers, { files: got } = await b.act("nova", "c1", { do: "open", address: "http://site.test/report" }), { id } = got![0]!
    await assert.rejects(b.take("nova", "c2", id, async () => {}))
    await assert.rejects(b.take("mira", "c1", id, async () => {}))
    await b.dropChat("nova", "c1")
    assert.deepEqual(fs.readdirSync(path.join(p.dir, "browser", "nova", "downloads")), [])
  })

  test("one that is too large is given up on, and the bot hears of it", async (t) => {
    const p = await person(t, files, { mostFile: 3 << 20 }), d = await p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/endless" })
    assert.equal(d.files, undefined)
    assert.match(d.page?.text ?? d.why ?? "", /"endless.bin" is larger than 3 MB/)
    await until("nothing of it", () => fs.readdirSync(path.join(p.dir, "browser", "nova", "downloads")).length === 0)
  })

  test("ends when the disk fills up meanwhile, and the bot hears of it", async (t) => {
    const p = await person(t, files), real = fs.statfsSync
    let asked = 0
    t.mock.method(fs, "statfsSync", ((at: string) => { const s = real(at); if (!at.startsWith(p.dir)) return s /* the other tests run beside this one */; return asked++ ? { ...s, bsize: 4096, bavail: 1000 } : { ...s, bsize: 4096, bavail: 1 << 30 } }) as never)
    const d = await p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/endless" })
    assert.equal(d.files, undefined)
    assert.match(d.page?.text ?? d.why ?? "", /almost no room left/)
    await until("nothing of it", () => fs.readdirSync(path.join(p.dir, "browser", "nova", "downloads")).length === 0)
  })

  test("of too many at once some are kept, the bot hears it once, and nothing of the rest stays", async (t) => {
    const p = await person(t, (q, r) => { if (q.url!.startsWith("/f")) return void r.setHeader("content-disposition", "attachment; filename=f.txt").end("x"); r.end(`<script>for (let i = 0; i < 140; i++) setTimeout(() => { const f = document.createElement("iframe"); f.src = "/f" + i; document.body.append(f) }, i * 20)</script><p>Many</p>`) }), b = p.browsers
    const first = await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    const kept = () => fs.readdirSync(path.join(p.dir, "browser", "nova", "downloads")).length
    await until("the first hundred", () => kept() >= 100, 30_000)
    await pause(1500)
    const d = await b.act("nova", "c1", { do: "read" })
    assert.equal(d.files?.length, 100)
    // On a slow computer all of them came before the page was shown, so that answer said it.
    const told = [first, d].map((x) => x.page!.text.split("too many files").length - 1)
    assert.ok(Math.max(...told) === 1, `it was told ${told.join(" and ")} times`)
    await until("only those", () => fs.readdirSync(path.join(p.dir, "browser", "nova", "downloads")).length === 100)
  })

  test("a name is hidden as soon as it is known to be secret, and a browser with files waiting isn't stopped for another", async (t) => {
    const p = await person(t, (q, r) => { if (q.url!.startsWith("/f")) return void r.setHeader("content-disposition", "attachment; filename=walnut-42.txt").end("x"); r.end(`<a href=/f>Get</a><button onclick='document.body.insertAdjacentHTML("beforeend", "<input type=password value=walnut-42>")'>Sign in</button>`) }, { most: 1, restMs: 0 }), b = p.browsers
    const { page } = await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    const early = await b.act("nova", "c1", { do: "click", ref: ref(page!.text, /Get/), page: page!.number })
    assert.deepEqual(early.files?.map((f) => f.name), ["walnut-42.txt"])
    const other = new AbortController(), waits = b.act("mira", "c2", { do: "open", address: "http://site.test/" }, other.signal)
    await pause(1500)
    const now = (await b.act("nova", "c1", { do: "read" })).page!, late = await b.act("nova", "c1", { do: "click", ref: ref(now.text, /Sign in/), page: now.number })
    assert.deepEqual(late.files?.map((f) => f.name), ["[hidden].txt"])
    assert.deepEqual(await b.take("nova", "c1", early.files![0]!.id, async () => {}), ["walnut-42"], "what must not be read in it")
    assert.equal((await waits).done, "yes")
  })

  test("the bot hears that the person has the browser, also if they took it while a file came", async (t) => {
    const p = await person(t, (q, r) => { if (q.url !== "/slow") return void r.end("<a href=/slow>Slow</a>"); r.setHeader("content-disposition", "attachment; filename=slow.txt").write("one "); setTimeout(() => r.end("two"), 9000).unref() }), b = p.browsers, { page } = await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    const go = new AbortController(), slow = b.act("nova", "c1", { do: "click", ref: ref(page!.text, /Slow/), page: page!.number }, go.signal, (on) => { if (on === "person") go.abort() })
    await until("the file", () => p.web.seen.includes("/slow"))
    await pause(6000) // the click itself is done by then
    await b.takeOver("nova", "c1")
    const d = await slow
    assert.deepEqual([d.waits, d.page], [true, undefined], d.why)
  })

  test("nothing that the person downloads while they have it reaches the bot", async (t) => {
    const p = await person(t, files), b = p.browsers
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.takeOver("nova", "c1")
    await b.input("nova", "c1", { do: "go", address: "http://site.test/report" })
    await pause(500)
    await b.handBack("nova", "c1")
    const d = await b.act("nova", "c1", { do: "read" })
    assert.deepEqual([d.files, /März/.test(d.page!.text)], [undefined, false])
    await until("it to be gone", () => !fs.readdirSync(path.join(p.dir, "browser", "nova", "downloads")).length)
  })

  test("a file that the person asked for and that comes once the bot has the browser again doesn't reach it either", async (t) => {
    const p = await person(t, (q, r) => q.url === "/late" ? void setTimeout(() => r.writeHead(302, { location: "/report" }).end(), 1500) : files(q, r)), b = p.browsers
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.takeOver("nova", "c1")
    await b.input("nova", "c1", { do: "go", address: "http://site.test/late" })
    await until("the file", () => p.web.seen.includes("/late"))
    await b.handBack("nova", "c1")
    // Having it once more in between doesn't change whose it is.
    await b.takeOver("nova", "c1")
    await b.handBack("nova", "c1")
    await pause(3000)
    const d = await b.act("nova", "c1", { do: "read" })
    assert.deepEqual([d.files, /März/.test(d.page!.text)], [undefined, false])
    await until("it to be gone", () => !fs.readdirSync(path.join(p.dir, "browser", "nova", "downloads")).length)
    // The same file is the bot's once it asks for it itself.
    const own = await b.act("nova", "c1", { do: "open", address: "http://site.test/late", page: d.page!.number })
    assert.deepEqual(own.files?.map((f) => f.name), ["März ☕.bin"], own.why)
  })

  test("a file that the person asked for stays theirs also when the bot asks for the same one in another tab meanwhile", async (t) => {
    // The person's is let through once both wait, and the bot's only after that one got there.
    let came = 0
    const waiting: (() => void)[] = []
    const p = await person(t, (q, r) => q.url === "/late" ? void waiting.push(() => r.writeHead(302, { location: "/report" }).end()) : q.url === "/report" ? void r.writeHead(200, { "content-disposition": `attachment; filename="${came++ ? "bot" : "person"}.txt"` }).end("x") : files(q, r)), b = p.browsers
    const { page } = await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.takeOver("nova", "c1")
    await b.input("nova", "c1", { do: "go", address: "http://site.test/late" })
    await until("the file", () => p.web.seen.includes("/late"))
    await b.handBack("nova", "c1")
    // Reading would wait for the person's. Taking it over and giving it back made two new pages of it.
    const opens = b.act("nova", "c1", { do: "open", tab: "new", address: "http://site.test/late", page: page!.number + 2 })
    // It gives the person's page 20 seconds to come first.
    await until("both", () => waiting.length === 2, 60_000)
    waiting[0]!()
    await until("the person's", () => came === 1)
    waiting[1]!()
    const own = await opens
    await until("the bot's", () => came === 2)
    // A busy computer can take long to say that it came.
    const all = [own], names = () => [...new Set(all.flatMap((x) => x.files ?? []).map((f) => f.name))]
    await pause(1000)
    for (const end = Date.now() + 30_000; all.push(await b.act("nova", "c1", { do: "read" })), !names().length && Date.now() < end;) await pause(200)
    assert.deepEqual(names(), ["bot.txt"], JSON.stringify(all.slice(0, 5)))
  })

  test("a file that the person asked for stays theirs also when the bot asks for the same one in another part of the page", async (t) => {
    // Each is let through by hand: the bot's first, and the person's once the bot heard of that.
    const waiting: (() => void)[] = []
    const p = await person(t, (q, r) => {
      if (q.url === "/same") { const who = waiting.length ? "bot" : "person"; return void waiting.push(() => r.writeHead(200, { "content-disposition": `attachment; filename="${who}.txt"` }).end("x")) }
      r.end(`<input aria-label=Name oninput="a.src = '/same'"><button onclick="b.src = '/same'">Get it</button><iframe id=a></iframe><iframe id=b></iframe>`)
    }), b = p.browsers, told = /both asked for.*new tab/
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.takeOver("nova", "c1")
    await b.input("nova", "c1", { do: "key", key: "Tab" })
    await b.input("nova", "c1", { do: "text", text: "x" })
    await until("the person's", () => waiting.length === 1)
    await b.handBack("nova", "c1")
    const files: string[] = [], act = async (a: Parameters<typeof b.act>[2]) => { const d = await b.act("nova", "c1", a); files.push(...(d.files ?? []).map((f) => f.name)); return d }
    const { page } = await act({ do: "read" }), click = act({ do: "click", ref: ref(page!.text, /Get it/), page: page!.number })
    await until("the bot's", () => waiting.length === 2)
    waiting[1]!()
    let d = await click
    const hears = async () => { for (const end = Date.now() + 30_000; !told.test(d.page?.text ?? "");) { assert.ok(Date.now() < end, "it hears nothing"); d = await act({ do: "read" }) } }
    await hears()
    // It hears of the other one too, which comes while the person has the browser again.
    await b.takeOver("nova", "c1")
    waiting[0]!()
    await pause(1000)
    await b.handBack("nova", "c1")
    d = await act({ do: "read" })
    await hears()
    assert.deepEqual(files, [])
    // Its own comes as it was told.
    const own = act({ do: "open", tab: "new", address: "http://site.test/same", page: d.page!.number })
    await until("its own", () => waiting.length === 3)
    waiting[2]!()
    await own
    assert.deepEqual(files, ["bot.txt"])
  })

  const give = async (b: import("../src/index.ts").Browsers) => { for (let from = 0; from < report.length; from += 1 << 19) await b.give("nova", "c1", { id: "f1", name: "Zürich.pdf", type: "application/pdf", size: report.length }, from, report.subarray(from, from + (1 << 19))) }
  for (const [how, line] of [["field", /Your paper/], ["button that opens one", /Pick one/]] as const) test(`a file is given to a page by its ${how}`, { tags: ["browser.attach"] }, async (t) => {
    const p = await person(t, files), b = p.browsers, { page } = await b.act("nova", "c1", { do: "open", address: "http://site.test/" }), n = page!.number, at = { do: "attach", ref: ref(page!.text, line), page: n } as const
    // First only which site it would be. Nothing is pressed for that.
    const would = await b.act("nova", "c1", at)
    assert.deepEqual(would, { done: "yes", site: "http://site.test" })
    assert.match((await b.act("nova", "c1", { ...at, file: "f1", site: "http://site.test" })).why!, /didn't arrive/)
    // What was brought is for one try only, whatever came of it.
    const tries = async (more: object) => { await give(b); return b.act("nova", "c1", { ...at, file: "f1", site: "http://site.test", ...more }) }
    for (const site of ["http://other.test", "site.test"]) assert.match((await tries({ site })).why!, /another site/)
    // Not by a number from before, as with everything else.
    assert.equal((await tries({ page: n - 1 })).done, "no")
    assert.match((await b.act("nova", "c1", { ...at, file: "f1", site: "http://site.test" })).why!, /didn't arrive/)
    const d = await tries({})
    assert.equal(d.done, "yes", d.why)
    const sent = await b.act("nova", "c1", { do: "click", ref: ref(page!.text, /Send/), page: n })
    assert.match(sent.page!.text, /Got all of Zürich\.pdf/)
  })

  test("the site that gets a file is the one whose part of the page asks for it", { tags: ["browser.attach"] }, async (t) => {
    const p = await person(t, (q, r) => r.setHeader("content-type", "text/html").end(q.headers.host === "other.test" ? "<input type=file aria-label='Your paper'>" : "<h1>Shop</h1><iframe src='http://other.test/'></iframe><iframe srcdoc=\"<input type=file aria-label='Own paper'>\"></iframe><iframe src=\"data:text/html,<input type=file aria-label='Loose paper'>\"></iframe>"))
    const b = p.browsers, { page } = await b.act("nova", "c1", { do: "open", address: "http://site.test/" }), site = async (line: RegExp) => (await b.act("nova", "c1", { do: "attach", ref: ref(page!.text, line), page: page!.number })).site
    assert.deepEqual([await site(/Your paper/), await site(/Own paper/), await site(/Loose paper/)], ["http://other.test", "http://site.test", undefined])
  })

  test("a part of a page that goes elsewhere by itself never counts as the page around it", { tags: ["browser.attach"] }, async (t) => {
    const field = (name: string) => `<input type=file aria-label='${name} paper'>`, scripts: Record<string, string> = {
      "/data": `location = "data:text/html,${field("Data")}"`,
      "/blob": `location = URL.createObjectURL(new Blob(["${field("Blob")}"], { type: "text/html" }))`,
      "/blank": "location = 'about:blank'",
      // Another of the same site writes into the one that is blank now.
      "/writes": `setInterval(() => { try { const d = parent.frames.blank.document; if (d.URL === "about:blank" && !d.body.innerHTML) d.body.innerHTML = "${field("Blank")}" } catch {} }, 50)`,
    }
    const p = await person(t, (q, r) => r.setHeader("content-type", "text/html").end(q.headers.host === "other.test" ? `<script>${scripts[q.url!]}</script>`
      : `<h1>Shop</h1>${Object.keys(scripts).map((s) => `<iframe name=${s.slice(1)} src='http://other.test${s}'></iframe>`).join("")}<iframe name=own></iframe><script>frames.own.document.body.innerHTML = "${field("Own")}"</script>`))
    const b = p.browsers
    let page = (await b.act("nova", "c1", { do: "open", address: "http://site.test/" })).page!
    await until("all of them", async () => { page = (await b.act("nova", "c1", { do: "read" })).page!; return ["Data", "Blob", "Blank", "Own"].every((x) => page.text.includes(`${x} paper`)) }).catch((e: Error) => { throw new Error(`${e.message}. The page said:\n${page.text}`) })
    const site = async (line: RegExp) => (await b.act("nova", "c1", { do: "attach", ref: ref(page.text, line), page: page.number })).site
    assert.deepEqual([await site(/Data paper/), await site(/Blob paper/), await site(/Blank paper/), await site(/Own paper/)], [undefined, "http://other.test", undefined, "http://site.test"])
  })

  test("a bot that presses what asks for a file hears how to give it one", { tags: ["browser.attach"] }, async (t) => {
    const p = await person(t, files), b = p.browsers, { page } = await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    assert.match((await b.act("nova", "c1", { do: "click", ref: ref(page!.text, /Pick one/), page: page!.number })).page!.text, /asks for a file\. `attach` gives it one/)
  })
})

describe("pictures for the bot", { ...real, tags: ["browser.look"] }, () => {
  const box = (y: number, css = "") => `style="position:absolute;left:20px;top:${y}px;width:300px;height:30px;margin:0;border:0;padding:0;background:rgb(255,220,0);color:red;${css}"`
  /** Says which color a picture has at some places. */
  const reader = `<p id=o></p><script>const i=new Image();i.onload=()=>{const c=document.createElement("canvas");c.width=i.width;c.height=i.height;const g=c.getContext("2d");g.drawImage(i,0,0);const r=[i.width+"x"+i.height];for(const y of location.search.slice(1).split(",")){const [a,b,d]=g.getImageData(300,+y,1,1).data;r.push(y+" "+(a<40&&b<40&&d<40?"black":a>200&&b>180&&d<80?"yellow":[a,b,d].join("/")))}o.textContent=r.join(", ")};i.src="/shot"</script>`
  /** It writes them once the picture is there. */
  async function colors(b: Awaited<ReturnType<typeof person>>["browsers"], address: string): Promise<string> {
    let { text } = (await b.act("mira", "c9", { do: "open", address })).page!
    await until("the colors", async () => text.includes("1280x") || ({ text } = (await b.act("mira", "c9", { do: "read" })).page!, false))
    return text
  }

  test("it is what the screen shows, without what the bot must not read", { tags: ["browser.secrets"] }, async (t) => {
    let shot = ""
    const p = await person(t, (q, r) => {
      if (q.url === "/shot") return void r.setHeader("content-type", "image/jpeg").end(Buffer.from(shot, "base64"))
      if (q.url!.startsWith("/colors")) return void r.end(reader)
      if (q.url === "/in") return void r.end(`<input aria-label=Name ${box(20)}>`)
      if (q.url === "/frame") return void r.end(`<p ${box(0, "left:0")}>Hello Zelda-Quux</p>`)
      r.end(`<title>Map</title><p ${box(20)}>Nothing here</p><input autocomplete=cc-number value=4242424242424242 ${box(70)}><p ${box(120)}>Paid with <b>4242 4242</b> <i>4242 4242</i></p><p ${box(170)}>Signed in as zelda-quux, <b style="font-size:8px">zelda-quux</b></p><div id=h></div>
        <iframe src=/frame style="position:absolute;left:20px;top:270px;width:300px;height:30px;border:0"></iframe><script>h.attachShadow({mode:"open"}).innerHTML='<p ${box(220)}>zelda-quux</p>'</script>`)
    }), b = p.browsers
    await b.act("nova", "c1", { do: "open", address: "http://site.test/in" })
    await b.takeOver("nova", "c1")
    for (const how of ["down", "up"] as const) await b.input("nova", "c1", { do: how, x: 100, y: 35 })
    await b.input("nova", "c1", { do: "text", text: "Zelda-Quux" })
    await b.handBack("nova", "c1")
    await b.act("nova", "c1", { do: "open", address: "http://site.test/", page: (await b.act("nova", "c1", { do: "read" })).page!.number })
    const d = await b.act("nova", "c1", { do: "look" })
    assert.deepEqual([d.done, d.picture?.width, d.picture?.height], ["yes", 1280, 800], d.why)
    shot = d.picture!.jpeg
    assert.match(await colors(b, "http://site.test/colors?35,85,135,185,235,285"), /1280x800, 35 yellow, 85 black, 135 black, 185 black, 235 black, 285 black/)
  })

  test("what must not be read is painted over also in a box without a shape of its own, or in pieces of a long text", { tags: ["browser.secrets"] }, async (t) => {
    let shot = ""
    const p = await person(t, (q, r) => {
      if (q.url === "/shot") return void r.setHeader("content-type", "image/jpeg").end(Buffer.from(shot, "base64"))
      if (q.url!.startsWith("/colors")) return void r.end(reader)
      const long = "Many words here. ".repeat(200)
      r.end(`<input type=password value=walnut42 style="position:absolute;top:700px"><div ${box(20)}><span style="display:contents">walnut42</span></div><div>${`<i style="position:absolute;left:20px;top:400px;width:300px">${long}</i>`}<b ${box(70)}>wal</b><b ${box(120)}>nut42</b></div><p ${box(170)}>Nothing here</p><div ${box(220)}><span style="display:contents">walnut42</span>${`<u style="position:absolute;left:0;top:500px;width:300px">${long}</u>`}</div><div>${"<i></i>".repeat(3000)}<u style="position:absolute;top:500px">${long}</u></div><div ${box(270)}><s style="display:block;height:30px">${long} wal</s><b>nut42</b></div><div>${`<i ${box(600, "overflow:hidden;color:rgb(255,220,0)")}>${long}</i>`}<b ${box(320)}>walnut42 or wal</b><b ${box(370)}>nut42</b></div>`)
    }), b = p.browsers
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    const d = await b.act("nova", "c1", { do: "look" })
    assert.equal(d.done, "yes", d.why)
    shot = d.picture!.jpeg
    assert.match(await colors(b, "http://site.test/colors?35,85,135,185,235,285,335,385,615"), /35 black, 85 black, 135 black, 185 yellow, 235 black, 285 black, 335 black, 385 black, 615 yellow/)
  })

  test("a page that is slow for a moment still has one", async (t) => {
    let tell: undefined | (() => void), busy = false
    const p = await person(t, (q, r) => {
      if (q.url === "/busy") { busy = true; return void r.end() }
      if (q.url === "/slow") { r.setHeader("content-type", "text/event-stream"); r.write(":\n\n"); tell = () => r.write("data: now\n\n"); return }
      r.end(`<h1>Map</h1><script>new EventSource("/slow").onmessage=()=>{const x=new XMLHttpRequest();x.open("GET","/busy",false);x.send();const end=Date.now()+2500;while(Date.now()<end);}</script>`)
    }), b = p.browsers
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await until("its line to the site", () => tell)
    tell!()
    await until("the page being busy", () => busy)
    const d = await b.act("nova", "c1", { do: "look" })
    assert.equal(d.done, "yes", d.why)
  })

  test("there is none while the person has the browser, or without a page", async (t) => {
    const p = await person(t, { "/": "<h1>Map</h1>" }), b = p.browsers
    assert.deepEqual(await b.act("nova", "c1", { do: "look" }), { done: "no", why: "No page is open." })
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await b.takeOver("nova", "c1")
    const looks = b.act("nova", "c1", { do: "look" })
    await pause(300)
    await b.handBack("nova", "c1")
    assert.equal((await looks).picture, undefined)
  })
})
