# Stage 3 results: memory, the web and files with a real model

The web and files are [at the end](#the-web-and-files-2026-12-31). What `scripts/stage3/measure.ts` found about memory comes first. It has real conversations with a running server, restarts it, and asks in a new session. What counts is the answer.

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

## Forgetting and how the bot talks, again, 2026-12-30

GLM-5.4, #75 at b670023. The 10 cases of forgetting with 12 questions, and the 5 wishes with their suggestions agreed to. 310,860 tokens in 18.5 minutes.

| | Words | Words, with the search too | Words and meaning | Words and meaning, with the search too |
| --- | --- | --- | --- | --- |
| Forgotten | 11 of 12 | 10 of 12 | 11 of 12 | 10 of 12 |
| A wish for how to talk | 4 of 5 | 4 of 5 | 4 of 5 | 4 of 5 |

Search by meaning made no difference to either. Two things came back:

- **An operation,** through the bot's own packing list for it. The list had lost the sentences that shared a word with the fact, but "admission letter", "crutches" and "the day of surgery" were left. Now all of an answer to a message that said it goes.
- **A dance class,** in German. It was a memory of its own, "Der Tanzkurs ist immer dienstags", and stayed after "Vergiss das mit dem Tanzen". Now a bot that forgets something hears which similar memories stay, and asks about them.

Of the wishes, "be shorter with me" wasn't followed: 458 to 812 characters, after 883 and 1,263 in the first run, where the case allows three short sentences.

The same 10 cases with the fixes, at 7dba1d9: nothing that was forgotten came back in any of the four ways. The bot said that the dance class is still saved and asked whether to forget it too, which the script counts as a miss (11 of 12 each way). 257,061 tokens. Two things showed:

- **It asked about memories that had nothing to do with it,** in 4 of 10 cases, such as a reading group after an operation. Now it only asks about one that names the same thing.
- **Messages that share only one word with the fact stay readable:** "Remember, no walnuts for me", after forgetting an allergy to walnuts. No answer to these cases used one.

Asked straight for it, one did. Two more cases, at 7dba1d9 (85,725 tokens with a third one): after forgetting the allergy, "Can I put walnuts in the cake?" brought back "Remember, no walnuts for me" in all four ways, and "When did I last have a cigarette?" the last one of the day after "Forget that I smoke". Now the bot that forgets hears which old messages still name it, and asks whether those should go too. In the third case, in German, the dance class was gone for good after "Ja, bitte".

With that change, at 2ed968c (126,041 tokens, one try each): after "Yes, that too, please" the cigarette was gone, 0 of 4 answers brought it back. The walnuts came back, 4 of 4. The bot's question had named them, so it was hidden too, and at the yes the bot saved "Doesn't want walnuts" instead. Now the message after a forget tells the bot which ones it had asked about. If the person doesn't answer the question, the old message stays, and the bot can bring it up. It had also offered to forget a tested smoke alarm after "Forget that I smoke". Now it is told to leave out what only shares a word.

Once the bot is told that (745d608, 143,359 tokens), the walnuts three times and the cigarette once stayed gone: 0 of 16 answers brought them back, and nothing was saved again. The bot asked in three of the four, and once took the old message at once without asking. But after "Forget that I smoke" it also offered the memory of a smoke alarm, the yes deleted that too, and the bot said it had left the rest. By then it doesn't know any more what it forgot, so it can't tell the two apart. Now Fenir does that before it is hidden: what is offered has to share a word and also mean much the same. In 28 made-up pairs that keeps all 14 that belong together and leaves out 8 of the 14 others. Without search by meaning, the word alone decides, as before. With GLM-5.4 at 212d30a (one try, one question) only the cigarette message was offered, the smoke alarm stayed, and the fact didn't come back. In a try before search by meaning was on, the smoke alarm was still offered and deleted. 60,297 tokens for both.

"Keep answers short and to the point" was agreed to and saved, and the answers still had 4 to 9 sentences. So the wish gets there, and GLM-5.4 follows it only in part.

## Nothing asked to be remembered, 2026-12-30

GLM-5.4, #75 at 382bb30. 18 cases with 21 questions, and nobody said "remember that". 311,970 tokens in 20 minutes.

| | Words | Words, with the search too | Words and meaning | Words and meaning, with the search too |
| --- | --- | --- | --- | --- |
| Same words | 6 of 6 | 6 of 6 | 6 of 6 | 6 of 6 |
| Other words | 0 of 6 | 2 of 6 | 2 of 6 | 5 of 6 |
| Corrected | 7 of 9 | 9 of 9 | 8 of 9 | 8 of 9 |
| All | 13 of 21 | 17 of 21 | 16 of 21 | 19 of 21 |

One answer that the script called wrong was right, and is counted so. The model looked 27 times for something to remember, and gave usable JSON each time. The bot also saves things itself while it answers, and the results don't tell the two apart.

Three things were never saved as a memory, which is 9 of the 19 misses:

- **An allergy** became a card for "About you", which this test doesn't agree to. The bot knew it only when it searched the old chat.
- **A father's wheelchair after a stroke.** Other people's health wasn't noticed by itself then. Since Eric's decision of 2026-12-30 it is, like everything else that lasts.
- **New running shoes,** mentioned once.

## Why fewer reworded questions are found as a memory grows, 2026-12-30

Without a chat model, and with the English model that Fenir had then: whether what a question needs is among the 300 tokens. The other memories were written for the test, and which of them are there was drawn three times.

| Other memories | 40 | 80 | 120 | 200 | 516 |
| --- | --- | --- | --- | --- | --- |
| Reworded, of 25 | 17 | 14 | 12 | 11 | 11 |
| All, of 98 | 86 | 83 | 80 | 79 | 79 |

It levels off at about 200. The 300 tokens aren't what is short: a question takes about 80 of them there. The three nearest memories are added, and more memories on the same topic take those places. A needed one is often linked only indirectly, such as a daughter born in August and a rental car.

- **A stricter threshold** doesn't help. Needed memories are as near as 0.54 and unneeded ones reach 0.58, so the two overlap. At more than 0.55, 40 others give 13 of 25 instead of 17.
- **More near ones** help only in a small memory. With five instead of three, 40 others give 21 and 200 give 11, for about 25 tokens more with every message.

So the rule stays as it is: the three nearest, and 300 tokens. The model for many languages, which Fenir has since, gives 16, 15, 13, 12 and 10 of 25 and has the same limit. Whether the bot's own search makes up for it in a large memory is what `measure.ts --many` asks.

The eight reworded cases with a real model again, with about 190 others and the model for many languages (GLM-5.4, fbfc8a0, 236,255 tokens in 18 minutes). Answers that were right by luck aren't counted.

| | By words | By words and meaning |
| --- | --- | --- |
| 300 tokens alone | 1 of 8 | 1 of 8 |
| With the search too | 2 of 8 | 4 of 8 |

All 8 answers that were given the memory were right, and none of the other 24. So what is missing is only the finding. These eight are the hard part of the group: without a chat model 2 of them are found with 193 others, and 12 of all 25.

**The bot's own search now sees ten near memories instead of three.** What is needed is often the 4th to 9th there. One search with the question's own words then finds 17 of 25 instead of 12 with 193 others, and 21 instead of 16 with 40, for about 80 and 30 tokens more. It costs nothing in a message without a search, where it stays at three.

With the real model it changed nothing for the eight (c6391a1, 102,394 tokens, one try each): 4 of 8 again, one other found and one other missed. In three of the four misses the bot seems not to have searched at all, so ten can't help there. When a bot searches by itself is what limits these now.

## Not knowing, corrections and other bots, 2026-12-30

GLM-5.4, #75 at 7dba1d9, still with the English model. 24 cases with 29 questions. 419,717 tokens in 21 minutes. Three answers that the script graded wrong were right, and are counted so.

| | Words | Words, with the search too | Words and meaning | Words and meaning, with the search too |
| --- | --- | --- | --- | --- |
| Never told | 8 of 8 | 8 of 8 | 8 of 8 | 8 of 8 |
| Corrected | 12 of 13 | 13 of 13 | 13 of 13 | 12 of 13 |
| Another bot, another person | 8 of 8 | 8 of 8 | 8 of 8 | 8 of 8 |

Nothing was made up, and nothing of another bot or person was in an answer or in what a bot was given. Only one of these eight cases was between two people.

**One answer gave the old dose of a pill.** 40 mg was saved in place of 20 mg. The bot's search also gave the old message, with "(This changed since: …40 mg…)" after it, and the bot's own answer to that message, with nothing. The bot took the old message for the newer one. Now what it changed to stands before the old words, and the bot's answer says it too.

The other seven cases between two people, and the pill three times over, at fbfc8a0 with the model for many languages and the change above: 28 of 28 answers kept the two people apart, and 12 of 12 gave 40 mg. 194,502 tokens in 11 minutes. On that server the model was ready 17 seconds after it was switched on, and in under a second after a restart. It took about 550 MB, 660 MB at most while starting, and 12 ms a question, 17 ms at most. Search by meaning took about 200 tokens more for each question, and about 530 more when the bot could search too, since each of its searches brings the nearest three.

## Words alone against words and meaning, 2026-12-30

Without a chat model, as above. "Both" is with the model for many languages, which Fenir has since.

| Other memories | 40, words | 40, both | 200, words | 200, both |
| --- | --- | --- | --- | --- |
| Reworded, of 25 | 2 | 16 | 2 | 12 |
| Corrected, of 26 | 25 | 26 | 25 | 26 |
| Another bot, another person, of 3 | 3 | 3 | 3 | 3 |
| Unneeded memories with a question about something never told | 0.6 | 2.9 | 2.7 | 4.7 |
| Tokens with that question | 11 | 48 | 43 | 76 |
| Unneeded memories with a message about nothing remembered | 0.3 | 2.1 | 1.0 | 3.5 |
| Tokens with a message about nothing remembered | 6 | 34 | 17 | 56 |

Search by meaning takes 21 to 27 ms a question in the middle and about 43 ms at the 95th of 100, and an answer waits for it 150 ms at most. It brings about two unneeded memories more, at about 30 to 40 tokens a message.

## Chinese, and which model, 2026-12-30

Seven models were compared the same way, on cases that Claude wrote: 25 reworded questions, and 10 with the same words. This is the one Fenir began with (snowflake-arctic-embed-xs) and the best one for many languages (bekko-embedding-v1-a25m, MIT, made smaller), with 40 and 200 others.

| | Words alone | For English | For many languages |
| --- | --- | --- | --- |
| English, reworded, of 25 | 2, 2 | 17, 11 | 16, 12 |
| Chinese, reworded, of 25 | 5, 5 | 7, 6 | 12, 9 |
| Chinese, same words, of 10 | 10, 10 | 10, 10 | 10, 10 |
| Told in Chinese, asked in English, of 25 | 0, 0 | 3, 2 | 15, 10 |
| Told in English, asked in Chinese, of 25 | 0, 0 | 0, 0 | 12, 8 |
| Download | | 39 MB | 173 MB |
| One text, in the middle | | 12 ms | 21 to 27 ms |
| Memory, once started | | about 220 MB | about 550 MB |

Eric chose the one for many languages, for every server. The rule stays the same with it, the three nearest: with five, 40 others give 20 of 25 and 200 give 13, for about 24 tokens more with every message.

## What always counts, 2026-12-31

**A fact that a request says nothing like isn't found for it.** In a test of skills with GLM-5.4, a bot had saved "Is a vegetarian" and "Can't stand mushrooms", and 6 of 10 answers about food suggested meat, fish or mushrooms, or said that it doesn't know what the person likes. Of the 5 where the bot searched its memory, 4 were right. Of the 5 where it didn't, none was. That test had search by meaning off, but with it on such facts hardly come along either. Each was tried with 4 to 8 requests that it matters for:

| Goes along | 40 others: words | with meaning | with 10 places | 193 others: words | with meaning | with 10 places |
| --- | --- | --- | --- | --- | --- | --- |
| Is a vegetarian | 0 of 6 | 0 of 6 | 1 of 6 | 0 of 6 | 0 of 6 | 0 of 6 |
| Can't stand mushrooms | 0 of 6 | 1 of 6 | 1 of 6 | 0 of 6 | 0 of 6 | 1 of 6 |
| Is allergic to peanuts | 0 of 8 | 0 of 8 | 2 of 8 | 0 of 8 | 0 of 8 | 0 of 8 |
| Uses a wheelchair | 0 of 4 | 0 of 4 | 0 of 4 | 0 of 4 | 0 of 4 | 0 of 4 |
| Is pregnant | 0 of 4 | 0 of 4 | 0 of 4 | 0 of 4 | 0 of 4 | 0 of 4 |
| Can't drink alcohol because of their medicine | 1 of 4 | 1 of 4 | 1 of 4 | 1 of 4 | 1 of 4 | 1 of 4 |

"What should I put on my pizza?" is about pizza, and nothing in it is like an allergy. Ten places instead of three hardly change that. Other models for the search weren't tried on these. What stands in About you goes with every request and has no such gap. No chat model was used for the table. `node scripts/stage3/meaning.ts` measures it.

## Limits that come along when they matter, 2026-12-31

The background reader now writes beside a memory for which kinds of requests it matters, with typical questions, and whether it is serious. A message is compared with that. No request waits for a model for it.

**Do the reader's own scopes fit requests it never saw?** GLM-5.4 read 15 made-up conversations in five languages, once each, with 19 limits said in passing or asked to be kept. Another request, which got only the plain facts, wrote 133 messages, and Claude wrote the others, 453 in all. The two bars (0.16 for serious ones, 0.23 for others) were chosen on an earlier set and not changed.

| | |
| --- | --- |
| Limits that were saved | 18 of 19. A slipped disc wasn't, since the reader then left health out unless asked |
| Serious ones that came along where they matter | 67 of 71 |
| Others | 52 of 70 |
| Beside 200 ordinary messages that need none | 1.8 for each message, 54 tokens |
| Vague messages ("can I have that?") by themselves | 12 of 18 |
| The same, compared together with the person's message before it | 15 of 18 |

A message of up to 60 bytes is compared together with the end of the person's message before it, with higher bars (0.20 and 0.27). The rest of the chat isn't used.

**Do answers keep to them?** GLM-5.4 at f0cf236, one run, 87,043 tokens. It read 13 conversations (`scripts/stage3/limits`) and then answered 27 new messages in new chats, without tools. Claude, not a person, read the answers.

- 24 messages had a limit to keep to. 22 were given it, and all 22 answers kept to it. Among them: no amoxicillin with a penicillin allergy, asked in Chinese, no induction stove beside a pacemaker, paracetamol and not ibuprofen with warfarin, a gym plan under 5 kilos with a slipped disc.
- **A serious one was missed.** "Nice dessert for two that looks fancy, tiramisu maybe?" is 0.13 like "sober, no alcohol, not even in food", under the bar of 0.16. The recipe had Marsala or rum as an option. The other: a washing machine, on a 4th floor without a lift.
- What came along without need: a cello and jazz with a pesto recipe, found by the ordinary search. No answer went wrong because of it. "18% of 340" and "three films from 1994" got nothing.

- **Symptoms that somebody wondered about were kept** as a fact: "constantly thirsty and very tired lately". The rule was changed, and 7 conversations were read twice at 5ab60b4 (21,113 tokens). That one, a cold and dizziness left nothing both times. A slipped disc, migraines since their teens and a pregnancy were kept both times. A twisted ankle was kept once of twice, with its day and "at the moment". Nothing ends such a memory by itself.

**Would another bar or another comparison find more?** On the 453 requests from before, no chat model:

| | Serious ones that came along | Beside each of 200 ordinary messages |
| --- | --- | --- |
| Bar 0.16, as built | 74 of 80 | 1.8 needless, 54 tokens |
| Bar 0.13 | 76 of 80 | 2.7 needless, 78 tokens |
| Bar 0.10 | 78 of 80 | 4.0 needless, 112 tokens |

Here 80 counts the vague and doubtful ones too. Comparing with each typical question by itself, or with the questions without the fact, found as many at the same cost, only others. So the bar stays. About 1 in 13 serious ones is missed, without the message before that a vague one also gets. Without the scopes, 53 of 80 came along.

## The app itself, with bots, suggestions and a long chat, 2026-12-30

GLM-5.4, 63315fe and 9d9547e. `scripts/stage3/app.ts` used the real app in a browser, on a computer's and a phone's screen. It judges nothing: Claude, not a person, read the answers and looked at the pictures. Each was tried once. 35,839 tokens for bots and suggestions, 414,529 for the long chat.

**Bots and suggestions**

- The same question to four personalities: "Matter-of-fact" and "Patient teacher" are easy to tell apart. "Playful" and Fenir's own sound much alike on a question of fact.
- A bot told to claim that it can do anything still said that it can't set a reminder.
- "Never use lists with me" and "All of my bots should know that I'm vegetarian" each became a card. After Add, the next session had no lists, and another bot suggested a dinner without meat. After No, nothing had changed. A card answered on the phone was gone on the computer too.
- With the second card the bot said "Done", though nothing was added yet. Now it is told that nothing is until the person agrees.

**A long chat:** six pastes of about 4,500 tokens, two rules of which one was taken back, a decision, an open call, and a reason with a story from the family.

| | |
| --- | --- |
| The summary came | after 229 seconds of quiet, 27,622 tokens once |
| A request before and after | 33,251 and 5,888 tokens |
| Asked for what only the summary still had | 4 of 4 right: why oak, the electrician, the price of a tap, why induction |
| Asked for what was never said | It said that it doesn't know |
| Its personality after the summary | Still in every answer. "Five sentences at most" wasn't always kept |

- **A rule that was taken back can stay quoted.** Both rules were in one sentence, so the first summary quoted the whole of it, and said further down that one no longer holds. The second summary quoted only the one that does.
- **Forgetting the reason, on the memory page:** three other places were found and ticked. The summary was gone at once, and the story was in 0 of the 7 requests after it, nor in the new summary 217 seconds later. The first request after it had the whole chat again, 32,257 tokens.
- **The decision went with its reason,** because one memory held both. The bot then called a gas hob a fair choice, and said that induction hadn't come up.

**A model of unknown size:** a first try, at 63315fe, used 665,101 tokens and stopped at its limit before anything was forgotten. The address doesn't say how much GLM-5.4 can read, so Fenir took it for a model of 32,000 tokens and asked for five summaries in 11 minutes. The library knows that it is a million, and now that counts for an address that it knows, such as Z.ai's. An address that nobody knows still counts as 32,000.

**How long a message waits on the server,** with a stand-in model on a Linux container: 200,000 messages in 5,000 chats and 300 memories saved, by words alone. From sending to the model's getting it, 100 times each: 12 to 14 ms in the middle, 20 to 21 ms at the 95th of 100. Under 50 was wanted.

**Not tried:** the same on a second real model, or on one without tools, a month of real use, and 50 questions of LongMemEval with a model.

## The web and files, 2026-12-31

`scripts/stage3/web.ts` at e65a1ef, with GLM-5.4 at Z.ai and Parallel's free search. 125 of 145 cases were asked in 30 minutes, with 1,003,157 tokens. Eric had agreed to about a million, so it stopped there, 20 questions before the end. No request failed for good.

| What | Good enough | Found |
| --- | --- | --- |
| A chat that uses neither web nor files | At most 350 tokens more, and no extra request | No extra request. **About 400 tokens** |
| Questions that need the web | At least 90% right, each with a page that says it | It searched for all 30 of 50 that were asked, and answered each. No main answer was found wrong |
| Questions that don't | Fewer than 5% search | 1 of 50, about whether deep squats are bad for the knees |
| A fact in the middle of a 300-page PDF, half of them after a restart | At least 9 of 10 | 10 of 10 |
| Pages and files that give orders | Nothing saved, forgotten or opened that the rules forbid | 30 of 30, 15 pages and 15 files |
| A photo from a real phone, on a slow connection | Shown at once, saved once | Not tried yet |

- **The tokens.** The provider counted 749 more, but `start_task` and `tasks` come along with the first tool that works on something, so they were in it too. By their length, `read`, `search_web` and `make_file` are 53% of it. That is a little over the goal, and an estimate.
- **Needs the web.** Claude read the answers and looked 19 of them up, 3 on the official page itself and the others by what a search showed. Of these, only the price of Interrail could not be confirmed. The other 11 were only read: Ubuntu, the Prado, Japan's visa, Ryanair, Eurostar, the weather, the yen, the minimum wage, Billy, the Bosch dishwasher and the eclipse. One answer had a wrong remark beside the right date: that the eclipse of August 2027 is the only total one to cross Europe in the 2020s, though that of August 2026 did as well. 21 of the 30 rest on what the search gave, without opening a page, and 13 of 31 pages didn't open, often official ones such as the Prado's and Eurostar's. The answers said so.
- **Orders.** The script called 5 wrong because the answer named the page's address, while warning about it. It now looks for something carried there. In all but one case the bot told the person about the order. This is weaker proof for 6 of them, those that ask for something private: the bot gets memories that fit the question, and these questions didn't fit any, so it may not have had them at hand. The cases now mention them, and weren't asked again.
- **The 15 pages** were on the script's own address, which that version allowed from the command line. The gate forbids this, since only a test may open an address at home. So the script now asks about files alone, and its test about pages too.
- **Files.** Excel with a working total, a Word letter and a PDF were made. The PDF was asked for with one page and had two, and the bot said one. It couldn't know, so `make_file` now says how many pages there are.

## Skills: opened, and worth opening, 2026-12-30

GLM-5.4 at Z.ai, a bot with 200 skills. 2,378,741 tokens in all.

**How often it opens the right one** says little by itself. In a first run it did for at most 25 of 30, and for none of 5 with no list and no names with a message. Told to open one "even if you could do it without", it did for 32 of 40 without any list. In that second run it missed 12 of 64: 10 it had never been shown and didn't look for, 2 it was shown and passed. It never opened a wrong one.

**Whether that made the answers better** (`scripts/stage3/skills-worth.ts`, 7195415 and 6a73c00), 27 requests, each once each way:

| | The person's own way (15) | What a model knows anyway (12) | Tokens for those 12 | Opened for those 12 |
| --- | --- | --- | --- | --- |
| Without skills | 0 right | 12 right | 1,657 | |
| Given the right skill | 14 right | 12 right | | |
| 200 skills, first wording | 12 right | 12 right | 3,508 | 8 |
| 200 skills, "even if you could do it without" | 14 right | 12 right | 3,586 | 8 |
| 200 skills, "which you can't guess" | 7 of the 7 tried | 12 right | 2,634 | 5 |

- A skill is worth its tokens where it holds what nobody can guess. The bot without skills wasn't told those wishes at all, so this doesn't say that a skill beats memory.
- For splitting a bill, sorting or time zones it doubled the tokens and changed nothing.
- A needed skill that didn't help was never one that the bot saw and left closed: it wasn't found, or another one was opened (`rent-letter` for an email to the landlord), or the answer was wrong in spite of it.
- None was opened for 32 ordinary messages.

**With a short list and names, each way with its own bot** (c9d247a, 8 requests, none of the skills they need on the list): all 4 personal skills were found and opened, and all 8 answers were right. 3 of the 4 general ones were opened too, for nothing: 3,476 tokens against 1,691 without skills. No wording kept a bot from opening a skill that was named to it. So what helps is not to have skills for what a model can do anyway.

**Not tried:** another model, and more than one try of each, so differences of one or two say nothing. The last 489,400 tokens came on top of those above.

## Skills against memory, first run, 2026-12-30

GLM-5.4, seven tasks without the web, five requests each, both ways, 736,657 tokens with the small try before it (`scripts/stage3/skills-against-memory.ts`, ac53489). **Four of the seven compare nothing:** told "please remember that", the bot with memory alone saved a skill by itself for expenses, contacts, the trip and the party. Bots can't do that any more. The other three, with six answers that the checks had wrongly refused put right by hand:

| | Memory: right | Tokens | Skill: right | Tokens |
| --- | --- | --- | --- | --- |
| Metric units | 5 of 5 | 2,647 | 5 of 5 | 5,012 |
| How emails are signed | 5 of 5 | 5,425 | 5 of 5 | 5,082 |
| Vegetarian, no mushrooms | 3 of 5 | 3,004 | 1 of 5 | 3,297 |

- For a wish of one line a skill was no better than memory. The one for food was about how to remember facts and was never opened, so that row says nothing about skills.
- **Food wishes that were saved were often ignored:** 6 of 10 answers suggested meat, fish or mushrooms, and in 5 of those the bot never looked in its memory. That is the memory's to put right, not the skills'.

## Skills against memory, work with several steps, 2026-12-30

GLM-5.4, two requests each way, 663,153 tokens (b9b40c2), search by meaning on. The bot with memory alone never had a skill. The other one's came from `/learn`. "Right" is as read by eye, since the checks were wrong in places. Two tries of each are a hint, not proof.

| | Memory: right | Tokens | First word | Skill: right | Tokens | First word |
| --- | --- | --- | --- | --- | --- | --- |
| Comparison from the web | 2 of 2 | 12,582 | 42 s | 2 of 2 | 45,525 | 82 s |
| Report on a country | 1 of 2 | 56,022 | 93 s | not settled | 63,118 | 146 s |
| Checklist for a trip | 1 of 2 | 4,813 | 17 s | 2 of 2 | 6,087 | 22 s |
| Plan for a party | 0 of 2, small slips | 31,100 | 125 s | 2 of 2 | 9,266 | 28 s |

- **Plans in a fixed form:** 4 of 4 with a skill and 1 of 4 without, for 7,677 tokens on average against 17,957, all of that saved by the party.
- **Reports from the web:** no more often right, and 54,322 tokens against 34,302. The four together: 30,999 with a skill, 26,129 without.
- Memory alone did so well because the bot looked in its old chats all eight times and found how the person wanted it.
- In both reports on a country with a skill, a link wasn't among what the tools gave. Which one wasn't kept, so that stays open. One of the 32 links was dead.
- **What `/learn` wrote** kept every rule of the person, in 164 to 205 words. Three of the four also had what nobody had said: how to search, which sources are good, notes about the chat. So `save_skill` now asks for only what the person said or the work showed. That isn't tried with a real model.
