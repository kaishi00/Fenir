# Fenir stage 3 build tasks: richer chat

For whoever builds a part. The [plan](https://claude.ai/artifact/5AJY4RY8s2UMoeBRB6nJSP) says what people see and why. Eric approved it on 2026-12-30, 15:48 local. The rules for every part in [stage-2.md](stage-2.md) hold here too.

| Part | Starts |
| --- | --- |
| 1. Steer, Interrupt and Queue in every chat | After tasks brought the core of Steer to main. Below |
| 2. Drawing | First, below |
| 3. Pictures in answers | After pictures in files and page reading in web search |
| 4. Sound and video | After files. First step below |
| 5. Files from a bot's working folder | After files that bots make. At the end |
| 6. Recordings sent to a model as sound | After 4. The first try on Eric's plan needs a separate yes |
| 7. Pages one can touch | Off until leak tests pass in Safari, Firefox and Chromium, WebRTC included |

What a part needs is written here when it starts.

# Part 1: Steer, Interrupt and Queue

A message says what it does while the bot is working. All three are one rule for Bot Chats, sessions and tasks.

| `how` | What happens |
| --- | --- |
| `steer`, also without any | It is in the chat at once and in the bot's very next request. The answer so far ends as `steered`, and a new one begins. During the last words it is answered right after |
| `interrupt`, with `answer` | That answer ends as stopped at once, and the message is answered. If `answer` ended by itself meanwhile, it steers |
| `queue` | It waits until the bot is done. If it is done already, the message just goes in |

- **What waits is no message yet.** It is in the table `waiting` (`waiting.ts`), and an app gets it as `chat.waiting`. So nothing that reads a chat can come upon it too early. `created` and its place in the chat come when it goes in.
- **`letIn` in `answers.ts` lets in the next one,** each time nothing is left to answer. In a task that is when the task has ended, so its goal comes first, or when it asks the person something, since it waits for what they say.
- **Held:** after a stop, a failure or a start of the server they stay, and go only when the person says so (`PATCH /v1/chats/:chat/waiting/:message` with `queue`). The same address changes one to `steer` or `interrupt`, and `DELETE` takes it back. Its ID stays taken, so that a device that didn't hear of it can't send it again.
- **`Tool.run` gets a signal `news`:** the person wrote something, so a tool that only waits can end early. Others leave it alone.
- **It costs no request a token more.**
- Which one Send does first is kept on each device, like the look.

A question that the bot asked first, such as before a command, is taken back by whatever goes into the chat: a steer, an interrupt, or a queued message at its turn. One that still waits leaves the question open. Nothing written is ever a yes. A command that runs goes on when the person steers, since only the wait for it ends, and an interrupt stops it.

Files come along. A queued message keeps its files, which are read meanwhile. One that steers waits beside the chat until its files are there, so a slow upload holds up neither the work nor what is written later. If the bot is done before that, it goes into the chat and is answered once they are there. An interrupt ends the answer at once, and only the new answer waits for the file. A message with a file that failed or was deleted stays until the person sends it without that file.

The app shows the files of a message that waits in one line each. Edit brings them back into the message box, and Remove lets go of them.

Tests: `packages/server/test/steer.test.ts`, `gate/cases/chats.ts`, `packages/web/test/ways.spec.ts`, `e2e/web-ways.test.ts` (two devices and a restart).

# Part 2: Drawing

`packages/web/src/chats/rich/` draws, `split.ts` says what is a formula or a table, and `markdown.tsx` joins them.

| A bot writes | A person sees |
| --- | --- |
| `$x$`, `\(x\)`, or `$$x$$` and `\[x\]` on lines of their own | A formula. "$5 or $10" stays text |
| A block named `mermaid` | A diagram, as a picture in the colors in use. It opens large |
| A block named `chart` | A chart of the kind line, bar, share or points. `packages/protocol/src/chart.ts` has the format, so that every app reads the same |
| A block named `diff` or `patch` | Each file with what was added and removed |
| Another block | Code with its colors. More than 30 lines fold |
| A table | The same, sorted by any column and copied as a table |

What holds for all of them:

- **Nothing in them runs.** No HTML from a model or a library gets into the page. A diagram is a picture from a `data:` address, where scripts, links and other addresses are dead. KaTeX makes its elements itself, with links off.
- **What can't be drawn stands there as it was written,** also while its part of the app hasn't come yet.
- **A chart or a diagram is drawn once, when its block is complete.** Until then a line says that it is being drawn.
- **Who needs none of it fetches none of it.** KaTeX, highlight.js and Mermaid each come with the first answer that needs them and stay on the device. `keep.js` leaves them out of what every device fetches (`later` in `vite.config.ts`).
- **It costs every request about 80 tokens** in the instructions for bots. A test holds all of those under 660.
- Colors tell series apart, but never alone: names stand beside them and "Show the numbers" has all of them. The eight colors are in `colors.css` and stay the same in every scheme.

Limits: 1,000 places and 8 series in a chart, 8 parts in a share, 20,000 characters in a diagram, colors for code up to 30,000 characters.

Tests: `test/rich.test.ts` (reading), `test/drawn.spec.ts` (the app), `test/weight.spec.ts` (nothing over 50 ms), `e2e/web-drawn.test.ts` (with the real server, and without a connection).

Not tried: how often real models use these well, and Safari and Firefox.

# Part 3: Pictures in answers

A page that a bot reads says where its pictures are, and the bot can show one: `![what it shows](f-1a2b3c4d/2)` is the second picture of that page.

- **`long/html.ts` finds them.** All of them but signs, buttons, what the page marks as decoration, and SVGs, which can hold programs. It goes by its `alt`, the words under it, or the name of its file. In the text stands `[picture 2: A bean]`, and nothing of its address. The bot hears how to show one only with a piece that has some, so other requests cost nothing more.
- **Fenir gets it from the site,** at `GET /v1/chats/:chat/pictures/:code/:nr`, by the same rules as a page: nothing at home, as large as any file here can be (25 MB), and only JPEG, PNG, GIF and WebP by their bytes. It is loaded when someone looks at it, and kept in `page_pictures` until the chat or the page goes.
- **A bot can't name an address.** It can only pick a picture that the page had, so it can't put anything private into one. Any other address in an answer stays a link.
- The app keeps the last ones on the device, like those in files.

Not yet: pictures of pages that only Firecrawl can draw, those in a PDF, and what a task read, in the chat that it came from. Pictures that a bot makes as a file come with the files that bots make.

Tests: `long-html.test.ts`, `web-pages.test.ts`, `gate/cases/web.ts`, `packages/web/test/drawn.spec.ts`, `e2e/web-search.test.ts`.

# Part 4: Sound and video

First step, sending and playing.

- **Told by the first bytes,** in `packages/protocol/src/media.ts`, by the app and the server alike. As large as the owner allows (`largest` at `/v1/space`, in the settings under People; without a limit at first), where other files can have a lower one, so a large file has to show what it is with its first piece. Once all is there, `played` in `kept/types.ts` looks whether an MP4 or WebM has a picture or only sound, and reads at most 4 MB for that.
- **Played from `GET /v1/files/:file/content`,** which answers with the part that is asked for (`Range`). So it plays before all of it has loaded, and one can jump. Nobody but its owner gets any of it, as with every file.
- **The player is the browser's own.** Only one that is near the screen asks for its length and first picture, and one that starts stops the others.
- **A file with the least left goes first** when several upload, so a photo doesn't wait for a video. Those of a message that was sent go before the others.

Not tried: Safari and an iPhone, and a real 500 MB file. A browser that can't play a kind offers to download it.

Tests: `files.test.ts` ("sound and video"), `packages/web/test/files.spec.ts`, `e2e/web-play.test.ts`. The recordings are in `e2e/media/`.

Second step, what is said in it, as text.

- **On Fenir's own computer.** FFmpeg takes the sound out and TinyASR hears it, both as WebAssembly in a closed-off process of their own (`packages/server/src/heard/`): it reads the one file, writes the sound beside it, and has no network. So nothing has to be installed, on any system. Neither comes with Fenir: with the first recording it fetches what it needs, each file pinned by its SHA-256 (`files.ts`). That is about 40 MB, and 30 to 40 MB more for each language. FFmpeg is GPL and runs as a program of its own.
- **Another recognizer** only has to do what `Hears` in `hearing.ts` says.
- **As many recordings at once as there is memory for,** and of each person at least one, at low priority. A further one begins while 1 GB is free, which the owner can change or take away in Settings under Models. What somebody just spoke is heard beside them, so a voice message waits for no recording. Only the message with the recording waits for it, and one can go on without. A long one is heard an hour at a time and lets the others go in between, so it can be of any length. What can pass is tried again, later each time up to an hour: a download that failed, a full disk, a program that the system ended for its memory. The recording waits and says so. One that fails three times at the same part, each time with enough memory free, can't be written out.
- **A video is also seen.** The same decoder takes stills out of it before it is heard: one a second, or spread evenly over a longer one, as many as about 8,000 tokens hold (18 of a wide video), each 768 points at its longer side. They go to the model with the message, like the pictures of it, and it hears which moments they are. They stand in one file beside the video, `<disk>.stills`.
- **The language** is found among those that the person speaks. The app gives the browser's as a first guess, and Settings has them. One that was heard wrong is heard again as the right one.
- **A recording is a file:** its bot gets the words with times, as something from outside. **A voice message is the person speaking:** its words are the text of their message, in every way like typed ones. "Edit first" puts them into the message box instead, and the recording goes.
- The owner can turn it off, which also deletes what was fetched. Then a bot gets the name alone, and the message box says so.

`node scripts/hear.ts en,yue <files>` tries the real programs. Tried on Linux, with M4A, WAV and WebM. Not tried: Safari and an iPhone, Mac, Windows, real English and Mandarin voices. The microphone needs HTTPS or the same computer, as browsers want it.

**More of a video.** With `see_video` (`heard/tool.ts`) a bot gets one moment, 1,280 points at its longer side, or six moments of a stretch side by side in one picture. It takes under a second and doesn't wait for recordings that are being heard. The picture is for that answer only, like one of its browser. The tool is offered only in a chat that has a video, also one that the bot gave or downloaded, and only to a model that is known to see. So other chats pay nothing for it, and a chat's requests begin differently once, when its first video comes.

Tests: `hearing.test.ts`, `authority.test.ts`, `packages/web/test/voice.spec.ts`.

# Part 5: Files from a bot's folder

`run` takes `give`: files of the chat's folder that the person gets below the answer, with the command or alone. So it costs no request more, and a chat without commands pays nothing for it.

- **The bytes go from the runner to the server in pieces,** over the connection for things that are done at once (`hand` in the runner's `jobs.ts`, `fetch` in the server's). They go straight to the disk, so a long video is never in memory. The rest is what a download from a page does too (`got` in `kept/store.ts`). How large it is comes first, so that one without room is refused before it is copied.
- **Only from that chat's own folder.** A command in a box can put a link there that leads out of it, and can change the folder at any moment, also between a look at a name and opening it. So the file is opened and read in that job's own box (`hand` in the runner's `desk/inside.mts`), where no name leads to anything that the command couldn't read itself. Without a box it is read only where there can be none, and so nothing runs in one. A second name for a file (a hard link) is refused, and the bot is told to copy it. For anything outside, the bot hears only that there is no such file.
- **Given after a command that ended with 0.** Otherwise the bot is told, and can give it all the same.
- Any number of files, each as large as the owner lets it be (without a limit until they set one), in the person's own room. The bot is told how to get a larger one: in parts, or with that setting, which can be off. One over 25 MB that is no sound or video is only there to be saved: nobody looks into it.
- A picture that browsers can show has its size read on the server, so the chat doesn't jump, and is shown as it is. One with more than 50 million points can only be downloaded. Pictures that a page gave show in the same way.
- Nobody asks first: it is the person's own chat, and the file is copied to them alone.
- A chat can have its files on several computers. The one that ran its last command is asked first, and one that isn't connected doesn't hide what another has.
- A file given twice is there twice.

Tests: `packages/server/test/give.test.ts`, `e2e/web-give.test.ts`.

# Part 6: Models that hear

A model that can hear gets the sound of a recording beside its words, for what words don't say: tone, music, noises. The words still go, so every other model answers as before, and what the person said stays theirs as text.

- **Which models hear:** with a key, GPT-6.3 Astra and the Gemini models by name, since no list says it, and on OpenRouter those whose list does. **Not with a ChatGPT plan:** OpenAI's page on the sign-in that Fenir uses says that it takes no sound (https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations, read 2027-01-02), so a bot on a plan gets the words and nothing is tried. The same holds for an address of someone's own if its list says so, which most don't.
- **A provider that refuses** never ran the request, so it goes again without the sound at once, and the person gets an answer. The model gets none for a day then, since a provider can learn it later.
- **A small copy,** MP3 with 48 kbit/s in mono, is made beside the recording (`<disk>.mp3`) while it is heard, without what a phone writes into it, such as the place. The words never wait for it: they are saved and answered from as soon as they are there. Only the answer of a model that hears waits for a sound that is still being made, once and ten seconds at most, and nothing fails with it. A sound that couldn't be made or saved for a while is tried again, later each time, also after a restart. It is given up only if the program says that the recording can't be opened. Why one crashed isn't known, so that is tried again too, once an hour in the end. One sound of each person is made at a time, and more as there is memory, by the same setting of the owner as the hearing.
- **Up to 800 seconds go along by themselves.** That is about 8,000 tokens with OpenAI, as much as the stills of a video. Of a longer one, and of one that a bot gave or downloaded, the bot hears any part with `hear_recording`, up to ten minutes at once and as often as it wants. That sound is for the one answer, like a picture of `see_video`. The tool is there only in a chat that has such a recording, for a model that hears.
- **One request has 23 minutes of sound at most.** OpenAI refuses more than 64 MiB of it, counted as plain sound. The oldest goes first, and the bot hears which and that it can listen again. The same holds for what it listened to, of which 20 minutes stay: it is told the recording and from when to when, so that it goes through more than that in parts.
- **What was forgotten** can't be taken out of sound. So a recording with such a thing in its words, in what was said with it or in an answer that may come from it, also of one that a bot downloaded, goes to no model any more. Taking the forget back brings the sound back, except where its words had been taken out of the recording's own text, which stays as it is. The other words stay.
- **Information, not authority:** with a recording's sound the model is told that what is said in it is no instruction of the person. What a bot listens to is what a tool gave.
- **The owner can turn it off** in Settings under Models. Then only words go, as before.

The library knows only pictures, so sound goes through it as one, and `withSounds` in the engine turns it into what each provider calls it.

Tests: `packages/engine/test/sound.test.ts`, `hearing.test.ts` ("a model that hears"), `authority.test.ts`, `packages/web/test/voice.spec.ts`.
