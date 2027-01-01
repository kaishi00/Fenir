# Fenir iPhone notifications build tasks

The [plan](https://claude.ai/artifact/CnTahPJLxRH617Y6tMKL3A) says what people see and why. Eric approved it on 2026-12-31, with the relay beside Conduit's, as a program of its own. It adds a transport to [notifications](notifications.md), whose rules hold here too: policy, persistence and transport stay apart, only reading keeps a chat quiet, delivery is best effort with durable IDs.

**The relay is a push service like the browsers'** (RFC 8030, 8291, 8292), with Apple behind it. So the server sends with `webpush.ts` and `seal.ts` as they are, and the relay gets what a browser's service gets: an address, sealed bytes, `TTL`, `Topic` and the server's signature.

**Not here:** Live Activities, calls, the Watch, badges, Android. Leave no stubs for them.

## I1: The relay

**Files:** `packages/relay/`, which imports nothing of Fenir and which nothing imports. Only `node:` modules. A Dockerfile, and a stand-in for Apple in its tests.

| Route | |
| --- | --- |
| `POST /v1/addresses` | `{ token, key }`: the phone's token from Apple and the public key of the server that may send. Answers `{ endpoint }` |
| `POST /p/:pass` | One notification, as RFC 8030 has it. `201`, `404`, `410`, `413`, `429`, `503` or `504` |
| `GET /health` | Whether it runs |

- **It saves nothing.** The pass is the token and the key, sealed with the relay's own key. A pass that it can't open is a `404`, so after a lost relay key the server drops the address and the app asks for a new one.
- A request has to be signed by the key in the pass, for this relay's origin and not run out. So a pass alone is worth nothing.
- To Apple: `mutable-content`, a fixed text without anything of the household, by its key (`loc-key`) so that the phone can translate it, the sealed bytes in base64, `apns-collapse-id` from `Topic`, `apns-expiration` from `TTL`, production only. All of it has to fit in 4,096 bytes, else `413`.
- `Urgency: very-low` marks a silent update (I2). It goes as `background` with priority 5.
- Apple's `410`, and `400` with `BadDeviceToken`, are `410`. `429` and `5xx` are passed on with `Retry-After`. Trouble with the publisher's own key or topic is `503`, so that no phone loses its address or a notification over it. No answer from Apple is `504`: the phone may have it, so the server tries again and later takes it back either way.
- One provider token for all, renewed every 40 minutes, and one connection that is kept.
- Limits are counted in memory, and only to keep Apple from blocking the key: notifications to one phone, and new addresses for one asker. How many phones a server tells isn't counted. Over a limit is `429`, and the server tries again later, so no notification is lost. Both are 60 a minute. `RELAY_PER_PHONE` and `RELAY_PER_ASKER` change them, and 0 takes one away.
- It logs counts and status codes. No token, pass, address or key, and the proxy in front of it logs none either.

- [x] The stand-in gets exactly the bytes that the server sealed, and opens them with the phone's keys and no others.
- [x] Every answer of Apple's above, a connection closed before and after the request, and a restart in the middle.
- [x] Another server's signature, one for another origin, one that ran out, a changed pass and one of an older relay key get nothing through.
- [x] After a thousand notifications, its disk and its log hold no token, address, key or pass.

## I2: The server

**Files:** `notices/{webpush,send,store}.ts`, `routes/notices.ts`, `approvals.ts`, a step in `tables.ts`, `contract/behaviors.ts`, `gate/cases/notices.ts`, the recordings.

- **The relay's origin is a setting of the owner's,** with the publisher's as its default, and joins the allowed services. The server never contacts it before a phone gave it an address there. Changing it counts at once, and addresses at the old one are dropped. Until the publisher's is online (I4) there is none, and the owner's switch in the web app comes with it, so that nobody sees a setting that does nothing.
- **A question in full.** `Told` gets `asks: { id, of, title, what, sites, may }` for an open approval to run a command or reach a site, only for iPhones, so that nothing changes for browsers. Other questions open the chat. `what` is the whole command. If it doesn't fit, or the device hides previews, `asks` is left out and the notification opens the chat. The app answers with `POST /v1/approvals/:approval`, as today: an answer counts for that ID alone, and a second one changes nothing.
- **Taken back.** When a chat was read, or a question answered or withdrawn, each phone that was told gets a silent update with the IDs of the notifications that are no news any more, `{ device, gone }`. At most two an hour for each phone, because Apple holds back an app that sends more than two or three. The next notification brings the same in its own `gone`.
- A phone's address goes with its session, as a browser's does.

- [x] Joined: the real server, the real relay and the stand-in for Apple. An answer arrives, is read on another device, and is taken back.
- **In the person's language.** What reaches a phone says what happened, in `why`, and the phone writes that in its person's language, with previews on and off. A question that waits is `question`, so it never reads like an answer that failed. The relay's own text is a `loc-key`, which iOS looks up in the app. A `preview` can still be a sentence of the server's in English, so the phone's label always stands above it.

- [x] A question's whole command arrives and "once" runs exactly that, once, also when it is answered twice or late. One that is too long, or on a device that hides previews, brings no `asks`.
- [x] No word of a hidden preview or of a command in what the relay sees.
- [x] Gate: nobody's phone is told another person's. A person's approval can't be answered by someone else who has its ID. What was on its way after signing out and in as someone else is the phone's part (I3).
- [x] An address at home, or at a relay that isn't the owner's setting, is refused.
- [x] A relay that is down holds up no answer, and what waited arrives within the day.

## I3: The phone

In [Fenir-mobile](https://github.com/kaishi00/Fenir-mobile): the target `NotificationService`, and a part shared with the app through the keychain group and the app group.

- The key pair is made on the phone for each account that signs in, readable after the first unlock since a restart, on this device only. Signing out deletes it before anything else.
- The extension opens the text, checks that it names the binding it has, drops an older one of the same chat, and sets the bot's name, face, text and buttons. If it can't open it, the fixed text stays.
- "Run once" has `authenticationRequired`, unless its switch is off. "Don't run" never has. The app sends the answer in the background. Without an answer from the server it says "Not sent" in a notification of its own, and never tries again by itself.
- The server's and the phone's code are tested against the same sealed examples, in `contract/iphone.json`.

- [ ] In the simulator: shown, replaced, taken back, signed out, and Ben after Ana with one of Ana's still on its way.
- [ ] Interrupted between the tap and the server's answer: said as not known, and looked up when the app opens.

## I4: Online, and on a real iPhone

Each needs Eric's own yes: putting the relay on the internet, and the notifications key, which goes from their PC to that computer and nowhere else.

- [ ] Locked iPhone: an answer, a question with both buttons, with and without Tailscale and on mobile data.
- [ ] Whether an empty line can be kept from showing after someone else signed in.
- [ ] Read on the computer: how soon it goes from the phone.
- [ ] After a day of use, nothing about anyone on the relay's disk or in its log.
