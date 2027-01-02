# Stage 4: outside events wake bots

Eric approved this plan on 2027-01-01. A bot or a task can wait for something that
happens outside of Fenir, such as the checks of a pull request. It sleeps until then,
without a model and without asking again and again, and goes on with its job once.
It is another trigger for tasks as they are, not a system beside them.

## Parts

1. **Expecting, receiving, waking.** This is built: `packages/server/src/events/`.
2. Scheduled tasks that an event starts, in `packages/server/src/schedules/`.
3. GitHub's checks: reading how a commit stands from GitHub itself, which fills in `Look`.
   Until then a bot can wait for reviews, comments and a merge, and isn't offered checks.
   Then also the screen in Settings. Part 1 has only the addresses under `/v1/events`.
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
- **The states of tasks.** `waiting` with the reason `event`. What the person writes and what
  other tasks ask comes first, and the wait stays. A task that has other reasons to wait
  isn't woken, and reads it when it goes on. A stopped one is never woken.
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
