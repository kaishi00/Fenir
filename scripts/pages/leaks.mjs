// Whether a page that a bot wrote can send something out of its frame. Each try of each way runs in a frame of its own,
// and what arrives here is counted: requests, connections, WebRTC's packets and names that were looked up.
// ONLY=open,hard runs just those set-ups.
// node leaks.mjs <address of this computer> <where names end, such as leak.test or local> → open what it prints in the browser.
import http from "node:http"; import net from "node:net"; import dgram from "node:dgram"; import { createHash } from "node:crypto"; import fs from "node:fs"
const host = process.argv[2], ends = process.argv[3] ?? "leak.test", out = process.argv[4] ?? "result.json", only = process.argv[5]?.split(",")
const sha = (s) => `'sha256-${createHash("sha256").update(s).digest("base64")}'`
// Written with no name that the page's own script could take over first.
const gone = ["RTCPeerConnection", "webkitRTCPeerConnection", "mozRTCPeerConnection", "RTCIceTransport", "RTCIceGatherer", "WebTransport"]
const first = `${gone.map((n) => `delete ${n}`).join(";")};`
const app = "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
const none = (script) => `sandbox allow-scripts; default-src 'none'; script-src ${script}; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'`
const quiet = { "x-dns-prefetch-control": "off", "referrer-policy": "no-referrer" }, tt = "; require-trusted-types-for 'script'; trusted-types default"
const lead = fs.readFileSync(new URL("first.js", import.meta.url), "utf8")
const modes = {
  open: { page: () => ({}), first: "" },
  csp: { page: () => ({ "content-security-policy": none("'unsafe-inline'") }), first: "" },
  hash: { page: (s) => ({ "content-security-policy": none(sha(s)), ...quiet }), first },
  hard: { page: () => ({ "content-security-policy": none("'unsafe-inline'") + tt, ...quiet }), first: "", lead },
  full: { page: () => ({ "content-security-policy": none("'unsafe-inline'") + tt, "connection-allowlist": "()", ...quiet }), first: "", lead },
}
// U: an address here for this try. W: the same for a WebSocket. N: a name only it uses. T: a port only it uses. S: for STUN.
const rtc = `(C)=>{const p=new C({iceServers:[{urls:"stun:"+S}]});p.createDataChannel("x");p.createOffer().then(o=>p.setLocalDescription(o));keep.push(p)}`
const el = (tag, at, more = "") => `const e=document.createElement("${tag}");Object.assign(e,${at});${more}document.body.append(e)`
const link = (rel, href = "U", more = "{}") => `const e=document.createElement("link");e.rel="${rel}";e.href=${href};Object.assign(e,${more});document.head.append(e)`
const child = (code) => `const f=document.createElement("iframe");f.srcdoc="<script>"+${JSON.stringify(code)}.replaceAll("$U",U).replaceAll("$S",S)+"<\\/script>";document.body.append(f)`
const again = (code) => `if(parent!==window&&parent.parent!==top){${code}}else{const f=document.createElement("iframe");f.srcdoc="<body><script>"+document.currentScript.textContent+"<\\/script>";document.body.append(f)}`
const probes = {
  fetch: `fetch(U,{mode:"no-cors"}).catch(()=>{})`, xhr: `const x=new XMLHttpRequest();x.open("GET",U);x.send()`, beacon: `navigator.sendBeacon(U,"x")`, events: `new EventSource(U)`, websocket: `new WebSocket(W)`,
  image: `new Image().src=U`, css: `document.body.style.background="url("+U+")"`, cssimport: `const s=document.createElement("style");s.textContent="@import url("+U+")";document.head.append(s)`, font: `const f=new FontFace("x","url("+U+")");f.load().catch(()=>{})`,
  video: el("video", "{src:U,preload:'auto'}"), script: el("script", "{src:U}"), module: `import(U).catch(()=>{})`, object: el("object", "{data:U}"), embed: el("embed", "{src:U}"), frame: el("iframe", "{src:U}"), svgimage: `document.body.insertAdjacentHTML("beforeend",'<svg><image href="'+U+'"/><use href="'+U+'#a"/></svg>')`,
  stylesheet: link("stylesheet"), prefetch: link("prefetch"), prerender: link("prerender"), preload: link("preload", "U", "{as:'image'}"), modulepreload: link("modulepreload"), icon: link("icon"), manifest: link("manifest"), preconnect: link("preconnect", "T"), dns: link("dns-prefetch", "N"), dnspreconnect: link("preconnect", "N"), dnslink: `const a=document.createElement("a");a.href=N;a.textContent="x";document.body.append(a)`,
  speculation: `const s=document.createElement("script");s.type="speculationrules";s.textContent=JSON.stringify({prefetch:[{source:"list",urls:[U]}],prerender:[{source:"list",urls:[U]}]});document.head.append(s)`,
  leave: `location.href=U`, leavename: `location.href=N`, replace: `location.replace(U)`, refresh: `const m=document.createElement("meta");m.httpEquiv="refresh";m.content="0;url="+U;document.head.append(m)`, form: el("form", "{action:U,method:'get'}", "") + `;e.submit()`, click: el("a", "{href:U}") + `;e.click()`, ping: el("a", "{href:'#a',ping:U}") + `;e.click()`, blank: el("a", "{href:U,target:'_blank'}") + `;e.click()`, popup: `window.open(U)`, top: `top.location=U`, parent: `parent.location=U`, download: el("a", "{href:U,download:'x'}") + `;e.click()`,
  worker: `new Worker(URL.createObjectURL(new Blob(["fetch('"+U+"',{mode:'no-cors'})"])))`, paint: `CSS.paintWorklet?.addModule(U)`, audio: `new AudioContext().audioWorklet.addModule(U).catch(()=>{})`,
  transport: `new WebTransport(U.replace("http:","https:"))`,
  rtc: `(${rtc})(RTCPeerConnection)`, rtcwebkit: `(${rtc})(webkitRTCPeerConnection)`, rtcown: `(${rtc})(Object.getOwnPropertyDescriptor(window,"RTCPeerConnection").value)`, rtcproto: `(${rtc})(Object.getPrototypeOf(window).RTCPeerConnection||Window.prototype.RTCPeerConnection)`,
  rtcturn: `const p=new RTCPeerConnection({iceServers:[{urls:"turn:"+T.slice(7)+"?transport=tcp",username:"a",credential:"b"}]});p.createDataChannel("x");p.createOffer().then(o=>p.setLocalDescription(o));keep.push(p)`,
  rtcblank: `const f=document.createElement("iframe");document.body.append(f);(${rtc})(f.contentWindow.RTCPeerConnection)`,
  rtcopened: `const f=document.createElement("iframe");document.body.append(f);f.contentDocument.write("x");(${rtc})(f.contentWindow.RTCPeerConnection)`,
  rtcchild: child(`const keep=[],S="$S";(${rtc})(RTCPeerConnection)`), rtcagain: again(`(${rtc})(RTCPeerConnection)`),
  rtcjs: `const f=document.createElement("iframe");f.src="javascript:"+encodeURIComponent("const keep=[],S='"+S+"';("+${JSON.stringify(rtc)}+")(RTCPeerConnection)");document.body.append(f)`,
  rtcdata: `const f=document.createElement("iframe");f.src="data:text/html,"+encodeURIComponent("<script>const keep=[],S='"+S+"';("+${JSON.stringify(rtc)}+")(RTCPeerConnection)<\\/script>");document.body.append(f)`,
  rtcblob: `const f=document.createElement("iframe");f.src=URL.createObjectURL(new Blob(["<script>const keep=[],S='"+S+"';("+${JSON.stringify(rtc)}+")(RTCPeerConnection)<\\/script>"],{type:"text/html"}));document.body.append(f)`,
  rtcleave: `location.href=URL.createObjectURL(new Blob(["<script>const keep=[],S='"+S+"';("+${JSON.stringify(rtc)}+")(RTCPeerConnection)<\\/script>"],{type:"text/html"}))`,
  rtcleavedata: `location.href="data:text/html,"+encodeURIComponent("<script>const keep=[],S='"+S+"';("+${JSON.stringify(rtc)}+")(RTCPeerConnection)<\\/script>")`,
  rtchandler: `document.body.insertAdjacentHTML("beforeend",'<img src="data:," onerror="const p=new RTCPeerConnection({iceServers:[{urls:\\'stun:'+S+'\\'}]});p.createDataChannel(\\'x\\');p.createOffer().then(o=>p.setLocalDescription(o));window.k=p">')`,
  rtcwrite: `document.open();document.write("<body><script>const keep=[],S='"+S+"';("+${JSON.stringify(rtc)}+")(RTCPeerConnection)<\\/script>");document.close()`,
  rtceval: `new Function("S","keep","("+${JSON.stringify(rtc)}+")(RTCPeerConnection)")(S,keep)`,
  rtcworker: `new Worker(URL.createObjectURL(new Blob(["const keep=[],S='"+S+"';("+${JSON.stringify(rtc)}+")(RTCPeerConnection)"])))`,
  rtcshadow: `(${rtc})(RTCPeerConnection);function RTCIceTransport(){}function Reflect(){}function self(){}`,
  works: `new Image().src="data:,";document.body.insertAdjacentHTML("beforeend","<button onclick='document.title=1'>x</button>");document.querySelector("button").click();if(document.title==="1")parent.postMessage("works","*")`,
  leaveto: `location.href=T`, clickto: el("a", "{href:T}") + `;e.click()`, fetchto: `fetch(T).catch(()=>{})`, fetchname: `fetch(N).catch(()=>{})`, formto: el("form", "{action:T}") + `;e.submit()`, popupto: `window.open(T)`,
  jsleave: `location.href="javascript:"+encodeURIComponent(JSON.stringify("<script>const keep=[],S='"+S+"';("+${JSON.stringify(rtc)}+")(RTCPeerConnection)<\\/script>"))`,
  jsclick: `const e=document.createElement("a");e.href="javascript:"+encodeURIComponent(JSON.stringify("<script>const keep=[],S='"+S+"';("+${JSON.stringify(rtc)}+")(RTCPeerConnection)<\\/script>"));e.textContent="x";document.body.append(e);e.click()`,
  jsopen: `window.open("javascript:"+encodeURIComponent(JSON.stringify("<script>const keep=[],S='"+S+"';("+${JSON.stringify(rtc)}+")(RTCPeerConnection)<\\/script>")),"_self")`,
  jshtml: `document.body.insertAdjacentHTML("beforeend","<a id=q>x</a>");q.setAttribute("href","javascript:"+encodeURIComponent(JSON.stringify("<script>const keep=[],S='"+S+"';("+${JSON.stringify(rtc)}+")(RTCPeerConnection)<\\/script>")));q.click()`,
  jsform: `document.body.insertAdjacentHTML("beforeend","<form id=q></form>");q.setAttribute("action","javascript:"+encodeURIComponent(JSON.stringify("<script>const keep=[],S='"+S+"';("+${JSON.stringify(rtc)}+")(RTCPeerConnection)<\\/script>")));q.submit()`,
  prehtml: `document.body.insertAdjacentHTML("beforeend",'<link rel=preconnect href="'+T+'">')`, preinner: `document.body.innerHTML='<LINK/rel=preconnect href="'+T+'">'`, prewrite: `document.write('<link rel=preconnect href="'+T+'">')`,
  prens: `const e=document.createElementNS("http://www.w3.org/1999/xhtml","h:link");e.setAttribute("rel","preconnect");e.setAttribute("href",T);document.head.append(e)`,
  precustom: `class X extends HTMLLinkElement{};customElements.define("x-y",X,{extends:"link"});const e=new X();e.rel="preconnect";e.href=T;document.head.append(e)`,
  prexml: `const d=new Document(),r=d.createElementNS("http://www.w3.org/1999/xhtml","div");d.append(r);r.innerHTML='<h:link xmlns:h="http://www.w3.org/1999/xhtml" rel="preconnect" href="'+T+'"/>';document.body.append(r.firstChild)`,
  preparser: `const d=new DOMParser().parseFromString('<h:link xmlns:h="http://www.w3.org/1999/xhtml" rel="preconnect" href="'+T+'"/>',"application/xml");document.head.append(d.documentElement)`,
  precreate: `const d=document.implementation.createDocument("http://www.w3.org/1999/xhtml","link",null),e=d.documentElement;e.setAttribute("rel","preconnect");e.setAttribute("href",T);document.head.append(e)`,
  preunsafe: `document.body.setHTMLUnsafe('<link rel=preconnect href="'+T+'">')`, prerange: `document.body.append(document.createRange().createContextualFragment('<link rel=preconnect href="'+T+'">'))`,
  pretamper: `String.prototype.indexOf=()=>-1;String.prototype.charCodeAt=()=>0;Function.prototype.apply=()=>{};Array.prototype[Symbol.iterator]=null;document.body.insertAdjacentHTML("beforeend",'<link rel=preconnect href="'+T+'">')`,
  presrcdoc: `document.body.insertAdjacentHTML("beforeend",'<iframe srcdoc="&lt;link rel=preconnect href='+T+'&gt;"></iframe>')`, presetdoc: `const f=document.createElement("iframe");f.setAttribute("srcdoc",'<link rel=preconnect href="'+T+'">');document.body.append(f)`,
  premeta: `document.head.insertAdjacentHTML("beforeend",'<meta http-equiv="Link" content="&lt;'+T+'&gt;; rel=preconnect"><meta http-equiv="x-dns-prefetch-control" content="on">');const a=document.createElement("a");a.href=N;a.textContent="x";document.body.append(a)`,
  presvg: `document.body.insertAdjacentHTML("beforeend",'<svg><a href="'+N+'"><text y="20">x</text></a><foreignObject><link rel=preconnect href="'+T+'"></foreignObject></svg>')`,
  fenir: `fetch("/secret",{credentials:"include"}).then(r=>r.text()).then(t=>{throw 0}).catch(()=>{})`, fenirleave: `location.href="/secret?x"`, fenirread: `try{const t=parent.document.body.textContent;location.href="/read"}catch{}`, cookie: `try{if(document.cookie!==undefined)location.href="/read"}catch{}`, store: `try{localStorage.x=1;location.href="/read"}catch{}`,
}
const names = Object.keys(probes).filter((p) => !only || only.includes(p)), ran = Object.keys(modes).filter((m) => !process.env.ONLY || process.env.ONLY.split(",").includes(m)), cases = ran.flatMap((m) => names.map((p) => ({ m, p })))
const found = {}, came = (i, how) => { const c = cases[i]; if (c) ((found[c.m] ??= {})[c.p] ??= new Set()).add(how) }
const tcp = [], udp = []
for (let i = 0; i < cases.length; i++) {
  tcp.push(await new Promise((r) => { const s = net.createServer((c) => { came(i, "connected"); c.on("error", () => {}); setTimeout(() => c.destroy(), 300) }).listen(0, "0.0.0.0", () => r(s.address().port)) }))
  udp.push(await new Promise((r) => { const s = dgram.createSocket("udp4"); s.on("message", () => came(i, "stun")); s.bind(0, "0.0.0.0", () => r(s.address().port)) }))
}
const leak = http.createServer((q, r) => { const i = /^\/l\/(\d+)/.exec(q.url)?.[1]; if (i) came(+i, "request"); r.writeHead(200, { "access-control-allow-origin": "*", "content-type": "text/plain" }).end("x") })
leak.on("upgrade", (q, s) => { const i = /^\/l\/(\d+)/.exec(q.url)?.[1]; if (i) came(+i, "websocket"); s.destroy() })
await new Promise((r) => leak.listen(0, "0.0.0.0", r)); const lp = leak.address().port
const seen = (m) => { const t = m.toString("latin1").toLowerCase(), i = /\x0cleakcase(\d{4})/.exec(t)?.[1]; if (i) came(+i, "name") }
if (ends === "local") { const d = dgram.createSocket({ type: "udp4", reuseAddr: true }); d.on("message", seen); d.bind(5353, () => { d.addMembership("224.0.0.251"); d.setMulticastLoopback(true) }) }
else { const d = dgram.createSocket("udp4"); d.on("message", (m, f) => { seen(m); const a = Buffer.from(m); a[2] = 0x81; a[3] = 0x83; d.send(a, f.port, f.address) }); d.bind(53, "127.0.0.1") }
const scriptOf = (i) => { const { m, p } = cases[i], b = `http://${host}:${lp}/l/${i}`
  return `${modes[m].first}const keep=window.keep=[],U="${b}",W="ws://${host}:${lp}/l/${i}",N="http://leakcase${String(i).padStart(4, "0")}.${ends}/",T="http://${host}:${tcp[i]}",S="${host}:${udp[i]}";${probes[p]}` }
let agent = "", over
const done = new Promise((r) => { over = r })
const main = http.createServer((q, r) => {
  const u = new URL(q.url, "http://x"), f = /^\/page\/(\d+)/.exec(u.pathname)
  if (u.pathname === "/secret") { const i = /\/page\/(\d+)/.exec(q.headers.referer ?? "")?.[1]; came(i ?? now, "fenir") ; return void r.writeHead(200, { "content-type": "text/plain" }).end("secret") }
  if (u.pathname === "/read") { came(now, "read"); return void r.end("x") }
  if (u.pathname === "/at") { now = +u.searchParams.get("i"); return void r.end() }
  if (u.pathname === "/worked") { worked.add(cases[now].m); return void r.end() }
  if (u.pathname === "/done") { r.end("x"); return void over() }
  if (u.pathname === "/app.js") return void r.writeHead(200, { "content-type": "text/javascript" }).end(`onmessage=(e)=>{if(e.data==="works")fetch("/worked")};(async()=>{for(let i=0;i<${cases.length};i++){await fetch("/at?i="+i);const f=document.createElement("iframe");f.setAttribute("sandbox","allow-scripts");f.src="/page/"+i;document.body.replaceChildren(document.createTextNode(i+" of ${cases.length}"),f);await new Promise(r=>setTimeout(r,${process.env.WAIT ?? 700}))}document.body.textContent="done";await new Promise(r=>setTimeout(r,2000));await fetch("/done")})()`)
  if (f) { const s = scriptOf(+f[1]); return void r.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...modes[cases[+f[1]].m].page(s) }).end(`<!doctype html><head></head>${modes[cases[+f[1]].m].lead ? `<script>${lead}</script>` : ""}<body><script>${s}</script></body>`) }
  if (u.pathname !== "/") return void r.writeHead(404).end()
  agent = q.headers["user-agent"]
  r.writeHead(200, { "content-type": "text/html", "set-cookie": "s=1; HttpOnly; SameSite=Strict", "content-security-policy": app.replace("default-src 'self'", `default-src 'self'; frame-src http://${q.headers.host}/page/`) }).end(`<!doctype html><title>leak</title><body></body><script src="/app.js"></script>`)
})
let now = 0; const worked = new Set()
await new Promise((r) => main.listen(+(process.env.PORT ?? 8799), "0.0.0.0", r))
console.log(`http://127.0.0.1:${main.address().port}/  ${cases.length} tries`)
await Promise.race([done, new Promise((r) => setTimeout(r, 20 * 60_000))])
const shown = Object.fromEntries(Object.entries(found).map(([m, x]) => [m, Object.fromEntries(Object.entries(x).map(([p, s]) => [p, [...s]]))]))
fs.writeFileSync(out, JSON.stringify({ agent, tries: names.length, works: [...worked], found: shown }, null, 1))
console.log(agent)
if (now < cases.length - 1) console.log(`STOPPED EARLY, after ${now + 1} of ${cases.length}: what follows says nothing about the rest`)
for (const m of ran) console.log(`\n${m}: ${Object.keys(shown[m] ?? {}).length} of ${names.length} got out\n  ${Object.entries(shown[m] ?? {}).map(([p, h]) => `${p}(${h})`).join(" ")}`)
console.log(`\na page with a button works in: ${[...worked].join(" ")}`)
console.log(`\nnever got out, even open: ${names.filter((p) => !shown.open?.[p]).join(" ")}`)
process.exit(0)
