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
import "./faces/drawn.css"
import "./skills/skills.css"
import "./frame/title-bar.css"
import { createRoot } from "react-dom/client"
import { App } from "./app.tsx"
import { ready } from "./chats/session.ts"
import { keepTop } from "./frame/title-bar.ts"
import { codeInLink } from "./gate/gate.tsx"
import { codeToStart, look } from "./me.ts"
import { keepNew } from "./newer.ts"
import { speak } from "./words.ts"

// First, since a new version can come while the page still begins.
if (import.meta.env.PROD) keepNew()
// The saved copy comes from this device, so waiting for it is shorter than drawing twice.
await Promise.all([ready(), speak()])
createRoot(document.getElementById("app")!).render(<App />)
void look()
keepTop()
// Another link with a code, put in the address of a page that is already open.
addEventListener("hashchange", () => { if (codeInLink() || codeToStart()) location.reload() })
