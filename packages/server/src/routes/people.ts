// Who is asking.
import { route } from "../http.ts"

route("me", "GET", "/v1/me", (c) => ({ person: c.person(), space: c.server.personalSpace(c.person()) }))
