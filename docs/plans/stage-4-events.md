# Stage 4: outside events wake bots

Eric approved this plan on 2027-01-01. A bot or a task can wait for something that
happens outside of Fenir, such as the checks of a pull request. It sleeps until then,
without a model and without asking again and again, and goes on with its job once.
It is another trigger for tasks as they are, not a system beside them.

## Parts

1. **Expecting, receiving, waking.** This is built: `packages/server/src/events/`.
2. Scheduled tasks that an event starts, in `packages/server/src/schedules/`.
3. **GitHub's checks, and the screen in Settings.** This is built: `events/standing.ts` fills in
   `Look`, and `packages/web/src/settings/outside.tsx` is the screen.
4. A mailbox online, for servers that nothing outside can reach. Putting it online is a
   decision of its own.
5. Trying it with a real repository.

## How it works

- **Every way in ends in one place.** `receive` in `store.ts` takes the address, the headers
  and the very bytes that were sent, and checks the signature itself. The web address under
  `/v1/events/in/` is one way, the mailbox and a Fenir that asks GitHub are others. None of
  them is trusted to have checked anything.
- **Once.** An event is saved under its ID before its sender is answered. A wait is ended in
  one step with what the chat hears of it, so the same event again finds nothing to do. What comes without an ID
  counts as new each time, since the same words can say that it happened again.
- **An event says only that it is time to look,** where Fenir can look. Checks finish one by
  one and events come late, twice or never. So Fenir also looks when a wait begins, after a
  start and when the time is over. Where it can't look, the event itself is the news.
- **When checks are finished.** All of them have to be, not only the first that failed, for exactly
  that commit. A workflow counts as at work between two of its jobs too. Apps that never check
  anything are left out. When the last one ended less than 20 seconds ago, Fenir looks again after
  that, since a push can start more. The bot is told how many passed, and each that didn't with its
  address. What it is told before the end is only numbers, so it has no words of others in it.
- **Without an address on the internet.** The person can have Fenir ask GitHub itself, about once a
  minute and only while something waits for it. That takes no model and goes through the same waits.
  It is chosen for each source. The form offers it first where the address of this Fenir is one that
  nothing outside can reach. What didn't change costs a signed-in account nothing of what GitHub
  allows in an hour, and where that gets short, Fenir asks less often, or waits until GitHub says.
- **Both ways at once.** Where GitHub sends something and Fenir asks too, whichever is first counts. Each chat
  knows which comments and reviews it was told of, so none is told twice, and one that came between a look and the
  end of a wait is in the next. What Fenir can't see itself is still waited for, since GitHub can send it. The bot is told, and can stop.
- **Whose sign-in.** The owner's questions go through GitHub's program `gh` on Fenir's computer, where
  they signed in. Only reading is possible there. Everyone else's go without a sign-in, so they can
  have checks of public repositories only, and reviews, comments and merges of their private ones if
  GitHub sends them. A service connected by the person can take this over later.
- **The states of tasks.** `waiting` with the reason `event`. What the person writes and what
  other tasks ask comes first, and the wait stays. A task that has other reasons to wait
  isn't woken, and reads it when it goes on. A stopped one is never woken. One with helpers goes on with
  whatever is first, the event or the end of all its helpers.
- **Rights.** A bot wakes with the tools and permissions that it has then, and with all of
  them. What an event says is marked as from outside and allows nothing.
- **What is kept.** That something came, from where, of which kind and about what, for 30
  days, or longer while such work is going on. What was in it is in the chat that waited for it, and goes with that. Beside that it is kept
  only while something is at work that began before it came, since that can begin to wait a moment too late.
  Then it gets that event at once. The log says nothing of it.

## Limits, and why

- There is none for how many events come, how many things are waited for or how often a bot
  is woken.
- A wait ends after a day for checks and after a week for everything else, unless the bot
  says another time, of any length. The end wakes the bot, which can wait again.
- One event can have 25 MB, as much as GitHub ever sends. Anybody can send to an address,
  and all of it is in memory until its signature is checked.
- A model gets 12,000 letters of what came, as of everything that others report, since each of
  them is paid for in every request. All of it is saved when it is longer. The model is told
  what was left out and under which code it can read the rest or look for words in it. The chat
  shows up to 100,000 letters, and the person can download all of it.
