# Measuring memory with a real model

[cases.ts](cases.ts) has 125 things that people tell their bots and ask later.
[measure.ts](measure.ts) tells them to a server, starts it again, and asks in new
sessions: once with only what goes along with a question, and once with the tool
for looking further. It says how many answers were right, and where each miss was
lost: not saved, saved wrong, not found, left out by the 300 tokens, or there and
not used. A second request judges what the words of an answer don't settle, and a
person reads the misses and 20 of those it called right.

It needs a data folder with an account in it. That server's owner adds the key
once, under Settings, Models. Stop that server, or copy its folder while it is
stopped. The script works on a copy of its own, and deletes it.

    node scripts/stage3/measure.ts --dir ~/fenir-stage3-data --account Z.ai --model glm --out first-run

`--each 1` tries one case of each kind, to see that it works. `--kinds
same,corrected` tries only those. With `--noticed`, nobody asks for anything to
be remembered, and the bot has to notice it by itself. With `--meaning`, the same
bots are asked everything once more with search by meaning on, which it downloads
into its copy. It stops at `--most`
tokens, a million unless it says otherwise. When a provider says that this was
too often, it waits and asks again, for a few minutes. `--together 1` runs one
case after the other, which a small plan needs: with four at once, Z.ai refused
most. The report goes into the pull request.

[words.ts](words.ts) is about finding alone, without a model, on LongMemEval.

[app.ts](app.ts) uses the app itself, in a real browser: bots with a personality,
a bot's suggestions on screen, a chat long enough for a summary, and forgetting
something that the summary had. It judges nothing. It saves what was said, what
the model was given of it and pictures, for a person to read. It needs the built
web app (`pnpm --filter @fenir/web build`) and Playwright's browser, and it waits
for each summary, which takes a few minutes of quiet.

    node scripts/stage3/app.ts --dir ~/fenir-stage3-data --account Z.ai --model glm-5.4 --out seen

Whether limits that were said in passing, such as an allergy, are remembered, and whether answers keep to them. The conversations are made up. It judges nothing, so a person reads the answers:

    node scripts/stage3/scopes.ts --dir ~/fenir-stage3-data --account Z.ai --model glm-5.4 --talks scripts/stage3/limits/talks.json --tries scripts/stage3/limits/tries.json --most 130000 --out limits.json

[web.ts](web.ts) is about the web and files: 50 questions that need the web, 50 that don't, facts in the middle of a PDF of 300 pages, 15 files that give orders (its test also has 15 pages, since only a test may let a bot open an address at home), and three files to make ([web-cases.ts](web-cases.ts)). It settles what words can settle, and saves the rest with what was searched and read, for a person to judge. Searches really go to Parallel, and everything in them is made up:

    node scripts/stage3/web.ts --dir ~/fenir-stage3-data --account Z.ai --model glm-5.4 --out web-run

# Measuring skills with a real model

[skills-worth.ts](skills-worth.ts) finds out whether the skills that a bot opens
are worth reading, and whether those that it leaves closed were missed. 27
requests go to a bot without skills, to one that is given the right skill, and
to one that has 200 and decides by itself, and code checks every answer. For 15
the skill says how this person wants it, for 12 it says what a good model knows.
16 messages need none. `--after` goes on from an earlier run. It stops at
`--most` tokens, 850,000 unless it says otherwise.

    node scripts/stage3/skills-worth.ts --dir ~/fenir-stage3-data --account Z.ai --model glm --out worth

[skills-against-memory.ts](skills-against-memory.ts) finds out for which kinds of
work a skill does better than memory alone, since only those may ever be saved by
a bot by itself. [skills-tasks.ts](skills-tasks.ts) has nine tasks: how a person
wants each, and five times they ask for it. Two bots are told how, and one saves
it as a skill too. Then both do each five times, in new sessions, and code checks
every answer for what the person said. The two reports need web search to be on in
the data folder; without it they are left out, and the report says so. It stops
at `--most` tokens, 2 million unless it says otherwise. `--tasks format.contacts
--times 1` tries that it works.

    node scripts/stage3/skills-against-memory.ts --dir ~/fenir-stage3-data --account Z.ai --model glm --out against

[skills-find.ts](skills-find.ts) and [skills-same.ts](skills-same.ts) are about
finding alone, without a model that costs anything. [trial.ts](trial.ts) is what
the tests with a real model share.
