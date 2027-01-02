// The run of a scheduled task that isn't over yet: for how long it has been going, how it is, and what ends it.
import type { Coming } from "@fenir/protocol"
import { useEffect, useState } from "react"
import { say } from "../words.ts"
import { momentIn } from "./when.ts"

/** In the largest unit that says enough. */
export function lasting(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60_000))
  if (ms < 60_000) return say("less than a minute")
  return m < 120 ? say("{n, plural, one {# minute} other {# minutes}}", { n: m }) : m < 2880 ? say("{n, plural, one {# hour} other {# hours}}", { n: Math.round(m / 60) }) : say("{n, plural, one {# day} other {# days}}", { n: Math.round(m / 1440) })
}
/** The time now, as often as what it is for can change. Nothing says it out loud. */
export function useNow(): number {
  const [at, setAt] = useState(Date.now)
  useEffect(() => { const t = setInterval(() => setAt(Date.now()), 15_000); return () => clearInterval(t) }, [])
  return at
}
export function Under({ of: c, zone }: { of: Coming; zone: string }) {
  const now = useNow(), r = c.run!, k = r.checking, time = lasting(now - (r.began ?? r.asked))
  if (!k) return <>{say("It is at work, since {when}.", { when: momentIn(r.asked, zone) })}</>
  if (k.stopping) return <>{say("It is being stopped.")}{k.away !== null && ` ${k.away}`}</>
  return <>{r.began === null ? say("Its check waits for the computer, for {time} so far.", { time }) : say("Its check has been running for {time}.", { time })}{k.late !== null && ` ${say("That is much longer than usual. It goes on until it ends or you stop it.")}`}{k.away !== null && ` ${k.away}`}</>
}
