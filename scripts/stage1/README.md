# Trying stage 1 on real computers

These checks show whether commands, crashes, containment and the ChatGPT plan
work outside of CI. The tests write their rows to
[docs/stage-1-results.md](../../docs/stage-1-results.md). The checks that need
you are saved in [contract/checks.json](../../contract/checks.json), with the
commit and the behaviors they show, so have every computer on the same commit.

You need a Linux computer for the server, and a Mac, a Windows PC and a Linux
computer to run commands on. The Linux computer can do both. Every computer
needs Node 26, pnpm, Git and [Tailscale](https://tailscale.com), and a copy of
this repository with `pnpm install` done in it.

## 1. Every test, on each computer

Set up containment once, then run everything:

| System | Setup, once |
| --- | --- |
| Linux | `sudo sh scripts/setup/linux.sh` |
| Windows | `powershell -ExecutionPolicy Bypass -File scripts\setup\windows.ps1`, which asks for an administrator's approval |
| Mac | nothing. For the Swift and iPhone checks, Xcode |

A Linux computer that is itself a container has to allow nesting, and Tailscale
needs a network device in it. On Proxmox, turn on Nesting under the container's
Options, Features, add `/dev/net/tun` under Resources, Add, Device Passthrough,
and restart it. For a new container, these do the same on the host. They replace
the features and the first device it has:

    pct set <number> --features nesting=1 --dev0 /dev/net/tun
    pct reboot <number>

Then, on each computer:

    pnpm fenir-runner check
    node scripts/stage1/run-all.ts

It takes several minutes and touches only its own temporary files. Commit the
results from each computer.

## 2. The server

On the Linux computer:

    pnpm fenir-server serve
    tailscale serve status

The first prints a set-up code until there is an owner. If the second shows that
this computer serves nothing yet, run `tailscale serve --bg 8420`. If it does,
that would replace it, so give Fenir a port of its own:
`tailscale serve --bg --https=8444 8420`. Either prints the `https://` address
your other computers use. Until the web app can do it, become the owner with that
code, and choose a password of at least 10 characters:

    curl https://<the address>/v1/set-up -d '{"code": "<the code>", "name": "<your name>", "password": "<a password>", "device": "Set-up", "keep": "secret"}'

If you forget the password, `pnpm fenir-server reset-password` on the
server prints a link that ends with a code. Send the code to `/v1/join` the same way, without a name.

## 3. Pair the computers

On the computer you work from:

    export FENIR_SERVER=https://<the address>
    export FENIR_NAME=<your name>
    read -rs FENIR_PASSWORD; export FENIR_PASSWORD
    node scripts/stage1/run-all.ts code

The second line waits for your password without showing it. In PowerShell, set
the three with `$env:FENIR_NAME = "<your name>"` and so on.

On each computer that runs commands, with a new code each time. On the Linux
computer, use a second account:

    pnpm fenir-runner pair https://<the address> <code>
    pnpm fenir-runner run

The runner doesn't start by itself yet. After a restart, start it again with the
last line.

## 4. The checks that need you

Run these from a computer that stays on. Each one says what to do and when. One
that couldn't show anything, because the computer never went away for example,
saves nothing.

    node scripts/stage1/run-all.ts computers               the names to use below
    node scripts/stage1/run-all.ts restart <computer>
    node scripts/stage1/run-all.ts sleep <computer>
    node scripts/stage1/run-all.ts network <computer>
    node scripts/stage1/run-all.ts power <computer>
    node scripts/stage1/run-all.ts chatgpt                 needs ChatGPT Plus or Pro
    node scripts/stage1/run-all.ts later                   2 hours after the last one

`chatgpt` and `later` ask the first model your plan offers. For another one, add
`--model <name>`.

Unplug a MacBook's charger for `sleep`. While it charges, it wakes itself for
up to a minute at a time, so the command runs on and the check fails, because the
computer was never away.

`power` has you pull the plug in the middle of a command. That can
cost unsaved work and, rarely, damage files, so only do it on a computer you
are willing to do that to.
For a Proxmox container, `pct stop <number>` on the host does it without that
risk. It ends every program without a word, but doesn't lose what Linux hasn't
written to the disk yet, as a real power cut can. Either shows that the command
isn't run again. Neither shows that nothing saved was lost
(`work.recover.power-loss`): that needs a check of its own.

After `restart` or `power` on the computer the server runs on, start the server
first and the runner two minutes later, so that the wait can be seen.

A restart of Windows doesn't tell the runner about it, so there the result says
that the shutdown wasn't confirmed and the command waited until the computer was
back. Stopping the runner with Ctrl+C before the restart does confirm it.
