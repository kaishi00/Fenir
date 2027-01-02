import assert from "node:assert/strict"
import type { Cases, Household } from "../household.ts"

/** The addresses that everyone asks for in the marker search. */
export const reads = (_: Household): string[] => ["/v1/away"]

export const cases: Cases = {
  "away": async (h) => {
    const { ana } = h.people
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "GET", "/v1/away")).status, 401)
    // It is about the server, so everyone gets the same, and nothing about whose phones there are.
    const all = await Promise.all(Object.values(h.people).map((p) => h.ok(p.key, "GET", "/v1/away")))
    for (const one of all) assert.deepEqual([Object.keys(one), one], [["way", "key", "relay", "address", "at", "up", "trouble", "ready", "home", "onlyHttps"], all[0]])
  },
  "away-change": async (h) => {
    const { ana, ben, gia } = h.people, before = h.server.setting("away", () => "{}")
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "PUT", "/v1/away", { way: "straight" })).status, 401)
    for (const p of [ben, gia]) for (const body of [{ way: "straight" }, { way: "relay", relay: "https://relay.example.org" }, { way: "address", address: "https://fenir.example.org" }, { way: "home" }]) assert.equal((await h.call(p.key, "PUT", "/v1/away", body)).status, 409)
    assert.equal(h.server.setting("away", () => ""), before)
    assert.equal((await h.ok(ben.key, "GET", "/v1/away")).way, null)
  },
  // It can hold a link where whoever opens it first signs Fenir's computer in.
  "away-tailscale": async (h) => {
    const { ana, ben, gia } = h.people
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "GET", "/v1/away/tailscale")).status, 401)
    for (const p of [ben, gia]) assert.equal((await h.call(p.key, "GET", "/v1/away/tailscale")).status, 409)
    assert.equal((await h.ok(ana.key, "GET", "/v1/away/tailscale")).on, false)
  },
  "away-tailscale-on": async (h) => {
    const { ana, ben, gia } = h.people, before = h.server.setting("tailscale", () => "{}")
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "PUT", "/v1/away/tailscale")).status, 401)
    for (const p of [ben, gia]) assert.equal((await h.call(p.key, "PUT", "/v1/away/tailscale")).status, 409)
    assert.equal(h.server.setting("tailscale", () => ""), before)
  },
  "away-https": async (h) => {
    const { ana, ben, gia } = h.people, before = h.server.setting("away", () => "{}")
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "PUT", "/v1/away/https", { only: true })).status, 401)
    for (const p of [ben, gia]) for (const only of [true, false]) assert.equal((await h.call(p.key, "PUT", "/v1/away/https", { only })).status, 409)
    assert.equal(h.server.setting("away", () => ""), before)
  },
}
