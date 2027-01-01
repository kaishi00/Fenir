// Whether this device tells its person of an answer that they haven't read.
import { useEffect, useId, useRef, useState } from "react"
import type { Me } from "../me.ts"
import { rise } from "../motion.ts"
import { cannot, sendTest, showPreview, telling, turnOff, turnOn, type Cannot } from "../notices.ts"
import { NoAnswer } from "../server.ts"
import { useStore } from "../store.ts"
import { say } from "../words.ts"
import { Said } from "./settings.tsx"

const reasons: Record<Exclude<Cannot, "home-screen">, () => string> = {
  insecure: () => say("Browsers allow notifications only at an address that begins with https. Open Fenir at such an address to turn them on."),
  blocked: () => say("Notifications from Fenir are blocked in this browser. Allow them in its settings for this site, and then come back here."),
  unsupported: () => say("This browser can’t show notifications. Another one on this device may."),
}
type What = "on" | "off" | "preview" | "test"
const results: Record<string, () => string> = {
  "handed-over": () => say("It’s on its way."), gone: () => say("This browser’s address for notifications has expired. Turn them off and on again."), refused: () => say("The browser’s service refused it. Turn notifications off and on again."),
  again: () => say("The browser’s service is busy. Try again in a while."), unknown: () => say("The browser’s service didn’t answer. It may still come."),
}

export function Notify({ me }: { me: Me }) {
  const now = useStore(telling), [why, setWhy] = useState(cannot), [going, setGoing] = useState<What[]>([]), line = useRef({ all: new Set<What>(), last: Promise.resolve() }), [problem, setProblem] = useState(""), [said, setSaid] = useState(""), [goal, setGoal] = useState(true)
  // Someone allowed them in the browser's settings and came back.
  useEffect(() => {
    const look = () => setWhy(cannot()), off = new AbortController(), o = { signal: off.signal }
    addEventListener("focus", look, o)
    document.addEventListener("visibilitychange", look, o)
    void navigator.permissions?.query({ name: "notifications" }).then((p) => p.addEventListener("change", look, o), () => {})
    return () => off.abort()
  }, [])
  /** One after the other, so nothing that is pressed gets lost, and the same one only once. */
  async function run(what: What, f: () => Promise<string | void>) {
    const { all, last } = line.current
    if (all.has(what)) return
    all.add(what)
    setGoing([...all])
    const mine = (async () => {
      if (all.size > 1) await last // Safari asks only right after the click, so the first one never waits
      setProblem("")
      setSaid("")
      try { setSaid(await f() ?? "") } catch (e) { setProblem(e instanceof NoAnswer ? say("{problem} Try again when it’s back.", { problem: e.message }) : (e as Error).message) }
      all.delete(what)
      setGoing([...all])
      setWhy(cannot())
    })()
    line.current.last = mine
    await mine
  }
  const busy = (what: What) => going.includes(what), on = busy("on") || (!!now && !busy("off")), preview = busy("preview") ? goal : now?.preview ?? true
  return <section className="part">
    {why === "home-screen" ? <>
      <p className="muted">{say("On an iPhone or iPad, only an app on the Home Screen can show notifications. Fenir can be one:")}</p>
      <ol className="steps"><li>{say("Tap the Share button in Safari.")}</li><li>{say("Choose “Add to Home Screen”.")}</li><li>{say("Open Fenir from there, sign in, and come back to this page.")}</li></ol>
    </> : why && !now ? <p className="muted">{reasons[why as keyof typeof reasons]()}</p> : <>
      <Switch name={say("Tell me on this device")} on={on} busy={busy("on") || busy("off")} onTurn={() => void (now ? run("off", turnOff) : run("on", async () => { if (!await turnOn(me)) return cannot() ? "" : say("Your browser has to allow it first. Nothing changed.") }))}>
        {say("When an answer is there that you haven’t read on any device, or when one broke off. Never for one that you stopped.")}</Switch>
      {now && !busy("off") && !busy("on") && <div className="telling" ref={(e) => { if (e && !e.dataset.open) { e.dataset.open = ""; rise(e) } }}>
        <Switch name={say("Show the beginning of the answer")} on={preview} busy={busy("preview")} onTurn={() => { if (busy("preview")) return; setGoal(!now.preview); void run("preview", () => showPreview(!now.preview)) }}>
          {say("Anyone who sees this screen can read it, also while it’s locked. Without it, a notification only names the bot.")}</Switch>
        <div><button className="button" aria-disabled={busy("test")} onClick={() => void run("test", async () => results[await sendTest()]?.())}>{busy("test") ? say("Sending", "a test notification") : say("Send a test")}</button></div>
      </div>}
    </>}
    <p className="problem" role="alert">{problem}</p>
    <Said>{said}</Said>
  </section>
}
function Switch({ name, on, busy, onTurn, children }: { name: string; on: boolean; busy: boolean; onTurn: () => void; children: React.ReactNode }) {
  const id = useId()
  return <div className="turn"><div><b id={id}>{name}</b><p className="small muted" id={`${id}more`}>{children}</p></div>
    <button className="switch" role="switch" aria-checked={on} aria-disabled={busy} aria-labelledby={id} aria-describedby={`${id}more`} onClick={onTurn} /></div>
}
