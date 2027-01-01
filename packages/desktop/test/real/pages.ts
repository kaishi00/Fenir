// Run by Electron: the tests of the bots' browser, on the app's own pages instead of Chromium in its box.
//   electron packages/desktop/test/real/pages.ts [the words that a test's name has]
import path from "node:path"
import { run } from "node:test"
import { spec } from "node:test/reporters"
import { app } from "electron"
import { openPages } from "../../src/pages.ts"

app.enableSandbox()
app.on("window-all-closed", () => {})
;(globalThis as { fenirApp?: unknown }).fenirApp = (...[place, o]: Parameters<typeof openPages>) => { const p = openPages(place, o); return { ...p.browsers, close: p.close } }
void app.whenReady().then(() => {
  const words = process.argv[2], stream = run({ files: [path.join(import.meta.dirname, "own.ts"), ...["browsers", "sharing", "moving"].map((f) => path.join(import.meta.dirname, "..", "..", "..", "browser", "test", `${f}.test.ts`))], isolation: "none", ...(words ? { testNamePatterns: [new RegExp(words)] } : {}) })
  let failed = false, open = 0, late: NodeJS.Timeout | undefined
  // The runner ends when Node has nothing left to do, which an app never says by itself.
  const ended = () => { clearTimeout(late); late = setTimeout(() => { if (!open) process.emit("beforeExit", 0) }, 1000) }
  stream.on("test:enqueue", ({ nesting }) => { if (!nesting) open++ })
  stream.on("test:complete", ({ nesting }) => { if (!nesting) { open--; ended() } })
  stream.on("test:fail", ({ name, details }) => { failed = true; if (details.type !== "suite") console.log(name, details.error.cause ?? details.error) })
  stream.on("end", () => setTimeout(() => app.exit(failed ? 1 : 0), 200))
  stream.compose(spec).pipe(process.stdout)
})
