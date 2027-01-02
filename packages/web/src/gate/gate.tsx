// Getting in: a new server, signing in, an invitation, and a new password. The logo rests while
// you type and thinks while Fenir checks. On a new server its strokes light up as you go.
import { object, parseWeb, text } from "@fenir/protocol"
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react"
import { flushSync } from "react-dom"
import { Icon } from "../icon.tsx"
import { Mark, Word } from "../mark/mark.tsx"
import { codeToStart, come, dropStart, enter, firstStep, look, me, names, signOut, type Getting, type Me, waiting } from "../me.ts"
import { arrive, onPhone } from "../motion.ts"
import { moveOn } from "../newer.ts"
import { Old } from "../old.tsx"
import { go } from "../places.ts"
import { wordFor } from "../copy.ts"
import { ask, Refused } from "../server.ts"
import { Field, Password, shortest, Submit } from "./fields.tsx"
import { useWait } from "./wait.ts"
import { lift } from "./fly.ts"
import { rich, say } from "../words.ts"
import { Adder } from "../settings/adder.tsx"
import { room } from "../look/size.ts"

/** What a code is for, as the server says it. */
type Invited = { code: string; name: string; by?: string }
type Screen =
  | { at: "waiting" }
  | { at: "who" }
  /** `name`: undefined for someone who hasn't signed in here before. */
  | { at: "password"; name: string | undefined }
  | { at: "code" }
  | { at: "join"; invited: Invited }
  | { at: "dead" }
  | { at: "new" }
  | { at: "yourself" }
  /** Set up and signed in, and nothing answers yet. */
  | { at: "first"; me: Me }
  /** The last step: whether bots may search the web. */
  | { at: "web"; me: Me }

async function lookAt(code: string): Promise<Invited> {
  const x = object(await ask("POST", "/v1/join/look", { code }), "invitation")
  return { code, name: text(x.name, "name"), ...(x.kind === "invite" ? { by: text(x.by, "by") } : {}) }
}
/** The code in a link such as /join#abc. It stays behind the #, so the server's logs never hold it. */
export const codeInLink = () => (location.pathname === "/join" ? location.hash.slice(1) : "")

/** What was typed on the steps before the server is set up, for as long as this tab is open. Never the password. */
const typed = {
  get(): { code: string; name: string; on: boolean } {
    try { const x = object(JSON.parse(sessionStorage.getItem("fenir.set-up")!), "set-up"); return { code: text(x.code, "code"), name: text(x.name, "name"), on: x.on === true } } catch { return { code: "", name: "", on: false } }
  },
  set(x: { code: string; name: string; on: boolean }) { try { sessionStorage.setItem("fenir.set-up", JSON.stringify(x)) } catch { /* not allowed */ } },
  drop() { try { sessionStorage.removeItem("fenir.set-up") } catch { /* not allowed */ } },
}

const first = (now: Getting): Screen =>
  codeInLink() ? { at: "waiting" } : now.at === "begins" ? { at: now.step, me: now.me } : now.at !== "out" ? { at: "waiting" } : !now.setUp ? { at: codeToStart() || typed.get().on ? "yourself" : "new" } : names().length ? { at: "who" } : { at: "password", name: undefined }

export function Gate({ now }: { now: Getting }) {
  const gate = useRef<HTMLElement>(null), form = useRef<HTMLDivElement>(null), back = useRef(false)
  const [screen, setScreen] = useState(() => first(now)), [busy, setBusy] = useState<string>(), [problem, setProblem] = useState(""), [lost, setLost] = useState(false)
  // What is typed on one step of the set-up is still there on the other.
  const [setUp, setSetUp] = useState(() => ({ ...typed.get(), ...(codeToStart() ? { code: codeToStart() } : {}) }))
  const show = (to: Screen, o: { back?: boolean; problem?: string } = {}) => { back.current = !!o.back; setProblem(o.problem ?? ""); setScreen(to) }

  // The server said meanwhile who is here, or that nobody has set it up.
  useEffect(() => { if (!codeInLink()) show(first(now)) }, [now.at === "out" ? now.setUp : now.at])
  useEffect(() => {
    const code = codeInLink()
    if (!code) return
    let over = false, again: ReturnType<typeof setTimeout>
    const open = () => lookAt(code).then((invited) => { if (!over) { setLost(false); show({ at: "join", invited }) } }, (e) => {
      if (over) return
      if (e instanceof Refused && e.status < 500) { setLost(false); return show({ at: "dead" }) }
      setLost(true)
      again = setTimeout(open, 3000)
    })
    void open()
    return () => { over = true; clearTimeout(again) }
  }, [])
  useEffect(() => {
    if (screen.at === "new" || screen.at === "yourself") typed.set({ ...setUp, on: screen.at === "yourself" })
    else if (screen.at === "first" || screen.at === "web") typed.drop() // not where who is here isn't known yet
  }, [screen, setUp])
  // Between two steps nothing is half written, so a new version of the app can come in. What was wrong has to stay to be read.
  useEffect(() => {
    if (screen.at === "first" || screen.at === "web") firstStep.set(screen.me, screen.at)
    if (screen.at === "yourself" || screen.at === "first" || screen.at === "web") moveOn()
  }, [screen])
  const waits = now.at === "looking" && now.lost
  useEffect(() => {
    if (!waits) return
    const t = setInterval(() => void look(), 3000)
    return () => clearInterval(t)
  }, [waits])

  const was = useRef(screen)
  useLayoutEffect(() => {
    if (was.current !== screen) arrive(form.current!.firstElementChild, back.current ? -20 : 20)
    was.current = screen
    // On a phone the keyboard would cover what there is to read.
    const input = onPhone() ? null : form.current!.querySelector<HTMLElement>("input:not([readonly])")
    const to = input ?? form.current!.querySelector<HTMLElement>("h1")
    gate.current!.scrollTop = 0
    to?.focus({ preventScroll: true })
    to?.scrollIntoView({ block: "nearest" })
  }, [screen])

  /** Asks the server while the button says so. `f` gives who came in, if that's what it did. */
  async function check(says: string, f: () => Promise<Me | void>): Promise<Refused | undefined> {
    if (busy) return
    setBusy(says)
    setProblem("")
    try {
      const m = await f()
      if (m) goIn(m)
    } catch (e) {
      setProblem((e as Error).message)
      return e instanceof Refused ? e : undefined
    } finally { setBusy(undefined) }
  }
  function goIn(m: Me) {
    const land = lift(gate.current!)
    flushSync(() => {
      if (codeInLink()) history.replaceState(null, "", "/")
      dropStart()
      go({ id: "home" })
      typed.drop()
      enter(m)
    })
    land()
    moveOn()
  }
  // Nobody goes to another screen while the server lets someone in: that would be the wrong one's.
  const shared: Shared = { busy, problem, check, show: (to, o) => { if (!busy) show(to, o) } }
  const lit = screen.at === "new" ? ([0.13, 0.13] as const) : screen.at === "yourself" ? ([0.13, 1] as const) : ([1, 1] as const)

  return <main className="gate" ref={gate}>
    <div className="gate-word"><Word /></div>
    <div className="gate-in">
      <BigMark thinks={!!busy} lit={lit} />
      <div className="form" ref={form} aria-busy={!!busy}><div key={JSON.stringify(screen)}>
        {screen.at === "waiting" ? null
          : screen.at === "who" ? <Who {...shared} ended={now.at === "out" && now.ended} />
          : screen.at === "password" ? <SignIn {...shared} name={screen.name} />
          : screen.at === "code" ? <Code {...shared} />
          : screen.at === "join" ? <Join {...shared} invited={screen.invited} />
          : screen.at === "dead" ? <Dead show={show} now={now} />
          : screen.at === "new" ? <NewServer {...shared} code={setUp.code} onCode={(code) => setSetUp({ ...setUp, code })} />
          : screen.at === "first" ? <First {...shared} onAdded={() => firstStep.set(screen.me, "web")} onDone={() => show({ at: "web", me: screen.me })} />
          : screen.at === "web" ? <Web {...shared} me={screen.me} onDone={() => goIn(screen.me)} />
          : <Yourself {...shared} code={setUp.code} onCode={(code) => setSetUp({ ...setUp, code })} name={setUp.name} onName={(name) => setSetUp({ ...setUp, name })} />}
      </div></div>
    </div>
    <div className="gate-old"><Old /></div>
    <p className="gate-foot" role="status">{waits || lost ? rich("<b>No connection to Fenir.</b> This goes on when it’s back.", { b: (x: ReactNode) => <b>{x}</b> }) : ""}</p>
  </main>
}

const markWidth = () => Math.round(onPhone() ? Math.min(300, room().width * 0.74) : Math.min(room().height <= 700 ? 400 : 520, room().width * 0.44))
function BigMark({ thinks, lit }: { thinks: boolean; lit: readonly [number, number] }) {
  const width = useSyncExternalStore((f) => { addEventListener("resize", f); return () => removeEventListener("resize", f) }, markWidth)
  return <Mark sign={thinks ? "think" : "idle"} veil width={width} height={Math.round(width * 0.667)} lit={lit} />
}

type Shared = { busy: string | undefined; problem: string; check: (says: string, f: () => Promise<Me | void>) => Promise<Refused | undefined>; show: (to: Screen, o?: { back?: boolean; problem?: string }) => void }
const Title = ({ children }: { children: ReactNode }) => <h1 tabIndex={-1}>{children}</h1>
const Problem = ({ children }: { children: string }) => <p className="problem" role="alert">{children}</p>
/** For the browser's own list of passwords: whose it is. */
const Whose = ({ name }: { name: string }) => <input className="unseen" type="text" autoComplete="username" value={name} readOnly tabIndex={-1} aria-hidden="true" />
const submit = (f: () => void) => (e: FormEvent) => { e.preventDefault(); f() }

function Who({ show, ended }: Shared & { ended: boolean }) {
  return <>
    <Title>{say("Who’s here?")}</Title>
    {ended && <p className="muted">{say("This device was signed out. Your chats are safe in Fenir.")}</p>}
    <ul className="who">
      {names().map((n) => <li key={n}><button className="pick" onClick={() => show({ at: "password", name: n })}><span className="person large" data-letter={[...n][0]} /><b>{n}</b></button></li>)}
      <li><button className="pick" onClick={() => show({ at: "password", name: undefined })}><span className="person large"><Icon name="plus" /></span>{say("Someone else")}</button></li>
    </ul>
  </>
}

function SignIn({ busy, problem, check, show, name: known }: Shared & { name: string | undefined }) {
  const [name, setName] = useState(known ?? ""), [password, setPassword] = useState(""), [wait, setWait, over] = useWait(), [forgot, setForgot] = useState(false)
  const nameInput = useRef<HTMLInputElement>(null), passwordInput = useRef<HTMLInputElement>(null)
  async function send() {
    if (wait) return
    if (!name.trim()) return nameInput.current?.focus()
    if (!password) return passwordInput.current?.focus()
    const no = await check(say("Checking", "while a password or code is looked at"), () => come("/v1/sign-in", { name: name.trim(), password }))
    setWait(no?.wait ?? 0)
    if (no) passwordInput.current?.select()
  }
  return <form onSubmit={submit(send)}>
    <div className="heading">
      {known === undefined ? <Title>{say("Sign in")}</Title> : <><span className="person large" data-letter={[...known][0]} /><Title>{known}</Title></>}
      {names().length > 0 && <button type="button" className="text-button" onClick={() => show({ at: "who" }, { back: true })}>{known === undefined ? say("Back", "a button that leads to the page before") : say("Not you?")}</button>}
    </div>
    {known === undefined ? <Field label={say("Name", "of the person who signs in")} ref={nameInput} value={name} onChange={setName} autoComplete="username" autoCapitalize="words" spellCheck={false} /> : <Whose name={known} />}
    <Password label={say("Password", "of the person who signs in")} ref={passwordInput} value={password} onChange={setPassword} />
    <Problem>{over ? "" : problem}</Problem>
    <Submit busy={busy} wait={wait} beside={<button type="button" className="text-button" aria-expanded={forgot} onClick={() => setForgot(!forgot)}>{say("Forgot your password?")}</button>}>{say("Sign in")}</Submit>
    {forgot && <div className="forgot">
      <p className="muted">{say("It can only be reset on the server itself. Whoever looks after it runs this there, and gives you what it prints. That works once, for one hour.")}</p>
      <code tabIndex={0} dir="ltr">pnpm fenir-server reset-password {(known && wordFor(known)) ?? say("your-name", "stands for a name in a command, without spaces")}</code>
      <button type="button" className="text-button" onClick={() => show({ at: "code" })}>{say("I have a code")}</button>
    </div>}
  </form>
}

function Code({ busy, problem, check, show }: Shared) {
  const [code, setCode] = useState(""), input = useRef<HTMLInputElement>(null)
  async function send() {
    const given = code.trim().replace(/^.*#/, "") // the server prints the end of a link
    if (!given) return input.current?.focus()
    if (await check(say("Checking", "while a password or code is looked at"), async () => {
      const invited = await lookAt(given).catch((e) => { throw e instanceof Refused && e.status === 403 ? new Refused(403, say("That code doesn’t work. A code works once, within an hour.")) : e })
      show({ at: "join", invited })
    })) input.current?.select()
  }
  return <form onSubmit={submit(send)}>
    <Title>{say("Your code")}</Title>
    <p className="muted">{say("The one the server printed for you.")}</p>
    <Field label={say("Code", "from an invite or the server")} ref={input} value={code} onChange={setCode} autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} />
    <Problem>{problem}</Problem>
    <Submit busy={busy} beside={<button type="button" className="text-button" onClick={() => show({ at: "password", name: undefined }, { back: true })}>{say("Back to signing in")}</button>}>{say("Continue", "a button that leads to the next page")}</Submit>
  </form>
}

/** Says what is still missing in a password that someone chooses. */
const tooShort = (password: string) => (password.length >= shortest ? "" : password ? say("Make it a little longer. A short sentence is easy to remember.") : say("Choose a password first."))

function Join({ busy, problem, check, show, invited: { code, name, by } }: Shared & { invited: Invited }) {
  const [password, setPassword] = useState(""), [missing, setMissing] = useState(""), input = useRef<HTMLInputElement>(null), here = me()
  async function send() {
    const no = tooShort(password)
    setMissing(no)
    if (no) return input.current?.focus()
    const refused = await check(by ? say("Joining", "while someone joins the household") : say("Saving", "while a new password is saved"), async () => {
      if (here && here.name !== name) await signOut()
      return come("/v1/join", { code, password })
    })
    if (refused?.status === 403) show({ at: "dead" }) // it was used or taken back meanwhile
  }
  return <form onSubmit={submit(send)}>
    <Title>{by ? say("{by} invited you, {name}", { by, name }) : say("A new password, {name}", { name })}</Title>
    <p className="muted">{by ? say("Fenir is the assistant for this household. You get bots and chats of your own, and in Fenir nobody else can open them, not even {by}.", { by }) : say("Your other devices are signed out when you save it. Your chats stay as they are.")}</p>
    {here && here.name !== name && <p className="muted">{say("{name} is signed in here now, and is signed out when you go on.", { name: here.name })}</p>}
    <Whose name={name} />
    <Password label={by ? say("Choose a password") : say("New password")} ref={input} value={password} onChange={setPassword} fresh />
    <Problem>{missing || problem}</Problem>
    <Submit busy={busy}>{by ? say("Join", "a button to join the household") : say("Save and sign in")}</Submit>
  </form>
}

function Dead({ show, now }: Pick<Shared, "show"> & { now: Getting }) {
  const here = me()
  const leave = () => { history.replaceState(null, "", "/"); if (here) location.reload(); else show(first(now), { back: true }) }
  return <>
    <Title>{say("This link doesn’t work")}</Title>
    <p className="muted">{say("A link works once, and only for a while. Ask whoever sent it for a new one.")}</p>
    <div className="submit"><button className="button" onClick={leave}>{here ? say("Open Fenir") : now.at === "out" && !now.setUp ? say("Set up Fenir") : say("Sign in instead")}</button></div>
  </>
}

/** Typing the code is the first of four. A link that has it leaves three. */
function Step({ n }: { n: number }) {
  const [linked] = useState(() => !!codeToStart())
  return <span className="small muted">{say("Step {n, number} of {all, number}", linked ? { n: n - 1, all: 3 } : { n, all: 4 })}</span>
}

function NewServer({ busy, problem, show, code, onCode }: Shared & { code: string; onCode: (code: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  return <form onSubmit={submit(() => (code.trim() ? show({ at: "yourself" }) : input.current?.focus()))}>
    <Title>{say("This Fenir is new")}</Title>
    <p className="muted">{say("The server shows a code in its window. Type it here, so only someone at the server can take it over.")}</p>
    <Field data-kept label={say("Set-up code")} ref={input} value={code} onChange={onCode} autoComplete="off" autoCapitalize="characters" spellCheck={false} />
    <Problem>{problem}</Problem>
    <Submit busy={busy} beside={<Step n={1} />}>{say("Continue", "a button that leads to the next page")}</Submit>
  </form>
}

function Yourself({ busy, problem, check, show, code, onCode, name, onName }: Shared & { code: string; onCode: (code: string) => void; name: string; onName: (name: string) => void }) {
  const [password, setPassword] = useState(""), [missing, setMissing] = useState(""), nameInput = useRef<HTMLInputElement>(null), input = useRef<HTMLInputElement>(null)
  async function send() {
    if (!name.trim()) return nameInput.current?.focus()
    const no = tooShort(password)
    setMissing(no)
    if (no) return input.current?.focus()
    const refused = await check(say("Checking", "while a password or code is looked at"), async () => show({ at: "first", me: await come("/v1/set-up", { code: code.trim(), name: name.trim(), password }) }))
    if (refused?.status !== 403) return
    if (codeToStart()) { dropStart(); onCode("") }
    show({ at: "new" }, { back: true, problem: refused.message }) // it was the code
    void look() // or someone else set it up meanwhile
  }
  return <form onSubmit={submit(send)}>
    <Title>{say("Who are you?")}</Title>
    <p className="muted">{say("You look after this Fenir: you add its models and invite people.")}</p>
    <Field label={say("Name", "of the person who signs in")} ref={nameInput} value={name} onChange={onName} data-kept autoComplete="username" autoCapitalize="words" spellCheck={false} maxLength={100} />
    <Password label={say("Choose a password")} ref={input} value={password} onChange={setPassword} fresh />
    <Problem>{missing || problem}</Problem>
    <Submit busy={busy} beside={<Step n={2} />}>{say("Continue", "a button that leads to the next page")}</Submit>
  </form>
}

/** `onAdded`: a model is saved, so this step isn't shown again. */
function First({ onAdded, onDone }: Shared & { onAdded: () => void; onDone: () => void }) {
  const [waits, setWaits] = useState(""), here = useRef(true)
  // Coming back from another page mustn't end this step (me.ts).
  useEffect(() => { waiting.on = true; here.current = true; return () => { waiting.on = false; here.current = false } }, [])
  return <div className="first-model">
    <Title>{say("What should answer?")}</Title>
    <p className="muted">{say("Fenir needs a model. Add the first one now, or later in the settings.")}</p>
    {waits ? <p role="status">{waits}</p> : <Adder owner plans={{ chatgpt: "free", grok: "free", claude: "off" }} onAdded={(a) => { if (!here.current) return; onAdded(); if (typeof a !== "string" && a.pending) setWaits(say("{name} can’t be reached right now. Your key is saved, and Fenir keeps trying it. You can go on already.", { name: a.name })); else onDone() }} />}
    {!waits && <p className="small muted">{say("Do you have a Claude plan? You can turn that on later, in Settings under Model accounts.")}</p>}
    <div className="submit"><button type="button" className={waits ? "button first" : "button"} onClick={onDone}>{waits ? say("Go on") : say("Later", "a button that leaves this for another time")}</button><Step n={3} /></div>
  </div>
}

/** Who gets the words has to be there to read before it can be turned on. */
function Web({ busy, problem, check, me, onDone }: Shared & { me: Me; onDone: () => void }) {
  const [note, setNote] = useState<string>(), [refused, setRefused] = useState("")
  useEffect(() => {
    let over = false, again: ReturnType<typeof setTimeout>
    const load = () => ask("GET", "/v1/web").then((x) => { if (!over) setNote(parseWeb(x).note) }, (e) => { if (over) return; if (e instanceof Refused && e.status < 500 && e.status !== 429) setRefused(e.message); else again = setTimeout(load, 3000) })
    waiting.on = true // as in the step before
    void load()
    return () => { over = true; waiting.on = false; clearTimeout(again) }
  }, [])
  return <form onSubmit={submit(() => { if (note) void check(say("Trying one search"), async () => { await ask("PUT", "/v1/web", { on: true }); return me }) })}>
    <Title>{say("May bots search the web?")}</Title>
    <p className="muted">{say("They then find what is new, and show you under each answer what was sent and read. This counts for everyone here, and you can change it in the settings.")}</p>
    <p className="muted" role="status">{note ?? (refused ? say("It can be turned on later, in the settings.") : say("Loading who gets the words"))}</p>
    <Problem>{problem || refused}</Problem>
    {refused ? <div className="submit"><button type="button" className="button first" onClick={onDone}>{say("Go on")}</button><Step n={4} /></div> : <Submit busy={busy ?? (note ? undefined : say("Turn it on"))} beside={<>{!busy && <button type="button" className="text-button" onClick={onDone}>{say("Later", "a button that leaves this for another time")}</button>}<Step n={4} /></>}>{say("Turn it on")}</Submit>}
  </form>
}
