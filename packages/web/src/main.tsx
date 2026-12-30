import "@fontsource-variable/red-hat-display"
import "@fontsource-variable/red-hat-text"
import "./look/colors.css"
import "./base.css"
import "./frame/frame.css"
import "./gate/gate.css"
import "./settings/settings.css"
import "./status.css"
import "./chats/chats.css"
import "./chats/picker.css"
import "./skills/skills.css"
import { createRoot } from "react-dom/client"
import { App } from "./app.tsx"
import { ready } from "./chats/session.ts"
import { codeInLink } from "./gate/gate.tsx"
import { look } from "./me.ts"

// The saved copy comes from this device, so waiting for it is shorter than drawing twice.
await ready()
createRoot(document.getElementById("app")!).render(<App />)
void look()
// Once the page is there, since it only helps the next time.
if (import.meta.env.PROD) setTimeout(() => void navigator.serviceWorker?.register("/keep.js").catch(() => {}), 2000)
// Another invitation, put in the address of a page that is already open.
addEventListener("hashchange", () => { if (codeInLink()) location.reload() })
