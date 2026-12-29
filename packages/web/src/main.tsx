import "@fontsource-variable/red-hat-display"
import "@fontsource-variable/red-hat-text"
import "./look/colors.css"
import "./base.css"
import "./frame/frame.css"
import "./gate/gate.css"
import "./settings/settings.css"
import { createRoot } from "react-dom/client"
import { App } from "./app.tsx"
import { codeInLink } from "./gate/gate.tsx"
import { look } from "./me.ts"

createRoot(document.getElementById("app")!).render(<App />)
void look()
// Another invitation, put in the address of a page that is already open.
addEventListener("hashchange", () => { if (codeInLink()) location.reload() })
