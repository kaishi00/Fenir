import { useEffect, useState } from "react"

/** How many seconds until it is worth another try, counting down. `over`: it was refused for that, and may go again. */
export function useWait(): [left: number, wait: (seconds: number) => void, over: boolean] {
  const [until, setUntil] = useState(0), [now, setNow] = useState(Date.now), left = Math.max(0, Math.ceil((until - now) / 1000))
  useEffect(() => {
    if (!left) return
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [left > 0])
  return [left, (seconds) => { setNow(Date.now()); setUntil(seconds ? Date.now() + seconds * 1000 : 0) }, until > 0 && !left]
}
