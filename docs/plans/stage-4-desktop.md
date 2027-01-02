# Stage 4: Fenir's app for computers, and its browser

Eric's wishes and the trials behind this are in [the plan](https://claude.ai/artifact/UuGhU78RbSkgLV36yGbXLY). The
design was settled on 2027-01-01, after a browser's sign-ins and tabs had moved from Windows and from a Mac to Linux and
back.

## Rules

- **One Fenir to build.** The app shows the pages that the server gives every browser. What only it can do is added
  around them.
- **One browser for each bot,** with one place that has it at a time. In the app its pages are real ones beside the chat.
  Everywhere else the live view shows them, wherever they run.
- **It goes on without its window,** for the chats and for a bot in its browser.
- **It is never a boundary for the server.** What a bot may reach is decided on the server, and a member's app gets
  nothing that the member wouldn't get in a browser.

## Parts, one PR each

1. The app: finds the person's Fenir, shows it, goes on in the background.
2. The bot's browser in it, with sharing: the bot stops when the person clicks or types, shows when it is about to go on,
   and has a Pause button. It always goes on from a fresh look at the page.
3. One browser that moves. The server gives it to one place for a limited time, and keeps its state sealed for one
   person and one bot: cookies, storage and tabs. It goes back to the app only when the person opens it there and the bot
   isn't in the middle of a task. Lost in a move: the Back list, text that wasn't sent, keys that a site bound to the computer.
4. The home network, as a setting of each of the owner's bots.

Set-up screens, updates, signing and the downloads are the installer's part. Notifications while the app runs come with
it or after it: a browser's push doesn't reach an Electron app.

## The app (part 1)

- It asks for the address once, and takes only what answers as a Fenir. Without `http://` it tries the encrypted address first.
- Closing the window hides it, so the same page is there at once. It is quit from its icon beside the clock or in the menu bar.
- Only the person's own Fenir is shown. Other links open in the computer's browser.
- Every page runs in Chromium's sandbox. Fenir's own page can only say where a bot's browser goes and what the person does with it.
- If Fenir doesn't answer, the app says so and opens by itself once it does.

## The bots' browser in the app (part 2)

- **Its pages are the app's own,** each bot's in a profile of its own, and `packages/browser` drives them as it drives
  Chromium on the server: the same tool, tabs, secrets, downloads and questions. It talks to them inside the app, so no
  port is open that another program could use, and a bot never sees another bot's pages.
- **The page lies over its frame** in the web app, which draws the tabs, the address and whose turn it is. Nothing can be
  drawn over a native page, so it goes away while a menu or a question covers its frame.
- **Without a window it rests** in one that nobody sees, and goes on: outside the screens on Windows and Linux, hidden on a Mac.
- **The server asks, the app answers,** over a connection that it holds as the person's signed-in device (`/v1/app`). It
  is asked only about the browsers of that person's bots, and the connection ends with the sign-in.
- **A click, a key or the wheel takes the browser at once.** What the app sends for a bot is told apart from the person's
  own hand. If the bot waits, it goes on 30 seconds after the last thing they did. The last 20 are shown. Pause has no end, and neither has signing in: from
  a page that asks for a name, a password or a code on, it goes on only when they say so.
- **It comes to the app** when the person opens it there. If the bot used it in the last minute it stays where it is
  until the bot is done, and is seen as pictures till then. If the app is gone, the server's own goes on.
- **On a server with Windows or a Mac,** which has no browser of its own, the app's is used whenever the app runs.
- **The network:** every page goes through the same filter as on the server, so for now none reaches the home. Part 4
  opens it for the owner's bots. On a person's own computer it guards against pages and bots, not against the person.

## One browser that moves (part 3)

- **A bot's browser is in one place at a time.** The server writes down which (`browsers` in the person's database), with a
  number that goes up with each move. Only whoever has that number holds the newest. An older one is replaced, never merged.
- **What moves** is cookies, what sites keep (local storage, databases, and each tab's own), the tabs, and whose turn it
  is. It is read out of one Chromium and put into another, whatever system each runs on. Where it goes on it names itself to
  sites as the person's computer does, with its language and time zone, since many sites end a sign-in that changes its computer.
- **What doesn't:** the Back list, text that wasn't sent, what a site keeps that only that browser can hold, such as a key bound to it, and a
  database that couldn't be read just then. The bot is told which sites lost something.
- **How much moves has no limit,** also of one site. Each database is read in parts, all as it was at one moment, and it goes in pieces, which the server
  writes down one by one, sealed, as long as 1 GB of the disk stays free on each side.
- **The server always has the newest from an app,** since that can be gone at any time: it sends a copy a few seconds after
  something changed. The copy is sealed with the server's key, for that bot and that number. What the person typed is apart
  from it and only in memory. So after a restart of Fenir with the app gone, only the fields for secrets
  themselves are still known, as after any restart (`stage-4-browser.md`). What open pages keep is read again every 20 seconds.
- **If the app is gone for three seconds,** the browser goes on on Fenir's computer when the bot next needs it, from the last copy.
  The app then stops its own, except the page that the person looks at. If that went on elsewhere meanwhile, they get the newest once Fenir is back.
- **Before a browser moves, its pages close,** so nothing that a site writes at the last moment is left behind.
  Where one doesn't close, the whole browser ends, and is read once it runs again without any page.
- **If a browser can't be taken out,** it stays where it is and is used there, with its pages opened again. An older copy never goes on elsewhere while
  the app can be reached.
- **What a site kept and couldn't be put back** stays beside the browser and in every copy, and is tried again while it
  runs. The bot is told. A database is there whole or not at all, and what the site made itself since counts.
- **A bot that waits for its person** waits on wherever the browser goes, and looks at the page anew once it has it back.
- **Nothing is done twice.** An action whose connection broke is unknown, and a reference from before a move is void.
