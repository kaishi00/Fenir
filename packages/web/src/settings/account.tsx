import { useEffect, useState } from "react"
import { asText } from "../chats/log.ts"
import { app } from "../chats/state.ts"
import { allWays, setUsual, useUsual, ways } from "../chats/ways.ts"
import { copy } from "../copy.ts"
import { Icon } from "../icon.tsx"
import { signOut, type Me } from "../me.ts"
import { NoAnswer } from "../server.ts"
import { useStore } from "../store.ts"
import { say } from "../words.ts"
import { Titled } from "../chats/why.tsx"
import { ChangePassword, Devices } from "./devices.tsx"
import { Choice, Said } from "./settings.tsx"
import { Version } from "./version.tsx"

export function Account({ me }: { me: Me }) {
  const [copied, setCopied] = useState("")
  return <>
    <Devices me={me} />
    <ChangePassword me={me} />
    <section className="part">
      <Titled name={say("If Fenir feels slow")}>{say("This device remembers its last connections and what took long. It holds no words from your chats.")}</Titled>
      <div><button className="button" onClick={() => void copy(asText()).then((ok) => setCopied(ok ? say("Copied", "the connection log") : say("This browser doesn’t allow copying")))}>{say("Copy the connection log")}</button></div>
      <Said>{copied}</Said>
    </section>
    <Version />
  </>
}

/** What Send does first while a bot works. */
export function Writing() {
  const usual = useUsual()
  return <section className="part">
    <p className="muted">{say("What Send does first on this device while a bot works. The arrow beside it has the other two.")}</p>
    <Choice label={say("Writing while a bot works")} all={allWays.map((w) => [w, ways[w].name()] as const)} chosen={usual} onChoose={setUsual} />
    <p className="small muted" role="status">{ways[usual].does()}</p>
  </section>
}

/** The last line of the list. `at`: the page beside it. Whoever goes to another is asked again. */
export function SignOut({ at }: { at: string | undefined }) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState("")
  const unsent = useStore(app, (a) => a.unsent.length), [sure, setSure] = useState(false)
  useEffect(() => setSure(false), [at])
  async function leave() {
    if (busy) return
    if (unsent && !sure) { setSure(true); return }
    setBusy(true)
    setProblem("")
    try { await signOut() } catch (e) { setProblem(e instanceof NoAnswer ? say("{problem} Whether you’re signed out isn’t known yet. Try again when it’s back.", { problem: e.message }) : say("{problem} You’re still signed in.", { problem: (e as Error).message })) } finally { setBusy(false) }
  }
  return <section className="leave">
    {sure && unsent > 0 && <p role="alert"><b>{say("{n, plural, =1 {One message hasn’t been sent yet.} one {# message hasn’t been sent yet.} other {# messages haven’t been sent yet.}}", { n: unsent })}</b> <span className="muted">{say("{n, plural, one {Signing out now deletes it.} other {Signing out now deletes them.}}", { n: unsent })}</span></p>}
    <button className="set-line" aria-disabled={busy} title={say("What this device keeps of yours is removed. Your chats stay in Fenir.")} onClick={leave}><Icon name="leave" /><span>{busy ? say("Signing out") : sure && unsent ? say("Sign out anyway") : say("Sign out")}</span></button>
    <p className="problem" role="alert">{problem}</p>
  </section>
}
