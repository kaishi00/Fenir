// An answer with everything that the app draws, for the tests of it.
import type { Message } from "@fenir/protocol"
import type { Player } from "./player.ts"

export const inline = "The area is $\\pi r^2$, and with \\(r = 2\\) about 12.6. It costs $5 or $10, and `$HOME/$USER` stays."
export const block = "$$\n\\int_0^1 x^2 \\, dx = \\frac{1}{3}\n$$"
export const diagram = "```mermaid\nflowchart LR\n  A[Water the beds] --> B{Did it rain?}\n  B -->|yes| C[Wait a day]\n  B -->|no| D[Open the tap]\n```"
export const line = "```chart\n" + JSON.stringify({ kind: "line", title: "Rain this week", unit: "mm", x: ["Mon", "Tue", "Wed", "Thu", "Fri"], series: [{ name: "Garden", y: [2, 14, 3, null, 8] }, { name: "Balcony", y: [1, 9, 2, 0, 5] }] }) + "\n```"
export const bar = "```chart\n" + JSON.stringify({ kind: "bar", title: "Harvest", unit: "kg", x: ["Tomatoes", "Potatoes", "Beans"], series: [{ name: "", y: [12.5, 30, 4] }] }) + "\n```"
export const share = "```chart\n" + JSON.stringify({ kind: "share", title: "Where the money went", unit: "$", x: ["Rent", "Food", "Trips"], series: [{ name: "", y: [1200, 640, 160] }] }) + "\n```"
export const points = "```chart\n" + JSON.stringify({ kind: "points", title: "Height and weight", unit: "kg", x: [150, 162, 171, 180, 188], series: [{ name: "", y: [48, 60, 66, 79, 85] }] }) + "\n```"
export const table = "| Name | Price | Since |\n| :--- | ---: | --- |\n| Bread | $3.20 | 2024 |\n| Cheese & ham | $11 | 2019 |\n| Apples | $2.50 | 2021 |"
export const code = "```ts\n// Says hello.\nexport const hello = (name: string) => `Hello <b>${name}</b>, ${42}`\n```"
export const changes = "```diff\n--- a/src/water.ts\n+++ b/src/water.ts\n@@ -1,3 +1,3 @@\n const tap = \"closed\"\n-const beds = 3\n+const beds = 4\n export { tap, beds }\n```"
export const all = [inline, block, diagram, line, bar, share, points, table, code, changes].join("\n\n")

const base = { id: "drawn", chat: "chat-2", created: 1767700000000, from: "model" as const, model: { account: "stand-in", model: "stand-in" } }
let n = 900 // the newest counts
export const says = (server: Player, text: string, state: "done" | "writing" | "stopped" = "done", id = "drawn") => server.tell({ kind: "message", message: { ...base, n: n++, id, text, state } as Message })
