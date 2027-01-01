// Sound and video in a message. The browser's own player, which everyone knows, and which goes on when a phone is locked.
import { isVideo, type AddedFile } from "@fenir/protocol"
import { useEffect, useRef, useState, type ReactNode } from "react"
import { line } from "../chats/connection.ts"
import { useStore } from "../store.ts"
import { rich, say } from "../words.ts"
import { contentOf, sizeOf } from "./files.tsx"
import { Heard, Language } from "./heard.tsx"
import { useNear } from "./pictures.ts"

/** Only what is near the screen asks for anything, and until one presses Play it is no more than how long it is. */
export function Plays({ of: f }: { of: Extract<AddedFile, { id: string }> }) {
  const [near, box] = useNear(), [lost, setLost] = useState(false), player = useRef<HTMLVideoElement>(null), on = useStore(line, (l) => l.on), video = isVideo(f.type)
  const again = () => { setLost(false); player.current?.load() }
  useEffect(() => { if (on && lost) again() }, [on])
  /** What a browser records doesn't say how long it is, until one has looked at its end. */
  const measure = () => { const p = player.current!; if (f.voice && p.duration === Infinity) { p.addEventListener("durationchange", () => { p.currentTime = 0 }, { once: true }); p.currentTime = 1e6 } }
  const props = {
    controls: true, hidden: lost, "aria-label": f.name, onError: () => setLost(true),
    // Two at once is only noise.
    onPlay: () => { for (const other of document.querySelectorAll<HTMLMediaElement>("audio, video")) if (other !== player.current) other.pause() },
    // An iPhone shows nothing of a video before it plays, unless it is asked for a moment in it.
    ...(near ? { preload: "metadata", src: `${contentOf(f.id)}${video ? "#t=0.001" : ""}` } : { preload: "none" }),
  }
  return <li className="plays" ref={box} data-state={lost ? "failed" : "ready"}>
    {video ? <video ref={player} playsInline {...props} /> : <audio ref={player} {...props} onLoadedMetadata={measure} />}
    {/* As large as the player was, so that nothing moves away from under somebody's finger. */}
    {lost && <div className="small lost" data-video={video || undefined}><p role="status">{on ? rich("This browser couldn’t play it. You can download it, or <again>try again</again>.", { again: (inside: ReactNode) => <button type="button" className="text-button" aria-label={say("Try again to play {name}", { name: f.name })} onClick={again}>{inside}</button> }) : say("It can’t be played without a connection.")}</p></div>}
    <div className="under small muted"><p className="cut">{rich("<file>{name}</file>, {size}", { name: f.name, size: sizeOf(f.size), file: (inside: ReactNode) => <a href={contentOf(f.id)} download={f.name} title={say("Download {name}", { name: f.name })}>{inside}</a> })}</p><Language of={f} /></div>
    <Heard of={f} />
  </li>
}
