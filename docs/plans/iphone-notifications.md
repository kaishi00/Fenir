# Fenir iPhone notifications build tasks

The [plan](https://claude.ai/artifact/CnTahPJLxRH617Y6tMKL3A) says what people see and why. **Eric hasn't approved it yet, so nothing here is built.** It adds a transport to [notifications](notifications.md), whose rules hold here too: policy, persistence and transport stay apart, only reading keeps a chat quiet, delivery is best effort with durable IDs.

**The relay is a push service like the browsers'** (RFC 8030, 8291, 8292), with Apple behind it. So the server sends with `webpush.ts` and `seal.ts` as they are, and the relay gets what a browser's service gets: an address, sealed bytes, `TTL`, `Topic` and the server's signature.

**Not here:** Live Activities, calls, the Watch, badges, Android. Leave no stubs for them.

## I1: The relay

**Files:** `packages/relay/`, which imports nothing of Fenir and which nothing imports. Only `node:` modules. A Dockerfile, and a stand-in for Apple in its tests.

| Route | |
| --- | --- |
| `POST /v1/addresses` | `{ token, key }`: the phone's token from Apple and the public key of the server that may send. Answers `{ endpoint }` |
| `POST /p/:pass` | One notification, as RFC 8030 has it. `201`, `404`, `410`, `413`, `429` or `503` |
| `GET /health` | Whether it runs |

- **It saves nothing.** The pass is the token and the key, sealed with the relay's own key. A pass that it can't open is a `404`, so after a lost relay key the server drops the address and the app asks for a new one.
- A request has to be signed by the key in the pass, for this relay's origin and not run out. So a pass alone is worth nothing.
- To Apple: `mutable-content`, a fixed text without anything of the household, the sealed bytes in base64, `apns-collapse-id` from `Topic`, `apns-expiration` from `TTL`, production only. All of it has to fit in 4,096 bytes, else `413`.
- `Urgency: very-low` marks a silent update (I2). It goes as `background` with priority 5.
- Apple's `410`, and `400` with `BadDeviceToken`, are `410`. `429` and `5xx` are passed on with `Retry-After`. A connection that broke after sending is `502`, which the server already takes for "again".
- One provider token for all, renewed every 40 minutes, and one connection that is kept.
- Limits are counted in memory, by phone and by sender's address, and only to keep Apple from blocking the key. Over a limit is `429`, never a lost notification.
- It logs counts and status codes. No token, pass, address or key, and the proxy in front of it logs none either.

- [ ] The stand-in gets exactly the bytes that the server sealed, and opens them with the phone's keys and no others.
- [ ] Every answer of Apple's above, a connection closed before and after the request, and a restart in the middle.
- [ ] Another server's signature, one for another origin, one that ran out, a changed pass and one of an older relay key get nothing through.
- [ ] After a thousand notifications, its disk and its log hold no token, address, key or pass.

## I2: The server

**Files:** `notices/{webpush,send,store}.ts`, `routes/notices.ts`, `approvals.ts`, a step in `tables.ts`, `contract/behaviors.ts`, `gate/cases/notices.ts`, the recordings.

- **The relay's origin is a setting of the owner's,** with the publisher's as its default, and joins the allowed services. The server never contacts it before a phone gave it an address there. Changing it counts at once, and addresses at the old one are dropped.
- **A question in full.** `Told` gets `asks: { id, title, what, may }` for an open approval, only for a device that asks for it when it sets itself up, so that nothing changes for browsers. `what` is the whole command. If it doesn't fit, or the device hides previews, `asks` is left out and the notification opens the chat. The app answers with `POST /v1/approvals/:approval`, as today: an answer counts for that ID alone, and a second one changes nothing.
- **Taken back.** When a chat was read, or a question answered or withdrawn, each phone that was told gets a silent update that names the chat and up to when. At most two an hour for each phone, the newest state in each. The next notification brings the same.
- A phone's address goes with its session, as a browser's does.

- [ ] Joined: the real server, the real relay and the stand-in for Apple. An answer arrives, is read on another device, and is taken back.
- [ ] A question's whole command arrives and "once" runs exactly that, once, also when it is answered twice or late. One that is too long, or on a device that hides previews, brings no `asks`.
- [ ] No word of a hidden preview or of a command in what the relay sees.
- [ ] Gate: nobody's phone is told another person's. A person's approval can't be answered by someone else who has its ID. After signing out and in as someone else, what was on its way can't be opened.
- [ ] An address at home, or at a relay that isn't the owner's setting, is refused.
- [ ] A relay that is down holds up no answer, and what waited arrives within the day.

## I3: The phone

In [Fenir-mobile](https://github.com/kaishi00/Fenir-mobile): the target `NotificationService`, and a part shared with the app through the keychain group and the app group.

- The key pair is made on the phone for each account that signs in, readable after the first unlock since a restart, on this device only. Signing out deletes it before anything else.
- The extension opens the text, checks that it names the binding it has, drops an older one of the same chat, and sets the bot's name, face, text and buttons. If it can't open it, the fixed text stays.
- "Run once" has `authenticationRequired`, unless its switch is off. "Don't run" never has. The app sends the answer in the background. Without an answer from the server it says "Not sent" in a notification of its own, and never tries again by itself.
- The server's and the phone's code are tested against the same sealed examples, recorded in `contract/recordings/`.

- [ ] In the simulator: shown, replaced, taken back, signed out, and Ben after Ana with one of Ana's still on its way.
- [ ] Interrupted between the tap and the server's answer: said as not known, and looked up when the app opens.

## I4: Online, and on a real iPhone

Each needs Eric's own yes: putting the relay on the internet, and the notifications key, which goes from their PC to that computer and nowhere else.

- [ ] Locked iPhone: an answer, a question with both buttons, with and without Tailscale and on mobile data.
- [ ] Whether an empty line can be kept from showing after someone else signed in.
- [ ] Read on the computer: how soon it goes from the phone.
- [ ] After a day of use, nothing about anyone on the relay's disk or in its log.
