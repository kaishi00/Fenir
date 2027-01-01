// Says that this page is older than the Fenir it belongs to, where it can't move to the new version by itself yet (newer.ts).
import { useLayoutEffect, useRef, useState } from "react"
import { move } from "./motion.ts"
import { behind, getNew, wouldLose } from "./newer.ts"
import { useStore } from "./store.ts"
import { say } from "./words.ts"

export function Old() {
  const old = useStore(behind), [asks, setAsks] = useState(false), [busy, setBusy] = useState(false), line = useRef<HTMLParagraphElement>(null)
  useLayoutEffect(() => { if (old) move(line.current, [{ height: 0, opacity: 0 }, { height: `${line.current!.offsetHeight}px`, opacity: 1 }], 260) }, [old])
  function press() {
    if (busy) return
    if (!asks && wouldLose()) return setAsks(true)
    setBusy(true)
    void getNew()
  }
  return <div role="status">{old && <p className="told small muted" ref={line}>{asks ? say("What you haven’t finished on this page would be lost.") : say("Fenir was updated, and this page is still the old version.")} <button type="button" className="text-button" aria-disabled={busy} onClick={press}>{busy ? say("Loading the new version") : asks ? say("Load it anyway") : say("Load the new version")}</button></p>}</div>
}
