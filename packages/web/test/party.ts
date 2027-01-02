// Four tasks for one thing, for tests: what no recording has.
import type { Page } from "@playwright/test"
import { recording } from "./app.ts"
import type { Open } from "./browsing.ts"

export const beside = { signedIn: true, after: "POST /v1/tasks #6", path: "/chat/chat-2" }, panel = (page: Page) => page.getByRole("complementary", { name: "Its tasks" }), line = (page: Page) => panel(page).getByRole("button", { name: /^Plan everything for Mum/ })
export const names: Record<string, string> = { "chat-5": "Find a room", "chat-6": "Ask who comes", "chat-7": "Choose the food", "chat-8": "Write the invitation" }
/** Four of them for one thing: one waits for the person, one is done, one works, and the last waits for the food. */
const four = (last: object) => JSON.parse(JSON.stringify(recording("tasks")), (_, x) => (names[x?.id] && x.task ? { ...x, title: names[x.id], task: { ...x.task, group: "group-1", topic: "Plan everything for Mum’s 60th: the room, who comes, the food and the invitation", ...(x.id === "chat-8" ? { state: "waiting", why: "others", waits: ["chat-7"], ended: null, ...last } : {}) } } : x)) as ReturnType<typeof recording>
const told = [
  { id: "said-2", kind: "answer", from: "chat-6", to: "chat-7", text: "Eleven, and two of them don’t eat meat.", created: 1767604440000 },
  { id: "said-1", kind: "question", from: "chat-7", to: "chat-6", text: "How many come?", created: 1767604380000 },
]
/** Opens the list of a bot's tasks, with that one line in it. What is asked of the group is kept. `last`: how the last of them is. */
export async function party(page: Page, open: Open, last: object = {}) {
  const asked: { to: string; body: unknown }[] = []
  await page.route(/\/v1\/groups\/group-1(\?|$)/, (r) => { const body = r.request().method() === "PATCH" ? r.request().postDataJSON() : undefined; if (body) asked.push({ to: "limit", body }); return r.fulfill({ json: { group: { id: "group-1", from: "chat-2", tasks: Object.keys(names), most: body ? body.most : 4_000_000, used: 812_000 }, told, next: null } }) })
  await open(four(last), beside)
  await page.getByRole("button", { name: /^Tasks/ }).click()
  return asked
}
