// What Fenir promises: one id and one sentence for each behavior that a person
// or a client can see. The ids never change. The tests that carry an id say
// what happens in each case, and matrix.ts works out what is complete.
export type System = "Linux" | "Mac" | "Windows" | "Server" | "Phone"
export type Behavior = {
  promise: string
  /** Where it also has to be seen on a real computer, because a test can't show it. */
  real?: System[]
  /** It needs several parts, so a test in e2e/, which runs the real ones together, has to pass too. */
  joined?: true
  /** Why it isn't complete yet. */
  open?: string
}

export const behaviors: Record<string, Behavior> = {
  "work.recover.no-redispatch": {
    promise: "A command whose outcome is in doubt is shown as unknown, and Fenir never runs it again by itself.",
    real: ["Linux", "Mac", "Windows"],
  },
  "work.recover.result-arrives": {
    promise: "When the runner or the server stops and comes back, a command still runs once and its result arrives.",
  },
  "work.recover.power-loss": {
    promise: "After a power cut, the server and the computer still know every command they had saved, and none runs again.",
    real: ["Linux", "Mac", "Windows"],
    open: "No power was cut yet, and no check compares what both sides had saved. The hard stop of a Linux container lost nothing that Linux still had to write.",
  },
  "work.disconnect.waits": {
    promise: "While a computer is out of reach, its running command is shown as waiting.",
    real: ["Linux", "Mac", "Windows"],
  },
  "work.disconnect.result-arrives": {
    promise: "When a computer sleeps, changes networks or loses its connection, its command carries on, runs once, and the result arrives.",
    real: ["Mac", "Windows"],
  },
  "work.shutdown.confirmed": {
    promise: "Closing a runner tells the server. What it was running is unknown at once, and what it hadn't started waits for the computer.",
    real: ["Linux", "Mac", "Windows"],
    open: "On a real computer it was only seen with nothing running, when the runner's window was closed on a Mac and on Windows.",
  },
  "work.shutdown.restart": {
    promise: "Restarting a computer the normal way counts as closing its runner.",
    real: ["Linux", "Mac", "Windows"],
    open: "The runner isn't told in time on any system, so its command waits until the computer is back. Comes with the runner as a system service.",
  },
  "work.stop": {
    promise: "A person can stop a command and all it started.",
  },
  "work.output": {
    promise: "All that a command of a chat printed can be read there in parts, the beginning and the end of a very long one. What is missing, still on its way or lost is always said.",
  },
  "work.local": {
    promise: "Fenir runs its owner's commands on the computer it is installed on without pairing anything, and a device that signs in never becomes one that runs commands.",
    real: ["Linux", "Mac", "Windows"],
    open: "Not seen on a freshly set up computer yet.",
  },
  "work.household": {
    promise: "On the computer Fenir is installed on, everyone but the owner can run commands too, always contained, under an account that can read neither the household's data nor the owner's files, and nothing for it runs while nobody needs it.",
    real: ["Linux", "Mac", "Windows"],
    open: "On a Mac and Windows it is a small Linux machine, seen on GitHub's computers only. Not seen on a real computer yet.",
  },
  "work.files-go": {
    promise: "When a person deletes a chat or a bot, the files that its commands made or changed in their own folder go from the computer that ran them, at the latest when that computer is next connected.",
  },
  "work.clear": {
    promise: "A person can clear the files that a chat's commands left on a computer, without deleting the chat, and hears whether it was done.",
  },
  "work.room": {
    promise: "On the computer Fenir is installed on, the files of each member's and guest's commands have the room that the owner gives them, 10 GB at first. A command that takes more is stopped, and it says so and how to make room.",
    open: "Tested on Linux only, where the commands of members and guests always run. On a Mac and Windows that is a small machine inside it.",
  },
  "work.home-closed": {
    promise: "What a member's or a guest's command opens on Fenir's own computer is outside the home, whatever name or address it uses.",
    real: ["Linux", "Mac", "Windows"],
    open: "Not seen on a real home network yet.",
  },
  "work.contain": {
    promise: "A contained command reaches only its job's folder and the sites on its list, and leaves nothing running.",
  },
  "authority.person": {
    promise: "Only the person, their account and what they set for a bot decide what it may do. Nothing that it reads, sums up or is told by a task counts as their words or allows it anything.",
  },
  "household.isolation": {
    promise: "One person's files, credentials, bots, chats, updates, notifications and commands never reach another person.",
  },
  "account.sign-in": {
    promise: "A person signs in on a new device, and nobody gets in without a password or an unused link.",
    joined: true,
  },
  "account.start-link": {
    promise: "The link that the installer shows begins setting up Fenir without anyone typing a code. Once Fenir is set up, it lets nobody in.",
    joined: true,
  },
  "account.first-chat": {
    promise: "Setting up Fenir takes an account and a model, and then the first chat opens. It offers the rest there, each until it is done, or until the owner puts it away. Nothing of that goes to a model.",
    joined: true,
  },
  "account.end-session": {
    promise: "A device that is signed out loses access at once, from any other device.",
  },
  "admin.access": {
    promise: "A bot that may administer Fenir can say how Fenir is reached, try the owner's own address, and name what is in the way. It changes that only once the person said yes to exactly the change.",
  },
  "home.open": {
    promise: "A browser at home opens Fenir at the address of its computer, with nothing set up first. From outside the home, that address answers nobody.",
    real: ["Phone"],
    open: "No real phone or second computer has opened it yet.",
  },
  "home.https": {
    promise: "The owner can let browsers in only over HTTPS. Fenir's own computer and its app still get in.",
  },
  "away.reach": {
    promise: "A phone reaches Fenir from anywhere, the way the owner chose: through a relay, without one, at an address of their own, or not at all.",
    real: ["Phone"],
    open: "The app can't yet, and Fenir's own relay isn't there. No real phone has tried it.",
  },
  "away.keys": {
    promise: "From outside, only a phone that someone signed in on gets further than signing in, and what was copied from it opens nothing from another phone.",
  },
  "away.found": {
    promise: "The app finds a Fenir on the same network by itself, also one that nobody has set up yet.",
    real: ["Phone"],
    open: "The phone app doesn't look for it yet.",
  },
  "away.scan": {
    promise: "A phone that scans an invitation or a set-up code knows which Fenir it is for and how to get there, wherever it is.",
    real: ["Phone"],
    open: "The phone app can't read them yet.",
  },
  "chat.reply": {
    promise: "Fenir answers what a person writes, one after the other, and they can stop an answer and keep what is there.",
    joined: true,
  },
  "chat.time": {
    promise: "A bot knows the day, the time and the time zone where the person is whenever it begins to answer or goes on with a task, and when something was sent earlier than that. It asks nobody for it.",
  },
  "chat.steer": {
    promise: "What a person writes while their bot is working is in its very next request, and nothing the bot did is cut off or lost.",
    joined: true,
  },
  "chat.interrupt": {
    promise: "An interrupt ends the answer it was meant for at once, and the bot answers the new message instead. One that comes late stops nothing else.",
    joined: true,
  },
  "chat.queue": {
    promise: "Messages can wait until the bot is done. Every device shows them, each gets its own answer in order, and after a stop, a failure or a restart they go only when the person says so.",
    joined: true,
  },
  "chat.recover": {
    promise: "When an answer breaks off, what arrived stays, and the model is asked again only when the person says so. After a restart of Fenir the same answer goes on by itself from what is saved, no tool runs again, and a question to the person still waits for them. If Fenir keeps breaking down in it, it waits longer each time, says so, and the person can have it go on at once.",
    joined: true,
  },
  "chat.retry": {
    promise: "When a model can't be asked for a moment, the answer waits, says why and when it tries again, and goes on from what was done. The person can have it try at once. Nothing that was written or done is written or done again.",
    joined: true,
  },
  "chat.long-answer": {
    promise: "An answer can take as many steps as its work needs. When they fill what its model can read, the older ones are put in short and the same answer goes on, and the person can still write to it or stop it.",
    joined: true,
  },
  "chat.switch-model": {
    promise: "A person gives a chat another model at any time. It takes over at the next message, or once a chat that is too long for it is summarized, or Fenir says why it can't.",
    joined: true,
  },
  "chat.drawn": {
    promise: "An answer shows formulas, code, diagrams, charts, tables and changes to files drawn, nothing in them can run, and what can't be drawn stands there as it was written.",
    joined: true,
  },
  "chat.long": {
    promise: "A chat can go on for years. The person sees all of it, the model gets a summary of the older part, and nobody waits for that.",
    joined: true,
  },
  "web.search": {
    promise: "A bot can search the web, and the person sees what it searched for and which pages it read.",
    joined: true,
  },
  "web.read": {
    promise: "A bot reads any public page, also at an address that it works out, and never opens one inside the home. After it read what others wrote, an address that carries something from its memories or the person's files is opened only on a site that the person named.",
    joined: true,
  },
  "web.picture": {
    promise: "A bot can show pictures of a page that it read. Fenir gets them from the site and keeps them, so that no site hears from the person's own device.",
    joined: true,
  },
  "web.outside": {
    promise: "What a bot read on the web or in a file can't make it save or forget anything. What the person asked for themselves goes through without another question, also in the same answer, and allows nothing else that a page wants. That is refused without a question, and so is a line for About you or a bot's personality.",
    joined: true,
  },
  "settings.live": {
    promise: "A changed setting counts from then on, without a restart, and nobody's running answer is interrupted by it.",
    joined: true,
  },
  "chat.reconnect": {
    promise: "After a lost connection, an app catches up without missing or repeating anything.",
    real: ["Phone"],
  },
  "remind.on-time": {
    promise: "A reminder comes at its time, to every device that is told of things, with the words it was set with and without asking a model. If Fenir was off, it comes once or not at all, as it was set, and never for each time that was missed.",
    joined: true,
    real: ["Phone"],
    open: "No reminder has reached a locked phone yet.",
  },
  "remind.change": {
    promise: "Once a reminder is changed, paused or canceled, nothing comes of it as it was before, also not after a restart.",
    joined: true,
  },
  "remind.zone": {
    promise: "A person sees the day, the time and the time zone of each reminder. No reminder moves because a device is somewhere else, unless they say so.",
    joined: true,
  },
  "remind.consent": {
    promise: "A bot sets or changes a reminder by itself only if the person asked for it in their own words. Otherwise they are asked, and nothing counts before they agree.",
  },
  "schedule.run": {
    promise: "A scheduled task begins once each time it is due, one at a time and with the same places as other tasks. What came of it is in Inbox as a conversation to go on with, or in the chat that the person chose, once. One that failed or needs them is in Inbox in any case. It goes with the model that the person picked for it or named to the bot, or else for its bot's tasks, or else with the one that set it, also where that is a plan. One that fails again and again is paused, after as many failures as they want or never, and they can have one done at once.",
    joined: true,
  },
  "schedule.quiet": {
    promise: "A scheduled task that is to tell only what is new knows what it said last. When there is nothing to tell, the person doesn't hear of it, and one that is to tell once ends after it did.",
  },
  "schedule.check": {
    promise: "A check runs a command at set times without a model. When all is well nobody hears of it. What it found reaches the person once, until it is something else, and a bot looks into it only if they wanted that. It runs once for each time, also over a restart, and one that couldn't run says so. It takes as long as it needs, unless someone set a limit for it. While it runs the person sees for how long and can stop it, hears once if it takes much longer than usual, and times that come meanwhile are left out and shown.",
  },
  "schedule.act": {
    promise: "Nobody but the person decides that a bot acts on what came of a scheduled task. Without that no model is asked, and a bot that acts does it once and treats the result as information. For what was agreed it sets, changes and cancels further schedules without asking, never the same one twice, and looks that keep finding the same wait longer in between.",
  },
  "task.run": {
    promise: "A bot does long work in a task of its own, several of a person's at once, and the chat that it belongs to has one line for it, which opens it: done, partly done, or what it needs from them. Its report stays in the task.",
  },
  "task.steer": {
    promise: "A person looks at a task at any time, writes to it, which counts from its next step on, and stops it. One that has ended goes on when they write to it, and one that was stopped only when they write to it or ask for exactly that, never by itself or because of what a bot read.",
  },
  "task.find": {
    promise: "Beside each chat stand all tasks of its bot, those that need the person first, with what each wrote last. A finished one is found again by its name or by what was said in it, and goes on with the next message.",
  },
  "task.start": {
    promise: "A person can also start a task themselves. They say how many of all of theirs run at once and how many tokens they may use, or that there is no limit. The others wait for their turn, however many there are.",
  },
  "task.together": {
    promise: "When a bot starts tasks, it answers once when all of them have ended, and says what came of them and what is missing. One that needs the person keeps the others' answer waiting until they answer or go on without it.",
  },
  "task.order": {
    promise: "A task can wait for others and begins with what came of them. If one of them isn't done, it goes on with what there is, if that was said before. Otherwise it is blocked: it says by what, and whether it can begin by now, its bot hears once that it can, and it begins when the bot or the person wants that, with the newest of what it needed. Tasks never wait for each other in a circle.",
  },
  "task.tell": {
    promise: "Tasks for one thing tell each other what they find, and the bot hears of what was found about work that was finished by then. One that someone writes to hears first what the others have done, so nothing is done twice. That never counts as the person's words, a permission or an order.",
  },
  "task.ask": {
    promise: "A task can ask another one and waits for the answer. One whose own work doesn't go on, since it is finished or waits, answers without changing anything.",
  },
  "task.helpers": {
    promise: "A task can start helpers for parts of its work, and goes on with what came of them. They end when it does.",
  },
  "task.send-together": {
    promise: "A person can write the same to several tasks for one thing at once. Each has it word for word, or none has it.",
  },
  "task.wait": {
    promise: "A task that can't go on says why: it has used up its tokens, alone or with others for the same thing, its model is at its limit or can't be reached for now, or it needs an answer from the person. It goes on where it was.",
  },
  "task.long": {
    promise: "A task can go on for as long as its tokens last, and what the person wrote to it stays word for word.",
  },
  "event.wake": {
    promise: "A task or a bot can wait for something outside of Fenir, such as the checks of a pull request or a review. No model is asked anything until it has happened. Then it goes on once, however often and by however many ways that is told, and nothing that it doesn't wait for wakes it.",
  },
  "event.recover": {
    promise: "What is waited for outlasts a stop of the server. What happened meanwhile is found if Fenir can look it up, and what had arrived isn't lost or answered twice.",
  },
  "event.end": {
    promise: "No wait lasts for ever: when its time is over, the bot is told how things stand and goes on. The person can have it go on sooner, and a task that is stopped or deleted is never woken.",
  },
  "event.rights": {
    promise: "What comes from outside reaches only the person whose address it was sent to, has to be signed where that was agreed, and allows nothing. A bot wakes with what it may do now, not with what it might do when it began to wait.",
  },
  "event.look": {
    promise: "Where nothing from outside gets to Fenir, a bot can wait for GitHub all the same: if the person wants that, Fenir asks GitHub itself, without a model and only while something waits. It asks with the sign-in of Fenir's owner for the owner alone, and for everyone else only about what is public.",
  },
  "event.connect": {
    promise: "A person connects GitHub or another service in the settings. They are told what to enter there, see whether anything got here, what came and what is waited for, and can end each of these.",
  },
  "work.loops": {
    promise: "Work goes on for as many steps and rounds as it needs while they bring something new. A bot that only repeats itself is told, isn't let do it again, and then says what is in its way and what it needs from the person.",
  },
  "task.recover": {
    promise: "When the server stops, a task goes on by itself where it was. The request that was cut off is asked once more, and nothing that it did runs again. If Fenir keeps breaking down in the same step, it waits longer each time, says so, and the person can have it go on at once.",
  },
  "bot.conversations": {
    promise: "A bot's one Bot Chat and its sessions all answer as that bot, and each keeps to its own history.",
    joined: true,
  },
  "bot.hand-over": {
    promise: "A bot can hand work to another of the same person's bots, which may then do only what both may, unless the person allowed more. It gets what the first one named and nothing else of it.",
  },
  "bot.exceptions": {
    promise: "Everything that a person lets one of their bots do only in work from another one is in one place, where they add to it and take it back. Their other devices show a change at once.",
  },
  "bot.picture": {
    promise: "A person gives a bot a picture of their own: a photo, a GIF or a part of a video. It shows wherever the bot's face does, on all their devices, and never holds up a chat.",
    joined: true,
  },
  "bot.make": {
    promise: "A person makes, changes and deletes their own bots. A change counts from the next message, and everything of a deleted bot is gone.",
    joined: true,
  },
  "bot.order": {
    promise: "A person puts their bots in the order they want, by dragging, by touch or by keyboard, and all of their devices show them that way. A new one comes last, and nobody else's change.",
  },
  "bot.texts": {
    promise: "What a person writes for a bot or about themselves can be as long as they want, and nothing of it is cut off. The app says what it adds to every message, and warns when it leaves the model too little room.",
  },
  "bot.personality": {
    promise: "Each bot has its own personality, in all of its chats and however long they get, and only the person changes it.",
    joined: true,
  },
  "profile.everywhere": {
    promise: "All of a person's bots know their profile, and only the person changes it.",
    joined: true,
  },
  "chat.activity": {
    promise: "Every chat in a list shows whether Fenir is thinking or writing in it, and else how its last answer ended, on all of the person's devices.",
    joined: true,
  },
  "chat.steps": {
    promise: "A person can look at how an answer came about: what the bot said on the way, what it did and for how long, and what the model shows of its thinking. Nobody else sees it, no other model and no memory gets the thinking, and what they have forgotten is gone from it.",
    joined: true,
  },
  "chat.read": {
    promise: "A chat that was read on one device is read on all of the person's devices.",
    joined: true,
  },
  "notify.answer": {
    promise: "When an answer ends and isn't read, Fenir tells each device the person chose, as far as its delivery service gets it there, and a tap opens that chat.",
    real: ["Phone"],
    joined: true,
  },
  "notify.iphone": {
    promise: "An iPhone is told without anyone between it and the household's server being able to read it, a question comes with all that a yes would allow, and what was read or answered elsewhere is taken away again.",
    real: ["Phone"],
    joined: true,
    open: "The app can't sign in to a server yet, and the relay isn't online.",
  },
  "app.saved-copy": {
    promise: "Opening Fenir, a bot or a chat shows the saved copy at once, and what changed since follows.",
    real: ["Phone"],
    joined: true,
  },
  "app.slow-connection": {
    promise: "On a slow connection, what a person sends shows at once and is saved once, and what they are looking at loads before anything else.",
    real: ["Phone"],
    joined: true,
  },
  "tokens.every-request": {
    promise: "Every request to a model is counted: with the provider's own number, as an estimate, or as not known. The three are never added up, and none is ever shown as zero. They can be looked at back to the first one.",
    real: ["Server"],
    joined: true,
  },
  "tokens.where-they-went": {
    promise: "The page of tokens shows what the input was made of, such as tools, instructions, memory and the conversation, how much of it a provider reused, and what kind of work it was for. The split is marked as an estimate, and what isn't known is said to be so.",
    joined: true,
  },
  "tokens.reuse": {
    promise: "As a chat goes on, its provider finds what it has read of it before, and charges its lower price for that.",
    real: ["Server"],
    open: "The saved check hasn't run yet. A script like it ran on a ChatGPT plan, where 20,334 of 20,407 tokens were reused. `scripts/stage2/run-all.ts cache` tries each account.",
  },
  "app.tabs": {
    promise: "On a computer, several chats can be open in tabs and beside each other, each with its own message box. Loading the page again brings them back, and nobody who signs in after sees them.",
  },
  "app.back": {
    promise: "Back, by a mouse's button, a key or a phone's gesture, closes what was opened last, such as a picture, a menu, the search or a panel, and then leads to the page before. Forward leads there again, and what was being written in a message box or for a new task stays.",
  },
  "app.keys": {
    promise: "On a computer, keys search the chats, bots and pages by their names, start a new session, and open the next bot and the settings, and the settings list them all.",
  },
  "app.colors": {
    promise: "Each person picks the colors they see, and the words stay readable in all of them.",
  },
  "app.size": {
    promise: "Each person picks on each device how large everything is, how large the words are and how wide a chat gets, which by itself follows its window until lines would be hard to read. What doesn't fit in a window is only as large as it can be there.",
  },
  "app.language": {
    promise: "Fenir is in the language of the device or the one chosen there, with its plurals, dates and numbers, turned around where people read from the right, and a text that isn't translated is in English.",
  },
  "models.custom": {
    promise: "The owner can use models at an address of their own, in OpenAI's or Anthropic's format, and hears why when one doesn't answer.",
    real: ["Server"],
    joined: true,
  },
  "models.keys": {
    promise: "A person's own key at a provider is used only once it has worked, and the one before stays in use until then.",
    real: ["Server"],
    joined: true,
    open: "Not tried with a real key, because nobody here has one. `scripts/stage2/run-all.ts models` tries each that is added.",
  },
  "models.effort": {
    promise: "A person chooses how much a model thinks, and whether it answers faster for more, from what that model has, or from every level where nobody says which it has. Until they do, it does what it does by itself.",
    joined: true,
  },
  "models.pins": {
    promise: "A person pins models, and finds them first on all of their devices, each with the effort they last used with it.",
    joined: true,
  },
  "models.tasks": {
    promise: "A person chooses the model for a bot's tasks, apart from its chats. Until they do, or if that model is gone, a task uses the model of the chat it belongs to. A change counts from the next task.",
    joined: true,
  },
  "models.shared": {
    promise: "The owner can let others use a model, up to a limit if they set one, and sees how much each person used but nothing of what they said.",
    joined: true,
  },
  "chatgpt.sign-in": {
    promise: "A person signs in to their own ChatGPT plan from a computer or a phone, and it still answers hours later.",
    real: ["Server"],
  },
  "grok.sign-in": {
    promise: "A person signs in to their own Grok plan on xAI's page, from a computer or a phone, and only their own chats use it. The owner can turn that off for everyone else.",
    real: ["Server"],
    open: "xAI's real sign-in service gave a page and a code to sign in with. Nobody has signed in with a real plan yet (`scripts/stage2/run-all.ts grok` tries one), so which models it offers and what it says at its limit rest on xAI's documentation and the library.",
  },
  "claude.sign-in": {
    promise: "A person signs in to their own Claude plan in Claude Code on Fenir's computer, once the owner allows it, and only their own chats use it.",
    real: ["Server", "Mac"],
    open: "One person signed in to their real plan on a Linux server, from their own browser, and it answered (2026-12-30). A second person signed in to the same plan: both answered at once, and signing one out left the other signed in. Two different plans at once weren't tried, nor any on a Mac. That two people's sign-ins stay apart in a Mac's Keychain rests on Claude Code's documentation.",
  },
  "file.add": {
    promise: "A person can add a file to a message, and it arrives whole after a lost connection.",
    joined: true,
  },
  "file.any": {
    promise: "A person can send any kind of file. What Fenir can't read arrives all the same: its bot hears what it is and says that it can't read it.",
  },
  "file.archive": {
    promise: "A bot sees what is in a zip, .tar, .gz or .tar.gz, also in one inside another, and reads the files in it as it reads single ones. What isn't read by itself is in the list, and any file in it can be asked for.",
  },
  "file.take": {
    promise: "A bot that may run commands can have files that its person gave it put into the folder of its commands, exactly as they came.",
  },
  "file.read": {
    promise: "A bot can read a file it was given in all of that bot's chats. The person's other bots can't until the person gives it to them or names it to them, and nobody else's ever can.",
    joined: true,
  },
  "file.give": {
    promise: "A bot can give its person files that its commands made, only from that chat's own folder. Pictures show and sound and video play below its answer, and any other can be downloaded.",
    joined: true,
  },
  "file.make": {
    promise: "A bot can make a file that the person can open and download, and a change makes a new version.",
    joined: true,
  },
  "file.play": {
    promise: "A person can send sound and video, up to a size that the owner sets or takes away, and play them in the chat before all of it has loaded.",
    joined: true,
  },
  "file.heard": {
    promise: "What is said in a recording is written out on Fenir's own computer, and its bot gets it as text with times. The message shows how far that is, and nothing else waits for it. A wrong language can be corrected, and one can go on without.",
  },
  "file.seen": {
    promise: "A bot whose model can see gets pictures out of a video with their moments, one a second or spread over a longer one, beside what is said in it. It can look at more of it from any moment.",
  },
  "file.listened": {
    promise: "A bot whose model can hear gets the sound of a recording beside its words, and can listen to any part of a longer one. If the provider refuses sound, the answer comes from the words alone. The owner can keep recordings from going to models.",
  },
  "chat.voice": {
    promise: "What a person speaks into Fenir is in the chat at once, and its words appear with it. They count as the person's own, like typed ones.",
  },
  "memory.remember": {
    promise: "What a person asks a bot to remember is saved at once, shown, and used in all of that bot's chats.",
    joined: true,
  },
  "memory.notice": {
    promise: "What a person says in passing is remembered without asking, whatever it is about, minutes later and beside their chats, once and in their own words. If they turned that off for the bot, it saves only what they ask it to.",
    joined: true,
  },
  "memory.limits": {
    promise: "What limits an answer, such as an allergy, goes along with the messages it matters for, though they don't mention it. If what could do harm doesn't all fit, the person sees that at the answer.",
  },
  "memory.source": {
    promise: "What a bot remembers from a page or a file, since the person asked for that, says where it's from, at the answer and among its memories, and can be put right in both places.",
  },
  "memory.correct": {
    promise: "When something changes, the bot uses the new fact, and only the fact that was corrected gives way.",
    joined: true,
  },
  "memory.forget": {
    promise: "What a person forgets doesn't come back: not from the old message, not from an answer that used it, not from a summary and not after a restart. The person still sees the message in its chat.",
    joined: true,
  },
  "memory.own-bot": {
    promise: "What one bot remembers never reaches another.",
    joined: true,
  },
  "memory.meaning": {
    promise: "Bots also find memories that say something in other words, unless the owner turns that off. Without it, or while it is downloading or fails, they find them by their words.",
  },
  "commands.run": {
    promise: "A bot runs commands on Fenir's own computer, in a folder of its chat, and the person sees exactly what ran, how it ended and what it printed. A long output reaches the bot shortened, and says so.",
  },
  "commands.long": {
    promise: "A command runs until it ends, unless someone said for how long, and holds up nobody: the bot hears that it still runs, can do something else, and comes back to it. After an hour its person is told once, and it goes on. Whoever stops the answer or the task stops it too, and a task isn't done while one runs.",
  },
  "commands.look": {
    promise: "While a command runs, its bot sees within seconds what it has printed, such as a link and a code that the person needs, and later only what is new. Looking neither ends it nor changes how long it may run.",
  },
  "commands.restart": {
    promise: "When the server stops, a bot's commands go on and it can find each of them again. Where that ended its wait, it and the person are told so, and never that the command failed. A question about one still waits, and a yes runs it once.",
    joined: true,
  },
  "commands.see": {
    promise: "Under an answer, a person sees its commands, opens each for all of it, and stops one that runs.",
    joined: true,
  },
  "commands.choose": {
    promise: "A person chooses for each bot whether its commands are off, in a box, each asked about first, or, for the owner's, never asked about. That counts from its next command on.",
    joined: true,
  },
  "commands.ask": {
    promise: "A bot that has to ask shows the exact command and runs it only after a press on yes: once, for this chat or always. Nothing written, by the person or on a page, is a yes, and a changed command is asked about again.",
    joined: true,
  },
  "commands.box": {
    promise: "In its box a bot's command changes only the folder of its chat and reaches public sites only while the person lets the bot use the web, and any other only once they allowed it. The bots of everyone but the owner have no other way.",
  },
  "commands.doubt": {
    promise: "When nobody knows how a bot's command ended and it could have done anything, the person says whether it happened, and it runs again only if they want that.",
  },
  "admin.allow": {
    promise: "Only Fenir's owner lets a bot administer Fenir, for each bot by itself, and it counts from its next step on, both ways. Nothing a bot does or reads turns that on, and it never asks for a yes each time.",
  },
  "admin.do": {
    promise: "A bot that may administer Fenir sees how it is, what went wrong and its log, and changes its settings, in a chat or with a documented command. The person sees each change. What bots may do, home networks, people, sign-ins and keys stay the person's.",
  },
  "code.repository": {
    promise: "A person adds a repository once, by its folder on Fenir's computer or by its address, and says how a fresh copy is made ready. From then on they and their bots can start tasks in it.",
    joined: true,
  },
  "code.add": {
    promise: "A bot that is to work in a repository which isn't there yet adds it itself if the person wrote its folder or address in the chat. Any other needs their yes first, unless they let the bot do everything without asking.",
  },
  "code.copy": {
    promise: "Each task works in a full copy on a branch of its own, several at once. The repository's own folder isn't touched meanwhile, and only bots in such a task have the tools for it.",
    joined: true,
  },
  "code.after": {
    promise: "A task that waits for others in its repository begins with what they changed, and a helper with what its task has by then. What doesn't go together is left out, and the task hears whose changes those are and in which files before it does anything else.",
  },
  "code.given": {
    promise: "A bot can give a new task the changes of earlier ones of its own in the same repository, also if nobody planned that. It gets what they had at that moment, without a push, and hears of each one that isn't in its copy. No other task gets them.",
  },
  "code.beside": {
    promise: "Tasks in one repository hear once when they work on the same file, and when one ends, whether its changes still go together with the others'. Once a later task has all of both, their bot hears that instead, and whether it is in the repository's branch. Changes come into a repository one after the other, each looked at again on top of the one before.",
  },
  "code.newest": {
    promise: "A task begins from the newest code there is, in the repository's folder and where that is from. If the newest can't be had, it is tried again, and then the task waits and its person hears why. It begins from an older state only if they say so.",
  },
  "code.files": {
    promise: "In its copy a bot reads, searches and changes files without a question, and never one outside it, also not through a link that leads there.",
  },
  "code.rebuilt": {
    promise: "A copy that nobody used for two weeks, or as long as its person chose, is cleared after all changes to the code were saved, and the next message brings all of them back. What was brought in meanwhile is there too.",
  },
  "code.planted": {
    promise: "Something planted in a copy, such as a hook, a setting or a program, never runs outside the box.",
  },
  "code.good": {
    promise: "A person sees what a task changed file by file, and \"Looks good\" brings exactly that into their repository, once, without losing what they had there. It names other tasks whose changes come along. Whoever may not do that can download it.",
    joined: true,
  },
  "code.push": {
    promise: "A branch is pushed and a pull request opened and merged with the owner's own sign-in, only as it was looked at, and never twice.",
    open: "Tested with a stand-in for GitHub. It hasn't been tried with the real one yet.",
    real: ["Server"],
  },
  "code.ask": {
    promise: "A bot asks before its first push to a repository, and each time before it brings changes in, unless the person lets it do everything without asking. Nothing written is a yes.",
  },
  "skill.library": {
    promise: "A person writes, imports, changes, turns off, exports and deletes skills on one page, sees what an import holds and what in it won't work before it is saved, and can go back to an older version.",
  },
  "skill.use": {
    promise: "A bot follows a skill that fits, or the one the person picked, and the person sees which.",
    joined: true,
  },
  "skill.save": {
    promise: "After /learn a bot looks back at the chat and suggests a skill, or a change to one, only if a procedure that worked there is worth it. It also suggests one when the person asks for that in their own words. Nothing is saved until the person agrees, and they can take it back.",
    joined: true,
  },
  "skill.change": {
    promise: "Once a skill is changed, turned off or deleted, no request holds the old text any more, and the chat still shows what was said.",
    joined: true,
  },
  "machine.add": {
    promise: "The owner adds another machine by its address. They see who answers there, and get a line that lets Fenir in if none of their own keys does. No key ever leaves Fenir's computer.",
    open: "Tested on Linux and Mac only. GitHub's Windows computers have no SSH server to try it with.",
    joined: true,
  },
  "machine.owner": {
    promise: "Only the owner's bots can use other machines. A member or guest hears of none, and nothing that they or their bots send reaches one.",
    open: "Tested on Linux and Mac only. GitHub's Windows computers have no SSH server to try it with.",
  },
  "machine.ask": {
    promise: "A bot asks before each command on another machine until the person answers \"always on this machine\", unless it may do everything without asking. That ends when the machine is removed.",
    open: "Tested on Linux and Mac only. GitHub's Windows computers have no SSH server to try it with.",
    joined: true,
  },
  "machine.here": {
    promise: "Fenir's own computer can be one of the owner's machines, with any account that lets Fenir in. Only bots that may run commands outside the box there can use it, and one that is put back in the box loses it at once.",
    open: "Tested on Linux and Mac only. GitHub's Windows computers have no SSH server to try it with.",
  },
  "machine.lost": {
    promise: "A command on another machine goes on when the connection is lost or Fenir starts anew. It runs once, and its result is picked up. One for a machine that is away begins once it is back, and a stop goes there then too. When that can't be known, nobody runs it again without the person.",
    open: "Tested with an SSH server on the same computer. It hasn't been tried with another machine yet.",
    real: ["Server"],
    joined: true,
  },
  "machine.identity": {
    promise: "A machine that shows another identity than when it was added gets no command until the person confirms the new one.",
    open: "Tested on Linux and Mac only. GitHub's Windows computers have no SSH server to try it with.",
  },
  "computers.pair": {
    promise: "Anyone in the household can add another computer of their own with a name and a code, and remove it again. Only their own bots can use it, and nobody else hears of it.",
  },
  "computers.run": {
    promise: "A bot runs a command on such a computer when the person or the work asks for it, as its settings allow, and the answer says where it ran.",
    open: "Tested with a second Fenir on the same computer. A real Mac and a real PC were tried by hand on an earlier state, and aren't among the checks yet.",
    real: ["Mac", "Windows"],
  },
  "computers.near": {
    promise: "From a computer of their own, a member's or guest's bot can reach a device in that computer's network that its person allowed, by name and from that computer alone. Fenir's own computer stays closed.",
    open: "Not seen on a real home network yet.",
    real: ["Linux", "Mac", "Windows"],
  },
  "computers.files": {
    promise: "What a task works on goes along to such a computer, and what the command changed there comes back. Nothing that changed here meanwhile is overwritten. Files that the person listed for the repository, such as .env, go there too.",
  },
  "computers.away": {
    promise: "A command for a computer that is asleep or away waits, says so, and starts once when it is back.",
    open: "Tested on Linux and Mac only, because the commands of its tests are for a Unix shell.",
  },
  "browser.box": {
    promise: "A bot's browser reaches the web only through Fenir's filter, never the home, another person's or bot's profile, or the computer's files. Where that can't be kept, there is no browser.",
    real: ["Linux", "Mac", "Windows"],
    joined: true,
    open: "Tested on Linux. It hasn't been tried on a real computer with the household's own filter yet, and Mac and Windows have no browser for bots.",
  },
  "browser.use": {
    promise: "A bot reads a page as text and acts on what it read. If the page has become another one since, nothing happens and it reads again. Its sign-ins and open pages are there again after a stop.",
    joined: true,
  },
  "browser.look": {
    promise: "A bot whose model can see looks at a page where its text isn't enough, such as a map. What it must not read is painted over, and the picture is gone after the answer.",
    joined: true,
  },
  "browser.files": {
    promise: "What a page offers a bot for download is a file below its answer, which its person opens or saves.",
    joined: true,
  },
  "browser.attach": {
    promise: "A bot gives a page a file that its person sent or named in the chat, and asks them before it gives a page any other.",
    joined: true,
  },
  "browser.turns": {
    promise: "As many of the bots' browsers run at once on Fenir's computer as fit into its memory, or as the owner says. The next one gets its turn once one has rested for a minute, and whoever waits sees why.",
  },
  "browser.takeover": {
    promise: "A person watches a bot's browser and takes it over at once. Nothing the bot had planned happens afterwards: it sees the page as it is then, and decides anew.",
    real: ["Phone"],
    joined: true,
    open: "Tested in a phone's size. It hasn't been tried on a real phone yet.",
  },
  "browser.sharp": {
    promise: "A bot's browser is as large as its place beside the chat and as sharp as the screen, and follows when that changes. On a slow connection it is rougher while the page moves, and sharp again once it rests.",
    joined: true,
    open: "Tested on Linux, the only system where Fenir's own computer has a browser for bots. In the app a page is a real one, which has its size and sharpness by itself.",
  },
  "browser.waits": {
    promise: "A bot that needs its person in the browser, or whose browser they have, waits for as long as it takes and holds up no other task. It goes on when they are done, or without it when they say so, and never by itself while they sign in.",
  },
  "browser.app": {
    promise: "In Fenir's app a bot's browser is made of real pages beside the chat, which both use, also with the window closed. Each bot's is in one place at a time, and never moves while the bot is in the middle of something.",
  },
  "browser.shared": {
    promise: "In Fenir's app a person who clicks or types in a bot's page has it at once. They see when the bot is about to go on, and Pause keeps it waiting until they say so. It always goes on from a new look at the page.",
  },
  "browser.secrets": {
    promise: "A bot never reads what is in a field for a password, a code or a card, or what a person typed while they had the browser.",
    joined: true,
  },
  "update.choose": {
    promise: "Fenir never updates itself unless its owner presses Update or turned that on, and then only within hours they chose and while nothing of anyone's is at work. Interrupting what runs is always the owner's own choice.",
  },
  "update.back": {
    promise: "If a new version doesn't start, the one before comes back with everyone's chats and files as they were, and it isn't tried again until the owner says so.",
  },
  "update.signed": {
    promise: "Only a newer version that Fenir signed is ever installed by an update.",
  },
  "computer.awake": {
    promise: "On a Mac or Windows computer that is plugged in, a Fenir that was installed from a release keeps it from going to sleep by itself while it runs, and its owner can turn that off.",
    real: ["Mac", "Windows"],
    open: "Not seen on a real computer yet.",
  },
  "desktop.open": {
    promise: "Fenir's app for computers finds the person's Fenir by its address and shows the same as the web app. It goes on when its window is closed, and comes back by itself when Fenir didn't answer.",
  },
  "desktop.own": {
    promise: "The app shows only the person's own Fenir. Every other link opens in the computer's browser, and no page gets at the computer.",
  },
}
