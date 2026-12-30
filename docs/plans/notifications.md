# Fenir notifications build tasks

Part F of [stage 2](stage-2.md), whose rules for every part hold here too. The [plan](https://claude.ai/artifact/7VZwaBCCax2Z4EdUrEV6ks) says what people see and why. Eric approved it on 2026-12-29 with these adjustments:

- Web push is built in stage 2, with its settings and a check on a real phone.
- The bot's name and a short preview show by default. Each device can hide the preview.
- Finished answers and failures that need the person notify. One they stopped themselves never does.
- **Being read is what keeps a chat quiet, and nothing else.** Fenir open on another device, or in another chat, doesn't.
- Signing out or switching accounts ends the old subscription, and a notification already queued for one account is never shown to another on that browser. A test tries exactly that.
- Delivery is best effort, with durable IDs and deduplication. Nothing promises exactly once. What was read, as the server has it, counts whether or not anything was delivered.
- Policy, persistence and transport stay apart. Browser push is the first transport. Apple's, through an encrypted relay, comes with the iPhone app and changes neither of the others.
- The scope is notifications and what was read, on all devices.

**Not here:** voice, device features, the relay, notifications for anything but answers, quiet hours, a number on the icon, a list of past notifications. Leave no stubs for them.

## F1: Read on one device, read on all

Today each device keeps `unread` for itself (`chats/state.ts`), because the server has nothing to go by.

**Files:** `packages/protocol/src/app.ts`, `packages/server/src/{answers,chats,tables}.ts`, `packages/server/src/routes/chats.ts`, `gate/cases/chats.ts`, `packages/web/src/chats/{read,state,saves}.ts`, `packages/web/src/chats/chat.tsx`, the recordings.

- `Chat` gets `read: number` and `answered: number | null`: the `created` of the last message that was read, and of the last answer that ended. A chat is unread when `answered > read`. Two numbers, not one flag, so an app can show a chat as read at once and an older copy can't undo it. Only answers that ended can be read: a read while one is still being written says nothing about its end.
- `PUT /v1/chats/:chat/read` with `{ message }`. `read` only ever goes up. A read that changes something takes the next `n` and is an update like any other. One that doesn't changes nothing.
- The step that adds the column sets `read` to the last message of each chat that isn't still being written, so nobody's old chats turn unread.
- Writing a message in a chat, asking again and stopping an answer read everything before them.
- **When an app says that a chat was read:** it is the open chat, the page is visible and has the focus, some of the answer is on the screen, and there was input (pointer, scroll, key, touch) within the last 60 seconds. Opening the page and coming back to it count as input. It tells the server once per answer, and again only until the server has said that it knows. Without a connection it keeps the read and sends it later.
- An app at rest still asks for nothing.

**Behavior:** `chat.read`, joined: "A chat that was read on one device is read on all of the person's devices."

- [x] Two devices: read on one, the other's sign goes. The same after it was offline.
- [x] A late read of an older answer doesn't mark a newer one.
- [x] A visible window without focus, another open chat, and a focused window without input for a minute each leave it unread. The next input in it reads it.
- [x] A stage 2 folder from before opens with every chat read.
- [x] Gate: nobody reads or marks another person's chat.

## F2: What is worth a notification

**Files:** `packages/server/src/notices/policy.ts` (decides, and knows no database and no network), `notices/store.ts` (saves), `notices/send.ts` (hands to a transport), `packages/server/src/routes/notices.ts`, `gate/cases/notices.ts`, steps in `tables.ts`, and `packages/server/src/answers.ts`, where answers end.

```typescript
// policy.ts
export type Why = "answered" | "needs-you"
/** How an answer ended: done and too-long are answered, failed and interrupted need the person, stopped is nothing. */
export function worth(ended: Chat["ended"]): Why | undefined
export const settleMs = 10_000   // how long an app has to say that it was read
export const lastsMs = 24 * 3600_000

// send.ts
/** What one device is told. `id` is the notice's, the same however often it is sent. */
export type Told = { id: string; chat: string; bot: string; why: Why; preview: string | null }
export type Result = "handed-over" | "gone" | "refused" | { again: number } | "unknown"
export interface Transport {
  kind: string
  /** Throws a Refused with the reason, if this isn't an address of this transport. */
  check(address: unknown): string
  send(device: { id: string; address: string }, told: Told, until: number, signal: AbortSignal): Promise<Result>
}
```

- **Tables.** In the person's space: `notices (id, chat, message UNIQUE, why, created, shared)`, which goes with its chat, and `deliveries (notice, device, tries, again)`, a row for each device that still has to be told. In `server.db`: `targets (id, person, session, transport, sealed, fingerprint UNIQUE, preview, created)`, with the address sealed and a fingerprint for UNIQUE. An app makes the `id`, so it is unique for a person and not for the server. A target goes with its session, whoever ends that. No table holds a second copy of an answer: the preview is made from the message when it is sent.
- **A notice is saved in the transaction that ends its answer,** wherever that is: `finish`, `refuse`, and the step in `onOpen` that finds answers cut off by a restart. That step runs only when a space is first opened, so at its start the server opens every person's space, one after the other and beside everything else. That also finds what was saved and not sent yet.
- **After `settleMs` it looks once more.** Read by then, deleted, or older than `lastsMs`: dropped. Otherwise it goes to each of the person's devices. When it was made is saved, so a restart changes nothing about it. Each try looks again first.
- A newer notice of the same chat takes the place of the one before, also where that is still being tried, so an old one never covers a newer one.
- **Tries.** `again` waits as long as the service says, and else 30 seconds, doubling up to an hour, until `lastsMs`. `unknown` is tried again in the same way. That isn't blind, because the notice keeps its ID and the device shows an ID once. `gone` removes the device, `refused` gives up.
- A device belongs to one session, and a session can have several, since an iPhone's Home Screen app can start with Safari's cookie. Before every send the session is looked up again, for one ended by another process.
- Each person has four on their way at most, and one test that they asked for, for 10 seconds each. No answer, click or other person waits for it.

| Route | |
| --- | --- |
| `GET /v1/notices/key` | What a browser needs to subscribe. Comes with F3 |
| `PUT /v1/notices/device` | `{ id, transport, address, preview }`, for the session that asks. The app makes the `id`. The same address moves to this session |
| `DELETE /v1/notices/device/:id` | Its own only |
| `POST /v1/notices/device/:id/test` | Sends one to this device now, and answers with how it went |

- [x] Each way an answer can end, and a stop: the right notice or none.
- [x] Fenir in front in another chat, or in this one without a sign of the person, doesn't hold one back. Reading within 10 seconds does, from any device.
- [x] The server is killed before the notice is saved, between saving and sending, and between sending and its record. It goes out after the start, with the same ID.
- [x] A transport that takes 10 seconds holds up no answer and no list.
- [x] The third client, which isn't a browser, gets notices through a transport made for the test. `policy.ts` and `store.ts` import neither web push nor any transport.
- [x] Gate: with markers in everyone's chats, nobody's device is told another person's. Nobody lists, changes, tests or removes another person's device. A device of an ended session gets nothing.

## F3: Browser push

**Files:** `packages/server/src/notices/{seal,webpush}.ts`, `e2e/push.ts`, a stand-in for the browsers' services.

- Only `node:crypto`. `seal.ts` is RFC 8291 (`aes128gcm`), checked against the example in the RFC, and stays apart from `webpush.ts` because the relay can carry the same sealed text. The server's own key pair (RFC 8292) is made once and sealed in `settings`. Its contact is this repository's address, never the household's or a person's.
- Addresses may only be `https` at `fcm.googleapis.com`, `*.push.apple.com`, `*.push.services.mozilla.com` and `*.notify.windows.com`. Otherwise a member could point the server into the home network. No redirect is followed. Tests name their stand-in with an option of `serve`, and of the server's command (`--push-at`).
- `201` is handed over, which isn't delivered. `404` and `410` are gone. `429` and `5xx` are tried again, with `Retry-After`. Any other `4xx` is refused. A connection that was refused outright is tried again. One that broke after sending is unknown.
- `TTL` is what is left of `lastsMs`, `Urgency` is `high`, and `Topic` is a hash of the chat's ID, so that a service holding one for a sleeping phone replaces it. At most 2 KB of text.
- Nothing is logged but the service's name and its status.

- [x] The stand-in opens what it gets with the browser's keys, and with another browser's keys it can't.
- [x] Every status above, a socket closed before and after the request, and a service that never answers.
- [x] An address in the home network, on another host, with a login in it or without `https` is refused.

## F4: The web app

**Files:** `packages/web/src/{keep.js,notices.ts,me.ts,settings/notify.tsx,chats/read.ts}`, a manifest and icons in `public/`, `e2e/notices.test.ts`, `packages/web/test/notify.spec.ts`.

- **Settings, Account:** "Tell me on this device", "Show the beginning of the answer", and a button that sends a test. Permission is asked for straight from the tap, with nothing slow before it, or Safari refuses. When it can't work, it says why: no secure address, an iPhone's Safari tab (with how to add Fenir to the Home Screen), blocked in the browser's settings, or not in this browser.
- **Whose browser it is.** The worker keeps a binding: the device's `id` and nothing else. Every push names the `id` it was made for. The worker shows only a push that names the binding it has. For any other it shows nothing, and leaves the subscription alone, since the one there is now may be the next person's. With no binding at all it ends what is left. The worker's check and showing, and the page's forgetting and closing, take turns under one lock, so nothing comes up in between.
- **Signing out, switching and an ended session,** in this order: forget the binding, close what is on the screen, end the subscription. Then the server is told. It works without a connection too. The next person's subscription is a new one with new keys, so an old push can't be opened with them either.
- **No declarative push.** Safari would show it without asking the worker, and so without that check.
- **Showing.** `tag` is the chat, and the worker remembers the last 100 IDs, in a database of its own that a new version of the app doesn't clear. A repeated ID replaces its notification silently, since Safari ends a subscription whose pushes show nothing. An iPhone ignores `tag` ([WebKit 258922](https://bugs.webkit.org/show_bug.cgi?id=258922)), so the worker closes the chat's old one itself. On the first iPhone that tried it (2026-12-30), the old one stayed all the same. Others found that iPhones refuse to close one in its first 30 seconds. So the worker looks again after that, and whenever Fenir opens. With that the same iPhone kept only the newer one, and none after signing out (2026-12-30).
- **Opening.** A tap goes to the chat's saved copy, in the open window if there is one. Reading a chat closes its notification on that device.
- iPhones don't say when a subscription changed, so the app compares it at each start and sends a new one.

**Behavior:** `notify.answer`, joined, `real: ["Phone"]`: "When an answer ends and isn't read, Fenir tells each device the person chose, as far as its delivery service gets it there, and a tap opens that chat." `household.isolation` gets notifications in its sentence.

- [x] Joined: Ana's answer ends with her browser in another chat. The real server, a stand-in service and the real worker show it, and a tap opens the chat.
- [x] **A push for Ana is held at the service. She signs out, and Ben signs in on the same browser. The push is delivered: nothing of Ana's is shown, not even that there was something.** Again when Ben signs in without Ana signing out, when Ana's session was ended from another device and Ben then signs in, and when she signed out without a connection.
- [x] The same ID twice shows one notification. A second answer in the chat replaces the first.
- [x] With the preview hidden, no word of the answer is in the push itself.
- [x] The settings work by keyboard, at 360 pixels and at 200% text, and each reason above has its screen.

## F5: On real devices

Joins the script for part E's real checks, and is saved in `contract/checks.json` with its commit.

- [ ] iPhone, from the Home Screen, locked: an answer arrives, the preview shows and can be hidden, a second one replaces the first, and a tap opens the chat at once, with Tailscale on and off.
- [ ] Read on the computer: the phone gets none. Left open on the computer in another chat: the phone gets it.
- [ ] Signed out and in as someone else on that phone: nothing of the first person's shows.
- [ ] Android with Chrome, if there is one. Otherwise it stays open and says so.
- [ ] Chrome, Edge or Firefox on Windows, and Safari on the Mac.

A device that is signed out from another one while it is out of reach can still show a push that its service already had. The app says so where that is done.
