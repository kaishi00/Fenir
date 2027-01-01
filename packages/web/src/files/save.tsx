// Saving a file on the device. In a browser that is a link with `download`. Fenir on the home screen of an iPhone or
// iPad has no tabs and no way back, and there such a link opens the file in the app's place. So on those devices it goes
// to their own sheet, which saves it or opens it in another app. One listener does that for all links with `download`.
import { useEffect, useId, useLayoutEffect, useRef } from "react"
import { onApple } from "../notices.ts"
import { useOver } from "../steps.ts"
import { store, useStore } from "../store.ts"

/** `file`: it is here, and needs another press, since the sheet only opens right after one. */
type Saving = { name: string; file?: File; problem?: string; stop: AbortController }
const saving = store<Saving | undefined>(undefined)
/**
 * Whether a link may not be followed. An app there can't always tell that it is on the home screen, so only one that is surely in a
 * tab, and has no sheet, as without https, still follows it. Everyone else stays in the app, also when the sheet fails.
 */
const bySheet = () => onApple() && (typeof navigator.share === "function" || (navigator as { standalone?: boolean }).standalone === true || !matchMedia("(display-mode: browser)").matches)

function end(): void { saving.get()?.stop.abort(); saving.set(undefined) }
/** Only what is still wanted changes what is shown. */
const change = (s: Saving, to: Partial<Saving>) => { if (saving.get()?.stop === s.stop) saving.set({ ...s, ...to }) }

async function share(s: Saving, file: File): Promise<void> {
  if (!navigator.canShare?.({ files: [file] })) return change(s, { problem: "This device can’t save this kind of file from here. Open Fenir on a computer to download it." })
  try { await navigator.share({ files: [file] }) } catch (e) {
    if ((e as Error).name === "NotAllowedError") return change(s, { file })
    if ((e as Error).name !== "AbortError") return change(s, { problem: "It couldn’t be handed to this device. Try it again." }) // that one: they closed the sheet
  }
  if (saving.get()?.stop === s.stop) saving.set(undefined)
}

async function get(address: string, name: string): Promise<void> {
  end()
  const s: Saving = { name, stop: new AbortController() }
  saving.set(s)
  try {
    const res = await fetch(address, { signal: s.stop.signal })
    if (!res.ok) return change(s, { problem: await res.json().then((x) => (typeof x?.error === "string" ? x.error : undefined), () => undefined) ?? "It couldn’t be loaded. Try it again." })
    const file = new File([await res.blob()], name, { type: res.headers.get("content-type")?.split(";")[0] ?? "" })
    if (!s.stop.signal.aborted) await share(s, file)
  } catch { change(s, { problem: "There’s no connection to Fenir." }) }
}

/** What the app itself made. */
export function saveText(name: string, text: string, type: string): void {
  if (bySheet()) {
    end()
    const s: Saving = { name, stop: new AbortController() }
    saving.set(s)
    return void share(s, new File([text], name, { type }))
  }
  const a = document.createElement("a")
  a.href = URL.createObjectURL(new Blob([text], { type }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
}

/** Once in the app: takes over such links where it has to, and shows how it goes. */
export function Saves() {
  const now = useStore(saving)
  useEffect(() => {
    const press = (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[download]") : null
      if (!a || !bySheet()) return
      e.preventDefault()
      void get(a.href, a.download)
    }
    document.addEventListener("click", press, true) // before anything else can take it
    return () => { document.removeEventListener("click", press, true); end() }
  }, [])
  return now && <Shown of={now} />
}
function Shown({ of: s }: { of: Saving }) {
  const box = useRef<HTMLDialogElement>(null), title = useId()
  // Closing it gives the focus back to what was pressed, which can't have it while this is over the page.
  useLayoutEffect(() => { const d = box.current!; d.showModal(); return () => d.close() }, [])
  useOver(true, end)
  return <dialog className="to-save" ref={box} aria-labelledby={title} onCancel={(e) => { e.preventDefault(); end() }}>
    <h2 className="cut" id={title}>{s.name}</h2>
    <p className={s.problem ? "problem small" : "small muted"} role={s.problem ? "alert" : "status"}>{s.problem ?? (s.file ? "It’s here. Save it, or open it in another app." : "Getting it")}</p>
    <div className="buttons">{s.file && !s.problem && <button type="button" className="button first" autoFocus onClick={() => void share(s, s.file!)}>Save or open</button>}
      <button type="button" className="button" onClick={end}>{s.problem ? "Close" : "Cancel"}</button></div>
  </dialog>
}
