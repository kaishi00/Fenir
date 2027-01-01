// Search by meaning, for everyone here, unless the owner turns it off. It is a download, so
// this says how large it is, and how far it is meanwhile.
import { useEffect } from "react"
import { say } from "../words.ts"
import { put, refresh, useList } from "./lists.ts"
import { Allow } from "./models.tsx"

const mb = (bytes: number) => Math.round(bytes / 1e6)

export function Meaning() {
  const m = useList("meaning"), waits = m?.on && !m.ready && !m.problem
  useEffect(() => {
    if (!waits) return
    const timer = setInterval(() => refresh("meaning"), 1000)
    return () => clearInterval(timer)
  }, [waits])
  if (!m) return null
  return <section className="part"><h2>Memory</h2>
    <Allow name="Find memories by meaning" brief={say("A download of {n, number} MB. It runs on Fenir’s computer.", { n: mb(m.size) })} note={`Bots then also find what was said in other words: that you’re allergic to nuts, when you ask about pesto. This needs a small model, a download of ${mb(m.size)} MB. It runs on Fenir’s computer, so nothing you say goes elsewhere for it. It knows many languages.`} on={m.on} path="/v1/meaning"
      onLost={() => refresh("meaning")} onDone={(on) => { put("meaning", (now) => ({ on, ready: false, size: now.size, got: 0 })); refresh("meaning") }} />
    {waits && <p className="small muted">{m.got < m.size ? `Downloading, ${mb(m.got)} of ${mb(m.size)} MB. Until it’s here, bots find memories by their words.` : "Starting."}</p>}
    {m.on && m.problem && <p className="small problem" role="alert">{m.problem} Until then, bots find memories by their words.</p>}
  </section>
}
