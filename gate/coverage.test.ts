import assert from "node:assert/strict"
import { test } from "node:test"
import { routes } from "../packages/server/src/routes.ts"
import { cases } from "./household.ts"

test("every route has a case that tries to cross, and every case a route", () => {
  assert.deepEqual(Object.keys(cases).sort(), routes.map((r) => r.name).sort())
})
