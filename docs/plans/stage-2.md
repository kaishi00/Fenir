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
| F. Notifications, voice, devices | After E | Gets a plan of its own then |

## Rules for every part

- **Stay in your files.** Shared files are `packages/protocol`, `packages/engine/src/types.ts`, `packages/server/src/{storage,tables,http}.ts`, `gate/household.ts` and `contract/`. Adding a line for your own area (a table step, a behavior, an import) goes in your pull request. Changing what another part uses goes in a small pull request of its own first, and the other threads are told.
- **Merge main into your branch before every pull request,** and again when another part has merged.
- **Every pull request brings its own evidence:** the behavior ids it adds, tests that carry them, and a gate case for each new route. New recordings are part of the pull request that changes the server.
- **Recordings and the stand-in never prove that the whole works.** A behavior that needs several parts has `joined: true` in `contract/behaviors.ts`, and stays incomplete until a test in `e2e/` has passed. See "Joined tests".
- **No model request is ever sent again by itself,** and a token count that never arrived is never zero. See A3 and B4.
- **Stage 1's rules hold.** Tools, pinned versions, one importer each for Pi, the sandbox and `node:sqlite`, no build step except in `packages/web`, no AI attribution in commits. See `docs/plans/stage-1.md`.
- **No new runtime dependency on the server.** The web app may use React and React DOM. Anything more needs a reason in the pull request.
- **Settings are live.** Nothing new is read only at startup, and each kind of setting has a test that changes it while another person's chat is being answered.
- **Not in stage 2:** making and editing bots, workstreams, memory, files, web search, tools in chats, compaction, projects, guests' end dates, removing a person. Leave no stubs for them.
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
| `POST /v1/join` | Anyone with the code | Makes the person, or sets the new password of an existing one, and signs in |

**Values:**

- Passwords: at least 10 characters, at most 1,000. Saved with Node's `scrypt`, `N` 2^17, `r` 8, `p` 1, 16 random bytes of salt, and the values beside the hash. `maxmem` has to be raised to 256 MB, since Node's default of 32 MB refuses these values. At most two are worked out at a time, because each takes 128 MB.
- Wrong passwords: after 5 for one name, a wait that doubles from 1 second to 60. The answer is the same for a wrong name, and takes as long.
- What a refused request answers: 403 for a wrong password, code or site, 429 with `Retry-After` for too many tries (at most 20 passwords wait to be worked out), 409 for what can't be done, such as an invite from someone who isn't the owner, 400 for what isn't valid. The body is `{ error }`, a sentence to show.
- Sessions: a random secret, only its fingerprint saved. One that isn't used for 90 days ends. `seen` is saved at most once an hour.
- Sign-in takes `keep: "cookie" | "secret"`. `cookie` sets `fenir` with `HttpOnly; SameSite=Strict; Path=/; Max-Age=7776000`, plus `Secure` when the request came over HTTPS (`X-Forwarded-Proto`), and the answer leaves the secret out. `secret` returns it for apps that aren't browsers, which send it as `Authorization: Bearer`.
- A request that uses the cookie and isn't a `GET` needs `Sec-Fetch-Site: same-origin`, or an `Origin` whose host is the request's `Host`. Otherwise 403.
- Invites: 7 days, one use. The code goes behind `#` in the link, `/join#<code>`, so no server log holds it.
- Forgotten password: `fenir-server reset-password <name>` on the server prints a code for `/join` that works once within an hour. Using it sets that person's password and ends their other sessions. The person, their space and all in it stay. The app offers the owner no reset, because that would open another person's space.
- `add-person` and the `keys` table go away. `scripts/stage1` signs in with a session instead.
- People from a stage 1 folder have no password. The owner gets in with the set-up code, everyone else with `reset-password`. Two people with one name: the command lists them and takes an id.

**Behaviors:** `account.sign-in`, `account.end-session`.

**Tests:**

- [ ] The set-up code makes one owner. A second use, a wrong code and a code from before a restart are refused.
- [ ] Two people sign in on two devices each. Ending one session refuses its next request, and the other three carry on.
- [ ] A changed password ends the other sessions of that person and nobody else's.
- [ ] A reset sets a new password for the same person in the same space, and the old password no longer works. Its code works once.
- [ ] A stage 1 folder with an owner, a member and a paired computer: both sign in, no person is added, and the computer still works.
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
export type Chat = { id: string; bot: string; kind: "bot-chat" | "session"; n: number; title: string; model: ModelRef | null; created: number; active: number }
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
  | { kind: "bot"; bot: Bot }
  | { kind: "chat"; chat: Chat }
  | { kind: "message"; message: Message }
  | { kind: "text"; chat: string; message: string; at: number; text: string }
  | { kind: "gone"; chat: string }
  | { kind: "changed"; what: "me" | "devices" | "people" | "models" }   // ask for it again
export function parseUpdate(x: unknown): Update
/** How every client applies an update. The web app and the test client both use this one. */
export function apply(state: AppState, u: Update): AppState
export type AppState = { bots: Record<string, Bot>; chats: Record<string, Chat>; messages: Record<string, Message[]>; reload: string[]; gone: string[] }
export const emptyState: AppState
/** Puts in messages that were loaded. They don't undo newer ones. */
export function loaded(state: AppState, chat: string, messages: Message[]): AppState
/** The updates in the body of `GET /v1/updates`, for apps that aren't browsers. */
export function readUpdates(body: AsyncIterable<Uint8Array>): AsyncGenerator<{ place?: string; update: Update }>
```

**Bots, Bot Chats and sessions** (Eric, 2026-12-29). A bot is a profile, not a chat. Each account owns its bots, their Bot Chats, sessions, workstreams and memory, and none of it ever belongs to two accounts. The household shares computers and the models its owner allows, never a bot or a conversation, so there are no permissions for sharing one.

- Every bot has exactly one Bot Chat, which keeps going, and any number of sessions. The database allows no second Bot Chat. It is made with its bot, and can't be renamed or deleted by itself.
- Every conversation names its bot when it is made, and keeps it. It is answered as that bot, with that bot's model unless it has one of its own, and with its own messages only. A session never gets the Bot Chat's, or the other way round.
- Bots, chats and messages are in the person's own space. A shared space can't hold any: `chats.ts` refuses it for everyone.
- A new account starts with one bot, Fenir. Stage 2 can only change a bot's model. The server can hold several, and the tests and `pnpm dev` have more than one, so apps never count on one.
- **Later.** Making and editing bots, with an avatar, instructions, tools and permissions, opens stage 3, and memory follows there. Bots don't share memory with each other. Whether a bot may read what is saved about the person themselves is still to be asked. Workstreams are stage 4: conversations of a third kind, which name the one they came from and aren't in the list of sessions. Each of these adds its own columns or kind then.

**The list of updates.** It keeps the latest change of each thing, not a history, so it never needs cleaning up and holds no text that was deleted.

- Each account has a counter. Saving a bot, chat or message gives it the next `n`, in the same transaction. A deleted chat leaves its id and an `n`.
- `GET /v1/updates?after=<place>` answers as server-sent events. `id:` is the place, a string that apps don't look into. Browsers send it back as `Last-Event-ID` by themselves. One connection covers all that is the person's.
- With a place, the server first sends what changed since, oldest first, then what happens from then on. Without one, it sends `start`, and the app loads the lists after that.
- `text` has no place of its own. `at` is where it goes in the message's text, and it replaces whatever was there and after. For an answer being written, a new connection first gets the text so far, with `at: 0`.
- A browser that comes back with a place first gets `changed` for all four kinds, since those have no place. After `start` there is no `text` with `at: 0`: the messages it loads hold the text so far.
- `apply` keeps the bot, chat or message with the higher `n`. `gone` keeps an older copy from bringing a deleted chat back. A `text` beyond the end of what it has puts the chat in `reload`.
- When a session ends, its update connections close. `onEnd` does that in the same process. Each connection also checks its session with every comment line, for one ended by `reset-password` in another process.
- Text being written is saved at least every second. A comment line every 20 seconds keeps the connection open. With 1 MB waiting, a client gets no more until it has read that, and then catches up from the database. One that reads nothing for 20 seconds is disconnected.

**Routes.** All answer with the asking person's own, so no address names a space: `GET /v1/bots`, `PATCH /v1/bots/:bot` (model), `GET` and `POST /v1/chats`, `GET`, `PATCH` (title, model) and `DELETE /v1/chats/:chat`, `GET /v1/chats/:chat/messages?before=` (50 at a time), `POST /v1/chats/:chat/messages` with `{ id, text }`. `POST /v1/chats` starts a session and takes `{ id, bot, title?, model? }`. To go on with a Bot Chat, an app sends to the bot's `chat`. A `PATCH` with `model: null` goes back to the bot's. The app makes the `id` of a chat and of a message. The same id again answers with what was saved. A different text under a message's id is refused, and so is the id of a deleted chat. `before` is a message's id, and messages come oldest first. No two messages of a chat have the same `created`, so it orders them. A session without a title takes one from its first message. `GET /v1/models` answers with what `Models.list` gives.

**Models,** in `models.ts`. C fills it in, and B only calls it.

```typescript
export type Offered = { ref: ModelRef; name: string; accountName: string; context: number | null }
export interface Models {
  list(a: Access, signal: AbortSignal): Promise<{ models: Offered[]; problems: { account: string; why: string }[] }>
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
- [ ] The same message sent twice, at once and after a restart, is saved once and answered once.
- [ ] A chat read before an update and applied after it doesn't undo the update.
- [ ] A chat deleted while a client is away disappears there, and no table still holds its text.
- [ ] A place from another server, or a made-up one, gets `start-over`.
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

**Files:** `contract/recordings/*.json`, `contract/record.ts`, `packages/server/test/recordings.test.ts`, `scripts/dev.ts`, scripts `record` and `dev` in `package.json`.

- A recording is what one client asked and got: `{ steps: ({ ask: { method, path, body? }, status, answer } | { updates: { place?: string, update: Update }[] })[] }`. Ids, places and times are replaced by `chat-1`, `place-1` and so on, so the same scenario always gives the same file.
- The test plays each scenario against a real server with the stand-in, and fails when the result differs from the file. `pnpm record` writes the files again.
- Scenarios: `set-up`, `sign-in`, `invite-and-join`, `first-chat`, `answer-in-pieces`, `reconnect`, `failed-answer`, `two-people`. B and C add theirs: `stop`, `interrupted`, `switch-model`, `chat-full`, `key-pending`, `shared-limit`.
- `pnpm dev` starts a server with the stand-in in a new temporary folder, with an owner and a member already there, and prints how to sign in. It listens on this computer only.

**Tests:**

- [ ] Every recording matches the server, on all three systems.
- [ ] Playing each recording through `apply` ends in the state the server reports.
- [ ] A test client that isn't a browser signs in with `keep: "secret"`, chats and catches up, using only `packages/protocol`.

---

# Part B: Chat on the server

## B1: The loop

`packages/engine/src/loop.ts` asks, runs what the model asked for, and repeats. It knows no database.

```typescript
export interface Turn {
  build(): Promise<Omit<AskRequest, "signal" | "write">>
  ask(r: Omit<AskRequest, "signal" | "write">): Promise<Answer | Wait>
  save(a: Answer): Promise<"done" | "more">
  runTool(c: ToolCall): Promise<{ text: string; failed?: boolean }>
}
export function runTurn(t: Turn, signal: AbortSignal): Promise<"done" | Wait>
```

`context.ts` builds each request from the database: the core instructions (at most 600 tokens), who the bot is, then the chat. Nothing else enters it. A chat in stage 2 has no tools, and the loop's tests use made-up ones.

- [ ] A chat's request holds exactly its own messages, checked against a saved copy. The first request of a new chat is under 700 tokens.
- [ ] A tool call with invalid input is answered to the model and doesn't run.
- [ ] Messages sent while an answer is written are answered in order, after it.

## B2: Stop, crash and failure

`POST /chats/:chat/stop` ends the answer and keeps the text so far. `POST /chats/:chat/again` asks again after `stopped`, `interrupted` or `failed`. A already turns requests that were still `sent` at a start into `lost`, and their messages into `interrupted`. Nothing is asked again by itself: only `again` does it, as a new request with a row of its own.

**Behaviors:** `chat.reply`, `chat.recover`, both joined.

- [ ] The server is killed before the request is sent, after it, and halfway through the answer. Each time the chat shows what was saved, the model was asked at most once, and `again` works.
- [ ] A connection that ends early without an error gives `interrupted`, never `done`.
- [ ] Two devices stop the same answer at once. Both see `stopped`.
- [ ] A plan's limit gives `failed` with when it can work again, if the provider says so.
- [ ] Joined: the server is killed while one browser's answer is written. Both browsers come back by themselves, the first shows what was saved, the second's chat is untouched, and the provider was asked once.

## B3: Switching models and a full chat

A new model takes over at the next message. One being written finishes with the model it started with. When the chat doesn't fit the new model, the switch is refused with the reason. When the next message of a session doesn't fit, it isn't sent, and the answer says to start a new session. The size is the provider's last count plus an estimate for what is new.

A Bot Chat has to go on, so it never says that. Until stage 3 brings compaction, the model gets the newest messages that fit, beginning with one of the person's, and the app says so (Eric, 2026-12-29: fine "as long as it's disclosed"). The answer's message names the first one the model was given, as `since?: string` beside `count`, whenever that wasn't the whole chat. The person still sees everything. For it, any model with room for the next message fits.

**Behaviors:** `chat.switch-model`, `settings.live`, both joined.

- [ ] The history of a chat with an OpenAI-style model goes to an Anthropic-style one and back.
- [ ] A switch while another person's answer is written doesn't touch it.
- [ ] A model that was removed gives a clear answer at the next message, and the chat stays.
- [ ] A Bot Chat that no longer fits is answered from its newest messages, says from which one, and still shows all of them. A session's next message is refused instead. Neither gets anything of the other's.

## B4: Token counts

`GET /v1/chats/:chat/requests` and `GET /v1/tokens?since=`, a person's own totals by day, account and purpose:

```typescript
export type Totals = { final: Tokens; estimated: Tokens; unknown: { requests: number; input: number } }
```

| What happened | `counted` | The numbers |
| --- | --- | --- |
| The answer finished and the provider sent its count | `final` | The provider's |
| The answer broke off or was stopped, or finished without a count | `estimated` | What `heard` brought last. For the rest, our estimate of what was sent and of the text that arrived, whichever is more |
| The server stopped, the connection broke or the provider had an error (5xx), and nothing had arrived from it | `unknown` | Our estimate of the input only |
| The provider couldn't be connected to at all, or refused with a clear answer (4xx) | `none` | None. It shows as refused and is in no total |

- Our estimate is one token for 4 bytes of what is sent or received. It can't see hidden reasoning, so the app says "at least about".
- The three are never added up into one number, in the API or on a screen.
- **Looking it up later.** `lookUp?(id: string): Promise<Tokens | undefined>` in the adapter asks about one request by the provider's id. It never sends the request again. Fenir tries after 1 minute, 10 minutes, 1 hour and 1 day, also after a restart, and then keeps the estimate. OpenRouter has this (`GET /api/v1/generation`). OpenAI has it only for answers it stores, and Fenir keeps `store: false`. Anthropic says its input at the start and its output as it goes, and has no lookup.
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

`accounts.ts`, with a table `accounts (id, kind, provider, name, address, sealed, state, pending)` in the person's own space. Routes `GET` and `POST /v1/accounts`, `PUT` and `DELETE /v1/accounts/:account`. `providers.ts` holds our own list of providers, and `pi.ts` turns an account into one of the library's. `pi.ts` stays the only file that imports Pi.

An address is OpenAI-style or Anthropic-style, with or without a key, and its model names are typed in or read from its list. Only the owner can add one, because it can point into the home network. Others use it when the owner shares it. No redirect is followed, and never the server's own address.

**Behavior:** `models.custom`, joined (`real: ["Server"]`).

- [ ] Both styles stream, stop and count tokens against `e2e/provider.ts`.
- [ ] An address that redirects, answers with a web page or never ends gives a clear reason.
- [ ] Gate: nobody lists, uses, changes or removes another person's account. A member can't add an address.
- [ ] Joined: the third client chats through both styles, and the socket is closed halfway in each.

## C2: API keys

Providers at first: OpenAI, Anthropic, Google, OpenRouter. A new key is tried with the provider's free list of models. Refused: not saved, with the reason. Not reachable: saved as `pending`, and the working key stays in use. Fenir tries it again after 1, 5 and 30 minutes, then hourly, and switches when it works. A replaced key finishes what is running, and a removed one cancels it. A key is never sent back to any app. Apps see its last 4 characters.

**Behaviors:** `models.keys` (`real: ["Server"]`), `settings.live`, both joined.

- [ ] Every way through: works, refused, down then up, down then refused. A working key is never replaced by an unproven one.
- [ ] Removing a key refuses new requests at once and cancels its own, while another person's answer carries on.
- [ ] No key is in an answer, a log, an error or `requests`, even when the provider repeats it in its error.
- [ ] Joined: Ana replaces her key in one browser while Ben's answer is written in the other. Ben's isn't interrupted.

## C3: Sharing

`shares.ts`, with `shares (account, on)`, `limits (account, person, tokens, days)` and `uses (request, account, person, started, counted, estimate, input, output, cached)` in `server.db`. A use is saved before the request is sent. `PUT /v1/accounts/:account/share` and `GET /v1/accounts/:account/uses`: amounts by person and day, and no chat, title or model text.

No limit unless the owner sets one. At the limit, the next request is refused with when it opens again. The one that crosses it finishes. Estimated and unknown ones count with their estimates, and the owner sees the three apart as well. A count that is looked up later corrects it. ChatGPT and Claude plans can't be shared.

**Behaviors:** `models.shared`, `settings.live`, both joined.

- [ ] Two people at the limit at once: at most the requests already running go over.
- [ ] Turning sharing off refuses new requests at once and cancels running ones, only for others.
- [ ] Gate: the owner's view of uses holds none of the markers in anyone's chats.

## C4: Claude plans

Off until the owner turns it on, with a note about the risk. First read Anthropic's current rules again and write what they say in the pull request. If they now rule it out, stop and ask Eric. Fenir runs Anthropic's own Claude Code, unchanged, and each person signs in there. Each person has a folder and home of their own, and Fenir never reads the login. It says it is Fenir asking.

- [ ] Two people signed in at once never use each other's login, tested with a stand-in program that reports which folder it was given.
- [ ] Turning it off behaves as it does for ChatGPT plans.

---

# Part D: Web app

`packages/web`, with React and Vite. It uses `packages/protocol` for every type and for `apply`, and talks only to `/v1/`. `pnpm --filter @fenir/web build` makes the folder that `serve` takes. Its own tests run with Playwright against the recordings, on a phone's size and a computer's, in a CI job `Web app` that joins `CI Gate`. They carry behavior ids, and Playwright's results go into the same table, but not as joined ones. Each task also adds its case to `e2e/`, with the real server.

| Task | What it builds | Recordings |
| --- | --- | --- |
| D1 | The frame, set-up, sign-in, joining, the player for recordings, and the first joined test | `set-up`, `sign-in`, `invite-and-join` |
| D2 | Home, with a message box that says whether it goes on with a bot's Bot Chat or starts a new session with that bot. Bots, sessions with their bot on them, writing, answers as they are written, stop, again, choosing a model, what a full Bot Chat left out, connection lost | `bots`, `first-chat`, `answer-in-pieces`, `reconnect`, `failed-answer`, then B's |
| D3 | Settings for models: keys, addresses, sharing, limits, plans, what is active and what is pending | C's |
| D4 | People, invites, devices, password, tokens | `invite-and-join`, `two-people`, B's |

**For every screen:**

- [ ] Works at 360 pixels wide, by touch, by keyboard alone, and at 200% text size. Focus is always somewhere visible.
- [ ] Every control has a name that starts with the words on it. A finished answer is said once, and what streams isn't.
- [ ] Light and dark follow the system. An automated accessibility check finds nothing serious.
- [ ] Answers are drawn as formatted text without ever using HTML from the model. A picture address in an answer loads nothing.
- [ ] Selecting a bot opens its Bot Chat. A session shows its bot in every list and in its header.
- [ ] A message being written survives a lost connection and a reload, and is never sent twice.

Until B or C has recorded a scenario, D uses a copy it wrote by hand in `packages/web/test/drafts/`, in the same format. A draft is deleted when the real one is merged, and its tests carry no behavior id until then.

---

# Part E: Joining

## E1: The rest of the joined tests

In `e2e/`, with the real server, two browsers and the third client:

- [ ] Ana and Ben chat side by side, each with a model of their own and one that Ana shares, for 50 messages each. Neither browser ever holds anything of the other's.
- [ ] While both answers are written: the server is killed, one browser goes offline, the provider closes a socket, Ana changes a model, a key and a limit. Afterwards all three clients and the database agree, and the provider was asked once for each request.
- [ ] From Home, Ana goes on with a bot's Bot Chat and starts a session with the same bot, with two bots in turn. All four show the right bot in both browsers and the third client, the provider was told the right bot each time, and no request holds another conversation's words (`bot.conversations`).
- [ ] Every table column, log line, update and model request is searched for the other person's markers.
- [ ] Every behavior with `joined` has a joined test, on a table with no recording-only ones left.

## E2: The real thing

On Eric's Linux container, over his tailnet, from a clean folder. A script like `scripts/stage1/run-all.ts` leads through it and saves each result in `contract/checks.json` with its commit. It is repeated before each release.

- [ ] Two people chat side by side on their own devices, each with a real model of their own and one the owner shares.
- [ ] `chat.reconnect` on a phone that was locked and changed from Wi-Fi to mobile data while an answer was written.
- [ ] `chat.reply`, `models.keys` and `models.custom` with a real key and a real address.
- [ ] `tokens.every-request` against the provider's own count, for a finished answer and for one cut off halfway. The second shows as estimated, then final if the provider can look it up.
- [ ] Keys, sharing and models are changed while the other person's answer is written, and it isn't interrupted.
- [ ] The gate covers every route, file and background task, and a marker search over the container's data and logs finds nothing in the wrong place.

Stage 2 is finished when E1, E2 and the gate have passed, and no stage 2 behavior is left open without a reason.
