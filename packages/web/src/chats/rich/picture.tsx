// A picture of a page that the bot read. The server gets it from the site, never this device, so no site hears who looks.
import { createContext, useContext, useRef, useState } from "react"
import { Large } from "../../files/files.tsx"
import { again, useNear, usePicture } from "../../files/pictures.ts"

/** The chat that is drawn. */
export const InChat = createContext("")
/** The code of a page and the number of a picture on it. Every other address is a link. */
export const ofPage = /^f-[a-f0-9]{8}\/\d{1,3}$/
export function Shown({ at, words }: { at: string; words: string; written: string }) {
  const chat = useContext(InChat), from = `chats/${chat}/pictures/${at}`, [near, box] = useNear(), seen = usePicture(chat ? from : null, near), [open, setOpen] = useState(false), button = useRef<HTMLButtonElement>(null), name = words || "Picture"
  if (!chat) return <span>Picture: {name}</span> // a file or a summary, which has no pages
  if (seen === null) return <span className="small muted">Picture: {name}. It couldn’t be loaded. <button type="button" className="text-button" aria-label={`Try again to load ${name}`} onClick={() => again(from)}>Try again</button></span>
  return <><button type="button" className="shows from-page" ref={(b) => { button.current = b; box(b) }} aria-label={`Open ${name}`} title={name} style={{ aspectRatio: seen ? `${Math.max(seen.wide / seen.high, .4)}` : "4 / 3" }} onClick={() => { if (seen) setOpen(true) }}>
    {seen ? <img src={seen.url} alt="" /> : <span className="small muted">Loading</span>}</button>
    {open && seen && <Large name={name} seen={seen} from={button.current!} save={`/v1/${from}`} onClose={() => setOpen(false)} />}</>
}
