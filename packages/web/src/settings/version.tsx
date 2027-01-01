// Which version of the app this device runs, and the way to a newer one for whoever doesn't want to wait for it (newer.ts).
import { useEffect, useState } from "react"
import { version } from "../chats/saves.ts"
import { getNew } from "../newer.ts"
import { Said } from "./settings.tsx"

const short = /-([\w-]{8})\.js$/.exec(version)?.[1] ?? "in development"

export function Version() {
  const [newest, setNewest] = useState<boolean>(), [busy, setBusy] = useState(false)
  // The list of all files of the newest one, which is never kept on the device itself.
  useEffect(() => {
    const look = () => void fetch("/keep.js", { cache: "no-store" }).then(async (r) => { if (r.ok) setNewest((await r.text()).includes(version)) }).catch(() => {}), all = navigator.serviceWorker
    look()
    all?.addEventListener("controllerchange", look) // one came while someone looks at this
    return () => all?.removeEventListener("controllerchange", look)
  }, [])
  return <section className="part">
    <h2>This app</h2>
    <p className="muted">Version {short}</p>
    {newest === false && <div><button className="button" aria-disabled={busy} onClick={() => { if (!busy) { setBusy(true); void getNew().then((goes) => { if (!goes) setBusy(false) }) } }}>{busy ? "Getting the new version" : "Use the new version"}</button></div>}
    <Said>{newest === undefined ? "" : newest ? "This is the newest version." : "There’s a newer version."}</Said>
  </section>
}
