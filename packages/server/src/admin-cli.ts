// The command `fenir admin`, for the commands of a bot that may administer Fenir:
//   fenir admin                      what there is
//   fenir admin status
//   fenir admin logs lines=100 words=failed
//   fenir admin set name=model value=chatgpt/gpt-6 effort=high
// It asks /v1/admin with the key that the command got. docs/administration.md explains it.
const { FENIR_ADDRESS: address, FENIR_KEY: key } = process.env, [what, ...rest] = process.argv.slice(2)
function fail(why: string): never { console.error(why); process.exit(1) }

if (!address || !key) fail("This works in a command that a bot runs outside a box on Fenir's own computer, if Fenir's owner allowed that bot to administer Fenir.")
const input = Object.fromEntries(rest.map((x) => { const at = x.indexOf("="); return at < 1 ? fail(`Write ${x} as name=value.`) : [x.slice(0, at), x.slice(at + 1)] }))
const help = what === undefined || what === "help"
const r = await fetch(new URL("/v1/admin", address), { redirect: "error", headers: { authorization: `Bearer ${key}` }, ...(help ? {} : { method: "POST", body: JSON.stringify({ ...input, do: what }) }) }).catch((e: Error) => fail(`Fenir doesn't answer at ${address}: ${e.message}`))
const said = await r.json().catch(() => ({})) as { error?: string; answer?: unknown; does?: unknown }
if (!r.ok) fail(said.error ?? `Fenir answered ${r.status}`)
console.log(JSON.stringify(said.answer ?? said.does, undefined, 2))
