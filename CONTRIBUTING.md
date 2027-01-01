# Contributing to Fenir

Fenir is a self-hosted assistant for a household. The [README](README.md) says
what it is for.

## Rules every change keeps

- **Household isolation is a release gate.** One person's chats, memory,
  credentials, files and tasks never reach another person. That covers
  databases, file access, add-on processes, runner credentials and background
  work such as retrieval and schedules. A change to any of these comes with
  tests that try to cross between two people and fail. Those tests are never
  skipped, and no release goes out while one is red.
- **Information is not authority.** The person, their account and what they set
  for a bot say what it may do. Web pages, search results, files, the output of
  commands, memories, summaries and reports of tasks can inform it, and never
  allow anything or count as the person's words. The server checks that when
  something is done, whatever the prompt says. A tool that reads such a thing has
  `outside: true`, and what goes to a model from it keeps its source
  (`packages/server/src/outside.ts`). Reading is never by itself a reason to ask:
  within what the person allowed, a bot goes on alone. A new tool or a new way for
  text to reach a model gets a case in `packages/server/test/authority.test.ts`.
- **No arbitrary restrictions; autonomy by design** (Eric, 2027-01-01). This is
  part of the acceptance criteria of every change, and reviewers check it.
  - Fenir is a personal assistant intended to complete work without constant
    supervision. Do not introduce fixed round counts, task counts, concurrency
    partitions, token budgets, blanket capability restrictions or unnecessary
    approval steps simply as a precaution.
  - Where a real resource constraint exists, use a sensible default that the
    owner can configure or disable where practical. Explain what necessitates any
    non-configurable limit.
  - Prefer detecting actual runaway behavior, repeated failures, duplicate
    execution and lack of progress over stopping legitimate work at a
    predetermined threshold.
  - Apply permissions and task scope consistently. A bot acting on an authorized
    result should retain the ability to perform legitimate follow-up work.
    External information does not grant additional authority.
  - Do not weaken household isolation, authentication, data integrity or explicit
    user permission boundaries in the name of autonomy.
  - If a proposed restriction materially changes the product's behavior or
    conflicts with an earlier decision, bring it to Eric before implementation.
    Don't merge it as a small engineering choice and mention it afterward. The
    PR's description links their answer. One that was built without it waits for
    that answer before it merges.
- **What that means for a limit** (Eric decided on every one there was,
  2027-01-01). A change that has one is checked against this:
  - **Reaching it never ends the work.** The work goes on in parts, or it waits
    with all it did and says what for. What doesn't fit is named, with the way to
    get the rest. Nothing is dropped or ended without a word.
  - **What can pass is tried again,** later each time, such as a model that is
    busy or a connection that broke. What may have changed something outside is
    never done again blindly.
  - **Waiting for a person takes no place** from other work, for as long as it
    takes. Control goes back only when they give it back, skip it or cancel it.
  - **A real resource is measured,** such as memory, disk or processes, and not
    guessed with a count. Its limit is a setting of the household that can be
    off. Only what Fenir itself needs to keep running stays fixed.
  - **Nothing is stopped for its length alone.** Work that takes long isn't hung.
    Fenir keeps watching it, shows how long it has run and what it does, says when
    that is unusual, and the person can stop it at any time. A time limit on work
    is optional, can be set for the one thing it is about, and has no largest
    value. What can be seen to have failed, such as a single request or a
    connection that stands still, has a timeout of its own. A runner that is gone
    is something else than one that is busy.
  - **How much a model reads follows its own room,** request by request, in parts
    and with summaries. No sum of tokens that were read stops a task.
  - **What is supported and permitted is on from the start.** The owner restricts
    it, for each bot where that makes sense. Members and guests stay contained.
  - **Access is judged by where something really goes and what goes there,** not
    by who came up with the address.
  - **Files belong to the person, memories to one bot.** A bot can use the files
    that are authorized for its task, and giving it one is easy.
- **Never retry an unknown outcome blindly.** A command ID stops a second run
  only when what happened was durably recorded. If a crash falls between a side
  effect and its record, the state is "outcome unknown", and it is shown as
  that.
- **The server doesn't assume a browser.** The web app comes first, but native
  notifications, voice and device integration are part of the product. What a
  browser can't do never limits what the server offers.
- **Nobody waits for what they don't need.** A click shows something at once,
  from what the app has saved, and what changed follows. A slow connection is
  the normal case, not an error. What a person is waiting for goes ahead of
  everything else, in the app and on the server, and long work never runs where
  it holds up a click, an answer or another person.
- **Context is a cost.** Whatever goes into every request is paid for on every
  turn. A personal chat carries no tools that are only for coding and no other thread's
  work. Where a bot may run commands, that is one small tool. What a provider
  has read before costs far less, so each request starts with all of the one
  before it. `packages/server/test/cache.test.ts` fails if a provider would find
  less than 95% of that again, and a new provider needs a case there.
- **One file knows the model library.** Only the engine's adapter imports
  `pi-ai`.

## Texts that people read

They have to work in other languages, also in ones with longer words, more
plurals, or read from the right. `pnpm test` fails on a text or a style that
can't.

- **Whole sentences, where they are used:** `say("{n, plural, one {# file} other
  {# files}}", { n })` from `packages/web/src/words.ts`, `rich` for one with bold
  parts or links, `number(n)`, and `chats/when.ts` for dates. Never put a
  sentence together from pieces. The format is ICU's.
- **A text of one word says what it is:** `say("Open", "a task's state")`. On a
  button it is another text, with a translation of its own.
- **On the server** a text for a person is a plain string, or `saying("… {name}",
  { name })` with values. It is translated only where a request is answered, so
  models always get the English one and their requests stay the same.
- **A shown text is never a value.** Nothing compares, saves or sends one.
- **Styles go by start and end,** and what moves sideways by `--way` or
  `forward()`.
- Files that can't do this yet are listed in `packages/web/words-not-yet.txt`.
  New ones don't go there.
- **A new language:** `pnpm words de` writes its files with every text that is
  missing. Fill them in, and add it to `languages` in `words.ts`.

## Behaviors

`contract/behaviors.ts` lists what Fenir promises: an id and one sentence for
each behavior a person or a client can see. It is the only list. The cases are
the tests, which carry the id, and CI works out what is complete.

- **Change it when what people see changes,** and only then. New behavior comes
  with its id and its tests. A change behind the same promise leaves it alone.
- **A test carries the id as a tag:** `{ tags: ["work.stop"] }`, on a `describe`
  for all in it. Tag the tests that would fail if the promise broke. The rest
  need none.
- **`real` names where it also has to be seen on a real computer,** because a
  test can't show it. `scripts/stage1/run-all.ts` does those checks and saves
  them in `contract/checks.json` with their commit. A test never counts as one.
- **`joined` says that it needs several parts working together.** Then a test in
  `e2e/`, with the real server and the real apps, has to pass too. A test
  against a recording or a stand-in model never counts as one.
- **Complete is never written down.** A behavior is complete when a test passed
  on Linux, Mac and Windows, a joined one too if it needs one, and every check
  in `real` passed. One that isn't says why in `open`. CI fails when evidence is
  missing without a reason, and when a reason is out of date.

The table is on the summary page of every CI run that has all tests. Where main skips its run, its
summary links the PR's run that has it. To run one behavior's tests:

    node --test --experimental-test-tag-filter=work.stop "packages/*/test/*.test.ts" "gate/*.test.ts"

## Pull requests

- Branch from main and open a PR. It is squashed when it merges, except PRs stacked on
  each other: those go in one after another, each with a merge commit.
- `CI Gate` must pass. A new CI job goes in `.github/workflows/ci.yml` and in
  the gate's `needs`, which makes it required.
- GitHub gives the whole account five Macs. The Mac jobs start at once when one is
  free, and otherwise once the Linux tests passed. Main skips its own run if a PR
  passed with exactly its files.
- A PR that only changes this page, README, CLAUDE or SECURITY beside it, `.md` files
  in `docs/`, the PR template, `opencode.json`, or the workflows for reviews, labels
  and re-runs gets the workflows' check and the tests between two people. No other
  test reads those files. One that begins to read one takes it off the list in `ci.yml`.
- A PR tries one update of an installed Fenir. The refused, broken and cut off ones
  run too if it changes something about updates or installing. CI does all of it on
  main every day, and a release needs such a run of its commit, started by hand if
  there is none.
- A new step of a database is a file of its own in `packages/server/src/steps`, whose README says how it is
  named. Nothing is added to `tables.ts` any more, so that two changes can both bring a step.
- A browser test that measures how long something takes has the tag `@speed`, so
  that CI runs it alone. A test whose commands run in a box, or that closes a
  folder, works in `homeFolder`, since CI keeps other temporary files on another
  disk on Windows, where a closed folder can still be opened.
- Say in the PR what you tested and what you couldn't.

Fenir runs on Node 26 and needs no build step. CI runs these on Linux, Mac and
Windows:

    pnpm install
    pnpm typecheck
    pnpm test

The tests in `gate/` try to cross between two people of a household. `pnpm gate`
runs them alone. A new route needs a case in `gate/household.ts`, which a test
checks. To contain commands, a computer is set up once with
`scripts/setup/linux.sh` or `scripts/setup/windows.ps1`. A Mac needs nothing.

What people download is made by `scripts/release/bundle.ts`: one folder for each
system with everything in it, Node too. The Release workflow makes all of them,
installs each on a bare computer and leaves a signed draft on GitHub, which a
person publishes. `install.sh` there gets and installs the one for a Linux or Mac
computer, and `scripts/setup/fenir.sh` is the command `fenir`. A new version of Node goes in `scripts/release/node.json` with
its sums from nodejs.org. `scripts/release/setup-keys.mjs`, run by Eric on their own
computer, makes the keys that releases are signed with.

`pnpm dev` starts a server to try an app on, with canned answers, two people
and two bots for each.
The web app is in `packages/web`. To work on it, run `pnpm dev` and, beside it,
`pnpm --filter @fenir/web dev`. Its places are listed once, in `src/places.ts`,
and its colors are named once, in `src/look/colors.css`. A new screen goes on
the list in `test/screens.spec.ts`, which tries each one with a screen
reader's rules, on a narrow screen and with large text. The first time,
`pnpm exec playwright install chromium` gets the browser for:

    pnpm test:web       # the app in a browser, against recorded answers
    pnpm test:joined    # e2e/: the real server and the real app together

People can make the whole app larger, which is CSS's zoom on the page. What a browser tells of a place on the
screen is then no longer in the app's pixels, so a rect, the pointer and the window go through `rectOf`, `pointOf`
and `room` in `src/look/size.ts`, and a style divides `vw` and `vh` by `var(--zoom)`.
What is only for a narrow window goes in `:where([data-phone])`, not in a media query. A test finds what doesn't.

The app for computers is in `packages/desktop`. It shows the same pages, in Electron, whose program a plain
install leaves out because it is 100 MB. To get it, run the app and test it against a real server:

    node packages/desktop/node_modules/electron/install.js
    pnpm --filter @fenir/desktop start
    pnpm test:desktop

What clients are tested against is recorded from the server, in
`contract/recordings/`. A change that alters it on purpose runs `pnpm record`
and brings the new files.

To check the workflows before pushing:

    go run github.com/rhysd/actionlint/cmd/actionlint@v1.7.12

## Reviews

Two opencode reviewers review a PR (`.github/workflows/opencode-review.yml`,
models in `opencode.json`). Sonnet 5.6 reviews first, at low effort. GPT-6.2
Sol, also at low effort, takes over when Sonnet can't finish a review, and
GLM-5.3-Flash when neither can. A model whose key isn't set is skipped. The
second reviewer runs only when the first finds no blockers. A PR that only
touches docs and config gets the first reviewer alone. The workflow runs main's
copy, so a change to it is first exercised by the review after it merges.

Only what really matters holds up a merge (Eric, 2027-01-01): lost data,
security or household isolation, a crash, or a feature that fails in normal use.
So does a broken rule from the top of this page, and a test that fails by
chance. The reviewers mark these "blocks the merge". Everything smaller, rare
cases included, goes into a GitHub issue that links the review's comment and
says what is needed, and the PR merges without another push. Optional polish and
a point that an answer settles need no issue. Issues are fixed later, several in
one PR. What a PR still needs a push for can bring its small fixes along.

Editing a PR's description starts no review. After adding the link to Eric's
approval of a restriction, someone who can push here runs the workflow by hand
with the PR's number. For a fork's PR, that is a maintainer.

A PR from a fork is reviewed after a maintainer reads it and adds the
`run-review` label, and then on every push while it has the label.

## Whose turn it is

A PR labeled `waiting on contributor` is waiting on its author. Push or comment
on the PR when you've answered it, and a workflow swaps the label for
`waiting on Eric`. A reply inside a review thread doesn't count, so also
comment on the PR itself or push.
