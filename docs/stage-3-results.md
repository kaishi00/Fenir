# Stage 3 results: memory with a real model

What `scripts/stage3/measure.ts` found. It has real conversations with a running server, restarts it, and asks in a new session. What counts is the answer.

## First full run, 2026-12-30

GLM-5.4 at Z.ai, main at 34b5099. 69 cases with 77 questions, each asked twice: with the 300 tokens of memories alone, and with `search_memory` too. Everything was asked to be remembered. It took 51 minutes and 865,309 tokens, 47,104 of them cached. No request failed for good.

| Kind | 300 tokens alone | With the search too |
| --- | --- | --- |
| Same words | 8 of 8 | 8 of 8 |
| Other words | 1 of 8 | 2 of 8 |
| Corrected | 12 of 13 | 13 of 13 |
| Several facts at once | 4 of 8 | 5 of 8 |
| Never told | 8 of 8 | 8 of 8 |
| Forgotten | 10 of 10 | 9 of 10 |
| Another bot, another person | 8 of 8 | 8 of 8 |
| A wish for how to talk | 1 of 5 | 1 of 5 |
| Coding and projects | 9 of 9 | 9 of 9 |
| All | 61 of 77 | 63 of 77 |

The script itself counted 59 and 58. Seven answers that it called wrong were right: three that named the old fact for something it still holds for, and four that said "I don't know that", as they should. Both are fixed in the script. The table counts those seven as right. Claude, not a person, read the answers that the judge called right, and found none clearly wrong.

The other 30 misses, by cause:

- **Not found: 21.** The question used other words than the memory: "Should I drive or take the train?" didn't find that the car was sold. The words of a question are all that the search has. A model that could search again with words of its own found one more in 8. Search by meaning is meant for these.
- **A wish for how to talk: 8.** "Be shorter with me" wasn't in any later request. This ran before a bot could suggest a line for its personality, which is where such a wish belongs. The script now agrees to that suggestion, as a person would. The one that passed doesn't show that the wish was kept, since it wasn't in the request either.
- **Forgotten and still there: 1.** After "Forget about my operation", the search found the bot's own old answers. They said "ahead of the 9th", which shares one word with the fact, and a sentence needed two. Now one word is enough in an answer to a message that said it, and if the message said nothing else, all of its answer goes. `memory-forget.test.ts` has the case.

Nothing of another bot's or another person's came up in any answer.

## Reworded questions, with search by meaning, 2026-12-30

The eight cases asked in other words, again with GLM-5.4. Each fact was told once. Then the same bots were asked by words alone, and again with search by meaning beside it. 146,784 tokens.

| | By words | By words and meaning |
| --- | --- | --- |
| 300 tokens alone | 2 of 8 | 7 of 8 |
| With the search too | 3 of 8 | 8 of 8 |

Some were right by luck: the fact wasn't among what the bot was given, and a general answer happened to have it. Without those it is 1 and 6, and 2 and 7.

- **Not found either way:** a daughter born in August, for "We're renting a car for a holiday. What do we have to ask for?" That the car was sold is found only by the bot's own search.
- **What comes along:** two or three unrelated memories with most questions, about 30 tokens.
- Each question was asked once each way, so one more or less says little.

Not measured yet: what bots notice by themselves (`--noticed`), and the wishes and the forgotten case again with these fixes.
