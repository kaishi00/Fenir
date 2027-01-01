# Stage 4: the browser for bots

Parts S4 to S6 of the [stage 4 plan](https://claude.ai/artifact/DonS9e4nz4vGZFMPfaLxZH), as they are built. The
household environment, its filter and its limits are parts S0 to S3.

## Where the two meet

`packages/browser` runs as a process inside one person's limits. It knows nothing of the server. It gets a `Place`:

- `folder`: that person's folder. Profiles and open tabs are in its `browser`, which outlives a stop. The person's
  commands must not be able to write there.
- `wayOut`: the socket of the filter for that person, or of each of their bots. It speaks HTTP with CONNECT and looks up names itself. The box
  has no other way out, and without the socket no browser starts.
- `check`: why people can't be kept apart here. It is asked before every start, and any answer means no browser. The answer comes from outside the person's limits.

`src/main.ts` is that process: `node main.ts <folder> <sockets>`, with a socket named after each bot in the second. Whoever starts it gives its input and output to
`joinBrowsers`, and gets the same calls as `openBrowsers` has. It ends when its input does. If it ends by itself,
what a bot was doing is told as unknown, and a new one has to be started.

## How the server reaches it

The runner opens a second connection to the server and holds it (`packages/protocol/src/asks.ts`). The server asks
over it, and the runner answers with one bounded result, with parts such as pictures on the way. Nothing of it is
saved. What was asked when the connection ends is unknown, and is never asked again. `packages/runner/src/browsers.ts`
starts a person's process when it is needed, inside that person's share, and `packages/server/src/browser.ts` is what the
tool and the viewer use. Whose browser it is comes from the person's access and the chat, never from what was asked.
Profiles and pages of deleted bots and chats are removed at once, or before the browser is next used.

## The home network

Each bot's browser has a filter of its own. How far it lets that browser go is worked out by the server for each step
(`packages/server/src/browser-reach.ts`), and the filter looks at every connection (`packages/home/src/reach.ts`).

| `home` | Opens |
| --- | --- |
| `closed` | The internet only. Members' and guests' bots always have this, whatever is saved |
| `others` | The home too, without the computer that Fenir runs on |
| `all` | That computer's other services too, without Fenir |

With `administer`, Fenir itself opens at each level. That is a setting of its own. Nobody can set either yet, so all
are `closed`.

- Fenir is known by its port on each address of its computer, however that is written, and by the names and ports
  that its owner has opened it with. Another way in, such as a proxy elsewhere under a name that its owner never used,
  isn't recognized. There a bot only finds the page to sign in, since its browser is signed in as nobody.
- A setting that is taken back ends what is open and may not be any more. Of two that the runner hears, the later counts.
- A runner that the household shares never opens the home, whatever the server says.
- On a computer that isn't Fenir's own, `addresses` says which one is. `own` are ports there that nothing opens.

## Rules

- **One number for each page.** It goes up when the page becomes another one or shows another screen, a tab comes to the front, a person takes
  over or gives back, or the browser was stopped. A bot gives the number it read with everything it does. An older one
  is refused, and the bot gets the page as it is now.
- **One gate.** During a takeover nothing of the page is read. What waited is never done afterwards. What was under
  way is given up after 0.7 seconds, and is told as unknown if it could have happened. A page that doesn't answer
  anymore is closed and opened again, on both sides of a takeover, so nothing of it comes later.
- **Text without secrets.** Fields for passwords, codes and cards, and all that was typed during a takeover, are taken
  out before a page is cut, searched or compared. They are kept in memory only. After a restart of the process, only
  the fields themselves are still known. A site can show a secret in another form, and nothing catches that.
- **Short results.** At most about 2,000 tokens. After an action, only what changed, unless that is most of the page.

## In a chat

- Each bot has a switch, "Its own browser", off at first. The tool is there only for people whose runner on Fenir's own
  computer is there and can keep a browser apart. Today that is Linux. Everywhere else it is refused, not only hidden.
  Whether Chromium is installed and the box works is tried at every start. If not, nothing starts, and the first use says why.
- A bot clicks and types on every site without asking, also where its browser is signed in as the person (Eric,
  2026-12-31). The person can watch, take over or stop it at any moment, and turn its browser off.
- What a page offers for download becomes a file below the bot's answer, of any kind and up to 25 MB, as for files that a
  person adds. The browser's process takes it in, the server fetches it in pieces, and then it is gone from there. The bot
  reads it by its code with `read`, if Fenir can read that kind, and what is in it counts as what the page says. At most
  ten wait at once, so that a page can't fill the computer. What the bot must not read on a page is hidden from it in the
  file's text too. The person's file stays as it came. A slow one comes with the bot's next look at the page.
- With `attach` a bot gives a page a file by its code or name: one that its person gave it, that it made or that it
  downloaded, never another person's or another bot's. It works for a file field and for a button that opens one.
- It does so at once if the person sent that file in this chat, or wrote its whole name or its code there themselves (Eric,
  2026-12-31). For a task, the messages that it was started from count too. For any other file it asks first, with the
  file and the site, and the yes counts for both of them in this chat. What a page, a file or the bot says never counts.
  Fenir can't know for which site the person meant it, and a site can pass on what it gets.
- With `look` a bot gets a picture of what is on the screen, for a map or a drawing. It is offered only to a model that is
  known to see; of a model at someone's own address nobody may know it, and then it isn't. What the text hides is painted
  over: fields for passwords, codes and cards, and everything that the person typed, wherever it stands, also in frames. If
  a part of the page doesn't answer, there is no picture. What a page draws itself, such as text in a canvas, can't be told
  apart and isn't hidden. Nor does this hold against a page that wants to show the bot what it was given: it could always
  write that in another way. The picture is never saved: it is in memory until the answer ends, the newest ten at most.
- What the person downloads while they have the browser isn't kept yet, and the bot hears nothing of it.
- `approvals.ts` is for what does ask first, which tasks bring with commands. The tool waits for the answer, for this
  chat or always. A message instead of an answer, a stop or a restart withdraws the question, and words in a chat are
  never a yes. Both kinds of yes are taken back in the bot's profile.
- The live view stands beside the chat, or covers it on a phone. At most two pictures are on their way, and the next one
  comes once the app has drawn one, so a slow line gets fewer pictures and not later ones. None is ever saved.
- Taking over is one press. What the person does goes to the page in order. If a request is lost, what was still waiting
  is dropped, because the page may be another one by then. Whoever closes the view still has the browser, and the line
  above the message box says so.

- An answer waits at most 30 minutes for the browser. Then the bot says that it waits, and its chat remembers that
  (`chats.waits`). Giving the browser back lets it go on by itself, in a chat and in a task: Fenir tells it to read the
  page first and to decide again. What it had asked for before is never done, and it counts as no word of the person's.
  It doesn't go on if the person stopped it or turned its browser off meanwhile, or if its task has ended.

- Two browsers run at once for everyone who shares Fenir's own computer, and two more for its owner, whose bots have a runner
  of their own. The next one waits its turn, first come first served. One that nobody has used for a minute is stopped for
  it, and its pages are there again when it is next used. Whoever waits sees why, in the chat and in the live view. After ten
  minutes the bot hears that none became free. A page that someone watches counts as used.

## Still to come

A try on a real phone, and with the household's own filter on a real computer.

Not built: files and downloads for the person while they have the browser, a full desktop.
