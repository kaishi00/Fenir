// Every address the server answers, by area. The cross-person gate goes through this list.
import "./routes/runners.ts"
import "./routes/people.ts"
import "./routes/commands.ts"
import "./routes/bots.ts"
import "./routes/chats.ts"
import "./routes/memory.ts"
import "./routes/notices.ts"
import "./routes/models.ts"
import "./routes/tokens.ts"
import "./routes/chatgpt.ts"
import "./routes/claude.ts"

export { routes, serve } from "./http.ts"
