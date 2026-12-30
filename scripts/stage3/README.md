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

# Measuring skills with a real model

[skills-list.ts](skills-list.ts) finds out how many skills a bot's list has to
name. A bot with 200 skills and one with 1,000 get 40 requests that need one, and
150 messages that need none. It tries the shortest list first and stops at the
first one with which the right skill is opened for 90% of requests, and one for
nothing with fewer than 2% of messages. It says what each message took, new and
cached, and how long the first word took, beside the same messages to a bot
without skills. `--few` tries that it works, for a few thousand tokens. It stops
at `--most` tokens, 2.4 million unless it says otherwise.

    node scripts/stage3/skills-list.ts --dir ~/fenir-stage3-data --account Z.ai --model glm --out list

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
