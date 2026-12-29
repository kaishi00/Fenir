# Stage 1 results

What each system could do when it was tried. Written by
`scripts/stage1/run-all.ts`; the [README](../scripts/stage1/README.md) beside
it says how to run it. No names of people or computers go in here.

| System | Part | Check | Result | When |
| --- | --- | --- | --- | --- |
| Linux | By hand | Power cut mid-command | waiting while away, then unknown, ran once, never again | 2026-12-29 |
| Linux | By hand | Restarted mid-command | its shutdown wasn't confirmed, so waiting while away, then unknown, ran once, never again | 2026-12-29 |
| Linux | Commands | 2 GB of output doesn't fill the holder's memory | passed | 2026-12-29 |
| Linux | Commands | a command finishes after the process that started it is killed | passed | 2026-12-29 |
| Linux | Commands | a command is stopped at its time limit | passed | 2026-12-29 |
| Linux | Commands | a command stopped before its holder claims it never runs | passed | 2026-12-29 |
| Linux | Commands | a command that needs an approval is refused while there is none | passed | 2026-12-29 |
| Linux | Commands | a command that reads its input finds none and ends | passed | 2026-12-29 |
| Linux | Commands | a damaged count of changes says which file it is, and a lost one counts as older | passed | 2026-12-29 |
| Linux | Commands | a damaged record says which file it is | passed | 2026-12-29 |
| Linux | Commands | a failed exclusive write leaves nothing behind | passed | 2026-12-29 |
| Linux | Commands | a folder too deep for the holder to listen in is a refusal, not a silent loop | passed | 2026-12-29 |
| Linux | Commands | a full disk refuses a command instead of half keeping it | passed | 2026-12-29 |
| Linux | Commands | a holder killed at after-claim leaves a tally of 0, and nothing runs it again | passed | 2026-12-29 |
| Linux | Commands | a holder killed at before-save leaves a tally of 1, and nothing runs it again | passed | 2026-12-29 |
| Linux | Commands | a lost or older record can be told from the real one | passed | 2026-12-29 |
| Linux | Commands | a person can stop a command, and all it started | passed | 2026-12-29 |
| Linux | Commands | a program that isn't there is an error, not an exit | passed | 2026-12-29 |
| Linux | Commands | a result that can't be saved is kept until there is room | passed | 2026-12-29 |
| Linux | Commands | a write killed at any moment leaves the old file or the new one | passed | 2026-12-29 |
| Linux | Commands | an id can't name a path outside the record | passed | 2026-12-29 |
| Linux | Commands | an id that comes back with another command is refused | passed | 2026-12-29 |
| Linux | Commands | ending a command leaves one with the same id in another runner's folder alone | passed | 2026-12-29 |
| Linux | Commands | no file that was made once is ever replaced | passed | 2026-12-29 |
| Linux | Commands | on Windows, a program that taskkill may not end and that ends a moment later: the stop is confirmed | passed | 2026-12-29 |
| Linux | Commands | on Windows, a program that taskkill may not end and that goes on: the stop is not confirmed | passed | 2026-12-29 |
| Linux | Commands | one of 20 processes gets the claim | passed | 2026-12-29 |
| Linux | Commands | output that isn't text still gives a result | passed | 2026-12-29 |
| Linux | Commands | receiving the same command twice keeps one | passed | 2026-12-29 |
| Linux | Commands | stopping also ends what left its group and lost its parent | passed | 2026-12-29 |
| Linux | Commands | stopping ends a polite command, its child and its grandchild | passed | 2026-12-29 |
| Linux | Commands | stopping ends a stubborn command, its child and its grandchild | passed | 2026-12-29 |
| Linux | Commands | the exit code comes through | passed | 2026-12-29 |
| Linux | Commands | the first outcome stays | passed | 2026-12-29 |
| Linux | Commands | two holders for one command run it once | passed | 2026-12-29 |
| Linux | Crashes | 50 kills at random moments: every command ends as ended or unknown, and none runs twice | passed | 2026-12-29 |
| Linux | Crashes | a confirmed shutdown mid-command: unknown at once | passed | 2026-12-29 |
| Linux | Crashes | a lost connection: waiting, nothing sent, and the result arrives after | passed | 2026-12-29 |
| Linux | Crashes | a person's stop reaches the command | passed | 2026-12-29 |
| Linux | Crashes | a second runner on the same folder is refused | passed | 2026-12-29 |
| Linux | Crashes | a shutdown the server can't hear: waiting, and unknown at the next start | passed | 2026-12-29 |
| Linux | Crashes | a shutdown while a slow holder hasn't claimed its command: it can't start afterwards | passed | 2026-12-29 |
| Linux | Crashes | the holder is lost during a lost connection: waiting until it is back, then unknown | passed | 2026-12-29 |
| Linux | Crashes | the holder, after-claim: unknown, and never run again | passed | 2026-12-29 |
| Linux | Crashes | the holder, before-save: unknown, and never run again | passed | 2026-12-29 |
| Linux | Crashes | the runner's record, deleted: unknown, and never run again | passed | 2026-12-29 |
| Linux | Crashes | the runner's record, put back from an old copy: unknown, and never run again | passed | 2026-12-29 |
| Linux | Crashes | the runner, after it receives a command and before the claim: it starts once | passed | 2026-12-29 |
| Linux | Crashes | the runner, while the command runs on: its result arrives | passed | 2026-12-29 |
| Linux | Crashes | the server, while the command runs: the result arrives | passed | 2026-12-29 |
| Linux | Crashes | the whole computer: waiting while it is away, then unknown | passed | 2026-12-29 |
| Linux | Escapes | a command stopped while its containment is being prepared never runs | passed | 2026-12-29 |
| Linux | Escapes | a computer taken out of a project loses it at once, even while its request waits | passed | 2026-12-29 |
| Linux | Escapes | a contained project command can't read a personal one's folder on the same computer | passed | 2026-12-29 |
| Linux | Escapes | a job folder with spaces and accents works | passed | 2026-12-29 |
| Linux | Escapes | a job that puts links in its folders opens nothing for its next command | passed | 2026-12-29 |
| Linux | Escapes | a refused site is named in the output | passed | 2026-12-29 |
| Linux | Escapes | carrying on after its command ends | passed | 2026-12-29 |
| Linux | Escapes | carrying on after its command is stopped | passed | 2026-12-29 |
| Linux | Escapes | chatgpt | passed | 2026-12-29 |
| Linux | Escapes | chatgpt-check | passed | 2026-12-29 |
| Linux | Escapes | chatgpt-finish | passed | 2026-12-29 |
| Linux | Escapes | chatgpt-models | passed | 2026-12-29 |
| Linux | Escapes | chatgpt-others | passed | 2026-12-29 |
| Linux | Escapes | chatgpt-sign-in | passed | 2026-12-29 |
| Linux | Escapes | chatgpt-sign-out | passed | 2026-12-29 |
| Linux | Escapes | command | passed | 2026-12-29 |
| Linux | Escapes | command-queue | passed | 2026-12-29 |
| Linux | Escapes | command-stop | passed | 2026-12-29 |
| Linux | Escapes | each person's things are in a database of their own | passed | 2026-12-29 |
| Linux | Escapes | me | passed | 2026-12-29 |
| Linux | Escapes | nothing a person can get holds another's marker, and the logs hold none | passed | 2026-12-29 |
| Linux | Escapes | on Windows, a command that can't open its job's folder doesn't run elsewhere | not for this system | 2026-12-29 |
| Linux | Escapes | on Windows, a script such as pnpm's runs where the account's own setting allows none | not for this system | 2026-12-29 |
| Linux | Escapes | on Windows, a second runner contains nothing, whoever it belongs to | not for this system | 2026-12-29 |
| Linux | Escapes | on Windows, changing a folder above doesn't close a job's folder | not for this system | 2026-12-29 |
| Linux | Escapes | on Windows, commands of two people never run at once | not for this system | 2026-12-29 |
| Linux | Escapes | on a Mac, a job has its own place in the folders Apple's programs share | not for this system | 2026-12-29 |
| Linux | Escapes | pair | passed | 2026-12-29 |
| Linux | Escapes | reaching what isn't on the list | passed | 2026-12-29 |
| Linux | Escapes | reading outside the job | passed | 2026-12-29 |
| Linux | Escapes | reading what another person's command left | passed | 2026-12-29 |
| Linux | Escapes | runner-code | passed | 2026-12-29 |
| Linux | Escapes | runner-offer | passed | 2026-12-29 |
| Linux | Escapes | runner-remove | passed | 2026-12-29 |
| Linux | Escapes | runner-sync | passed | 2026-12-29 |
| Linux | Escapes | runner-withdraw | passed | 2026-12-29 |
| Linux | Escapes | runners | passed | 2026-12-29 |
| Linux | Escapes | seeing the runner's environment | passed | 2026-12-29 |
| Linux | Escapes | space-runners | passed | 2026-12-29 |
| Linux | Escapes | the search finds a marker in every form | passed | 2026-12-29 |
| Linux | Escapes | this computer is set up for containment | passed | 2026-12-29 |
| Linux | Escapes | two commands at once keep their own limits, and one ending doesn't disturb the other | passed | 2026-12-29 |
| Linux | Escapes | without the check of whether others may use a ChatGPT plan, the gate is red | passed | 2026-12-29 |
| Linux | Escapes | without the check of who is in a space, the gate is red | passed | 2026-12-29 |
| Linux | Escapes | without the check of who may turn that on, the gate is red | passed | 2026-12-29 |
| Linux | Escapes | without the check of whose computer it is, the gate is red | passed | 2026-12-29 |
| Linux | Escapes | writing outside the job | passed | 2026-12-29 |
| Linux | Real work | Fenir installs, checks and tests itself, with the package registry as its only site | passed | 2026-12-29 |
| Linux | Real work | a Swift package builds | not for this system | 2026-12-29 |
| Linux | Real work | curl | works | 2026-12-29 |
| Linux | Real work | git clone | works | 2026-12-29 |
| Mac | By hand | Asleep mid-command | finished, and its result arrived after the computer was out of reach | 2026-12-29 |
| Mac | By hand | Moved to another network mid-command | finished, and its result arrived | 2026-12-29 |
| Mac | By hand | Restarted mid-command | its shutdown wasn't confirmed, so waiting while away, then unknown, ran once, never again | 2026-12-29 |
| Mac | Commands | 2 GB of output doesn't fill the holder's memory | passed | 2026-12-29 |
| Mac | Commands | a command finishes after the process that started it is killed | passed | 2026-12-29 |
| Mac | Commands | a command is stopped at its time limit | passed | 2026-12-29 |
| Mac | Commands | a command stopped before its holder claims it never runs | passed | 2026-12-29 |
| Mac | Commands | a command that needs an approval is refused while there is none | passed | 2026-12-29 |
| Mac | Commands | a command that reads its input finds none and ends | passed | 2026-12-29 |
| Mac | Commands | a damaged count of changes says which file it is, and a lost one counts as older | passed | 2026-12-29 |
| Mac | Commands | a damaged record says which file it is | passed | 2026-12-29 |
| Mac | Commands | a failed exclusive write leaves nothing behind | passed | 2026-12-29 |
| Mac | Commands | a folder too deep for the holder to listen in is a refusal, not a silent loop | passed | 2026-12-29 |
| Mac | Commands | a full disk refuses a command instead of half keeping it | passed | 2026-12-29 |
| Mac | Commands | a holder killed at after-claim leaves a tally of 0, and nothing runs it again | passed | 2026-12-29 |
| Mac | Commands | a holder killed at before-save leaves a tally of 1, and nothing runs it again | passed | 2026-12-29 |
| Mac | Commands | a lost or older record can be told from the real one | passed | 2026-12-29 |
| Mac | Commands | a person can stop a command, and all it started | passed | 2026-12-29 |
| Mac | Commands | a program that isn't there is an error, not an exit | passed | 2026-12-29 |
| Mac | Commands | a result that can't be saved is kept until there is room | passed | 2026-12-29 |
| Mac | Commands | a write killed at any moment leaves the old file or the new one | passed | 2026-12-29 |
| Mac | Commands | an id can't name a path outside the record | passed | 2026-12-29 |
| Mac | Commands | an id that comes back with another command is refused | passed | 2026-12-29 |
| Mac | Commands | ending a command leaves one with the same id in another runner's folder alone | passed | 2026-12-29 |
| Mac | Commands | no file that was made once is ever replaced | passed | 2026-12-29 |
| Mac | Commands | on Windows, a program that taskkill may not end and that ends a moment later: the stop is confirmed | passed | 2026-12-29 |
| Mac | Commands | on Windows, a program that taskkill may not end and that goes on: the stop is not confirmed | passed | 2026-12-29 |
| Mac | Commands | one of 20 processes gets the claim | passed | 2026-12-29 |
| Mac | Commands | output that isn't text still gives a result | passed | 2026-12-29 |
| Mac | Commands | receiving the same command twice keeps one | passed | 2026-12-29 |
| Mac | Commands | stopping also ends what left its group and lost its parent | passed | 2026-12-29 |
| Mac | Commands | stopping ends a polite command, its child and its grandchild | passed | 2026-12-29 |
| Mac | Commands | stopping ends a stubborn command, its child and its grandchild | passed | 2026-12-29 |
| Mac | Commands | the exit code comes through | passed | 2026-12-29 |
| Mac | Commands | the first outcome stays | passed | 2026-12-29 |
| Mac | Commands | two holders for one command run it once | passed | 2026-12-29 |
| Mac | Crashes | 50 kills at random moments: every command ends as ended or unknown, and none runs twice | passed | 2026-12-29 |
| Mac | Crashes | a confirmed shutdown mid-command: unknown at once | passed | 2026-12-29 |
| Mac | Crashes | a lost connection: waiting, nothing sent, and the result arrives after | passed | 2026-12-29 |
| Mac | Crashes | a person's stop reaches the command | passed | 2026-12-29 |
| Mac | Crashes | a second runner on the same folder is refused | passed | 2026-12-29 |
| Mac | Crashes | a shutdown the server can't hear: waiting, and unknown at the next start | passed | 2026-12-29 |
| Mac | Crashes | a shutdown while a slow holder hasn't claimed its command: it can't start afterwards | passed | 2026-12-29 |
| Mac | Crashes | the holder is lost during a lost connection: waiting until it is back, then unknown | passed | 2026-12-29 |
| Mac | Crashes | the holder, after-claim: unknown, and never run again | passed | 2026-12-29 |
| Mac | Crashes | the holder, before-save: unknown, and never run again | passed | 2026-12-29 |
| Mac | Crashes | the runner's record, deleted: unknown, and never run again | passed | 2026-12-29 |
| Mac | Crashes | the runner's record, put back from an old copy: unknown, and never run again | passed | 2026-12-29 |
| Mac | Crashes | the runner, after it receives a command and before the claim: it starts once | passed | 2026-12-29 |
| Mac | Crashes | the runner, while the command runs on: its result arrives | passed | 2026-12-29 |
| Mac | Crashes | the server, while the command runs: the result arrives | passed | 2026-12-29 |
| Mac | Crashes | the whole computer: waiting while it is away, then unknown | passed | 2026-12-29 |
| Mac | Escapes | a command stopped while its containment is being prepared never runs | passed | 2026-12-29 |
| Mac | Escapes | a computer taken out of a project loses it at once, even while its request waits | passed | 2026-12-29 |
| Mac | Escapes | a contained project command can't read a personal one's folder on the same computer | passed | 2026-12-29 |
| Mac | Escapes | a job folder with spaces and accents works | passed | 2026-12-29 |
| Mac | Escapes | a job that puts links in its folders opens nothing for its next command | passed | 2026-12-29 |
| Mac | Escapes | a refused site is named in the output | passed | 2026-12-29 |
| Mac | Escapes | carrying on after its command ends | passed | 2026-12-29 |
| Mac | Escapes | carrying on after its command is stopped | passed | 2026-12-29 |
| Mac | Escapes | chatgpt | passed | 2026-12-29 |
| Mac | Escapes | chatgpt-check | passed | 2026-12-29 |
| Mac | Escapes | chatgpt-finish | passed | 2026-12-29 |
| Mac | Escapes | chatgpt-models | passed | 2026-12-29 |
| Mac | Escapes | chatgpt-others | passed | 2026-12-29 |
| Mac | Escapes | chatgpt-sign-in | passed | 2026-12-29 |
| Mac | Escapes | chatgpt-sign-out | passed | 2026-12-29 |
| Mac | Escapes | command | passed | 2026-12-29 |
| Mac | Escapes | command-queue | passed | 2026-12-29 |
| Mac | Escapes | command-stop | passed | 2026-12-29 |
| Mac | Escapes | each person's things are in a database of their own | passed | 2026-12-29 |
| Mac | Escapes | me | passed | 2026-12-29 |
| Mac | Escapes | nothing a person can get holds another's marker, and the logs hold none | passed | 2026-12-29 |
| Mac | Escapes | on Windows, a command that can't open its job's folder doesn't run elsewhere | not for this system | 2026-12-29 |
| Mac | Escapes | on Windows, a script such as pnpm's runs where the account's own setting allows none | not for this system | 2026-12-29 |
| Mac | Escapes | on Windows, a second runner contains nothing, whoever it belongs to | not for this system | 2026-12-29 |
| Mac | Escapes | on Windows, changing a folder above doesn't close a job's folder | not for this system | 2026-12-29 |
| Mac | Escapes | on Windows, commands of two people never run at once | not for this system | 2026-12-29 |
| Mac | Escapes | on a Mac, a job has its own place in the folders Apple's programs share | passed | 2026-12-29 |
| Mac | Escapes | pair | passed | 2026-12-29 |
| Mac | Escapes | reaching what isn't on the list | passed | 2026-12-29 |
| Mac | Escapes | reading outside the job | passed | 2026-12-29 |
| Mac | Escapes | reading what another person's command left | passed | 2026-12-29 |
| Mac | Escapes | runner-code | passed | 2026-12-29 |
| Mac | Escapes | runner-offer | passed | 2026-12-29 |
| Mac | Escapes | runner-remove | passed | 2026-12-29 |
| Mac | Escapes | runner-sync | passed | 2026-12-29 |
| Mac | Escapes | runner-withdraw | passed | 2026-12-29 |
| Mac | Escapes | runners | passed | 2026-12-29 |
| Mac | Escapes | seeing the runner's environment | passed | 2026-12-29 |
| Mac | Escapes | space-runners | passed | 2026-12-29 |
| Mac | Escapes | the search finds a marker in every form | passed | 2026-12-29 |
| Mac | Escapes | this computer is set up for containment | passed | 2026-12-29 |
| Mac | Escapes | two commands at once keep their own limits, and one ending doesn't disturb the other | passed | 2026-12-29 |
| Mac | Escapes | without the check of whether others may use a ChatGPT plan, the gate is red | passed | 2026-12-29 |
| Mac | Escapes | without the check of who is in a space, the gate is red | passed | 2026-12-29 |
| Mac | Escapes | without the check of who may turn that on, the gate is red | passed | 2026-12-29 |
| Mac | Escapes | without the check of whose computer it is, the gate is red | passed | 2026-12-29 |
| Mac | Escapes | writing outside the job | passed | 2026-12-29 |
| Mac | Real work | Fenir installs, checks and tests itself, with the package registry as its only site | passed | 2026-12-29 |
| Mac | Real work | a Swift package builds | passed | 2026-12-29 |
| Mac | Real work | curl | works | 2026-12-29 |
| Mac | Real work | git clone | works | 2026-12-29 |
| Mac | Real work | pnpm 12 | doesn't work yet | 2026-12-29 |
| Mac | Real work | xcodebuild | doesn't work yet | 2026-12-29 |
| Server | By hand | ChatGPT plan sign-in | signed in from a computer and from a phone, gpt-6.3-astra answered and called a tool each time, and signing out ended it at ChatGPT too | 2026-12-29 |
| Server | By hand | ChatGPT plan, hours after the sign-in | gpt-6.3-astra answered and called a tool | 2026-12-29 |
| Windows | By hand | Asleep mid-command | finished, and its result arrived after the computer was out of reach | 2026-12-29 |
| Windows | By hand | Restarted mid-command | its shutdown wasn't confirmed, so waiting while away, then unknown, ran once, never again | 2026-12-29 |
| Windows | Commands | 2 GB of output doesn't fill the holder's memory | passed | 2026-12-29 |
| Windows | Commands | a command finishes after the process that started it is killed | passed | 2026-12-29 |
| Windows | Commands | a command is stopped at its time limit | passed | 2026-12-29 |
| Windows | Commands | a command stopped before its holder claims it never runs | passed | 2026-12-29 |
| Windows | Commands | a command that needs an approval is refused while there is none | passed | 2026-12-29 |
| Windows | Commands | a command that reads its input finds none and ends | passed | 2026-12-29 |
| Windows | Commands | a damaged count of changes says which file it is, and a lost one counts as older | passed | 2026-12-29 |
| Windows | Commands | a damaged record says which file it is | passed | 2026-12-29 |
| Windows | Commands | a failed exclusive write leaves nothing behind | passed | 2026-12-29 |
| Windows | Commands | a folder too deep for the holder to listen in is a refusal, not a silent loop | not for this system | 2026-12-29 |
| Windows | Commands | a full disk refuses a command instead of half keeping it | passed | 2026-12-29 |
| Windows | Commands | a holder killed at after-claim leaves a tally of 0, and nothing runs it again | passed | 2026-12-29 |
| Windows | Commands | a holder killed at before-save leaves a tally of 1, and nothing runs it again | passed | 2026-12-29 |
| Windows | Commands | a lost or older record can be told from the real one | passed | 2026-12-29 |
| Windows | Commands | a person can stop a command, and all it started | passed | 2026-12-29 |
| Windows | Commands | a program that isn't there is an error, not an exit | passed | 2026-12-29 |
| Windows | Commands | a result that can't be saved is kept until there is room | passed | 2026-12-29 |
| Windows | Commands | a write killed at any moment leaves the old file or the new one | passed | 2026-12-29 |
| Windows | Commands | an id can't name a path outside the record | passed | 2026-12-29 |
| Windows | Commands | an id that comes back with another command is refused | passed | 2026-12-29 |
| Windows | Commands | ending a command leaves one with the same id in another runner's folder alone | passed | 2026-12-29 |
| Windows | Commands | no file that was made once is ever replaced | passed | 2026-12-29 |
| Windows | Commands | one of 20 processes gets the claim | passed | 2026-12-29 |
| Windows | Commands | output that isn't text still gives a result | passed | 2026-12-29 |
| Windows | Commands | receiving the same command twice keeps one | passed | 2026-12-29 |
| Windows | Commands | stopping also ends what left its group and lost its parent | not for this system | 2026-12-29 |
| Windows | Commands | stopping ends a polite command, its child and its grandchild | passed | 2026-12-29 |
| Windows | Commands | stopping ends a stubborn command, its child and its grandchild | passed | 2026-12-29 |
| Windows | Commands | the exit code comes through | passed | 2026-12-29 |
| Windows | Commands | the first outcome stays | passed | 2026-12-29 |
| Windows | Commands | two holders for one command run it once | passed | 2026-12-29 |
| Windows | Crashes | 50 kills at random moments: every command ends as ended or unknown, and none runs twice | passed | 2026-12-29 |
| Windows | Crashes | a confirmed shutdown mid-command: unknown at once | passed | 2026-12-29 |
| Windows | Crashes | a lost connection: waiting, nothing sent, and the result arrives after | passed | 2026-12-29 |
| Windows | Crashes | a person's stop reaches the command | passed | 2026-12-29 |
| Windows | Crashes | a second runner on the same folder is refused | passed | 2026-12-29 |
| Windows | Crashes | a shutdown the server can't hear: waiting, and unknown at the next start | passed | 2026-12-29 |
| Windows | Crashes | a shutdown while a slow holder hasn't claimed its command: it can't start afterwards | passed | 2026-12-29 |
| Windows | Crashes | the holder is lost during a lost connection: waiting until it is back, then unknown | passed | 2026-12-29 |
| Windows | Crashes | the holder, after-claim: unknown, and never run again | passed | 2026-12-29 |
| Windows | Crashes | the holder, before-save: unknown, and never run again | passed | 2026-12-29 |
| Windows | Crashes | the runner's record, deleted: unknown, and never run again | passed | 2026-12-29 |
| Windows | Crashes | the runner's record, put back from an old copy: unknown, and never run again | passed | 2026-12-29 |
| Windows | Crashes | the runner, after it receives a command and before the claim: it starts once | passed | 2026-12-29 |
| Windows | Crashes | the runner, while the command runs on: its result arrives | passed | 2026-12-29 |
| Windows | Crashes | the server, while the command runs: the result arrives | passed | 2026-12-29 |
| Windows | Crashes | the whole computer: waiting while it is away, then unknown | passed | 2026-12-29 |
| Windows | Escapes | a command stopped while its containment is being prepared never runs | passed | 2026-12-29 |
| Windows | Escapes | a computer taken out of a project loses it at once, even while its request waits | passed | 2026-12-29 |
| Windows | Escapes | a contained project command can't read a personal one's folder on the same computer | passed | 2026-12-29 |
| Windows | Escapes | a job folder with spaces and accents works | passed | 2026-12-29 |
| Windows | Escapes | a job that puts links in its folders opens nothing for its next command | not for this system | 2026-12-29 |
| Windows | Escapes | a refused site is named in the output | passed | 2026-12-29 |
| Windows | Escapes | carrying on after its command ends | passed | 2026-12-29 |
| Windows | Escapes | carrying on after its command is stopped | passed | 2026-12-29 |
| Windows | Escapes | chatgpt | passed | 2026-12-29 |
| Windows | Escapes | chatgpt-check | passed | 2026-12-29 |
| Windows | Escapes | chatgpt-finish | passed | 2026-12-29 |
| Windows | Escapes | chatgpt-sign-in | passed | 2026-12-29 |
| Windows | Escapes | chatgpt-sign-out | passed | 2026-12-29 |
| Windows | Escapes | command | passed | 2026-12-29 |
| Windows | Escapes | command-queue | passed | 2026-12-29 |
| Windows | Escapes | command-stop | passed | 2026-12-29 |
| Windows | Escapes | each person's things are in a database of their own | passed | 2026-12-29 |
| Windows | Escapes | me | passed | 2026-12-29 |
| Windows | Escapes | nothing a person can get holds another's marker, and the logs hold none | passed | 2026-12-29 |
| Windows | Escapes | on Windows, a command that can't open its job's folder doesn't run elsewhere | passed | 2026-12-29 |
| Windows | Escapes | on Windows, a script such as pnpm's runs where the account's own setting allows none | passed | 2026-12-29 |
| Windows | Escapes | on Windows, a second runner contains nothing, whoever it belongs to | passed | 2026-12-29 |
| Windows | Escapes | on Windows, changing a folder above doesn't close a job's folder | passed | 2026-12-29 |
| Windows | Escapes | on Windows, commands of two people never run at once | passed | 2026-12-29 |
| Windows | Escapes | pair | passed | 2026-12-29 |
| Windows | Escapes | reaching what isn't on the list | passed | 2026-12-29 |
| Windows | Escapes | reading outside the job | passed | 2026-12-29 |
| Windows | Escapes | reading what another person's command left | passed | 2026-12-29 |
| Windows | Escapes | runner-code | passed | 2026-12-29 |
| Windows | Escapes | runner-offer | passed | 2026-12-29 |
| Windows | Escapes | runner-remove | passed | 2026-12-29 |
| Windows | Escapes | runner-sync | passed | 2026-12-29 |
| Windows | Escapes | runner-withdraw | passed | 2026-12-29 |
| Windows | Escapes | runners | passed | 2026-12-29 |
| Windows | Escapes | seeing the runner's environment | passed | 2026-12-29 |
| Windows | Escapes | space-runners | passed | 2026-12-29 |
| Windows | Escapes | the search finds a marker in every form | passed | 2026-12-29 |
| Windows | Escapes | this computer is set up for containment | passed | 2026-12-29 |
| Windows | Escapes | two commands at once keep their own limits, and one ending doesn't disturb the other | passed | 2026-12-29 |
| Windows | Escapes | without the check of who is in a space, the gate is red | passed | 2026-12-29 |
| Windows | Escapes | without the check of whose ChatGPT plan it is, the gate is red | passed | 2026-12-29 |
| Windows | Escapes | without the check of whose computer it is, the gate is red | passed | 2026-12-29 |
| Windows | Escapes | writing outside the job | passed | 2026-12-29 |
| Windows | Real work | Fenir installs, checks and tests itself, with the package registry as its only site | passed | 2026-12-29 |
| Windows | Real work | cargo build | not installed | 2026-12-29 |
| Windows | Real work | curl.exe | doesn't work yet | 2026-12-29 |
| Windows | Real work | dotnet restore | not installed | 2026-12-29 |
| Windows | Real work | git clone | works | 2026-12-29 |
