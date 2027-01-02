# One task or several, with a real model

[jobs.ts](jobs.ts) has eleven jobs that a household could give a bot, each with
what is right in the end. Ten are about what goes wrong between parts: one part
finds out that the other builds on something that is gone, or finds an error
that doesn't matter to it, or the person changes their mind, or the server
starts again. [run.ts](run.ts) gives each job to a bot twice. Once one task does
all of it, and once several do it together.

Everything in the jobs is made up, and each one has a server and a person of its
own. Nothing real is read, bought or booked. Only the model is real. Its key
comes from an account in a data folder of Fenir, which is only read.

    node scripts/stage4/together/run.ts --dir ~/fenir-stage3-data --account Z.ai --model glm-5.4 --out first-run

With `--ways free` the bot hears nothing of tasks and decides itself, as it does
for a person. With `--dry --out first-run` alone, a stand-in plays the model and
gets all of them right, to see that everything works. That costs nothing.

It stops at `--most` tokens, and can be started again with the same `--out`. For
each request on its way it keeps free what that can take at most, with the
longest answer that the model can give, so it stops before the limit and never
after it. That folder then has a table of the two ways, and `read.md` with all
that was said and done. Words settle what was right, and a person reads the
rest. With `--at-once`, more requests can run side by side, if the account
allows it. What they waited for the account is in the table, as it holds up
several tasks more than one.
