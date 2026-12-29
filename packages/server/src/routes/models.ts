// The models a person can choose from.
import { route } from "../http.ts"

route("models", "GET", "/v1/models", (c) => {
  const person = c.person()
  return c.models.list(c.server.access(person, c.server.personalSpace(person)), c.gone)
})
