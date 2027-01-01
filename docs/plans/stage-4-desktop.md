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
- Every page runs in Chromium's sandbox, and Fenir's pages get nothing from the app.
- If Fenir doesn't answer, the app says so and opens by itself once it does.
