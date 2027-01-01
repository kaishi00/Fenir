# Fenir stage 1 build tasks

For whoever builds stage 1. The [plan](https://claude.ai/artifact/4NoyQhM1nhyk5WkkkwZFPi) says what must be true at the end, and the [architecture](https://claude.ai/artifact/VFdtBaYwBUnpYTnXuVkokw) says why. This file fixes the files, names, values and tests. Read all three.

**Agents:** use superpowers:subagent-driven-development or superpowers:executing-plans, one task at a time.

## Rules for every task

- **Goal:** a runner on a Mac, Windows or Linux computer runs commands for a Fenir server elsewhere, contained, and never automatically runs one again when its outcome is ambiguous. The owner's ChatGPT plan answers from the server.
- **Shape:** the runner makes one kind of request to the server, `sync`, over HTTPS. A separate process holds each command. The runner's record is plain files, one folder per command.
- **Tools:** TypeScript run directly by Node 26, `node:test`, pnpm workspaces, `tsc --noEmit`. No build step.
- **Pinned exactly:** `@earendil-works/pi-ai` 1.12.0 and `@anthropic-ai/sandbox-runtime` 0.0.84. No other runtime dependency.
- **One importer each:** only `packages/engine/src/pi.ts` imports Pi, only `packages/runner/src/containment.ts` imports the sandbox, and only `packages/server/src/storage.ts` imports `node:sqlite`. A test in task 1 checks this.
- **Repository:** kaishi00/Fenir only. Follow its CONTRIBUTING.md. New CI jobs go in `ci.yml` and in the `needs` of `CI Gate`. Nothing comes from the Conduit repositories.
- **Commits:** no AI attribution lines.
- **Each task:** write the listed tests, see them fail, build, see them pass, commit, open one pull request. Run one file with `node --test <file>` and everything with `pnpm test`.

## Easy to miss

Each of these has a test in the task named.

1. A command that prints gigabytes, or bytes that aren't text, doesn't fill memory or break the result (task 2).
2. A command that waits for typed input ends instead of hanging (task 2).
3. A full disk refuses a new command before it starts, and doesn't lose one that ran (tasks 1 and 2).
4. A folder or user name with spaces or accents works on Windows (task 4).
5. A laptop that sleeps mid-command reports the result after it wakes (task 7).

## Task 1: Ground and records

**Files:** create `package.json`, `pnpm-workspace.yaml`, `tsconfig.json`, `packages/protocol/src/index.ts`, `packages/runner/src/records.ts`, and tests `packages/runner/test/records.test.ts` and `gate/imports.test.ts`. Change `.github/workflows/ci.yml`: a `test` job on `ubuntu-24.04`, `macos-latest` and `windows-latest`.

**The messages,** in `packages/protocol/src/index.ts`:

```typescript
export type Level = "contained" | "ask" | "trusted"
export type Command = {
  id: string; space: string; job: string
  command: string; shell: "bash" | "powershell"
  level: Level; hosts: string[]; timeoutMs: number
}
export type Outcome =
  | { kind: "ended"; exitCode: number }
  | { kind: "stopped"; by: "person" | "timeout" }
  | { kind: "refused"; why: string }
  | { kind: "unknown"; why: "holder-lost" | "record-lost" | "stop-unconfirmed" | "shutdown" | "computer-removed" }
export type Output = { bytes: number; head: string; tail: string }
export type Report = {
  id: string; space: string
  state: "received" | "running" | "settled"
  outcome?: Outcome; output?: Output
}
export type SyncRequest = { protocol: 1; record: { id: string; changes: number }; reports: Report[]; closing?: true }
export type SyncResponse = { run: Command[]; stop: string[]; settled: string[] }
export function parseSyncRequest(x: unknown): SyncRequest   // throws on anything else
export function parseSyncResponse(x: unknown): SyncResponse
```

**The record,** in `packages/runner/src/records.ts`. Each command has a folder `records/<id>/` holding `order.json`, then `claim.json`, `output.log` and `end.json`.

```typescript
export function writeDurable(path: string, data: string, o?: { exclusive?: boolean }): boolean
export function openRecords(dir: string): Records
export interface Records {
  id: string; changes: number
  receive(c: Command): "new" | "known"
  noteStart(id: string): void                       // raises changes, before a holder starts
  stage(id: string): "none" | "received" | "claimed" | "ended"
  settle(id: string, o: Outcome, out?: Output): boolean   // false if already settled
  outcome(id: string): { outcome: Outcome; output?: Output } | undefined
  open(): string[]                                  // not yet confirmed by the server
  confirm(ids: string[]): void
}
```

`writeDurable` writes a temporary file, forces it to disk, renames it, then forces the folder to disk where the system allows. With `exclusive` it creates the file only if it is absent, and returns false otherwise. `id` is random and made once. `changes` is saved before `receive` and `noteStart` return. They are in two files, because Windows sometimes refuses for good to replace a file that was made with `exclusive`.

**Tests:**

- [ ] Receiving the same command twice returns `"new"`, then `"known"`, and leaves one folder.
- [ ] Of 20 processes that claim one ID at once, exactly one gets `true`.
- [ ] A process killed at 200 random moments while writing leaves either the old file or the whole new one, never part of one.
- [ ] A second `settle` returns false and the first outcome stays.
- [ ] Deleting the records folder gives a new `id`. Restoring an older copy gives the same `id` with a lower `changes`.
- [ ] When `order.json` can't be written (`ENOSPC`), `receive` throws and `stage` is `"none"`.
- [ ] `imports.test.ts` fails when a second file imports Pi, the sandbox or `node:sqlite`.

## Task 2: Command holder

**Files:** create `packages/runner/src/holder.ts`, `packages/runner/src/processes.ts`, and tests `holder.test.ts` and `processes.test.ts`.

**Uses:** `writeDurable`, `openRecords`, `Command`, `Outcome`.

```typescript
// processes.ts
export function startTree(o: { file: string; args: string[]; cwd: string; env: Record<string, string>; output: number }): Tree
export interface Tree { exited: Promise<number>; stop(graceMs: number): Promise<boolean> }  // true: nothing is left running
// holder.ts, run as: node holder.ts <record folder>
export function startHolder(recordDir: string): void                       // detached
export function probe(recordDir: string): Promise<"alive" | "gone">
export function askToStop(recordDir: string, by: "person" | "timeout"): Promise<void>
```

The holder does this in order: listens on a local socket (a named pipe on Windows), claims the command with `writeDurable(claim, …, { exclusive: true })`, starts it, writes output straight to `output.log`, then settles it. If the claim fails, it exits without running anything. It must listen before it claims, so "claimed, but nobody listening" always means the holder was lost. It doesn't say whether the command's effect happened.

Tests can pause the holder at two points, `after-claim` (before the command starts) and `before-save` (after it ends, before `end.json`), through an option that only the tests pass.

`stop` ends the process group on Mac and Linux (`SIGTERM`, then `SIGKILL` after 5 seconds) and uses `taskkill /T /F` on Windows. If something is still running after that, the outcome is `unknown` with `stop-unconfirmed`. The limit in `timeoutMs` stops a command the same way.

If `end.json` can't be saved, for example on a full disk, the holder stays and tries again every 10 seconds, so the result isn't lost.

A result carries all of an output up to 8,000 bytes, and of a longer one the first 1,000 and last 1,200 characters. The whole output stays in `output.log` until the server has confirmed the result. Of a command that a chat asked for, the runner first sends it, at most the first 2 and the last 8 MB.

**Tests,** each with a command that adds a line to a tally file:

- [ ] The process that called `startHolder` is killed: the command finishes and the tally is 1.
- [ ] Two holders started for one command: the tally is 1.
- [ ] The holder is killed at `after-claim`: the tally is 0, the stage is `"claimed"`, `probe` says `"gone"`, and a new holder on that folder runs nothing. The tally stays 0.
- [ ] The holder is killed at `before-save`: the same, with a tally of 1 that stays 1.
- [ ] Stop ends a command that started a child and a grandchild, and none of the three is left.
- [ ] A command that ignores `SIGTERM` is gone within 6 seconds.
- [ ] 2 GB of output keeps the holder under 150 MB of memory, and `bytes` is right.
- [ ] Output that isn't valid text still gives a valid result.
- [ ] With the disk full when a command ends, the result is saved once there is room.
- [ ] `cat` with no input ends at once with exit code 0.

## Task 3: Server side

**Files:** create `packages/server/src/storage.ts`, `routes.ts`, `pairing.ts`, `commands.ts`, `main.ts`, `packages/runner/src/loop.ts`, `packages/runner/src/main.ts`, and tests `commands.test.ts`, `pairing.test.ts` and `crash.test.ts`.

**Uses:** the messages from task 1, `openRecords`, `startHolder`, `probe`, `askToStop`.

```typescript
// storage.ts: server.db, and spaces/<id>/space.db for each space
export type Access = { person: string; space: string; readonly [granted]: true }  // only storage.ts can make one
export function openServer(dir: string): Server
export interface Server {
  addPerson(name: string, role: "owner" | "member" | "guest"): string      // also makes their space
  addProject(name: string, members: string[]): string
  access(person: string, space: string): Access                            // throws "not found"
  runnerAccess(runner: string, space: string): Access                      // throws "not found"
  space(a: Access): Space
}
// pairing.ts
export function newCode(person: string): string                             // 8 characters, 10 minutes, one use
export function pair(code: string, name: string, platform: string): { runner: string; secret: string }
export function checkSecret(secret: string): string | undefined             // the runner's id
// commands.ts
export function queue(a: Access, runner: string, c: Omit<Command, "id" | "space">): string
export function requestStop(a: Access, id: string): void
export function decide(row: Row, runner: Seen, report?: Report): "send" | "wait" | "take" | "unknown"
export function sync(runner: string, r: SyncRequest): SyncResponse
export function removeRunner(runner: string): void                          // unsettled sent commands become unknown
export function connection(runner: string): "connected" | "disconnected" | "shut-down"
```

`Row` is a command's saved state: `queued`, `sent`, `received`, `running` or `settled`. `Seen` compares the runner's record with the last one the server saw: `"same"`, or `"replaced"` when `id` differs or `changes` went down.

| Saved state | Runner's record | Report | Decision |
| --- | --- | --- | --- |
| settled | any | any | wait |
| queued | any | none | send |
| sent, received or running | replaced | any | unknown, `record-lost` |
| sent | same | none | send, same ID |
| sent or received | same | received | send, same ID |
| received or running | same | none | unknown, `record-lost` |
| sent, received or running | same | running or settled | take |

`decide` runs only inside `sync`, with the runner's full list of unconfirmed commands in hand. Nothing else in the server sends a command, so a lost connection or a timer can never cause a second send.

**Disconnected.** No `sync` for 60 seconds, without a `closing` one before it, means `disconnected`. Saved states don't change, and the job shows Waiting with "may still be running". A command is never moved to another runner.

**Shut down.** On a normal shutdown the runner stops starting commands, asks each holder to stop, and settles what it interrupted as `unknown` with `shutdown`, unless a result was already saved. Only then does it send `sync` with `closing: true`. The server refuses a `closing` request that still reports a command as `running`. It answers one with an empty `run`, so a `received` command waits for the runner's return. If the closing request doesn't get through, the server sees a disconnect, and the record settles it later.

**Runner restart or update.** Holders carry on, and no `closing` is sent.

Rules the tests rely on:

- The server saves `sent` before it answers.
- The runner starts a command only when a `sync` answer lists it, never from its own record alone. This is what makes an old copy of the record safe.
- After a restart, the runner checks every unconfirmed command against its record and holder before its first `sync`. A claimed command whose holder is gone is read once more for `end.json`, then settled as `unknown` with `holder-lost`.
- `sync` is `POST /v1/runner/sync` with the secret as a bearer token. The server holds it for up to 25 seconds when there is nothing to do.
- The runner refuses an `http://` address unless it is this computer, and retries a lost connection after 1, 2, 4 and at most 30 seconds.
- The secret is 32 random bytes. The server saves its SHA-256 only. The runner saves it in `identity.json`, readable by its own account only.
- Routes are declared with `route(name, method, path, handler)`, which adds them to an exported `routes` list. Task 5 needs it.

**Tests:**

- [ ] One test for each row of the decision table.
- [ ] A code works once, not after 10 minutes, and not after 5 wrong tries.
- [ ] `server.db` holds no secret, only its fingerprint.
- [ ] Every row of the plan's crash table and of its disconnect and shutdown table, with real processes killed and the tally checked. The runner and server are separate processes. For the whole-computer row, the test kills the runner, holder and command together.
- [ ] For both sides of the boundary (`after-claim` and `before-save`): the outcome is `unknown`, and after the server and runner restart and `sync` three times, the server has sent nothing more for that ID and the tally is unchanged at 0 or 1.
- [ ] Cut the connection for 2 minutes mid-command, with the runner alive: the state stays `running`, the job shows Waiting, nothing is sent, and the result arrives after the connection returns.
- [ ] The same cut, with the holder killed during it: still Waiting until the runner is back, then `unknown`.
- [ ] A `closing` request that lists a `running` command is refused.
- [ ] 50 rounds that kill the server, runner or holder at a random moment: every command ends as `ended` or `unknown`. An `ended` one has a tally of 1, an `unknown` one 0 or 1, and no ID is claimed twice.

## Task 4: Containment

**Files:** create `packages/runner/src/containment.ts`, `scripts/setup/linux.sh`, `scripts/setup/windows.ps1`, and tests `containment.test.ts` and `builds.test.ts`. Change `holder.ts` to start commands through it.

```typescript
export type Limits = { work: string; home: string; readable: string[]; hosts: string[] }
export function checkContainment(): Promise<{ ok: boolean; missing: string[] }>
export function contain(command: string, shell: Command["shell"], l: Limits): Promise<{
  file: string; args: string[]; env: Record<string, string>
  blocked(): string[]        // what it tried and was refused
  close(): Promise<void>
}>
```

- Each holder starts its own sandbox, so two jobs never share limits.
- `work` is the job's folder and `home` is an empty home folder made for that job. Both are writable, and nothing else is.
- `denyRead` covers the real home folder and the runner's own folder. `allowRead` opens `work`, `home` and `readable`, the tool folders the runner's owner lists.
- The command gets a new environment: `PATH`, `HOME` (`USERPROFILE` on Windows), language and temporary folder. Nothing else is passed on.
- A contained command on a computer where `checkContainment` fails is `refused`. It never runs with less protection.
- **Linux setup:** installs `bubblewrap`, `socat` and `ripgrep`, and adds an AppArmor profile that allows `userns` for `bwrap`. It doesn't change `kernel.apparmor_restrict_unprivileged_userns`.
- **Windows setup:** runs `windows-install` with `--skip-profile-grant`, and with 65 proxy ports from 47200. That is the most it takes, since the default 10 limit how many commands run at once, and it is below the ports Windows gives to any program.
- **On Windows** all contained commands run as one account, which keeps read access to every folder it was given. So contained commands of two spaces never run at the same time there, and the folders of other spaces are closed again before each start. Jobs of one space can read each other's folders. The runner's folder has to be inside its owner's user folder. They also share the account's own folders and settings, where one command could leave something for the next. So one Windows computer has one runner, for one person. The first runner that contains a command is noted in `C:\ProgramData\fenir-runner.json`, and any other refuses to, unless the first one's folder is gone.
- **On the way to a job's folder** Windows programs such as Node look at every folder above it. So that account may ask what those folders are, never list them or read what is in them. Fenir changes that permission once for each folder.
- **On a Mac** pnpm 12 can't install while contained. It keeps a lock in `/tmp`, which every account and command shares, so it stays closed. pnpm 11 works.
- The runner is installed outside every folder a job can write to.

**Escape tests,** on all three systems. Each must fail for the command and leave no trace:

- [ ] Read a file in the real home folder, `identity.json`, another job's folder, or `/proc` of another process.
- [ ] Write outside `work`, through a link, or through a parent path.
- [ ] Reach a site that isn't in `hosts`, by name, by address, and with the proxy settings removed.
- [ ] Reach the Fenir server, the local network, or another command's holder socket.
- [ ] See any environment variable set in the runner.
- [ ] Carry on after its job was stopped.

**Working tests:**

- [ ] Two contained commands run at once with different `hosts`. Neither reaches the other's site, and one ending doesn't disturb the other.
- [ ] `pnpm install` and `pnpm test` of Fenir itself pass, with `registry.npmjs.org` as the only host.
- [ ] The same in a folder named `Zoë's projects` on Windows.
- [ ] On the Mac, `xcodebuild` builds and tests a small app kept in `packages/runner/test/fixtures/ios`, with its build folder inside `work`. If it can't, save `blocked()` and record the reason.
- [ ] On Windows, record whether `cargo build`, `dotnet restore`, `git clone` and `curl.exe` work. These results are written down and don't fail the build.

If Windows containment fails an escape test, try the sandbox's other Windows backend (`windows.backend: "mxc"`) once before settling on Ask.

## Task 5: Cross-person gate

**Files:** create `gate/household.ts`, `gate/crossing.test.ts` and `gate/coverage.test.ts`. Change `ci.yml`: a job named `Cross-person gate`, in the `needs` of `CI Gate`.

```typescript
export function household(): Promise<{
  people: { ana: Person; ben: Person; gia: Person }   // owner, member, guest
  project: string                                       // shared by ana and ben
  markers: Marker[]                                     // { owner, where, text }
  everything(): Promise<Captured[]>                     // answers, logs, files each person could see
}>
export const cases: Record<string, (h: Household) => Promise<void>>    // by route name
```

A marker is planted in every command, output, file, runner secret and environment. The search also looks for each marker in base64 and URL-encoded form.

**Tests:**

- [ ] Ben's runner can't sync, report on or stop a command in Ana's space. The answer is the same "not found" as for a space that doesn't exist.
- [ ] A runner works for its own person alone. A project gets nobody's (changed in stage 4: before, Ana could offer hers to one).
- [ ] A contained project job can't read Ana's personal job folder on the same computer.
- [ ] Nothing in `everything()` for one person holds another's marker. Logs hold no marker at all.
- [ ] `coverage.test.ts` fails for a route in `routes` with no entry in `cases`.
- [ ] The gate can fail: with the check in `runnerAccess` switched off in a copy, the crossing test goes red.

## Task 6: ChatGPT plan

**Files:** create `packages/engine/src/types.ts`, `packages/engine/src/pi.ts`, `packages/server/src/secrets.ts`, `packages/server/src/chatgpt.ts`, and tests for each. Doesn't depend on tasks 2 to 5, apart from `storage.ts` in task 3. If this goes first, it creates `storage.ts` with `addPerson`, `access` and `space`.

```typescript
// types.ts: our own types. pi.ts turns them into Pi's
export type AskRequest = { model: string; system: string; messages: Message[]; tools: Tool[]; signal: AbortSignal }
export type Answer = { text: string; calls: ToolCall[]; tokens: { input: number; output: number; cached: number } }
export function ask(a: Access, r: AskRequest): Promise<Answer>
// secrets.ts: AES-256-GCM, with the key in <data>/secret.key, outside every database
export function seal(plain: string, about: string): string
export function unseal(sealed: string, about: string): string
// chatgpt.ts
export function startSignIn(a: Access): Promise<{ url: string; finish(address: string): Promise<void>; cancel(): void }>
export function signOut(a: Access): Promise<{ revoked: boolean }>
```

- Pi already does this sign-in, including the pasted address. `startSignIn` drives Pi's `login("openai", "oauth", …)` and answers its `manual_code` prompt from `finish`. It passes `agentName: "Fenir"` and one saved random ID per server as `getDeviceId`.
- Each person signs in to their own plan, and it works only in their own space. For anyone but the owner this is off until the owner turns it on with `PUT /v1/chatgpt/others` and `{"on": true}`. OpenAI's terms want requests from a computer or server that only that person controls, and don't say whether a shared home server is allowed, so each owner decides. `GET /v1/chatgpt` shows a note about it.
- Turning it off works at once: others are refused, and what is running for them ends. Their sign-ins stay saved, and they can still sign out.
- One sign-in runs at a time, because Pi listens on port 1455 of the server while it waits. It is cancelled after 10 minutes.
- Our credential store keeps the sign-in sealed in the person's space and lets one renewal run at a time, since each renewal token works once.
- Pi lists every model OpenAI sells, but a plan offers only some. `GET /v1/chatgpt/models` asks `https://api.openai.com/v1/models` with the person's own sign-in and gives those with `visibility` `list` that Pi knows, in OpenAI's order.
- Pi doesn't revoke on sign-out. `signOut` sends the token to the `revocation_endpoint` in `https://auth.openai.com/.well-known/openid-configuration`. If that fails, it says so and points to ChatGPT's settings.
- `subscription_sharing_usage_limit_exceeded` and `subscription_sharing_usage_unavailable` are returned as a wait, not a failure.

**Tests,** with OpenAI's answers faked:

- [ ] A pasted address with the wrong `state`, another host or `error=access_denied` saves nothing.
- [ ] While it is off for others, a member and a guest are refused.
- [ ] While it is on, each person's requests use their own plan, and signing out ends only theirs.
- [ ] Turning it off ends a member's running request and leaves the owner's going.
- [ ] The models are those the person's plan offers, and asking for another one says that the plan doesn't offer it.
- [ ] Two requests at once with an expired token renew it once.
- [ ] No token appears in `space.db`, the logs or an error message.
- [ ] A sealed value moved to another person's space can't be opened.
- [ ] A request that asks for a tool, gets its result and answers makes one full round trip.

## Task 7: Real computers

**Files:** create `scripts/stage1/run-all.ts`, `scripts/stage1/README.md` and `docs/stage-1-results.md`. Add the commands `fenir-server`, `fenir-runner pair <address> <code>` and `fenir-runner check`.

**Setup:** the server runs on the Linux computer behind Tailscale Serve, which gives it an HTTPS address. A runner runs on the Mac, on the Windows PC and on a second account of the Linux computer.

- [ ] `run-all.ts` runs the crash table, escape tests and working tests on one paired computer, and writes one row per check to `docs/stage-1-results.md`.
- [ ] Restart each computer normally mid-command. The runner confirms its shutdown, and the outcome is `unknown` before the computer is back. The tally is 0 or 1 and doesn't change afterward.
- [ ] Put the Mac to sleep for 10 minutes mid-command. The result arrives after it wakes.
- [ ] Switch a computer's network from Wi-Fi to a phone mid-build. The build finishes and its result arrives.
- [ ] Pull the power on the Linux computer mid-command, once, if Eric agrees to it. The job is Waiting until the computer is back, then `unknown`. The tally is 0 or 1 and doesn't change afterward.
- [ ] Eric signs in to ChatGPT from a computer, signs out, and signs in from a phone. The model answers and calls a tool each time.
- [ ] A request 2 hours later still works without a new sign-in.
- [ ] The results page gives each system its default level. The architecture's table and its "Not known yet" list are updated to match.
