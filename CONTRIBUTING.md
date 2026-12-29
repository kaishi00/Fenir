# Contributing to Fenir

Fenir is a self-hosted assistant for a household. The [README](README.md) says
what it is for.

## Rules every change keeps

- **Household isolation is a release gate.** One person's chats, memory,
  credentials, files and jobs never reach another person. That covers
  databases, file access, add-on processes, runner credentials and background
  work such as retrieval and schedules. A change to any of these comes with
  tests that try to cross between two people and fail. Those tests are never
  skipped, and no release goes out while one is red.
- **Never retry an unknown outcome blindly.** A command ID stops a second run
  only when what happened was durably recorded. If a crash falls between a side
  effect and its record, the state is "outcome unknown", and it is shown as
  that.
- **The server doesn't assume a browser.** The web app comes first, but native
  notifications, voice and device integration are part of the product. What a
  browser can't do never limits what the server offers.
- **Context is a cost.** Whatever goes into every request is paid for on every
  turn. A personal chat carries no coding tools and no other thread's work.
- **One file knows the model library.** Only the engine's adapter imports
  `pi-ai`.

## Pull requests

- Branch from main and open a PR. Main takes squash merges only.
- `CI Gate` must pass. A new CI job goes in `.github/workflows/ci.yml` and in
  the gate's `needs`, which makes it required.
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

To check the workflows before pushing:

    go run github.com/rhysd/actionlint/cmd/actionlint@v1.7.12

## Reviews

Two opencode reviewers review a PR (`.github/workflows/opencode-review.yml`,
models in `opencode.json`). GLM-5.3-Flash reviews first, and the second
reviewer runs only when GLM finds no blockers. A PR that only touches docs and
config gets GLM alone. The workflow runs main's copy, so a change to it is
first exercised by the review after it merges.

A PR from a fork is reviewed after a maintainer reads it and adds the
`run-review` label, and then on every push while it has the label.

## Whose turn it is

A PR labeled `waiting on contributor` is waiting on its author. Push or comment
on the PR when you've answered it, and a workflow swaps the label for
`waiting on Eric`. A reply inside a review thread doesn't count, so also
comment on the PR itself or push.
