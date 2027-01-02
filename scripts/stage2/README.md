# Trying stage 2 for real

Tests can't show that a real model, a real plan or a real phone works. These
checks do. They are repeated before each release, from a clean folder, and saved
in [contract/checks.json](../../contract/checks.json) with the commit and the
behaviors they show. A check that couldn't show anything, because a provider was
down for example, saves nothing.

## 1. The server

On the Linux computer, with Node 26, pnpm and [Tailscale](https://tailscale.com),
in a copy of this repository:

    pnpm install
    pnpm --filter @fenir/web build
    pnpm fenir-server serve --dir ~/fenir-stage2 --web packages/web/dist 2>&1 | tee ~/fenir-stage2.log

It prints a set-up code. `tailscale serve --bg 8420` gives it an `https://`
address that only your own devices reach. If this computer serves something
already, see [stage 1's README](../stage1/README.md).

## 2. Two people

Open that address, set Fenir up with the code, and invite a second person under
Settings, People. Each signs in on a device of their own.

Under Settings, Models, the owner adds a key for each provider to try and an
address of a model at home, shares one of them with everyone, and chooses a model
for the bot. The second person adds a key of their own. Type keys only there:
the checks never ask for one. They use a few thousand tokens of each.

## 3. The checks

On the computer the server runs on:

    export FENIR_SERVER=http://127.0.0.1:8420
    export FENIR_NAME="Ana" FENIR_OTHER="Ben"   # the owner and the second person
    read -rs FENIR_PASSWORD; read -rs FENIR_OTHER_PASSWORD; export FENIR_PASSWORD FENIR_OTHER_PASSWORD
    node scripts/stage2/run-all.ts models
    node scripts/stage2/run-all.ts grok
    node scripts/stage2/run-all.ts cache
    node scripts/stage2/run-all.ts together --dir ~/fenir-stage2 --log ~/fenir-stage2.log
    node scripts/stage2/run-all.ts reconnect
    node scripts/stage2/run-all.ts mobile
    node scripts/stage2/run-all.ts notified
    node scripts/stage2/run-all.ts claude --dir ~/fenir-stage2

`--model <part of a name>` picks another model than the first of each account,
such as a cheaper one.

`grok` signs the first person out of their Grok plan if they are in, and in again
twice: once from that computer and once from a phone. It needs a SuperGrok or X
Premium plan, and leaves them signed in.

`cache` writes four messages in a chat with each account, about 27,000 tokens,
and fails if less than 60% of the last three was reused. Run it too after a
change to what a request holds, and after an update of `pi-ai`. A model at an
address of one's own may keep nothing. Then it shows nothing, and isn't saved.

`reconnect`, `mobile` and `notified` say what to do on the phone, and ask what it
showed. For `notified`, the phone has to use the `https://` address, and the
server needs a way out to the phone maker's service for notifications. An iPhone
tells only of an app on its Home Screen: in Safari, Share, "Add to Home Screen".

For `claude`, Claude Code has to be installed on that computer. The owner turns
Claude plans on under Settings, Models. Each of the two then signs in on their
own device, under Settings, Models, Claude plan: the page shows Claude Code's
link, and takes the code that Claude's page gives. It needs two plans of two
people, once on Linux and once on a Mac, where Claude Code keeps sign-ins in the
Keychain. It ends by signing the second person out.
