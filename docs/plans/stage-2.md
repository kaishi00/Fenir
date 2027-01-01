# Fenir stage 2 build tasks

For whoever builds a part of stage 2. The [plan](https://claude.ai/artifact/5hK8A1Je5HJYDadMGBxMP2) says what must be true at the end, and the [architecture](https://claude.ai/artifact/VFdtBaYwBUnpYTnXuVkokw) says why. This file fixes the files, names, values and tests that the parts share. Read all three, then the code your part builds on.

**Agents:** use superpowers:executing-plans, one task at a time. One task is one pull request.

## The parts

| Part | Starts | Its own files |
| --- | --- | --- |
| A. Base | Now, alone | Everything it lists below |
| B. Chat on the server | When A is merged | `packages/engine/src/loop.ts`, `packages/server/src/{answers,context,tokens}.ts`, `packages/server/src/routes/{chats,tokens}.ts`, `gate/cases/{chats,tokens}.ts` |
| C. Models | When A is merged | `packages/engine/src/{pi,providers}.ts`, `packages/server/src/{models,accounts,shares,chatgpt,claude}.ts`, `packages/server/src/routes/{models,chatgpt,claude}.ts`, `gate/cases/{models,chatgpt,claude}.ts` |
| D. Web app | When A is merged | `packages/web`, and its job in `ci.yml` |
| E. Joining | When B, C and D are merged | What is left of `e2e`, and the checks on real computers |
| F. Notifications, and what was read on any device | After E | [notifications.md](notifications.md) |
| Voice, devices | Later | Get plans of their own then |

## Rules for every part

- **Stay in your files.** Shared files are `packages/protocol`, `packages/engine/src/types.ts`, `packages/server/src/{storage,tables,http}.ts`, `gate/household.ts` and `contract/`. Adding a line for your own area (a table step, a behavior, an import) goes in your pull request. Changing what another part uses goes in a small pull request of its own first, and the other threads are told.
- **Merge main into your branch before every pull request,** and again when another part has merged.
- **Every pull request brings its own evidence:** the behavior ids it adds, tests that carry them, and a gate case for each new route. New recordings are part of the pull request that changes the server.
- **Recordings and the stand-in never prove that the whole works.** A behavior that needs several parts has `joined: true` in `contract/behaviors.ts`, and stays incomplete until a test in `e2e/` has passed. See "Joined tests".
- **No model request is ever sent again by itself,** except a task's, which asks later when its model was busy or the connection broke (Eric, 2027-01-01), and a token count that never arrived is never zero. See A3 and B4.
- **Stage 1's rules hold.** Tools, pinned versions, one importer each for Pi, the sandbox and `node:sqlite`, no build step except in `packages/web`, no AI attribution in commits. See `docs/plans/stage-1.md`.
- **No new runtime dependency on the server.** The web app may use React and React DOM. Anything more needs a reason in the pull request.
- **Nobody waits for what they don't need** (Eric, 2026-12-29). In Conduit the biggest problem was how responsive the app felt, then slow connections, then things people expected at once waiting behind work that mattered less. The bar is Claude's and ChatGPT's apps: a click shows something at once, if only a saved copy that is updated right after. On the server, a request for something saved never waits for a provider, and nothing long runs on the main thread.
- **Settings are live.** Nothing new is read only at startup, and each kind of setting has a test that changes it while another person's chat is being answered.
- **Not in stage 2:** making and editing bots, tasks, memory, files, web search, tools in chats, compaction, projects, guests' end dates, removing a person. Leave no stubs for them.
- **Eric's Mac** is used by one thread at a time, and only when GitHub has none free.

## Easy to miss

Each has a test in the task named.

1. A phone that lost its connection sends the same message again. It is saved and answered once (A3).
2. An app reads a chat while its answer is being written. The older copy never replaces the newer one (A3).
3. Someone tries passwords all day, or fifty at once. The household can still sign in, and the server doesn't run out of memory (A2).
4. An answer holds a picture address or a script. The browser loads neither (A1 sets the policy, D2 shows it).
5. The provider ends the connection halfway, without an error. The answer shows as cut off, not as finished, and its tokens as estimated (B2, B4).
6. A provider that never sends token counts, as some local ones don't. The model library then says zero (A3).
7. A key with a space or a line break around it, as pasted from an email, works (C2).

## Joined tests

`e2e/` holds the tests that run the real parts together: the server as its own process with its own data folder, the built web app in two separate browsers, and a third client that uses only `packages/protocol`. The model's side is `e2e/provider.ts`, a separate HTTP server that speaks OpenAI's and Anthropic's formats, so our adapter and the library run too. It can answer slowly, close the socket halfway, leave out the token counts, refuse, and say how often it was asked.

They run on Linux in a CI job `Joined`, which joins `CI Gate` and hands its results to `Behaviors`. Only tests in `e2e/` count as joined.

| Who | Adds |
| --- | --- |
| D1 | `e2e/house.ts`, which starts the server and the browsers, the job, and `accounts.test.ts`: set-up, an invite, two people signed in |
| C1 | `e2e/provider.ts`, and `models.test.ts`: the third client chats through the real adapter |
| B, C and D | From then on, each task adds its own case to `chat.test.ts`, `tokens.test.ts` or `models.test.ts` |
| E | What none of them could test alone |

---

# Part A: Base

## A1: One file per area

No behavior changes. It comes first so that B, C and D never edit the same file.

**Files:**

- `packages/server/src/http.ts`: `serve`, `route`, `Context`, `Route` and the errors, from `routes.ts`. `routes.ts` then only imports the areas and exports `routes`.
- `packages/server/src/routes/{runners,commands,chatgpt,people}.ts`: the existing routes. `me` goes in `people`.
- `packages/server/src/tables.ts`: what `storage.ts` creates, as named steps.
- `gate/cases/{runners,commands,chatgpt,people}.ts`: the existing cases. Each file exports `cases`, and `reads(h)` with the addresses `everything()` asks. `gate/household.ts` keeps the household and joins them.

```typescript
// tables.ts. A step runs once per database, in order, inside a transaction. A merged step never changes.
export type Step = { name: string; sql: string }
export const houseSteps: Step[]   // server.db
export const spaceSteps: Step[]   // each space.db
```

A table `steps (name TEXT PRIMARY KEY)` says what has run. The first step of each list is `stage-1`, with today's `CREATE TABLE IF NOT EXISTS`, so a stage 1 folder still opens.

`serve` also takes `web?: string`, a folder of built files. Paths outside `/v1/` are served from it, and unknown ones get `index.html`. Every answer from it carries `Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`, `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`.

**Tests:**

- [ ] A folder made by stage 1's code opens, and everything in it is still there.
- [ ] A step that fails leaves the database as it was, and the server says which step.
- [ ] Two servers' worth of steps: a database that has some of them gets only the rest.
- [ ] A path with `..`, an encoded `..` or a link never leaves the web folder.
- [ ] Every stage 1 test and gate case passes unchanged.

## A2: People and sign-in

**Files:** `packages/server/src/people.ts`, `packages/server/src/routes/people.ts`, `gate/cases/people.ts`, a step in `tables.ts`. `pairing.ts` keeps runners only.

```typescript
export type Session = { id: string; person: string }
export interface People {
  /** Printed at start while no owner has a password. New at every start. */
  setUpCode(): string | undefined
  setUp(code: string, name: string, password: string, device: string): Promise<{ session: Session; secret: string }>
  signIn(name: string, password: string, device: string): Promise<{ session: Session; secret: string }>
  check(secret: string): Session | undefined
  sessions(person: string): { id: string; device: string; created: number; seen: number }[]
  end(person: string, session: string): void
  changePassword(s: Session, now: string, next: string): Promise<void>
  invite(owner: string, name: string, role: "member" | "guest"): { id: string; code: string; expires: number }
  invites(owner: string): { id: string; name: string; role: Role; expires: number }[]
  withdraw(owner: string, invite: string): void
  /** The code is an invite, or one from `reset-password`. Then it sets that person's password and signs them in, and adds no person. */
  join(code: string, password: string, device: string): Promise<{ session: Session; secret: string }>
  /** Called with each session that ends, however it ended. */
  onEnd(f: (s: Session) => void): void
  /** For `reset-password`. */
  all(): { id: string; name: string; role: Role }[]
  reset(person: string): string
}
```

| Route | Who | What |
| --- | --- | --- |
| `GET /v1/house` | Anyone | `{ setUp: boolean }`, true once an owner has a password |
| `POST /v1/set-up` | Anyone with the code | Makes the owner, or gives stage 1's owner a name and password, and signs in |
| `POST /v1/sign-in`, `DELETE /v1/sign-in` | Anyone, a session | Starts one, ends this one |
| `GET /v1/me` | A session | `{ person, name, role, space, session }`. Renews the cookie |
| `PUT /v1/me/password` | A session | Ends every other session of that person |
| `GET /v1/devices`, `DELETE /v1/devices/:session` | A session | Their own only |
| `GET /v1/people` | A session | Names and roles |
| `GET`, `POST /v1/invites`, `DELETE /v1/invites/:invite` | The owner | |
| `POST /v1/join/look` | Anyone with the code | `{ kind: "invite", name, by }` or `{ kind: "reset", name }`, for the page to greet them by name. It uses nothing up |
| `POST /v1/join` | Anyone with the code | Makes the person, or sets the new password of an existing one, and signs in |

**Values:**

- Passwords: at least 10 characters, at most 1,000. Saved with Node's `scrypt`, `N` 2^17, `r` 8, `p` 1, 16 random bytes of salt, and the values beside the hash. `maxmem` has to be raised to 256 MB, since Node's default of 32 MB refuses these values. At most two are worked out at a time, because each takes 128 MB.
- Wrong passwords: after 5 for one name, a wait that doubles from 1 second to 60. The answer is the same for a wrong name, and takes as long.
- What a refused request answers: 403 for a wrong password, code or site, 429 with `Retry-After` for too many tries (at most 20 passwords wait to be worked out), 409 for what can't be done, such as an invite from someone who isn't the owner, 400 for what isn't valid. The body is `{ error }`, a sentence to show.
- Sessions: a random secret, only its fingerprint saved. One that isn't used for 90 days ends. `seen` is saved at most once an hour.
- Sign-in takes `keep: "cookie" | "secret"`. `cookie` sets `fenir` with `HttpOnly; SameSite=Strict; Path=/; Max-Age=7776000`, plus `Secure` when the request came over HTTPS (`X-Forwarded-Proto`), and the answer leaves the secret out. `secret` returns it for apps that aren't browsers, which send it as `Authorization: Bearer`.
- A request that uses the cookie and isn't a `GET` needs `Sec-Fetch-Site: same-origin`, or an `Origin` whose host is the request's `Host`. Otherwise 403.
- Invites: 7 days, one use. The code goes behind `#` in the link, `/join#<code>`, so no server log holds it.
- Forgotten password: `fenir-server reset-password <name>` on the server prints a code for `/join` that works once within an hour. It has 12 letters and digits in groups of four, so it can be typed, in any case and with or without the dashes. Using it sets that person's password and ends their other sessions. The person, their space and all in it stay. The app offers the owner no reset, because that would open another person's space.
- `add-person` and the `keys` table go away. `scripts/stage1` signs in with a session instead.
- People from a stage 1 folder have no password. The owner gets in with the set-up code, everyone else with `reset-password`. Two people with one name: the command lists them and takes an id.

**Behaviors:** `account.sign-in`, `account.end-session`.

**Tests:**

- [ ] The set-up code makes one owner. A second use, a wrong code and a code from before a restart are refused.
- [ ] Two people sign in on two devices each. Ending one session refuses its next request, and the other three carry on.
- [ ] A changed password ends the other sessions of that person and nobody else's.
- [ ] A reset sets a new password for the same person in the same space, and the old password no longer works. Its code works once.
- [ ] A stage 1 folder with an owner, a member and a paired computer: both sign in, no person is added, and the computer still works.
- [ ] A code can be looked at any number of times before it is used, and one that doesn't work reads the same there.
- [ ] An invite works once. Used, withdrawn, expired and made-up ones read the same.
- [ ] 50 wrong passwords at once for Ana: Ben signs in within 5 seconds, and memory stays under 512 MB.
- [ ] A form on another site can't change anything with the cookie. The app's own request can.
- [ ] No password, secret or code is in a log, an error or a database in plain text.
- [ ] Gate: a member and a guest can't list, make or withdraw invites, and nobody sees another person's devices.

## A3: Chats, updates and a stand-in model

**Files:** `packages/protocol/src/app.ts` (exported from `index.ts`), `packages/server/src/{chats,updates,models,answers}.ts`, `packages/server/src/routes/{chats,models}.ts`, `packages/server/test/standin.ts`, `gate/cases/{chats,models}.ts`, a step in `tables.ts`. Change `packages/engine/src/{types,pi}.ts` so that an answer arrives in pieces.

**What apps and the server say,** in `app.ts`. Times are milliseconds since 1970.

```typescript
export type ModelRef = { account: string; model: string }
export type Tokens = { input: number; output: number; cached: number | null }   // cached is null if nobody said
export type Count =
  | { kind: "final"; tokens: Tokens }      // the provider's own, at the end of the answer
  | { kind: "estimated"; tokens: Tokens }  // the answer broke off, or the provider sends no counts
  | { kind: "unknown"; input: number }     // it isn't known whether the provider got it. Our estimate of what was sent
export type Bot = { id: string; n: number; name: string; model: ModelRef | null; chat: string }   // chat: its Bot Chat
/** A Bot Chat has no title, since it goes by its bot's name. `model` is null when it uses the bot's. */
export type Chat = { id: string; bot: string; kind: "bot-chat" | "session"; n: number; title: string; model: ModelRef | null; created: number; active: number; doing: "nothing" | "thinking" | "writing"; ended: "done" | "too-long" | "stopped" | "interrupted" | "failed" | null }   // what Fenir does in it now, and else how its last answer ended. An app reads what it doesn't know as "nothing" and null
export type Message = {
  id: string; chat: string; n: number; created: number; text: string
} & (
  | { from: "person" }
  // No `count`: the provider refused the request, or never got one.
  | { from: "model"; model: ModelRef; state: "writing" | "done" | "too-long" | "stopped" | "interrupted" | "failed"; problem?: string; count?: Count }
)
export type Update =
  | { kind: "start" }                       // connected from now on
  | { kind: "start-over" }                  // the place in the list isn't known here: load again
  | { kind: "far-behind"; gone: string[] }  // too much has changed to send it: show what there is but for the chats in `gone`, load the lists and the open chat
  | { kind: "bot"; bot: Bot }
  | { kind: "chat"; chat: Chat }
  | { kind: "message"; message: Message }
  | { kind: "text"; chat: string; message: string; at: number; text: string }
  | { kind: "gone"; chat: string }
  | { kind: "changed"; what: "me" | "devices" | "people" | "models" }   // ask for it again
export function parseUpdate(x: unknown): Update
/** How every client applies an update. The web app and the test client both use this one. */
export function apply(state: AppState, u: Update): AppState
export type AppState = { bots: Record<string, Bot>; chats: Record<string, Chat>; messages: Record<string, Message[]>; reload: string[]; old: string[]; gone: string[] }
export const emptyState: AppState
/** What to ask for as `before` to get the page that follows. Null: there is none. */
export function parseNext(x: unknown): string | null
/** Puts in messages that were loaded. They don't undo newer ones. */
export function loaded(state: AppState, chat: string, messages: Message[], page?: "latest" | "older"): AppState
/** The updates in the body of `GET /v1/updates`, but for those only a newer server knows. For apps that aren't browsers. */
export function readUpdates(body: AsyncIterable<Uint8Array>): AsyncGenerator<{ place?: string; update: Update }>
```

**Bots, Bot Chats and sessions** (Eric, 2026-12-29). A bot is a profile, not a chat. Each account owns its bots, their Bot Chats, sessions, tasks and memory, and none of it ever belongs to two accounts. The household shares computers and the models its owner allows, never a bot or a conversation, so there are no permissions for sharing one.

- Every bot has exactly one Bot Chat, which keeps going, and any number of sessions. The database allows no second Bot Chat. It is made with its bot, and can't be renamed or deleted by itself.
- Every conversation names its bot when it is made, and keeps it. It is answered as that bot, with that bot's model unless it has one of its own, and with its own messages only. A session never gets the Bot Chat's, or the other way round.
- Bots, chats and messages are in the person's own space. A shared space can't hold any: `chats.ts` refuses it for everyone.
- A new account starts with one bot, Fenir. Stage 2 can only change a bot's model. The server can hold several, and the tests and `pnpm dev` have more than one, so apps never count on one.
- **Later.** Making and editing bots, with an avatar, instructions, tools and permissions, opens stage 3, and memory follows there. Bots don't share memory with each other. Whether a bot may read what is saved about the person themselves is still to be asked. Tasks are stage 4: conversations of a third kind, which name the one they came from and aren't in the list of sessions. Each of these adds its own columns or kind then.

**The list of updates.** It keeps the latest change of each thing, not a history, so it never needs cleaning up and holds no text that was deleted.

**A restart never costs an app its place** (Eric, 2026-12-29). A place stops being good only when the changes saved here no longer lead on from it, as after an older backup is put back. Every start of the server is saved with the counter it began at, and a place names the start it was given in. So a place from before the backup goes on, and one from after it gets `start-over`, also when there have been as many changes again. An app reloads much only because it missed much, never because the server restarted.

- Each account has a counter. Saving a bot, chat or message gives it the next `n`, in the same transaction. A deleted chat leaves its id and an `n`.
- `GET /v1/updates?after=<place>` answers as server-sent events. `id:` is the place, a string that apps don't look into. Browsers send it back as `Last-Event-ID` by themselves. One connection covers all that is the person's.
- With a place, the server first sends what changed since, oldest first, then what happens from then on. Without one, it sends `start`, and the app loads the lists after that.
- `text` has no place of its own. `at` is where it goes in the message's text, and it replaces whatever was there and after. For an answer being written, a new connection first gets the text so far, with `at: 0`.
- A browser that comes back with a known place gets `changed` for all four kinds, since those have no place, also after `far-behind`. After `start` there is no `text` with `at: 0`: the messages it loads hold the text so far.
- A chat is sent again when Fenir starts thinking in it, writes its first words and ends, so a list shows that for every chat, on every device. `ended` says how its last answer ended, so one that failed in another chat doesn't look finished (Eric, 2026-12-29). Later stages add their own words to `doing`, such as waiting for an answer or for a computer.
- Everything a person can see change is an update: a feature that brings something new, such as what was read, an answered question or a pin, brings its update with it.
- `apply` keeps the bot, chat or message with the higher `n`. `gone` keeps an older copy from bringing a deleted chat back. A `text` beyond the end of what it has puts the chat in `reload`.
- An app that missed more than 200 changes, or 256 KB of text, gets `far-behind` in place of all that. On a slow connection everything new would otherwise wait behind it. The app goes on showing what it has, loads the bots, the first page of chats and the open chat, and every other chat when it is opened. `gone` names the chats that were deleted meanwhile, so a list that comes in pages never has to be read whole to find them. `start-over` is only for a place this server doesn't know, where a saved copy could be wrong.
- When a session ends, its update connections close. `onEnd` does that in the same process. Each connection also checks its session with every comment line, for one ended by `reset-password` in another process.
- Text being written is saved at least every second. A comment line every 20 seconds keeps the connection open. With 1 MB waiting, a client gets no more until it has read that, and then catches up from the database. One that reads nothing for 20 seconds is disconnected.

**Routes.** All answer with the asking person's own, so no address names a space: `GET /v1/bots`, `PATCH /v1/bots/:bot` (model), `GET` and `POST /v1/chats`, `GET`, `PATCH` (title, model) and `DELETE /v1/chats/:chat`, `GET /v1/chats/:chat/messages?before=` (50 at a time), `POST /v1/chats/:chat/messages` with `{ id, text }`. `GET /v1/chats?before=` gives 100 sessions at a time, the one used last first, and all Bot Chats with the first page. Both pages answer with `next`, which is what to ask for as `before`, or null at the end. `POST /v1/chats` starts a session and takes `{ id, bot, title?, model? }`. To go on with a Bot Chat, an app sends to the bot's `chat`. A `PATCH` with `model: null` goes back to the bot's. The app makes the `id` of a chat and of a message. The same id again answers with what was saved. A different text under a message's id is refused, and so is the id of a deleted chat. Messages come oldest first. No two messages of a chat have the same `created`, so it orders them. A session without a title takes one from its first message. `GET /v1/models` answers with what `Models.list` gives.

**Models,** in `models.ts`. C fills it in, and B only calls it.

```typescript
// app.ts. `loading`: accounts that have no saved list yet
export type Offered = { ref: ModelRef; name: string; accountName: string; context: number | null }
export type Models = { models: Offered[]; problems: { account: string; why: string }[]; loading: string[] }
export interface Models {
  list(a: Access): Promise<Models>   // from the lists saved last. It never waits for a provider
  /** One request, for the person of `a`. `id` is the row in `requests`, saved before this is called. */
  ask(a: Access, ref: ModelRef, r: Omit<AskRequest, "model"> & { id: string }): Promise<Answer | Wait>
}
```

`AskRequest` gets two calls, and `pi.ts` uses the library's stream for them:

```typescript
  write(text: string): void                                  // each piece of the answer
  heard(h: { id?: string; tokens?: Partial<Tokens> }): void  // the provider's own id for this request and its counts, as soon as it says them
```

`Answer.tokens` becomes `Tokens | null`. The library starts every count at 0 and leaves it there when the provider says nothing, so 0 input or output tokens means null. `pi.ts` passes `maxRetries: 0` on every request, whatever the library's default is. In A, `Models` offers the person's ChatGPT plan as account `chatgpt`, and the stand-in when a test or `scripts/dev.ts` passes one. Accounts belong to the person.

**The stand-in** is an `Engine` that answers from the last message: `say <text>` in pieces of 5 characters, `slow <text>` with 50 ms between them, `hang`, `fail`, `end early`, `limit`. `no count` answers without token counts. It keeps what it was asked, as `openai.ts` does.

**Tables,** in each person's space: `bots`, `chats` (with `bot` and `kind`), `messages` (with `kept`), `requests (id, chat, message, account, model, purpose, state, counted, estimate, input, output, cached, provider_id, started, ended)`. A request is saved before it is sent, with `state` `sent`, `counted` `unknown` and our `estimate` of its input. `input`, `output` and `cached` stay empty until somebody said them. What `heard` brings is saved at once, so it survives a crash. `answers.ts` does the plain case: save the message, save the request, ask, save the pieces and the answer. When a person's space is first opened after a start, requests still `sent` become `lost` and their messages `interrupted`. A request that the provider refused is `counted` `none`. B owns the file from then on.

**Behaviors:** `chat.reconnect` (`real: ["Phone"]`, which adds `Phone` to `System`), `bot.conversations` (joined), and `household.isolation` with bots, chats and updates in its sentence.

**Tests:**

- [ ] A client is cut off at each of 20 points while an answer is written, and reconnects with its place. Every time it ends up with the same state as one that was never cut off.
- [ ] The same, with the server restarted between.
- [ ] After a restart, and after three with a change between, an app gets exactly what changed, and nothing if nothing did.
- [ ] After an older backup is put back and more has changed since than was lost, a place from before it goes on and one from after it gets `start-over`.
- [ ] Lists and messages come in pages, and the last one says that it is.
- [ ] A chat says thinking, writing and nothing in turn, to an app that has only the list (`chat.activity`).
- [ ] The same message sent twice, at once and after a restart, is saved once and answered once.
- [ ] A chat read before an update and applied after it doesn't undo the update.
- [ ] A chat deleted while a client is away disappears there, and no table still holds its text.
- [ ] A place from another server, or a made-up one, gets `start-over`.
- [ ] An app that missed too much gets `far-behind`, keeps its saved copy, and ends up with the lists and messages that are there, without deleted chats or a hole (`app.saved-copy`).
- [ ] A session ended from another device, and one ended by `reset-password` while the server runs, get no more updates. That person's other connections and everyone else's carry on.
- [ ] A client that stops reading is disconnected, and the others get everything meanwhile.
- [ ] An answer without token counts is `estimated`, and no column or answer holds a 0 for it.
- [ ] For a refused connection, a 429, a 500, a socket closed before the answer and one closed halfway: the provider was asked exactly once.
- [ ] Two bots with a Bot Chat and two sessions each, used in turns and after a restart: each is answered as its own bot, and each request holds exactly its own messages.
- [ ] A second Bot Chat, a session without a bot or with a bot that doesn't exist, and a session moved to another bot are refused.
- [ ] A bot's new model is used by its Bot Chat and its sessions from the next message on, but not by one with a model of its own.
- [ ] Gate: with markers in each bot's name, chat, title and answer, nobody's lists, updates or model requests hold another person's. Nobody starts a session with another person's bot, and a shared space holds no bot or chat, also for its members.

## A4: Recordings and a server to try things on

They let B, C and D work before the other parts are there. They aren't evidence that the parts work together.

**Files:** `contract/recordings/*.json`, `contract/{record,recording}.ts`, `packages/server/test/recordings.test.ts`, `scripts/dev.ts`, scripts `record` and `dev` in `package.json`.

- A recording is what one browser asked and got: `{ steps: ({ ask: { method, path, body? }, status, answer } | { connect?: { after? }, updates: { place?: string, update: Update }[] })[] }`. `connect` means a new connection. Ids, codes and places are replaced by `chat-1`, `place-1` and so on, and the clock stands still but for a minute with each request, so the same scenario always gives the same file.
- `recording.ts` has the types and `play`, which gives what an app shows at the end. It uses nothing but `packages/protocol`, so clients can use it. `record.ts` has the scenarios. A slow answer in one goes on only when it says so.
- The test plays each scenario against a real server with the stand-in, and fails when the result differs from the file. `pnpm record` writes the files again.
- Scenarios: `set-up`, `sign-in`, `invite-and-join`, `bots`, `first-chat`, `answer-in-pieces`, `reconnect`, `long-away`, `failed-answer`, `two-people`. B and C add theirs: `stop`, `interrupted`, `switch-model`, `chat-full`, `key-pending`, `shared-limit`.
- `pnpm dev` starts a server with the stand-in in a new temporary folder, with Ana, an owner, and Ben, a member, already there with two bots each, and prints how to sign in. It listens on this computer only, on port 8421 or `--port`, and serves an app with `--web`.

**Tests:**

- [ ] Every recording matches the server, on all three systems.
- [ ] Playing each recording through `apply` ends in the state the server reports.
- [ ] A test client that isn't a browser signs in with `keep: "secret"`, chats and catches up, using only `packages/protocol`.

---

# Part B: Chat on the server

## B1: The loop

`packages/engine/src/loop.ts` asks, runs what the model asked for, and repeats. It knows no database.

```typescript
export type Request = Omit<AskRequest, "signal" | "write" | "heard">
export type ToolResult = { text: string; failed?: boolean }
export interface Turn {
  build(): Promise<Request>                                  // from what is saved, each time
  ask(r: Request): Promise<Answer | Wait>
  save(a: Answer): Promise<"done" | "more">                  // "more": the person said something meanwhile
  runTool(c: ToolCall): Promise<ToolResult>
  saveResult(c: ToolCall, r: ToolResult): Promise<void>      // before the next request, which then holds it
}
export function runTurn(t: Turn, signal: AbortSignal): Promise<"done" | Wait>
```

`context.ts` builds each request from the database: the core instructions (at most 600 tokens), who the bot is, then the chat. Nothing else enters it. An answer that broke off goes in as `{ from: "model", text }`, and one that was asked again is left out once a later one says something. A chat in stage 2 has no tools, and the loop's tests use made-up ones.

- [ ] A chat's request holds exactly its own messages, checked against a saved copy. The first request of a new chat is under 700 tokens.
- [ ] The same conversation gives the same request, byte for byte, and the next one starts with all of it, so providers can reuse what they already read.
- [ ] A tool call with invalid input is answered to the model and doesn't run.
- [ ] Messages sent while an answer is written are answered in order, after it.
- [ ] After an answer that was cut off or stopped, the next request holds the text that the person can see of it.

## B2: Stop, crash and failure

`POST /chats/:chat/stop` ends the answer and keeps the text so far. `POST /chats/:chat/again` asks again after `stopped`, `interrupted` or `failed`. Both take `{ message }` and answer with `{ message }`. `stop` names the answer to stop, so one that comes late doesn't stop the next. `again` names the last message of the chat, and asking twice about the same one asks the model once. What the first answer had stays above the new one. A already turns requests that were still `sent` at a start into `lost`, and their messages into `interrupted`. Nothing is asked again by itself: only `again` does it, as a new request with a row of its own.

**Behaviors:** `chat.reply`, `chat.recover`, both joined.

- [ ] The server is killed before the request is sent, after it, and halfway through the answer. Each time the chat shows what was saved, the model was asked at most once, and `again` works.
- [ ] A message that was waiting behind an answer when the server stopped has no request yet. It shows as unanswered, and `again` asks for it.
- [ ] A connection that ends early without an error gives `interrupted`, never `done`.
- [ ] Two devices stop the same answer at once. Both see `stopped`.
- [ ] A plan's limit gives `failed` with `until`, when it can work again, if the provider says so.
- [ ] Joined: the server is killed while one browser's answer is written. Both browsers come back by themselves, the first shows what was saved, the second's chat is untouched, and the provider was asked once.

## B3: Switching models and a full chat

A new model takes over at the next message. One being written finishes with the model it started with. When the chat doesn't fit the new model, the switch is refused with the reason. When the next message of a session doesn't fit, it isn't sent, and the answer says to start a new session. The size is the provider's last count plus an estimate for what is new.

A Bot Chat has to go on, so it never says that. Until stage 3 brings compaction, the model gets the newest messages that fit, beginning with one of the person's, and the app says so (Eric, 2026-12-29: fine "as long as it's disclosed"). The answer's message names the first one the model was given, as `since?: string` beside `count`, whenever that wasn't the whole chat. The person still sees everything. For it, any model with room for the next message fits.

A quarter of the model's room, at most 8,192 tokens, stays free for the answer. When messages are left out, what goes along takes at most three quarters of the rest, and the next requests begin at the same message until that is full again. So most of them start with all of the one before, and providers can reuse it. A new model for a bot is never refused: each session that is too long for it says so at its next message. `Models.find` gives one model from the saved lists, so none of this waits for a provider, and a model whose size nobody said gets everything.

**Behaviors:** `chat.switch-model`, `settings.live`, both joined.

- [ ] The history of a chat with an OpenAI-style model goes to an Anthropic-style one and back.
- [ ] A switch while another person's answer is written doesn't touch it.
- [ ] A model that was removed gives a clear answer at the next message, and the chat stays.
- [ ] A Bot Chat that no longer fits is answered from its newest messages, says from which one, and still shows all of them. A session's next message is refused instead. Neither gets anything of the other's.

## B4: Token counts

`GET /v1/chats/:chat/requests`, the last one first and a page at a time, and `GET /v1/tokens?since=&zone=`, a person's own totals by day in their time zone, account and purpose. Without `since` it is the last 30 days, and with `by=month` whole months, for a look back to the first request. A request that is still running is in no total yet, and a deleted chat's requests stay in them:

```typescript
export type Totals = { final: Tokens; estimated: Tokens; unknown: { requests: number; input: number } }
```

| What happened | `counted` | The numbers |
| --- | --- | --- |
| The answer finished and the provider sent its count | `final` | The provider's |
| The answer broke off or was stopped after something had arrived, or finished without a count | `estimated` | What `heard` brought last. For the rest, our estimate of what was sent and of the text that arrived, whichever is more |
| The server stopped, the person stopped the answer, the connection broke or the provider had an error (5xx), and nothing had arrived from it | `unknown` | Our estimate of the input only |
| The provider couldn't be connected to at all, or refused with a clear answer (4xx) | `none` | None. It shows as refused and is in no total |

- Our estimate is one token for 4 bytes of what is sent or received. It can't see hidden reasoning, so the app says "at least about".
- The three are never added up into one number, in the API or on a screen.
- **Looking it up later.** `lookUp?(id, signal): Promise<Tokens | undefined>` in the adapter asks about one request by the provider's id. It never sends the request again. Fenir tries after 1 minute, 10 minutes, 1 hour and 1 day, also after a restart, and then keeps the estimate. OpenRouter has this (`GET /api/v1/generation`). OpenAI has it only for answers it stores, and Fenir keeps `store: false`. Anthropic says its input at the start and its output as it goes, and has no lookup.
- A lookup that succeeds turns the row `final` and sends an update, so open apps show it.

**Behavior:** `tokens.every-request`, joined (`real: ["Server"]`).

- [ ] Each request the stand-in got has one row, in every test of B2 as well.
- [ ] Each line of the table above, with OpenAI's and Anthropic's formats.
- [ ] A provider that can look it up says "not yet" twice, then gives the count. The server restarts between. The row ends `final`, and the request was sent once.
- [ ] One that never knows leaves the estimate, still marked as one.
- [ ] Joined: the provider closes the socket halfway. Both the browser and the third client show the count as estimated, and the totals keep it apart.
- [ ] Gate: nobody, the owner included, reads another person's requests or totals here.

---

# Part C: Models

## C1: Accounts, and addresses of your own

It comes first, because `e2e/provider.ts` is such an address, and every joined test with a model needs it.

`accounts.ts`, with a table `accounts (id, kind, provider, name, address, sealed, typed, created)` in the person's own space, and `lists (account, models)` with the list each one gave last. C2 adds what a key needs. Routes `GET` and `POST /v1/accounts`, `PUT` and `DELETE /v1/accounts/:account`. `providers.ts` holds our own list of providers, and `pi.ts` turns an account into one of the library's. `pi.ts` stays the only file that imports Pi.

An address is OpenAI-style or Anthropic-style, with or without a key, and its model names are typed in or read from its list. Only the owner can add one, because it can point into the home network. Others use it when the owner shares it. No redirect is followed, and never the server's own address. The app makes the `id` of an account, as it does for a chat. Moving an account to another address asks for its key again, so that nobody gets a key out by pointing it at themselves.

`EngineError` has the reason `refused` when a request never reached a model: nobody was there, or the answer was a clear no (4xx). It costs nothing. After `failed`, nobody knows.

**Behavior:** `models.custom`, joined (`real: ["Server"]`).

- [ ] Both styles stream, stop and count tokens against `e2e/provider.ts`.
- [ ] An address that redirects, answers with a web page or never ends gives a clear reason.
- [ ] `GET /v1/models` answers from the list saved last, while a provider takes 10 seconds or is down. The new list is fetched beside it, and apps hear `changed` when it differs.
- [ ] Gate: nobody lists, uses, changes or removes another person's account. A member can't add an address.
- [ ] Joined: the third client chats through both styles, and the socket is closed halfway in each.

## C2: API keys

Providers at first: OpenAI, Anthropic, Google, OpenRouter. A new key is tried with the provider's free list of models. Refused: not saved, with the reason. Not reachable: saved as `pending`, and the working key stays in use. Fenir tries it again after 1, 5 and 30 minutes, then hourly, and switches when it works. A replaced key finishes what is running, and a removed one cancels it. A key is never sent back to any app. Apps see its last 4 characters.

Anyone in the house can add a key, in their own space. A provider says no to a key with an error 4xx other than 404, 408, 425 and 429. Anything else counts as not reachable. OpenRouter is asked for `/models/user`, since its plain list answers to any key. Offered are the models that both the provider and Pi's library know, so a brand-new model shows up with the library's next version. `Account.pending` says which new key waits, why and until when, and `again: null` that it was refused and forgotten.

**Behaviors:** `models.keys` (`real: ["Server"]`), `settings.live`, both joined.

- [ ] Every way through: works, refused, down then up, down then refused. A working key is never replaced by an unproven one.
- [ ] Removing a key refuses new requests at once and cancels its own, while another person's answer carries on.
- [ ] No key is in an answer, a log, an error or `requests`, even when the provider repeats it in its error.
- [ ] Joined: Ana replaces her key in one browser while Ben's answer is written in the other. Ben's isn't interrupted.

## C3: Sharing

`shares.ts`, with `shares (account, on)`, `limits (account, person, tokens, days)` and `uses (request, account, person, started, counted, estimate, input, output, cached)` in `server.db`. A use is saved before the request is sent. `PUT /v1/accounts/:account/share` and `GET /v1/accounts/:account/uses`: amounts by person and day, and no chat, title or model text.

No limit unless the owner sets one. At the limit, the next request is refused with when it opens again. The one that crosses it finishes. Estimated and unknown ones count with their estimates, and the owner sees the three apart as well. A count that is looked up later corrects it. ChatGPT and Claude plans can't be shared.

A use is only of someone else's account, and names no chat and no model. `counted(request, count)` says what a request came to, at its end and when a count is looked up later. A limit is for one person, in the last so many days, and is part of the share: `PUT .../share` takes `{ on?, limits?, fast? }`, and `Account.share` shows it. Without `on` it has to be shared already, so a change made on a page that is out of date never shares it again. `GET .../uses` gives the last 30 days unless `since` says otherwise. Turning sharing off keeps the limits and what was used. Removing the account removes both. `Offered.from` names who shares a model. A member never hears why a shared one doesn't work, only that it doesn't. Others can ask only the models on the owner's list, and an account without a name of its own never shows them its address. Fenir shows the owner nothing of what others said, but whoever runs the model's address gets what is sent there, so an owner who runs it themselves could read it. The recordings are `sharing` (the owner's side) and `shared-limit` (the other one's).

**Behaviors:** `models.shared`, `settings.live`, both joined.

- [ ] Two people at the limit at once: at most the requests already running go over.
- [ ] Turning sharing off refuses new requests at once and cancels running ones, only for others.
- [ ] Gate: the owner's view of uses holds none of the markers in anyone's chats.

## C4: Claude plans

Off for everyone, the owner included, until the owner turns it on, with a note about the risk. Anthropic's rules were read again on 2026-12-30 ([legal page](https://code.claude.com/docs/en/legal-and-compliance)). They let a person sign in to an unmodified Claude Code with their own plan, also where someone else hosts it. Whoever runs it for others has to accept the [Commercial Terms](https://www.anthropic.com/legal/commercial-terms), and the note says so to the owner. They don't let an app offer Claude sign-in as its own, touch the sign-in, or send requests through a plan for its users. Which of the two a home server is, they don't say.

So Fenir runs Anthropic's own Claude Code, unchanged, and says that it is Fenir asking. Each person signs in inside Claude Code. From their own device (Eric, 2026-12-29: guests too, as with ChatGPT) the web app shows what Claude Code says as it is, with its link, and hands it what they type, as a terminal would. Fenir adds no Claude sign-in of its own and doesn't keep or log what they type. In a terminal on Fenir's computer it is `node main.ts claude-sign-in <name>`. Started for someone's own device, Claude Code opens no browser on Fenir's computer, since the owner can be signed in to Claude there. Each person has a folder and home of their own under `claude/` in the data folder. On a Mac, where Claude Code keeps sign-ins in the Keychain, it names each entry [by that folder](https://code.claude.com/docs/en/authentication#credential-management). Claude Code gets no tools and no files, sends nothing twice, and keeps nothing of the chat.

| Route | |
| --- | --- |
| `GET /v1/claude` | `{on, signedIn, note}`. It asks Claude Code whether they are signed in, so an app shows what it had and brings it up to date. |
| `PUT /v1/claude/plans` | `{on}`, the owner only. |
| `POST /v1/claude/sign-in` | Starts Claude Code's sign-in, and ends one that they started before. `{id, said, open, signedIn}`: all it has said, and whether it goes on. Nobody finishing it ends it after 15 minutes. |
| `GET /v1/claude/sign-in` | The same for the one they started last, as it is now. `{}` if there is none. |
| `POST /v1/claude/sign-in/type` | `{id, text}`, one line, for that sign-in. The same answer. 409 if it is over or another one was started since. |
| `DELETE /v1/claude` | Signs them out, and removes their folder. |

Its models are in `GET /v1/models` with the account `claude`. How it uses Fenir's tools is in part A1 of [stage-3-web-files.md](stage-3-web-files.md).

**Behavior:** `claude.sign-in`.

- [ ] Two people signed in at once never use each other's login, tested with a stand-in program that reports which folder it was given.
- [ ] Turning it off refuses new requests, ends running ones, and keeps the sign-ins.
- [ ] A path or a command in a message stays text: no file of the server's gets into a question.

---

# Part D: Web app

`packages/web`, with React and Vite. It uses `packages/protocol` for every type and for `apply`, and talks only to `/v1/`. `pnpm --filter @fenir/web build` makes the folder that `serve` takes. Its own tests run with Playwright against the recordings, on a phone's size and a computer's, in a CI job `Web app` that joins `CI Gate`. They carry behavior ids, and Playwright's results go into the same table, but not as joined ones. Each task also adds its case to `e2e/`, with the real server.

| Task | What it builds | Recordings |
| --- | --- | --- |
| D1 | The frame, with a menu built from one list of places and every color from named variables in one file, set-up, sign-in, joining, the player for recordings, and the first joined test | `set-up`, `sign-in`, `invite-and-join` |
| D2 | Home, with a message box that says whether it goes on with a bot's Bot Chat or starts a new session with that bot. Bots, sessions with their bot on them and whether Fenir is thinking or writing in each, writing, answers as they are written, stop, again, choosing a model, what a full Bot Chat left out, connection lost | `bots`, `first-chat`, `answer-in-pieces`, `reconnect`, `long-away`, `failed-answer`, then B's |
| D3 | Settings for models: keys, addresses, sharing, limits, plans, what is active and what is pending | C's |
| D4 | People, invites, devices, password, tokens | `invite-and-join`, `two-people`, B's |

**For every screen:**

- [ ] Works at 360 pixels wide, by touch, by keyboard alone, and at 200% text size. Focus is always somewhere visible.
- [ ] Every control has a name that starts with the words on it. A finished answer is said once, and what streams isn't.
- [ ] Light and dark follow the system. An automated accessibility check finds nothing serious.
- [ ] Answers are drawn as formatted text without ever using HTML from the model. A picture address in an answer loads nothing.
- [ ] Selecting a bot opens its Bot Chat. A session shows its bot in every list and in its header.
- [ ] A message being written survives a lost connection and a reload, and is never sent twice.

**For how it feels.** These are measured with the server answering after 3 seconds, and with a connection of 400 kbit/s, 400 ms away. They carry `app.saved-copy` and `app.slow-connection`.

- [ ] Opening the app, a bot or a chat that was open before shows its saved copy within 100 ms, without a loading screen. What changed follows in place, and nothing that is being read jumps.
- [ ] A chat that was never open here shows its frame, its bot and its title within 100 ms, and loads its last 50 messages. Older ones load on the way up. Until they are there, the chat before it is gone: its messages never stand under another title.
- [ ] A sent message is in the chat within 100 ms, marked as on its way. It is sent again with the same id until the server has it.
- [ ] A load that failed leaves what was shown. A change that the server refused, such as a name or a model, says so and keeps what was typed.
- [ ] What is on the screen loads first. Lists, models and other chats never go ahead of the open chat, and a choice such as the model shows its saved list at once.
- [ ] No click waits for the main thread: with 3,000 messages and 5,000 chats saved and an answer being written, no task takes longer than 50 ms. A streamed answer is drawn at most once per frame, only its unfinished part is read again, and neither the list nor other messages are drawn for it. A test counts that.
- [ ] The state and its place are saved together, once a second at most and never on the way of a click. They belong to one person: signing out or an ended session deletes them, and the next person on that browser never sees them, not even for a moment. Only the server's 401 ends a session, never a lost connection or another error. A copy that can't be read is thrown away and loaded again, so it can't stop the app from opening.
- [ ] The app reads the updates with `fetch` and `readUpdates`, not `EventSource`, which hides the comment lines. After 45 seconds without a byte, or when the phone wakes, it connects again with its place. It does so at once when the network comes back or the person does something, and says nothing about it for the first 3 seconds. While that goes on, everything saved stays usable.
- [ ] An app at rest asks for nothing: a minute with nothing going on makes no request but the open connection.
- [ ] The app keeps its last 20 connections and slow requests, with how long each step took and why each connection ended, and copies them from the settings. They hold no words of a chat. It also measures the time to the saved copy, to what is current and from sending to the first word, so that nobody has to guess what is slow.

Until B or C has recorded a scenario, D uses a copy it wrote by hand in `packages/web/test/drafts/`, in the same format. A draft is deleted when the real one is merged, and its tests carry no behavior id until then.

---

# Part E: Joining

## C5: Effort and fast mode

Asked for by Eric on 2026-12-30: choose how much a model thinks, from what that model really has, and answers that come faster for more.

What can be chosen comes with each model in `GET /v1/models`, so no app keeps a list of its own: `efforts` (the least first, empty if there is nothing to choose), `guessed` (nobody says which it has, so these are all there are), `effort` (what it does by itself, null if nobody said) and `fast` (what a faster answer costs, null if it has none).

| Where a model comes from | Effort | Fast mode |
| --- | --- | --- |
| OpenAI, a key | What Pi's library knows. OpenAI's list says nothing | The models on its price list for it, read on 2026-12-30. For the others, and whenever it is off, Fenir asks for the normal speed, since a project at OpenAI can be set to fast mode |
| Anthropic, a key | The library's, less what Anthropic's list leaves out | The same |
| Google, a key | What the library knows | None. Google sells only a place at the front of its queue |
| OpenRouter, a key | The library's, less what OpenRouter's list leaves out. None if it says nothing of efforts | OpenAI's and Anthropic's models that OpenRouter sells that way, read for each on 2026-12-30 |
| ChatGPT plan | What the plan's list says | What the plan's list says. It uses the plan up sooner |
| Claude plan | What Claude Code says | What Claude Code says. It is paid for on top of the plan |
| An address of one's own | What the library knows, if the address is one that it knows, such as Z.ai's or DeepSeek's. For any other model, every effort there is | None |

A choice is part of `model` on a bot or a chat: `{ account, model, effort?, fast? }`. So it belongs to that model, and another one starts from what it does by itself. Without an effort Fenir asks for none, and the model does what its provider has it do. Anthropic's models hear an effort with every message, so without a chosen one they are told what their list says they do by themselves. Anthropic's own list doesn't say it, so there it comes from a table. Until this, Fenir asked every model not to think where it could.

Eric, 2026-12-30: "if we can't determine what the model's effort settings are, we should fall back to just the full range". So "no effort setting" is said only of a model that is known to have none. Where every effort is offered, the one that was chosen goes out in the words that most servers know (`reasoning_effort`, or `output_config.effort` in Anthropic's format), or in the ones that the library knows for that address. A server can refuse it, and then what it said is shown with a note that the effort may be why. It can also ignore it, which nobody can see.

A choice that the model doesn't have is refused. One that it had and lost is left out of the next request, which then goes ahead. If the provider refuses a request, Fenir reads that account's list again at once, so the next message goes without what the model lost. Others can use fast mode on a shared account only while its owner lets them: `PUT .../share` takes `fast`, off at first, and turning it off sets their chats back to the normal speed.

The two tables in `pi.ts`, what each Claude does by itself and what is fast at each provider, are read again when the library is updated. A new model that isn't in them has no fast mode, and its default isn't shown.

The picker shows, from the top: a search, the chosen model with its effort and fast mode, the pinned models, and then each provider as a drop down, OpenRouter's by who made them. Pins are the person's, in their own space: `PUT /v1/models/pins` with `{ model, on }` answers with all of them, `GET /v1/models` has them as `pins`, and an update of the kind `pins` tells their other devices. A pin keeps the choice that was last used with its model, in a chat or for a bot, and picking the model from anywhere brings that back. It goes with its account.

**Behaviors:** `models.effort`, `models.pins`.

- [ ] For every provider: no effort asks for none, a chosen one is what the provider gets, and only what its list allows is offered.
- [ ] A choice counts from the next message, for the bot or for one chat, on all of the person's devices.
- [ ] A model pinned on one device is first on the other, with the effort used last, and nobody else sees it.
- [ ] Someone a model is shared with can't use fast mode until its owner allows it, and not after they take it back.

## E1: The rest of the joined tests

In `e2e/`, with the real server, two browsers and the third client:

- [ ] Ana and Ben chat side by side, each with a model of their own and one that Ana shares, for 50 messages each. Neither browser ever holds anything of the other's.
- [ ] While both answers are written: the server is killed, one browser goes offline, the provider closes a socket, Ana changes a model, a key and a limit. Afterwards all three clients and the database agree, and the provider was asked once for each request.
- [ ] From Home, Ana goes on with a bot's Bot Chat and starts a session with the same bot, with two bots in turn. All four show the right bot in both browsers and the third client, the provider was told the right bot each time, and no request holds another conversation's words (`bot.conversations`).
- [ ] On a slow connection, with one browser away for more than 200 changes: it shows its saved chat at once, then the right one, and answers to what Ana sends aren't held up by what she missed (`app.saved-copy`, `app.slow-connection`). If the lists or a page of messages are slow because of their size, the server compresses them.
- [ ] With 5,000 chats, a chat of 3,000 messages and 10 answers being written, the server answers the list, a page of messages and a sent message within 100 ms.
- [ ] Every table column, log line, update and model request is searched for the other person's markers.
- [ ] Every behavior with `joined` has a joined test, on a table with no recording-only ones left.

## E2: The real thing

On Eric's Linux container, over his tailnet, from a clean folder. A script like `scripts/stage1/run-all.ts` leads through it and saves each result in `contract/checks.json` with its commit. It is repeated before each release.

- [ ] Two people chat side by side on their own devices, each with a real model of their own and one the owner shares.
- [ ] `chat.reconnect` on a phone that was locked and changed from Wi-Fi to mobile data while an answer was written.
- [ ] `app.saved-copy` and `app.slow-connection` on a phone, on mobile data.
- [ ] `chat.reply`, `models.keys` and `models.custom` with a real key and a real address.
- [ ] `claude.sign-in` with two people's real Claude plans, on Linux and on a Mac. On the Mac each has a sign-in of their own, an entry in the Keychain or a file in their folder. `claude auth status`, started with that person's `CLAUDE_CONFIG_DIR` and `HOME` as Fenir starts it, names the right account for each. Each one's chat uses their own plan. After one signs out, theirs is gone and the other is still signed in. Until this has passed on a Mac, nobody has seen that the two stay apart there.
- [ ] `tokens.every-request` against the provider's own count, for a finished answer and for one cut off halfway. The second shows as estimated, then final if the provider can look it up.
- [ ] Keys, sharing and models are changed while the other person's answer is written, and it isn't interrupted.
- [ ] The gate covers every route, file and background task, and a marker search over the container's data and logs finds nothing in the wrong place.

Stage 2 is finished when E1, E2 and the gate have passed, and no stage 2 behavior is left open without a reason.
