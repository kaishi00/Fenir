// What an app and the server say to each other about chats, and how every app
// keeps up. Times are milliseconds since 1970.
import { isId, bad, id, integer, list, object, oneOf, text } from "./parse.ts"
import { parseSchedule, type Schedule } from "./schedules.ts"

export type ModelRef = { account: string; model: string }
/** How much a model thinks before it answers, from nothing to all it can. */
export const efforts = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const
export type Effort = (typeof efforts)[number]
/** A model and how it is to answer. `effort`: left out, it does what it does by itself. `fast`: faster, for more. */
export type Choice = ModelRef & { effort?: Effort; fast?: true }
/** What a faster answer costs. "plan": the plan runs out sooner. "credits": it is paid for on top of the plan. "price": `times` the normal price. */
export type Fast = { costs: "plan" | "credits" } | { costs: "price"; times: number }
/**
 * A model that a person can choose. `context`: how many tokens fit into a request and its answer. Null if nobody said. `from`: who shares it with them. Null if it is their own.
 * `efforts`: what can be chosen for it, the least first. None if there is nothing to choose. `guessed`: nobody says which it has, so these are all there are. `effort`: what it does by itself. Null if nobody said. `fast`: null if it can't, or its owner doesn't let them. `tools`: whether it can use Fenir's tools. `sees`: whether it takes pictures. Null if nobody said.
 */
export type Offered = { ref: ModelRef; name: string; accountName: string; from: string | null; context: number | null; efforts: Effort[]; guessed: boolean; effort: Effort | null; fast: Fast | null; tools: boolean; sees: boolean | null }
/**
 * What `GET /v1/models` answers with, at once, from the lists saved last. `problems`: accounts whose list couldn't
 * be brought up to date, and why. Of a shared one it never says why. `loading`: those that have none yet. An update says when there is something new.
 * `pins`: those the person keeps at hand, the newest last, each with the way they last had it answer. One that isn't in `models` can't be used now.
 */
export type Models = { models: Offered[]; problems: { account: string; why: string }[]; loading: string[]; pins: Choice[] }
const providers = ["openai", "anthropic", "google", "openrouter"] as const
/**
 * Where models come from: a key at a provider, or an address of one's own, which speaks the format of `provider`.
 * `key`: the last characters of the one in use, "" if it is too short to show any, null if there is none.
 * `models`: the names that were typed in, null if it says itself which it has. `address` is null for a key.
 */
/** What the chats and bots of someone save for the models of their own plans. Accounts could be given any ID before there were Grok plans, so that one has an ID nobody had. */
export const planAccounts = { chatgpt: "chatgpt", grok: "plan-grok-6f1d2b8e4a90", claude: "claude" } as const
export type Account = { id: string; kind: "key" | "address"; provider: (typeof providers)[number]; name: string; address: string | null; key: string | null; models: string[] | null; pending: PendingKey | null; share: Share | null }
/**
 * A new key that couldn't be tried, because the provider didn't answer. `key` in the account stays in use meanwhile.
 * `again`: when Fenir tries it next. Null: the provider answered and refused it, so it is forgotten, and this only says so.
 */
export type PendingKey = { key: string; why: string; again: number | null }

/** How others may use an account. Whoever has no limit has none. `fast`: whether they may choose faster answers, which cost its owner more. */
export type Share = { limits: Limit[]; fast: boolean }
/** At most so many tokens in the last so many days. */
export type Limit = { person: string; tokens: number; days: number }
/** What a person used of a shared account on a day, such as 2026-01-05. */
export type Use = { person: string; name: string; day: string; totals: Totals }

/** `cached`: how much of the input the provider had seen before. Null if nobody said. */
export type Tokens = { input: number; output: number; cached: number | null }
export type Count =
  /** The provider's own, at the end of the answer. */
  | { kind: "final"; tokens: Tokens }
  /** The answer broke off, or the provider sends no counts. */
  | { kind: "estimated"; tokens: Tokens }
  /** It isn't known whether the provider got the request. Our estimate of what was sent. */
  | { kind: "unknown"; input: number }
/** One request to a model. An answer that used tools took several. `message`: null for work that belongs to no message. `count`: null if the provider refused it or never got one. `ended`: null while it is running. */
export type Asked = { id: string; message: string | null; model: ModelRef; purpose: string; count: Count | null; started: number; ended: number | null }
/** Three kinds of amounts, which are never added up into one. `cached`: null if nobody ever said. `unknown.input`: our estimate of what was sent. */
export type Totals = { final: Tokens; estimated: Tokens; unknown: { requests: number; input: number } }
/**
 * What the input of requests is made of. `rules`: Fenir's own instructions, and what it adds, such as the date. `bot`: who a bot is and what it is for.
 * `about`: what the person wrote about themselves. `summary`: the older part of a chat in short. `tools`: what each tool is. `results`: what was asked of them and what they gave.
 * `memory`: memories and passages from other chats. `skills`: their list, and those that a bot opened or the person picked. `follows`: what a bot means to come back to. `files`: pictures too. `times`: when messages were sent and answered. `chat`: what the person and the model said.
 */
export const inputParts = ["rules", "bot", "about", "summary", "tools", "results", "memory", "skills", "follows", "files", "times", "chat"] as const
export type Part = (typeof inputParts)[number]
/**
 * More about what the providers counted. `parts`: how the input splits up by our estimate, scaled to the provider's count, and `split`: the input that this is known for.
 * `told`: the input of the requests whose provider said how much was cached. `thought`: at least this much of the output was thinking.
 */
export type Makeup = { parts: Partial<Record<Part, number>>; split: number; told: number; thought: number }
/** `day`: as 2026-12-29, where the person is. `purpose`: "chat" for answers, "task" for those of tasks, "summary", "notice", "scope", or one that an app doesn't know yet. */
export type Spent = { day: string; account: string; purpose: string; totals: Totals; made: Makeup }
/**
 * A profile that a person talks to. `model` is what its conversations use, unless one has a model of its own.
 * `chat` is its Bot Chat, the one that keeps going. `n` rises with every change in the person's account, so
 * of two copies the one with the higher `n` is newer.
 */
export type Bot = {
  id: string; n: number; name: string; model: Choice | null; chat: string; created: number
  /** Who it is: how it talks and what it cares about. And what it is for. Both go with each of its requests, and may be empty. */
  personality: string; instructions: string
  /** Null: the first letter of its name. */
  face: Look | null
  /** Shown in place of its face, if the person gave it one. */
  picture?: Picture
  /** Whether it may notice by itself what is worth remembering. */
  notices: boolean
  /** Whether it may search the web and open addresses. */
  web: boolean
  /** Whether it may use a browser of its own. */
  browser: boolean
  /** What it may do with commands. "contained": in a box of its own. "ask": with all that Fenir's owner can, each after a yes. "trusted": the same, without asking. Only the owner's bots can have the last two. */
  commands: (typeof commandLevels)[number]
  /** Whether it may administer Fenir itself: see how it is, read its log and change its settings. Only the owner's bots can. */
  administers: boolean
  /** What its tasks use. Left out: the model of the chat that each belongs to. */
  taskModel?: Choice
  /** Where it stands among the person's own, if they ever moved one. Those without come after, the oldest first. */
  place?: number
}
export const commandLevels = ["off", "contained", "ask", "trusted"] as const
/** `color`: the one a person picked. Null: what its picture, its drawing or its letter brings. */
export type Look = { shape: (typeof shapes)[number]; color: (typeof faceColors)[number] | null }
export const shapes = ["letter", "wolf", "cat", "octopus", "astronaut", "diver", "robot", "frog", "ghost", "cabin", "lighthouse", "balloon", "cactus", "moon", "volcano", "teapot", "radio"] as const
/** A picture of the person's own for a bot. `id`: another one for each picture, so what is kept under it stays right. `moves`: there is also a moving one. */
/** `color`: its strongest one, "#rrggbb", which is there before the picture is. */
export type Picture = { id: string; moves: boolean; color?: string }
export const isColor = (x: unknown): x is string => typeof x === "string" && /^#[0-9a-f]{6}$/.test(x)
/** The largest that the still and the moving picture of a bot can be, in bytes. Each device fetches and keeps them for every bot, also over a slow
 *  connection. The app makes whatever a person picks fit into this, so nobody is refused for it. */
export const largestStill = 2 ** 19, largestMoving = 2 ** 21
export const faceColors = ["iris", "ice", "blue", "mint", "lime", "amber", "rose", "orchid"] as const
/** How many characters fit into what is one line. Who a bot is, what it is for and what a person wrote about themselves can be as long as they need to be: see `Carried`. */
export const most = { name: 40, line: 300, memory: 300 } as const
/**
 * What goes with each message to a bot beside what its person wrote for it. `bot`: null for one that isn't made yet.
 * `rest`: Fenir's estimate of its own instructions, the descriptions of tools and the list of skills, in tokens. `rate`: what the provider counted for each token that Fenir estimates,
 * null before it counted any. `judged`: what Fenir takes for each of them when it decides whether a message fits. `room`: how many tokens the model can read, null if nobody said.
 */
export type Carried = { bot: string | null; model: ModelRef; name: string; rest: number; rate: number | null; judged: number; room: number | null }
/** A text that was there before, and until when. */
export type Version = { text: string; until: number }
const senders = ["person", "model", "fenir"] as const
const kinds = ["bot-chat", "session", "task"] as const
/** What Fenir does in a chat now. "thinking": the model was asked, and nothing has come yet. "asks": its bot waits for the person's yes. */
const doings = ["nothing", "thinking", "writing", "asks"] as const
/**
 * One conversation with a bot. A Bot Chat has no title: it goes by its bot's name. `model`: null for the bot's.
 * `ended`: how its last answer ended. Null before the first one, and while Fenir does something in it.
 * `answered`: the `created` of the last answer that ended, null before the first one. `read`: up to which the person has
 * read, on any of their devices. An answer after that is unread.
 * `summary`: up to the `created` of `upto`, the model gets this chat in short.
 * `next`: the model it gets once a summary makes it fit. Until then it goes on with the one it has. In there, null is its bot's.
 * `waiting`: what the person wrote to go in once the bot is done, in that order. None if there is nothing.
 * `task`: only for a task. The list of sessions has those that are open beside it.
 */
export type Chat = { id: string; bot: string; kind: (typeof kinds)[number]; n: number; title: string; model: Choice | null; created: number; active: number; doing: (typeof doings)[number]; ended: Exclude<State, "writing"> | null; read: number; answered: number | null; summary?: { upto: number }; next?: { model: Choice | null }; waiting?: Waiting[]; task?: Task }
/** One that the person picked for a message. Nothing of it is left once it isn't available any more. */
export type PickedSkill = { id: string | null; name: string | null }
/** A message that isn't in its chat yet. `how`: it waits until the bot is done, or with "steer" only until its files are there. `held`: the answer before it was stopped or failed, the server started anew, or a file of it won't come. So it goes only when the person says so, and without such a file. */
export type Waiting = { id: string; text: string; how: "steer" | "queue"; held: boolean; created: number; files?: AddedFile[]; skills?: PickedSkill[] }
/**
 * What a message does while the bot is working. "steer": the bot reads it at its next step, and nothing is cut off. "interrupt": the
 * answer that it names ends where it is, and this is answered. "queue": it waits until the bot is done. Without work under way all three are the same.
 */
export const hows = ["steer", "interrupt", "queue"] as const
export type How = (typeof hows)[number]
const taskStates = ["queued", "running", "waiting", "done", "partly", "failed", "stopped"] as const, reasons = ["limit", "model", "person", "approval", "browser", "stopped-twice", "others", "unsaid", "before", "nothing", "event"] as const
/**
 * Work that a bot does by itself, in a conversation of its own. `from`: the chat it belongs to. `goal`: what it is to do, as it was when it began.
 * `state`: a task says itself how it came out, since an answer that ended doesn't mean that the work is done. "partly": what it reported says what is missing.
 * `why`: what it waits for: more tokens, a model that is at its limit, an answer from the person, their yes to something that it asked first, its browser, which they have, their word after the server stopped twice in the same step, or other tasks that it begins after. "unsaid", with "partly": it ended without saying how it came out. "before", with "failed": it is blocked. It never began, since one of those wasn't done. `needs`: which of them still aren't, and `can`: all of them are by now, so it can begin once somebody wants that. "nothing", with "done": a run of a scheduled task that had nothing to tell. "event": something that happens outside of Fenir, as `expects` says.
 * `until`: when it goes on by itself, if it does. `used` of at most `most` tokens, as far as anybody knows. `most`: null for as many as it needs, or for what its group may use. `ended`: null while it isn't.
 * `schedule`: only for a run of a scheduled task, which one it is.
 * `last`: how the last thing that it wrote begins, for a list. `group`: what its bot started for one thing, if it is one of several. `topic`: how what the person wrote begins that led to that, if they wrote something. `waits`: the tasks that it waits for now. `begun`: it waits for them in the middle of its work, for an answer or for what its helpers do. `used` is with its helpers. `giver`: the bot that handed it over, if that isn't the one that does it. `allowed`: what it used that only the person's exception let it use.
 */
export type Task = { from: string; goal: string; state: (typeof taskStates)[number]; why: (typeof reasons)[number] | null; until: number | null; most: number | null; used: number; ended: number | null; last: string; group: string | null; topic?: string; waits: string[]; needs?: string[]; can?: true; begun?: true; schedule?: string; code?: { repository: string | null; name: string; branch: string }; giver?: string; allowed?: Exception["of"][]; expects?: string[] }
export const handedRights = ["web", "browser", "commands"] as const
/** The person's word that `doer` may use this for `giver`, although `giver` may not. It never lets it do more than it may do itself. */
export type Exception = { id: string; giver: string; doer: string; of: (typeof handedRights)[number]; at: number }
/** Tasks that a bot started for one thing. Together they may use `most` tokens, or as many as they need if that is null. `from`: the chat they belong to. */
export type Group = { id: string; from: string; tasks: string[]; most: number | null; used: number }
const between = ["finding", "question", "answer"] as const
/** What one of them told or asked another. `from`: null once that is deleted. */
export type Between = { id: string; kind: (typeof between)[number]; from: string | null; to: string; text: string; created: number }
/** What a task was from `at` on, and whose doing that was. */
const eventHows = ["came", "late", "without", "gone"] as const
/** Where events come from that a person's bots can wait for. `kind`: "other" for anything that can send a web request. `address`: the end of the web address for it, which only who sends there should know. `signed`: only what is signed with `secret` counts. GitHub's always has to be. */
export type EventSource = { id: string; name: string; kind: "github" | "other"; address: string; secret: string; signed: boolean; created: number }

export type Step = { at: number; state: Task["state"]; why: Task["why"]; by: "person" | "bot" | "fenir" }
/**
 * What Fenir itself says in a chat. "goal": a task began. `with`: the tasks that belonged together with it then. "part": it goes on, in a new answer so that none gets too long. "check": before it ends, it goes
 * through what the person wrote meanwhile. "how": it ended without saying how it came out, and is asked. "back": the person gave its bot the browser back, which had stopped for that. "told": its bot passed something on to it, `from` a chat. `asked`: what the person had written there, which led to it, if nothing that the bot had before it came from outside. The task has those messages word for word. `words`: its text is itself what the person wrote there, word for word. "then": all that a bot started together have ended, as `tasks` says, and it goes on. `early`: not all of them, but something failed that it wanted to know at once. `idle`: so many rounds of tasks in a row brought nothing new, if any did. "limit": a group has used all that it may use together, which is `most` for as long as its tasks wait for that, or what they used if that is more. `now`: what it may use, null for as much as it needs, for as long as any of them is open. "task": what came of one, in the chat it belongs to, and in a task that began after it. `helper`: that chat is a task too, which it helped.
 * What tasks that belong together say to each other, each in the chat of the one that hears it, with `task` as the one that says it: "finding": what it found.
 * One in the chat of the task that said it says that its own finished work is wrong. "question": what it asks. `reads`: the other wasn't at work then, so it could only read. "answer": to what this one had asked. `wrong`: what was finished is wrong.
 * `said`, in "then": the findings about work that was finished by then. "event": what a chat waited for outside of Fenir is over, and `what` is how its bot named that. "came": it happened, and the text, which others can have written, says more. "late": it didn't in time. "without": the person didn't want it to wait any more. "gone": they took away where it was to come from. `whole`: the text was too long for one message, and all of it is saved under that ID. `size`: its letters.
 */
export type Card = { kind: "goal"; with?: string[] } | { kind: "part" | "check" | "how" | "back" | "meanwhile" } | Followed | { kind: "told"; from: string; asked?: string[]; words?: true } | { kind: "then"; tasks: Came[]; group?: string; early?: true; idle?: number; said?: string[]; /** Those whose changes to code don't go together, and in which files. */ apart?: Apart[] } | { kind: "limit"; group: string; most?: number; now?: number | null } | ({ kind: "task"; helper?: true; /** Its bot goes on once all of them have ended, and says what came of them. */ then?: true; /** A scheduled task tells this here, so the person reads all of it in the chat. */ result?: true } & Came)
  | { kind: "finding"; task: string; title: string } | { kind: "question"; task: string; title: string; reads?: true } | { kind: "answer"; task: string | null; title: string; wrong?: true } | { kind: "event"; what: string; how: (typeof eventHows)[number]; whole?: { id: string; size: number } } | Reminded | Resulted | Found | Long | Going
/** What a bot found when it came back to something by itself. `wake`: the conversation of its own in which it looked. */
export type Followed = { kind: "followed"; wake: string }
/** A check takes much longer than it used to, or can't start. Its text says so, and it goes on. */
export type Long = { kind: "long"; schedule: string }
/** A `command` of this chat takes long. Its text says so, and it goes on. */
export type Going = { kind: "going"; command: string }
/** What the command of a scheduled task found, before a bot was asked. `code`: what it ended with, null if it didn't end by itself. The words are from outside, whoever wrote the command. */
export type Found = { kind: "found"; command: string; code: number | null }
/** A scheduled task has ended, and its bot acts on what came of it, as `act` says. `schedule`: null once that is gone. `for`: the bot that did the run, by which the answer's rights go. The server says so, never the report. */
export type Resulted = { kind: "result"; schedule: string | null; for: string; act: string } & Came
/** A reminder came. `schedule`: null once that is gone. `due`: when it was meant for, on a clock in `zone`. `more` and `done`: see Coming. `again`: it had been put off. */
export type Reminded = { kind: "reminder"; schedule: string | null; due: number; zone: string; more: number; done: number | null; again: boolean }
/** Two tasks whose changes don't go together. `by`: the one that has all of both since, as of its commit `at`, and whether that `came` to where it belongs. */
export type Apart = { tasks: [string, string]; files: string[]; by?: { task: string; at: string; came: boolean } }
/** How a task came out, or what it waits for, when that was said. `task`: null once it is deleted. `files`: what it made, only in the chat that it belongs to. */
export type Came = { task: string | null; title: string; state: Task["state"]; why: Task["why"]; /** See Task. Only for a bot that goes on. */ can?: true; /** In "then": the bot was told of it before, and since then it is the "same", or it went on "again". */ known?: "same" | "again"; files?: Extract<Did, { kind: "made" }>[] }
/** No two in a chat have the same `created`, so it orders them. */
export type Message = { id: string; chat: string; n: number; created: number; text: string } & (
  /** `files`: what they added to it. `skills`: those that the person picked for it. `name`: null once one isn't available any more. */
  | { from: "person"; files?: AddedFile[]; skills?: PickedSkill[] }
  /** `card`: null for one that only a newer server knows. `during`: the answer that was still written when it came. That one goes on after it, although it began before. */
  | { from: "fenir"; card: Card | null; during?: string; /** What a bot did in a look of its own that this tells of. */ did?: Did[] }
  /** `count`: of all its requests together, as sure as the least sure of them. None: the provider refused the request, or never got one. `until`: when it can work again, if the provider said so. `since`: the first message the model was given, if the chat was too long for it to get them all. `said`: if it used tools, where in `text` each thing it said begins. The last one that is there is the answer, or the newest that it said while it is still at work. One beyond the text is still to come. */
  | { from: "model"; model: ModelRef; state: State; problem?: string; until?: number; since?: string; count?: Count; did?: Did[]; work?: Work; said?: number[] }
)
/**
 * What went into an answer beside its words. `tools`: how often it used each, the first one first. `thought`: for how long, in milliseconds, what
 * the model showed of its thinking took. `ms`: from the beginning to the end of the last step. `now`: the step that is under way. All steps one by one: "/steps".
 */
export type Work = { tools: { tool: string; times: number }[]; thought?: number; ms: number; now?: { tool: string | null; of: string | null; started: number } }
/** What is known of a command whose wait a restart of Fenir ended. */
const cuts = ["goes-on", "begins", "stopping", "over", "refused", "unknown"] as const
export type Cut = (typeof cuts)[number]
/**
 * One step of an answer. `started` and `ms` are left out for one from before they were kept, and `ms` for one that hasn't ended.
 * "thought": what the model showed of its thinking. "said": what it told the person before it went on, as a part of the message's text.
 * "tool": `of`: what exactly it was for, such as the command, the address or the words of a search, null if there is nothing to show. `command`: the one that this ran, by its ID in `did`.
 * `cut`: it waited for `command`, which can be of an earlier answer, and a restart of Fenir ended only that wait. It says what was known of the command when the steps were asked for.
 */
export type AnswerStep = { started?: number; ms?: number } & (
  | { kind: "thought"; text: string }
  | { kind: "said"; start: number; length: number }
  | { kind: "tool"; tool: string; of: string | null; failed?: true; command?: string; cut?: Cut }
)
/**
 * How far a file is. "stalled": nothing of it came for a while, so it is still on the device it comes from. "reading": it is here, and Fenir
 * takes the text out of it. A message is answered once all of its files are "ready".
 */
const fileStates = ["arriving", "stalled", "reading", "ready", "failed"] as const
/** What a bot wrote for a file, by how an app shows it. "page": a web page or a drawing, which "/page" gives so that nothing in it can run. */
export const writings = ["markdown", "table", "page", "text"] as const
export type Writing = (typeof writings)[number]
/** One that a bot made. `versions`: all that there are, the oldest first. Deleting one deletes them all. */
export type MadeFile = { source: Writing; versions: { id: string; name: string; size: number; created: number }[] }
/** One sheet of a table, with what its formulas come to. `head`: its first row says what is in the columns. `more`: how many rows aren't here. `right`: a number. */
export type MadeSheet = { name: string | null; head: boolean; more: number; rows: { text: string; right?: true }[][] }
/** What "/text" gives of one that a bot made: what the bot wrote for it, and for a table how that looks. */
export type MadeText = { source: Writing; text: string; sheets?: MadeSheet[] }
/** `made`: only of one that a bot made. `type`: such as "text/plain", told by what is in it. Null until that is here. `has`: how many of its bytes are. `problem`: why it failed, or of one that is ready, what of it couldn't be read. `chats`: those it is in. */
export type KeptFile = { id: string; name: string; type: string | null; size: number; has: number; created: number; state: (typeof fileStates)[number]; problem?: string; chats: string[]; /** Who can read it. `given`: the person gave it to this bot by itself, so that can be taken back. */ bots: { id: string; given: boolean }[]; made?: MadeFile; words?: string } & Hearable
/** What is said in a recording. `through`: how much of it is written out, of 100. `language`: what it was heard as. */
export type HeardState = { state: (typeof heardStates)[number]; through?: number; language?: string; problem?: string }
export const heardStates = ["waits", "done", "none", "failed"] as const
/** `voice`: the person spoke it into Fenir, so what is said in it is their own words. */
export type Hearable = { voice?: true; heard?: HeardState }
/** A file as its message shows it. "gone": it was deleted, and only its name is left. `wide`, `high`: of a picture, as "/picture" gives it. `part`: how many tokens of it went to a model that can't read on by itself, if not all did. */
export type AddedFile = { id: string; name: string; type: string | null; size: number; state: (typeof fileStates)[number]; problem?: string; part?: { tokens: number; of: number }; wide?: number; high?: number } & Hearable | { id: null; name: string; state: "gone" }
/** How much of a file goes in one piece at most, in bytes. */
export const largestPiece = 2 ** 20
/** For models, the app makes a copy of a picture: a JPEG with at most so many pixels a side, and at most so many bytes. It is sent as a file of its own, with the ID of the picture as `smallOf`. The picture is ready once both are there. */
export const longestSide = 1600, largestCopy = 3 * 2 ** 20
/** How much a person's files take, in bytes. `limit`: null if there is none. */
export type Space = { person: string; name: string; used: number; limit: number | null }
/** How many bytes one file can have, and how many sound or a video, which is never less. Null: only the disk decides. */
export type Largest = { file: number | null; media: number | null }
/** `largest`: for everyone, as the owner says. `memory`: how many bytes of memory reading one may take, null for as many as it needs. */
export type Spaces = { people: Space[]; largest: Largest; memory: number | null }
/**
 * What Fenir did beside answering, for the person to see and take back. An app skips one it doesn't know.
 * `text`: null once it was forgotten. `count`: in how many places it was said. `until`: how long it can be undone, null once it can't.
 */
const approvable = ["command", "site", "doubt", "resume", "file", "push", "merge", "repository", "browser", "at-browser", "older", "machine", "access"] as const, commandStates = ["waiting", "running", "ended", "stopped", "refused", "unknown"] as const
/** What a bot that may administer Fenir can change. Nothing that gives a bot more than it has is among them. */
export const adminSettings = ["model", "task_model", "reader_model", "search", "search_service", "searches_a_day", "search_by_meaning", "tasks_at_once", "task_tokens", "task_tokens_together", "shared_limit", "log_mb", "bot_name", "bot_personality", "bot_instructions"] as const
/** The kinds of yes. The last two are answers about a command that nobody knows the end of: it did what it was to do, or it didn't and may run once more. */
export const yeses = ["once", "chat", "always", "happened", "again"] as const
export type Did =
  /** `source`: if it is from a page or a file and not from the person. `now`: what they put right about such a one. */
  | { kind: "remembered"; memory: string; text: string | null; undone: boolean; source?: Source; now?: string }
  | { kind: "forgot"; forget: string; count: number; until: number | null; undone: boolean }
  | { kind: "searched" }
  /** It used its browser. `queued`: it waits for one, because as many run already as may. `yours`: it waits until the person, who has it, gives it back. */
  | { kind: "browsed"; queued?: true; yours?: true }
  /** It asks before it does something. `title`: exactly what. `value`: what it is for, such as the exact command. `may`: the kinds of yes there are. "withdrawn": nobody answered, and nothing was done. A "site" is what a contained command wants to reach, several with a space between them. A "file" goes to a page: `value` has the site, the file's ID and its name. "doubt": nobody knows how a command ended. `command`: the one that those two are about. `web`: that one also reaches every site outside the home. "resume": it wants a task that was stopped to go on. `value`: that task, `command`: what it passes on to it. "push": to a repository's address, a pull request too. "merge": exactly the changes that there are now. "repository": it adds one that the person didn't name, by its folder or address. "access": Fenir is to be reached another way from outside, `value`. "browser": it uses its own for the work of another bot, `value`. "at-browser": the person is to do something in its browser, such as signing in, and has it meanwhile. "older": the newest code can't be had, so its copy would begin from an older state. `value`: where the newest is, `command`: why it can't be had. "machine": a command on another machine of the owner's, by its name. */
  | { kind: "approval"; id: string; of: (typeof approvable)[number]; value: string; title: string; may: (typeof yeses)[number][]; command?: string; boxed?: true; web?: true; giver?: string; answer: "open" | (typeof yeses)[number] | "declined" | "withdrawn" }
  /** It ran a command on Fenir's computer, or wants to. As that is now. `text`: exactly what, null once it was forgotten. `boxed`: it could only change its chat's own folder, and reach the `sites`, with `web` also every one outside the home. `code`: how it ended, once it did. `why`: why it was refused, or what it waits for. `machine`: the other machine that it ran on, by its name. `output`: of a long one the beginning and the end, `tail`. `rest`: whether all of it can be had, or nobody can read more than that. */
  | { kind: "command"; id: string; text: string | null; machine?: string; boxed: boolean; sites: string[]; web?: true; state: (typeof commandStates)[number]; /** While it runs: since when. */ began?: number; code: number | null; why: string | null; output: { head: string; tail: string; bytes: number } | null; rest?: "saved" | "lost"; /** It is to be stopped on a machine that hasn't said yet that it did. */ stopping?: true }
  /** It changed files of its task's repository, by their paths there. */
  | { kind: "edited"; files: string[] }
  /** It started one. As it is now. */
  | { kind: "task"; task: string; title: string; state: Task["state"]; /** What it waits for, or why it ended as it did. */ why: Task["why"]; /** See Task. */ can?: true }
  /** What it asked of the web. `words`: exactly what was sent, null once it was forgotten. `pages`: those that it read. `now`: what it waits for, the site that it reads or null for a search. */
  | { kind: "web"; searches: { words: string | null }[]; pages: { title: string; address: string }[]; now?: { site: string | null } }
  /** It made a file, or without a `source` got it from a page or, with `folder`, gave it from where its commands work. `name`: null once that is deleted. `newer`: there is a version after this one. `wide`, `high`: of a picture that "/picture" gives. */
  | { kind: "made"; file: string; name: string | null; size: number; source: Writing | null; newer?: true; folder?: true; type?: string; wide?: number; high?: number }
  /** It changed a setting of Fenir. `bot`: whose, by its name, if it is a bot's. `was` and `now`: as they read, empty for a long text, whose versions are in the bot's profile. */
  | { kind: "administered"; id: string; name: (typeof adminSettings)[number]; bot?: string; was: string; now: string }
  | { kind: "suggested"; id: string; to: (typeof suggestedTo)[number]; line: string; replaces: string | null; answer: (typeof suggestionAnswers)[number] }
  /** How many restrictions that could do harm, such as an allergy, had no room beside this message. */
  | { kind: "left-out"; count: number }
  /** It set or changed a reminder, or would like to. As that is now. */
  | { kind: "schedule"; schedule: Schedule }
  /** What a bot may not do by itself, since it read something from outside and the person didn't clearly ask for it. `text`: null if there is none, also once it was a forget that is done. `replaces`: what would go. */
  | { kind: "asks"; id: string; what: (typeof wants)[number]; text: string | null; replaces: string[]; answer: (typeof askAnswers)[number] }
  /** A skill that it used. `name`: null once that is deleted. */
  | { kind: "skill"; skill: string; name: string | null }
  /** What it suggests to save as a skill, or to change in one, since the person asked with "/learn". `text`: the instructions, until it is answered. `version`: what it was saved as. */
  | { kind: "skill-card"; id: string; what: "made" | "changed"; skill: string; name: string | null; description: string | null; text: string | null; answer: (typeof askAnswers)[number]; version: number | null; undone: boolean }
/** Where a fact is from that neither the person said nor the bot concluded from what they said. "other": what they read isn't known any more. */
export type Source = { kind: "page"; name: string; address: string } | { kind: "file"; name: string } | { kind: "other" }
/** One thing a bot remembers. `chat` and `message`: where it comes from, null if that is gone or it was typed in. `about`: when it was true, if that is another time. `applies`: the situation it holds for, null for always. `history`: what it replaced, the last first. */
export type Memory = { id: string; text: string; basis: "said" | "noticed"; chat: string | null; message: string | null; created: number; about: number | null; applies: string | null; source?: Source; history: { text: string; created: number; replaced: number }[] }
/** What forgetting it takes besides itself: where else in the bot's chats it was said. And what stays as it is: what the person wrote, and their files and skills that say it. */
export type ForgetPlaces = { places: { chat: string; message: string; start: number; length: number; text: string }[]; texts: (typeof writtenFor)[number][]; files: { id: string; name: string }[]; skills: { id: string; name: string }[] }
/** What a person writes that goes with every message to a bot. */
export const writtenFor = ["profile", "personality", "instructions"] as const
const suggestedTo = ["profile", "personality"] as const, suggestionAnswers = ["open", "added", "declined"] as const, wants = ["remember", "correct", "forget"] as const, askAnswers = ["open", "done", "declined"] as const
export type State = (typeof states)[number]
/** "steered": the person said something meanwhile, so it went on in another answer. */
const states = ["writing", "done", "steered", "too-long", "stopped", "interrupted", "failed"] as const
const asked = ["me", "devices", "people", "models", "memory", "profile", "schedules", "tasks", "files", "skills", "web", "repositories", "machines", "away", "handing", "events"] as const

export type Update =
  /** Connected from now on. Load the lists. */
  | { kind: "start" }
  /** The place in the list isn't known here. Load everything again. */
  | { kind: "start-over" }
  /** Too much has changed to send it all. What the app has may still be shown, while it loads the lists and the open chat. `gone` and `bots`: the chats and the bots that were deleted meanwhile. The chats of those bots aren't named. */
  | { kind: "far-behind"; gone: string[]; bots: string[] }
  | { kind: "bot"; bot: Bot }
  /** It was deleted, and everything of it. */
  | { kind: "bot-gone"; bot: string }
  | { kind: "chat"; chat: Chat }
  | { kind: "message"; message: Message }
  /** Goes into the message's text at `at`, in place of all that was there and after. One that would leave no more text than before came late, and changes nothing. */
  | { kind: "text"; chat: string; message: string; at: number; text: string }
  | { kind: "gone"; chat: string }
  /** All that are pinned now. */
  | { kind: "pins"; pins: Choice[] }
  /** Ask for it again. */
  | { kind: "changed"; what: (typeof asked)[number] }

export function parseModel(x: unknown): ModelRef {
  const m = object(x, "model")
  return { account: id(m.account, "account"), model: text(m.model, "model") }
}
export function parseChoice(x: unknown): Choice {
  const { effort, fast } = object(x, "model")
  if (fast !== undefined && fast !== true) bad("fast")
  return { ...parseModel(x), ...(effort === undefined ? {} : { effort: oneOf(effort, "effort", efforts) }), ...(fast ? { fast: true } : {}) }
}
/** A newer server may know more efforts, here and below. */
const known = (x: unknown): Effort | undefined => efforts.find((e) => e === x)
function parseChosen(x: unknown): Choice {
  const c = object(x, "model"), effort = known(c.effort)
  return { ...parseModel(c), ...(effort ? { effort } : {}), ...(c.fast === true ? { fast: true } : {}) }
}
function parseFast(x: unknown): Fast | null {
  const f = object(x, "fast")
  if (f.costs === "plan" || f.costs === "credits") return { costs: f.costs }
  return f.costs === "price" ? { costs: "price", times: typeof f.times === "number" && f.times > 0 ? f.times : bad("times") } : null
}

function parseCount(x: unknown): Count {
  const c = object(x, "count"), kind = oneOf(c.kind, "count's kind", ["final", "estimated", "unknown"])
  if (kind === "unknown") return { kind, input: integer(c.input, "input") }
  return { kind, tokens: parseTokens(c.tokens) }
}

function parseTokens(x: unknown): Tokens {
  const t = object(x, "tokens")
  return { input: integer(t.input, "input"), output: integer(t.output, "output"), cached: t.cached === null ? null : integer(t.cached, "cached") }
}
export const parseAsked = (x: unknown): Asked[] => list(object(x, "answer").requests, "requests", (y) => {
  const r = object(y, "request")
  return {
    id: id(r.id), message: r.message === null ? null : id(r.message, "message"), model: parseModel(r.model), purpose: text(r.purpose, "purpose"), count: r.count === null ? null : parseCount(r.count),
    started: integer(r.started, "started"), ended: r.ended === null ? null : integer(r.ended, "ended"),
  }
})
const parseTotals = (x: unknown): Totals => {
  const t = object(x, "totals"), u = object(t.unknown, "unknown")
  return { final: parseTokens(t.final), estimated: parseTokens(t.estimated), unknown: { requests: integer(u.requests, "requests"), input: integer(u.input, "input") } }
}
export const parseSpent = (x: unknown): Spent[] => list(object(x, "answer").days, "days", (y) => {
  const d = object(y, "day")
  return { day: text(d.day, "day"), account: id(d.account, "account"), purpose: text(d.purpose, "purpose"), totals: parseTotals(d.totals), made: parseMakeup(d.made, parseTotals(d.totals)) }
})
/** Parts that this app doesn't know are left out, and so is all of it in a copy from before there was any. */
function parseMakeup(x: unknown, { final }: Totals): Makeup {
  if (x === undefined) return { parts: {}, split: 0, told: final.cached ?? 0, thought: 0 } // what was reused is known, and of the rest nothing
  const m = object(x, "made"), p = object(m.parts, "parts")
  return { parts: Object.fromEntries(inputParts.flatMap((k) => (p[k] === undefined ? [] : [[k, integer(p[k], k)]]))), split: integer(m.split, "split"), told: integer(m.told, "told"), thought: integer(m.thought, "thought") }
}

export const parseCarried = (x: unknown): Carried[] => list(object(x, "answer").bots, "bots", (y) => {
  const b = object(y, "bot")
  return { bot: b.bot === null ? null : id(b.bot), model: parseModel(b.model), name: text(b.name, "name"), rest: integer(b.rest, "rest"), rate: typeof b.rate === "number" && b.rate > 0 ? b.rate : null, judged: typeof b.judged === "number" && b.judged > 1 ? b.judged : 1, room: b.room === null ? null : integer(b.room, "room") }
})
export function parseBot(x: unknown): Bot {
  const b = object(x, "bot")
  const like = (x: unknown) => (x === undefined ? "" : text(x, "text")) // an older server has none of these
  return {
    id: id(b.id), n: integer(b.n, "n"), name: text(b.name, "name"), model: b.model === null ? null : parseChosen(b.model), chat: id(b.chat, "chat"), created: b.created === undefined ? 0 : integer(b.created, "created"),
    personality: like(b.personality), instructions: like(b.instructions), face: parseFace(b.face), ...pictureIn(b.picture), notices: b.notices !== false, web: b.web !== false, browser: b.browser === true, commands: commandLevels.find((l) => l === b.commands) ?? "off", administers: b.administers === true,
    ...(b.taskModel ? { taskModel: parseChosen(b.taskModel) } : {}), ...(b.place === undefined ? {} : { place: integer(b.place, "place") }),
  }
}
/** Nothing if there is none, or it says something that only a newer app knows. */
function pictureIn(x: unknown): { picture?: Picture } {
  const p = object(x ?? {}, "picture")
  return isId(p.id) ? { picture: { id: p.id, moves: p.moves === true, ...(isColor(p.color) ? { color: p.color } : {}) } } : {}
}
/** Null for one that only a newer server knows. */
function parseFace(x: unknown): Look | null {
  const f = object(x ?? {}, "face"), shape = shapes.find((s) => s === f.shape), color = faceColors.find((c) => c === f.color)
  return shape ? { shape, color: color ?? null } : null
}
export const parseVersions = (x: unknown): Version[] => list(x, "versions", (y) => { const v = object(y, "version"); return { text: text(v.text, "text"), until: integer(v.until, "until") } })

export function parseChat(x: unknown): Chat {
  const c = object(x, "chat")
  return {
    id: id(c.id), bot: id(c.bot, "bot"), kind: oneOf(c.kind, "kind", kinds), n: integer(c.n, "n"), title: text(c.title, "title"),
    model: c.model === null ? null : parseChosen(c.model), created: integer(c.created, "created"), active: integer(c.active, "active"),
    doing: doings.find((d) => d === text(c.doing, "doing")) ?? "nothing", // a newer server may know more, here and below, and an older one has no `ended`, `read` or `answered`
    ended: c.ended === null || c.ended === undefined ? null : states.find((s) => s !== "writing" && s === text(c.ended, "ended")) as Chat["ended"] ?? null,
    read: c.read === undefined ? 0 : integer(c.read, "read"), answered: c.answered === null || c.answered === undefined ? null : integer(c.answered, "answered"),
    ...(c.summary === undefined ? {} : { summary: { upto: integer(object(c.summary, "summary").upto, "upto") } }),
    ...(c.next === undefined ? {} : { next: { model: object(c.next, "next").model === null ? null : parseChosen(object(c.next, "next").model) } }),
    ...(c.waiting === undefined ? {} : { waiting: list(c.waiting, "waiting", parseWaiting) }),
    ...(c.task === undefined || c.task === null ? {} : { task: parseTask(c.task) }),
  }
}
const parsePicked = (x: unknown): PickedSkill => { const s = object(x, "skill"); return { id: s.id === null ? null : id(s.id), name: s.name === null ? null : text(s.name, "name") } }
export function parseWaiting(x: unknown): Waiting {
  const w = object(x, "waiting")
  return { id: id(w.id), text: text(w.text, "text"), how: w.how === "steer" ? "steer" : "queue", held: w.held === true, created: integer(w.created, "created"), ...(w.files === undefined ? {} : { files: list(w.files, "files", parseAdded) }), ...(w.skills === undefined ? {} : { skills: list(w.skills, "skills", parsePicked) }) }
}
function parseCode(x: unknown): NonNullable<Task["code"]> { const c = object(x, "code"); return { repository: c.repository === null ? null : id(c.repository, "repository"), name: text(c.name, "name"), branch: text(c.branch, "branch") } }
function parseTask(x: unknown): Task {
  const t = object(x, "task"), or0 = (v: unknown, what: string) => (v === null ? null : integer(v, what))
  return {
    from: id(t.from, "from"), goal: text(t.goal, "goal"), state: oneOf(t.state, "state", taskStates), why: reasons.find((r) => r === t.why) ?? null,
    until: or0(t.until, "until"), most: or0(t.most, "most"), used: integer(t.used, "used"), ended: or0(t.ended, "ended"), last: t.last === undefined ? "" : text(t.last, "last"),
    group: t.group === undefined || t.group === null ? null : id(t.group, "group"), ...(t.topic === undefined ? {} : { topic: text(t.topic, "topic") }), waits: t.waits === undefined ? [] : list(t.waits, "waits", (x) => id(x, "waits")), ...(t.needs === undefined ? {} : { needs: list(t.needs, "needs", (x) => id(x, "needs")) }), ...(t.can === true ? { can: true as const } : {}), ...(t.begun === true ? { begun: true as const } : {}), ...(t.schedule === undefined ? {} : { schedule: id(t.schedule, "schedule") }),
    ...(t.code === undefined || t.code === null ? {} : { code: parseCode(t.code) }),
    ...(t.giver === undefined ? {} : { giver: id(t.giver, "giver"), allowed: list(t.allowed, "allowed", (x) => handedRights.find((r) => r === x)).filter((r) => r !== undefined) }), // an older server has neither
    ...(t.expects === undefined ? {} : { expects: list(t.expects, "expects", (x) => text(x, "expects")) }),
  }
}

export const parseBetween = (x: unknown): Between => { const m = object(x, "told"); return { id: id(m.id), kind: oneOf(m.kind, "kind", between), from: m.from === null ? null : id(m.from, "from"), to: id(m.to, "to"), text: text(m.text, "text"), created: integer(m.created, "created") } }
export const parseException = (x: unknown): Exception => { const h = object(x, "handing"); return { id: id(h.id, "id"), giver: id(h.giver, "giver"), doer: id(h.doer, "doer"), of: oneOf(h.of, "of", handedRights), at: integer(h.at, "at") } }
/** What one bot may do for another without asking, since the person said so for these two. `title`: in words. */
export type ForOther = { of: string; value: string; title: string; giver: string; doer: string }
export const parseExceptions = (x: unknown): { handing: Exception[]; always: ForOther[] } => { const h = object(x, "answer"); return { handing: list(h.handing, "handing", parseException), always: list(h.always, "always", (y) => { const w = object(y, "always"); return { of: text(w.of, "of"), value: text(w.value, "value"), title: text(w.title, "title"), giver: id(w.giver, "giver"), doer: id(w.doer, "doer") } }) } }
/** What a newer server knows can always be shown as text. */
const sourceOf = (x: unknown): Writing => writings.find((s) => s === x) ?? "text"
/** Undefined for one that only a newer server knows. */
export function parseDid(x: unknown): Did | undefined {
  const d = object(x, "did")
  switch (d.kind) {
    case "remembered": return { kind: d.kind, memory: id(d.memory, "memory"), text: d.text === null ? null : text(d.text, "text"), undone: d.undone === true, ...(d.source === undefined ? {} : { source: parseSource(d.source) }), ...(d.now === undefined ? {} : { now: text(d.now, "now") }) }
    case "forgot": return { kind: d.kind, forget: id(d.forget, "forget"), count: integer(d.count, "count"), until: d.until === null ? null : integer(d.until, "until"), undone: d.undone === true }
    case "task": return { kind: d.kind, task: id(d.task, "task"), title: text(d.title, "title"), state: oneOf(d.state, "state", taskStates), why: reasons.find((r) => r === d.why) ?? null, ...(d.can === true ? { can: true as const } : {}) }
    case "searched": return { kind: d.kind }
    case "administered": { const name = adminSettings.find((n) => n === d.name); return name && { kind: d.kind, id: id(d.id), name, ...(d.bot === undefined ? {} : { bot: text(d.bot, "bot") }), was: text(d.was, "was"), now: text(d.now, "now") } }
    case "browsed": return { kind: d.kind, ...(d.queued === true ? { queued: true } : {}), ...(d.yours === true ? { yours: true } : {}) }
    case "edited": return { kind: d.kind, files: list(d.files, "files", (f) => text(f, "file")) }
    case "approval": return !approvable.some((of) => of === text(d.of, "of")) ? undefined : {
      kind: d.kind, id: id(d.id), of: oneOf(d.of, "of", approvable), value: text(d.value, "value"), title: text(d.title, "title"), may: list(d.may, "may", (x) => oneOf(x, "may", yeses)),
      ...(d.command === undefined ? {} : { command: text(d.command, "command") }),
      ...(d.boxed === true ? { boxed: true } : {}),
      ...(d.web === true ? { web: true as const } : {}),
      ...(d.giver === undefined ? {} : { giver: id(d.giver, "giver") }),
      answer: oneOf(d.answer, "answer", ["open", ...yeses, "declined", "withdrawn"]),
    }
    case "command": {
      const o = d.output === null ? null : object(d.output, "output")
      return {
        kind: d.kind, id: id(d.id), text: d.text === null ? null : text(d.text, "text"), ...(d.machine === undefined ? {} : { machine: text(d.machine, "machine") }), boxed: d.boxed === true, sites: list(d.sites, "sites", (x) => text(x, "site")), ...(d.web === true ? { web: true as const } : {}), state: oneOf(d.state, "state", commandStates),
        ...(d.began === undefined ? {} : { began: integer(d.began, "began") }), code: d.code === null ? null : integer(d.code, "code", Number.MIN_SAFE_INTEGER), why: d.why === null ? null : text(d.why, "why"), output: o && { head: text(o.head, "head"), tail: text(o.tail, "tail"), bytes: integer(o.bytes, "bytes") },
        ...(d.rest === "saved" || d.rest === "lost" ? { rest: d.rest } : {}), ...(d.stopping === true ? { stopping: true as const } : {}),
      }
    }
    case "left-out": return { kind: d.kind, count: integer(d.count, "count") }
    case "schedule": return { kind: d.kind, schedule: parseSchedule(d.schedule) }
    case "web": return {
      kind: d.kind, searches: list(d.searches, "searches", (x) => { const { words } = object(x, "search"); return { words: words === null ? null : text(words, "words") } }),
      pages: list(d.pages, "pages", (x) => { const p = object(x, "page"); return { title: text(p.title, "title"), address: text(p.address, "address") } }),
      ...(d.now === undefined ? {} : { now: { site: object(d.now, "now").site === null ? null : text(object(d.now, "now").site, "site") } }),
    }
    case "made": return { kind: d.kind, file: id(d.file, "file"), name: d.name === null ? null : text(d.name, "name"), size: integer(d.size, "size"), source: d.source === null ? null : sourceOf(d.source), ...(d.newer === true ? { newer: true } : {}), ...(d.folder === true ? { folder: true } : {}), ...(d.type === undefined ? {} : { type: text(d.type, "type") }), ...(d.wide === undefined ? {} : { wide: integer(d.wide, "wide", 1), high: integer(d.high, "high", 1) }) }
    case "suggested": return { kind: d.kind, id: id(d.id), to: oneOf(d.to, "to", suggestedTo), line: text(d.line, "line"), replaces: d.replaces === null ? null : text(d.replaces, "replaces"), answer: oneOf(d.answer, "answer", suggestionAnswers) }
    case "asks": return { kind: d.kind, id: id(d.id), what: oneOf(d.what, "what", wants), text: d.text === null ? null : text(d.text, "text"), replaces: list(d.replaces, "replaces", (x) => text(x, "replaces")), answer: oneOf(d.answer, "answer", askAnswers) }
    case "skill": return { kind: d.kind, skill: id(d.skill, "skill"), name: d.name === null ? null : text(d.name, "name") }
    case "skill-card": { const maybe = (x: unknown, what: string) => (x === null ? null : text(x, what)); return { kind: d.kind, id: id(d.id), what: oneOf(d.what, "what", ["made", "changed"]), skill: id(d.skill, "skill"), name: maybe(d.name, "name"), description: maybe(d.description, "description"), text: maybe(d.text, "text"), answer: oneOf(d.answer, "answer", askAnswers), version: d.version === null ? null : integer(d.version, "version"), undone: d.undone === true } }
  }
}

function parseCame(x: unknown): Came {
  const c = object(x, "task")
  return { task: c.task === null ? null : id(c.task, "task"), title: text(c.title, "title"), state: oneOf(c.state, "state", taskStates), why: reasons.find((r) => r === c.why) ?? null, ...(c.can === true ? { can: true as const } : {}), ...(c.known === "same" || c.known === "again" ? { known: c.known } : {}), ...(c.files === undefined ? {} : { files: list(c.files, "files", parseDid).filter((d) => d?.kind === "made") }) }
}
function parseApart(x: unknown): Apart {
  const c = object(x, "apart"), [one, other] = list(c.tasks, "tasks", (x) => id(x, "task"))
  return { tasks: [one ?? id(undefined, "task"), other ?? id(undefined, "task")], files: list(c.files, "files", (x) => text(x, "file")), ...(c.by === undefined ? {} : { by: parseBy(c.by) }) }
}
function parseBy(x: unknown): NonNullable<Apart["by"]> {
  const b = object(x, "by")
  return { task: id(b.task, "task"), at: text(b.at, "at"), came: b.came === true }
}
function parseCard(x: unknown): Card | null {
  if (x === null) return null
  const c = object(x, "card")
  switch (c.kind) {
    case "goal": return { kind: c.kind, ...(c.with === undefined ? {} : { with: list(c.with, "with", (x) => id(x, "with")) }) }
    case "part": case "check": case "how": case "back": case "meanwhile": return { kind: c.kind }
    case "followed": return { kind: c.kind, wake: id(c.wake, "wake") }
    case "told": return { kind: c.kind, from: id(c.from, "from"), ...(c.asked === undefined ? {} : { asked: list(c.asked, "asked", (x) => id(x, "message")) }), ...(c.words === true ? { words: true } : {}) }
    case "then": return { kind: c.kind, tasks: list(c.tasks, "tasks", parseCame), ...(c.group === undefined ? {} : { group: id(c.group, "group") }), ...(c.early === true ? { early: true } : {}), ...(c.idle === undefined ? {} : { idle: integer(c.idle, "idle", 1) }), ...(c.said === undefined ? {} : { said: list(c.said, "said", (x) => id(x, "said")) }), ...(c.apart === undefined ? {} : { apart: list(c.apart, "apart", parseApart) }) }
    case "limit": return { kind: c.kind, group: id(c.group, "group"), ...(c.most === undefined ? {} : { most: integer(c.most, "most") }), ...(c.now === undefined ? {} : { now: c.now === null ? null : integer(c.now, "now") }) }
    case "task": return { kind: c.kind, ...parseCame(c), ...(c.helper === true ? { helper: true } : {}), ...(c.then === true ? { then: true } : {}), ...(c.result === true ? { result: true } : {}) }
    case "finding": return { kind: c.kind, task: id(c.task, "task"), title: text(c.title, "title") }
    case "question": return { kind: c.kind, task: id(c.task, "task"), title: text(c.title, "title"), ...(c.reads === true ? { reads: true } : {}) }
    case "answer": return { kind: c.kind, task: c.task === null ? null : id(c.task, "task"), title: text(c.title, "title"), ...(c.wrong === true ? { wrong: true } : {}) }
    case "result": return { kind: c.kind, ...parseCame(c), schedule: c.schedule === null ? null : id(c.schedule, "schedule"), for: id(c.for, "for"), act: text(c.act, "act") }
    case "found": return { kind: c.kind, command: text(c.command, "command"), code: c.code === null ? null : integer(c.code, "code", -Number.MAX_SAFE_INTEGER) }
    case "long": return { kind: c.kind, schedule: id(c.schedule, "schedule") }
    case "going": return { kind: c.kind, command: id(c.command, "command") }
    case "event": return { kind: c.kind, what: text(c.what, "what"), how: oneOf(c.how, "how", eventHows), ...(c.whole === undefined ? {} : { whole: ((w) => ({ id: id(w.id), size: integer(w.size, "size") }))(object(c.whole, "whole")) }) }
    case "reminder": return { kind: c.kind, schedule: c.schedule === null ? null : id(c.schedule, "schedule"), due: integer(c.due, "due"), zone: text(c.zone, "zone"), more: integer(c.more, "more"), done: c.done === null ? null : integer(c.done, "done"), again: c.again === true }
  }
  return null
}
const about = (f: Record<string, unknown>) => ({
  name: text(f.name, "name"), type: f.type === null ? null : text(f.type, "type"), size: integer(f.size, "size"), state: fileStates.find((s) => s === f.state) ?? "reading", // a newer server may know more
  ...(f.problem === undefined ? {} : { problem: text(f.problem, "problem") }),
})
export function parseFile(x: unknown): KeptFile {
  const f = object(x, "file")
  return { id: id(f.id), ...about(f), has: integer(f.has, "has"), created: integer(f.created, "created"), chats: list(f.chats, "chats", (c) => id(c, "chat")), bots: f.bots === undefined ? [] : list(f.bots, "bots", (x) => { const b = object(x, "bot"); return { id: id(b.id, "bot"), given: b.given === true } }), ...(f.made === undefined ? {} : { made: parseMade(f.made) }), ...(f.words === undefined ? {} : { words: text(f.words, "words") }), ...hearable(f) }
}
function parseMade(x: unknown): MadeFile {
  const m = object(x, "made")
  return { source: sourceOf(m.source), versions: list(m.versions, "versions", (y) => { const v = object(y, "version"); return { id: id(v.id), name: text(v.name, "name"), size: integer(v.size, "size"), created: integer(v.created, "created") } }) }
}
const parseSheet = (x: unknown): MadeSheet => {
  const s = object(x, "sheet")
  return { name: s.name === null ? null : text(s.name, "name"), head: s.head === true, more: integer(s.more, "more"), rows: list(s.rows, "rows", (r) => list(r, "row", (y) => { const c = object(y, "cell"); return { text: text(c.text, "text"), ...(c.right === true ? { right: true as const } : {}) } })) }
}
export const parseMadeText = (x: unknown): MadeText => { const m = object(x, "answer"); return { source: sourceOf(m.source), text: text(m.text, "text"), ...(m.sheets === undefined ? {} : { sheets: list(m.sheets, "sheets", parseSheet) }) } }
export const parseFiles = (x: unknown): KeptFile[] => list(object(x, "answer").files, "files", parseFile)
export const parseSpaces = (x: unknown): Spaces => { const s = object(x, "answer"), l = object(s.largest, "largest"); return { people: list(s.people, "people", parseSpace), largest: { file: l.file === null ? null : integer(l.file, "file"), media: l.media === null ? null : integer(l.media, "media") }, memory: s.memory === null ? null : integer(s.memory, "memory") } }
function parseSpace(y: unknown): Space {
  const p = object(y, "person")
  return { person: id(p.person, "person"), name: text(p.name, "name"), used: integer(p.used, "used"), limit: p.limit === null ? null : integer(p.limit, "limit") }
}
/** One that only a newer server knows is left out. */
function hearable(f: Record<string, unknown>): Hearable {
  const h = f.heard === undefined ? undefined : object(f.heard, "heard"), state = heardStates.find((x) => x === h?.state)
  return { ...(f.voice === true ? { voice: true } : {}), ...(h && state ? { heard: { state, ...(h.through === undefined ? {} : { through: integer(h.through, "through") }), ...(h.language === undefined ? {} : { language: text(h.language, "language") }), ...(h.problem === undefined ? {} : { problem: text(h.problem, "problem") }) } } : {}) }
}
function parseAdded(x: unknown): AddedFile {
  const f = object(x, "file")
  if (f.id === null) return { id: null, name: text(f.name, "name"), state: "gone" }
  const part = f.part === undefined ? undefined : object(f.part, "part")
  return { id: id(f.id), ...about(f), ...(part ? { part: { tokens: integer(part.tokens, "tokens"), of: integer(part.of, "of") } } : {}), ...(f.wide === undefined ? {} : { wide: integer(f.wide, "wide"), high: integer(f.high, "high") }), ...hearable(f) }
}

export function parseMessage(x: unknown): Message {
  const m = object(x, "message")
  const all = { id: id(m.id), chat: id(m.chat, "chat"), n: integer(m.n, "n"), created: integer(m.created, "created"), text: text(m.text, "text") }
  const from = oneOf(m.from, "from", senders)
  if (from === "person") return { ...all, from, ...(m.files === undefined ? {} : { files: list(m.files, "files", parseAdded) }), ...(m.skills === undefined ? {} : { skills: list(m.skills, "skills", parsePicked) }) }
  if (from === "fenir") return { ...all, from, card: parseCard(m.card), ...(m.during === undefined ? {} : { during: id(m.during, "during") }), ...(m.did === undefined ? {} : { did: list(m.did, "did", parseDid).filter((d) => d !== undefined) }) }
  return {
    ...all, from: "model", model: parseModel(m.model), state: oneOf(m.state, "state", states),
    ...(m.problem === undefined ? {} : { problem: text(m.problem, "problem") }),
    ...(m.until === undefined ? {} : { until: integer(m.until, "until") }),
    ...(m.since === undefined ? {} : { since: id(m.since, "since") }),
    ...(m.count === undefined ? {} : { count: parseCount(m.count) }),
    ...(m.did === undefined ? {} : { did: list(m.did, "did", parseDid).filter((d) => d !== undefined) }),
    ...(m.work === undefined ? {} : { work: parseWork(m.work) }),
    ...(m.said === undefined ? {} : { said: list(m.said, "said", (x) => integer(x, "said")) }),
  }
}
function parseWork(x: unknown): Work {
  const w = object(x, "work"), now = w.now === undefined ? undefined : object(w.now, "now"), or = (v: unknown, name: string) => (v === null ? null : text(v, name))
  return {
    tools: list(w.tools, "tools", (y) => { const t = object(y, "tool"); return { tool: text(t.tool, "tool"), times: integer(t.times, "times") } }), ...(w.thought === undefined ? {} : { thought: integer(w.thought, "thought") }), ms: integer(w.ms, "ms"),
    ...(now ? { now: { tool: or(now.tool, "tool"), of: or(now.of, "of"), started: integer(now.started, "started") } } : {}),
  }
}
/** What "/steps" gives. A kind that only a newer server knows is left out. */
export const parseSteps = (x: unknown): AnswerStep[] => list(object(x, "answer").steps, "steps", (y): AnswerStep | undefined => {
  const s = object(y, "step"), all = { ...(s.started === undefined ? {} : { started: integer(s.started, "started") }), ...(s.ms === undefined ? {} : { ms: integer(s.ms, "ms") }) }
  if (s.kind === "thought") return { ...all, kind: s.kind, text: text(s.text, "text") }
  if (s.kind === "said") return { ...all, kind: s.kind, start: integer(s.start, "start"), length: integer(s.length, "length") }
  if (s.kind !== "tool") return undefined
  return { ...all, kind: s.kind, tool: text(s.tool, "tool"), of: s.of === null ? null : text(s.of, "of"), ...(s.failed === true ? { failed: true as const } : {}), ...(s.command === undefined ? {} : { command: id(s.command, "command") }), ...(cuts.includes(s.cut as Cut) ? { cut: s.cut as Cut } : {}) }
}).filter((s) => s !== undefined)

const updates = ["start", "start-over", "far-behind", "bot", "bot-gone", "chat", "message", "text", "gone", "pins", "changed"] as const
/** One that only a newer server sends. */
function unfamiliar(x: unknown): boolean {
  const { kind, what } = object(x, "update"), among = (all: readonly string[], v: unknown) => typeof v !== "string" || all.includes(v)
  const holds = (name: "chat" | "message") => object(object(x, "update")[name], name)
  return !among(updates, kind) || kind === "changed" && !among(asked, what) || kind === "chat" && !among(kinds, holds(kind).kind) || kind === "message" && !among(senders, holds(kind).from)
}
export function parseUpdate(x: unknown): Update {
  const u = object(x, "update"), kind = oneOf(u.kind, "kind", updates)
  switch (kind) {
    case "start": case "start-over": return { kind }
    case "far-behind": return { kind, gone: list(u.gone, "gone", (c) => id(c, "chat")), bots: list(u.bots ?? [], "bots", (b) => id(b, "bot")) }
    case "bot": return { kind, bot: parseBot(u.bot) }
    case "bot-gone": return { kind, bot: id(u.bot, "bot") }
    case "chat": return { kind, chat: parseChat(u.chat) }
    case "message": return { kind, message: parseMessage(u.message) }
    case "text": return { kind, chat: id(u.chat, "chat"), message: id(u.message, "message"), at: integer(u.at, "at"), text: text(u.text, "text") }
    case "gone": return { kind, chat: id(u.chat, "chat") }
    case "pins": return { kind, pins: parsePins(u) }
    case "changed": return { kind, what: oneOf(u.what, "what", asked) }
  }
}
/** Of an older server, which has none, too. */
export const parsePins = (x: unknown): Choice[] => list(object(x, "answer").pins ?? [], "pins", parseChosen)
export function parseModels(x: unknown): Models {
  const a = object(x, "answer")
  return {
    models: list(a.models, "models", (y) => {
      const m = object(y, "model")
      return {
        ref: parseModel(m.ref), name: text(m.name, "name"), accountName: text(m.accountName, "accountName"), from: m.from === null ? null : text(m.from, "from"), context: m.context === null ? null : integer(m.context, "context"),
        efforts: list(m.efforts ?? [], "efforts", known).filter((e) => e !== undefined), guessed: m.guessed === true, effort: known(m.effort) ?? null, fast: parseFast(m.fast ?? {}), tools: m.tools !== false, sees: typeof m.sees === "boolean" ? m.sees : null, // an older server has none of them
      }
    }),
    problems: list(a.problems, "problems", (y) => { const p = object(y, "problem"); return { account: id(p.account, "account"), why: text(p.why, "why") } }),
    loading: list(a.loading, "loading", (y) => id(y, "account")), pins: parsePins(a),
  }
}
export function parseAccount(x: unknown): Account {
  const a = object(x, "account")
  return {
    id: id(a.id), kind: oneOf(a.kind, "kind", ["key", "address"]), provider: oneOf(a.provider, "provider", providers), name: text(a.name, "name"), address: a.address === null ? null : text(a.address, "address"),
    key: a.key === null ? null : text(a.key, "key"), models: a.models === null ? null : list(a.models, "models", (m) => text(m, "model")),
    pending: a.pending === null ? null : parsePending(object(a.pending, "pending")),
    share: a.share === null ? null : parseShare(object(a.share, "share")),
  }
}
export const parseLimits = (x: unknown): Limit[] => list(x, "limits", (y) => { const l = object(y, "limit"); return { person: id(l.person, "person"), tokens: integer(l.tokens, "tokens"), days: integer(l.days, "days") } })
export const parseUses = (x: unknown): Use[] => list(object(x, "answer").uses, "uses", (y) => {
  const u = object(y, "use")
  return { person: id(u.person, "person"), name: text(u.name, "name"), day: text(u.day, "day"), totals: parseTotals(u.totals) }
})
const parseShare = (s: Record<string, unknown>): Share => ({ limits: parseLimits(s.limits), fast: s.fast === true })
const parsePending = (p: Record<string, unknown>): PendingKey => ({ key: text(p.key, "key"), why: text(p.why, "why"), again: p.again === null ? null : integer(p.again, "again") })
export const parseAccounts = (x: unknown): Account[] => list(object(x, "answer").accounts, "accounts", parseAccount)
export const parseBots = (x: unknown): Bot[] => list(object(x, "answer").bots, "bots", parseBot)
export const parseChats = (x: unknown): Chat[] => list(object(x, "answer").chats, "chats", parseChat)
/** What to ask for as `before` to get the page that follows. Null: there is none. */
export function parseNext(x: unknown): string | null {
  const { next } = object(x, "answer")
  return next === null ? null : text(next, "next")
}
export const parseMessages = (x: unknown): Message[] => list(object(x, "answer").messages, "messages", parseMessage)

function parseSource(x: unknown): Source {
  const s = object(x, "source"), kind = oneOf(s.kind, "kind", ["page", "file", "other"])
  if (kind === "other") return { kind }
  const name = text(s.name, "name")
  if (kind === "file") return { kind, name }
  const address = text(s.address, "address")
  return /^https?:\/\//.test(address) ? { kind, name, address } : { kind: "other" }
}
export function parseMemory(x: unknown): Memory {
  const m = object(x, "memory"), or = <T>(v: unknown, f: (v: unknown) => T): T | null => (v === null ? null : f(v))
  return {
    id: id(m.id), text: text(m.text, "text"), basis: oneOf(m.basis, "basis", ["said", "noticed"]), chat: or(m.chat, (v) => id(v, "chat")), message: or(m.message, (v) => id(v, "message")),
    created: integer(m.created, "created"), about: or(m.about, (v) => integer(v, "about")), applies: or(m.applies, (v) => text(v, "applies")), ...(m.source === undefined ? {} : { source: parseSource(m.source) }),
    history: list(m.history, "history", (y) => { const h = object(y, "history"); return { text: text(h.text, "text"), created: integer(h.created, "created"), replaced: integer(h.replaced, "replaced") } }),
  }
}
export const webServices = ["parallel", "searxng"] as const
/**
 * How bots search the web, as this person sees it. `limit`: searches a day for each person. `today`, `month`: how often theirs searched, `month` in the
 * last 30 days. `note`: what to know before turning it on. `owner`: the rest, which only the owner gets. `key`: the end of Parallel's, null without one.
 * `home`: networks that are home too. `browsers`: how many of the bots' browsers run at once on Fenir's computer, null for no fixed number. `people`: how often those of each person searched, never what for.
 */
export type Web = {
  on: boolean; service: (typeof webServices)[number]; limit: number | null; today: number; month: number; note: string
  owner: { key: string | null; searxng: string | null; firecrawl: string | null; home: string[]; browsers: "auto" | number | null; people: { person: string; today: number; month: number }[] } | null
}
export function parseWeb(x: unknown): Web {
  const w = object(x, "web"), or = <T>(v: unknown, f: (v: unknown) => T): T | null => (v === null ? null : f(v))
  const counts = (y: Record<string, unknown>) => ({ today: integer(y.today, "today"), month: integer(y.month, "month") })
  if (typeof w.on !== "boolean") return bad("on")
  return {
    on: w.on, service: oneOf(w.service, "service", webServices), limit: or(w.limit, (v) => integer(v, "limit")), ...counts(w), note: text(w.note, "note"),
    owner: or(w.owner, (y) => {
      const o = object(y, "owner"), some = (k: "key" | "searxng" | "firecrawl") => or(o[k], (v) => text(v, k))
      return { key: some("key"), searxng: some("searxng"), firecrawl: some("firecrawl"), home: list(o.home, "home", (n) => text(n, "network")), browsers: o.browsers === undefined || o.browsers === "auto" ? "auto" : or(o.browsers, (v) => integer(v, "browsers")), people: list(o.people, "people", (z) => { const p = object(z, "person"); return { person: id(p.person, "person"), ...counts(p) } }) }
    }),
  }
}

export const awayWays = ["fenir", "relay", "straight", "address", "home"] as const
/**
 * How Fenir is reached from outside the home. `way`: through Fenir's own relay, through one of the owner's, with none, at an address of the
 * owner's own such as Tailscale's, or not at all, and null until the owner chose. `key`: who the server is, for the first three. `at`: where it
 * is reached straight. `up`: whether it can be reached that way now. `ready`: whether Fenir's own relay is there to choose.
 * `home`: where a browser in the home opens it. `onlyHttps`: a browser gets in only over HTTPS, except on Fenir's own computer.
 */
export type HowReached = { way: (typeof awayWays)[number] | null; key: string | null; relay: string | null; address: string | null; at: string[]; up: boolean; trouble: string | null; ready: boolean; home: string[]; onlyHttps: boolean }
export function parseAway(x: unknown): HowReached {
  const a = object(x, "away"), or = (k: "key" | "relay" | "address" | "trouble") => (a[k] === null ? null : text(a[k], k))
  return { way: a.way === null ? null : oneOf(a.way, "way", awayWays), key: or("key"), relay: or("relay"), address: or("address"), at: list(a.at, "at", (y) => text(y, "address")), up: a.up === true, trouble: or("trouble"), ready: a.ready === true, home: a.home === undefined ? [] : list(a.home, "home", (y) => text(y, "address")), onlyHttps: a.onlyHttps === true }
}

const tailscaleSteps = ["install", "sign-in", "approve", "https"] as const, tailscaleTroubles = ["failed", "stopped"] as const
/**
 * Fenir over Tailscale, for the owner. `can`: Fenir can set it up on its computer. `step`: what is still to do, null once it works. `link`: the
 * page of Tailscale's where the owner says yes to that. `trouble`: a try failed, and `problem` is Tailscale's own word on it, or someone turned it off.
 */
export type OverTailscale = { can: boolean; on: boolean; address: string | null; step: (typeof tailscaleSteps)[number] | null; link: string | null; trouble: (typeof tailscaleTroubles)[number] | null; problem: string | null }
export function parseTailscale(x: unknown): OverTailscale {
  const t = object(x, "tailscale"), or = (k: "address" | "link" | "problem") => (t[k] === null ? null : text(t[k], k)), link = or("link")
  if (link !== null && !link.startsWith("https://login.tailscale.com/")) bad("link")
  return { can: t.can === true, on: t.on === true, address: or("address"), step: t.step === null ? null : oneOf(t.step, "step", tailscaleSteps), link, trouble: t.trouble === null ? null : oneOf(t.trouble, "trouble", tailscaleTroubles), problem: or("problem") }
}

/** What the first chat still offers to whoever set Fenir up. `chat`: that one, and null if there is nothing to offer. `tends`: whether a bot may look after Fenir. */
export const offered = ["web", "phone", "away", "invite", "tends"] as const
export type Welcome = { chat: string | null; left: (typeof offered)[number][] }
export function parseWelcome(x: unknown): Welcome {
  const w = object(x, "welcome")
  // One that a newer server offers and this app doesn't know isn't shown.
  return { chat: w.chat === null ? null : id(w.chat), left: list(w.left, "left", (y) => text(y, "offer")).flatMap((y) => offered.filter((o) => o === y)) }
}

/** Search by meaning, which the owner can turn on. `size`, `got`: of its download, in bytes. */
export type MeaningState = { on: boolean; ready: boolean; size: number; got: number; problem?: string }
export function parseMeaning(x: unknown): MeaningState {
  const m = object(x, "meaning")
  return { on: m.on === true, ready: m.ready === true, size: integer(m.size, "size"), got: integer(m.got, "got"), ...(m.problem === undefined ? {} : { problem: text(m.problem, "problem") }) }
}
/** One recording takes about 400 MB, and Fenir needs some too. */
export const usualKeeps = 1000
/** Hearing recordings on Fenir's computer. `languages`: codes of all that it knows. `mine`: what this person speaks, none until they said so. `fetching`: how far its download is, in bytes. `keeps`: how many MB of memory have to be free before a person's further recording begins, null for no limit. */
export type HearingState = { on: boolean; languages: string[]; mine: string[]; keeps: number | null; fetching?: { size: number; got: number }; problem?: string }
export function parseHearing(x: unknown): HearingState {
  const h = object(x, "hearing"), f = h.fetching === undefined ? undefined : object(h.fetching, "fetching"), codes = (y: unknown, name: string) => list(y, name, (c) => text(c, "language"))
  return { on: h.on === true, languages: codes(h.languages, "languages"), mine: codes(h.mine, "mine"), keeps: h.keeps === undefined ? usualKeeps : h.keeps === null ? null : integer(h.keeps, "keeps", 1), ...(f ? { fetching: { size: integer(f.size, "size"), got: integer(f.got, "got") } } : {}), ...(h.problem === undefined ? {} : { problem: text(h.problem, "problem") }) }
}
/** Which Fenir is installed, null if it runs from its source. `owner`: what only the owner gets, and only of a release. */
export type NewerState = { version: string | null; owner: null | {
  newest: string | null; hours: UpdateHours; asked: boolean; waits: "off" | "hours" | "work" | "soon" | null; work: { tasks: number; answers: number; commands: number; browsers: number }
  noQuiet: boolean; busy: boolean; problem: string | null; failed: "back" | "failed" | null
} }
/** When Fenir may update itself, and how long it keeps what it copied. */
export type UpdateHours = { alone: boolean; from: string; to: string; zone: string; soon: number; copies: number | null; aside: number | null }
export function parseNewer(x: unknown): NewerState {
  const s = object(x, "newer"), maybe = <T>(x: unknown, read: (x: unknown) => T): T | null => (x === null ? null : read(x)), version = maybe(s.version, (v) => text(v, "version"))
  if (s.owner === null) return { version, owner: null }
  const o = object(s.owner, "owner"), h = object(o.hours, "hours"), w = object(o.work, "work"), n = (k: string) => integer(w[k], k)
  return { version, owner: {
    newest: maybe(o.newest, (v) => text(v, "newest")), asked: o.asked === true, waits: maybe(o.waits, (v) => oneOf(v, "waits", ["off", "hours", "work", "soon"] as const)),
    hours: { alone: h.alone === true, from: text(h.from, "from"), to: text(h.to, "to"), zone: text(h.zone, "zone"), soon: integer(h.soon, "soon"), copies: maybe(h.copies, (v) => integer(v, "copies")), aside: maybe(h.aside, (v) => integer(v, "aside")) },
    work: { tasks: n("tasks"), answers: n("answers"), commands: n("commands"), browsers: n("browsers") },
    noQuiet: o.noQuiet === true, busy: o.busy === true, problem: maybe(o.problem, (v) => text(v, "problem")), failed: maybe(o.failed, (v) => oneOf(v, "failed", ["back", "failed"] as const)),
  } }
}
export function parseForgetPlaces(x: unknown): ForgetPlaces {
  const a = object(x, "answer")
  return {
    places: list(a.places, "places", (y) => { const p = object(y, "place"); return { chat: id(p.chat, "chat"), message: id(p.message, "message"), start: integer(p.start, "start"), length: integer(p.length, "length"), text: text(p.text, "text") } }),
    texts: list(a.texts ?? [], "texts", (t) => oneOf(t, "text", writtenFor)),
    skills: list(a.skills ?? [], "skills", (x) => { const s = object(x, "skill"); return { id: id(s.id), name: text(s.name, "name") } }),
    files: list(a.files ?? [], "files", (y) => { const f = object(y, "file"); return { id: id(f.id), name: text(f.name, "name") } }),
  }
}
export const parseMemories = (x: unknown): Memory[] => list(object(x, "answer").memories, "memories", parseMemory)

/** `reload`: chats whose messages have to be loaded again when they are shown. `old`: those of them that can have a hole before what is new. `gone` and `goneBots`: deleted ones, so that an older copy doesn't bring them back. */
export type AppState = { bots: Record<string, Bot>; chats: Record<string, Chat>; messages: Record<string, Message[]>; reload: string[]; old: string[]; gone: string[]; goneBots: string[] }
export const emptyState: AppState = { bots: {}, chats: {}, messages: {}, reload: [], old: [], gone: [], goneBots: [] }

/** An app may give a chat any ID, also one that every object has something under. */
const under = <T>(all: Record<string, T>, key: string): T | undefined => (Object.hasOwn(all, key) ? all[key] : undefined)
const without = <T>(all: Record<string, T>, key: string): Record<string, T> => Object.fromEntries(Object.entries(all).filter(([k]) => k !== key))
const drop = (state: AppState, chat: string): AppState => ({
  ...state, chats: without(state.chats, chat), messages: without(state.messages, chat),
  reload: state.reload.filter((c) => c !== chat), old: state.old.filter((c) => c !== chat),
})

/**
 * How every client applies an update. What it loaded goes through here too, each chat and
 * message as an update of its own, so that a copy that was on its way doesn't undo a newer one.
 */
export function apply(state: AppState, u: Update): AppState {
  switch (u.kind) {
    case "start": case "changed": case "pins": return state
    case "start-over": return emptyState
    case "far-behind": {
      const chats = u.gone.reduce((s, chat) => apply(s, { kind: "gone", chat }), state), next = u.bots.reduce((s, bot) => apply(s, { kind: "bot-gone", bot }), chats)
      return { ...next, reload: Object.keys(next.messages), old: Object.keys(next.messages) }
    }
    case "bot": {
      const have = under(state.bots, u.bot.id)
      return state.goneBots.includes(u.bot.id) || (have && have.n >= u.bot.n) ? state : { ...state, bots: { ...state.bots, [u.bot.id]: u.bot } }
    }
    case "bot-gone": {
      const chats = Object.values(state.chats).filter((c) => c.bot === u.bot).map((c) => c.id)
      const next = chats.reduce((s, chat) => apply(s, { kind: "gone", chat }), state)
      return { ...next, bots: without(next.bots, u.bot), goneBots: [...next.goneBots.filter((b) => b !== u.bot), u.bot] }
    }
    case "gone": return {
      ...drop(state, u.chat), gone: [...state.gone.filter((c) => c !== u.chat), u.chat],
    }
    case "chat": {
      const { chat } = u, have = under(state.chats, chat.id)
      if (state.gone.includes(chat.id) || state.goneBots.includes(chat.bot) || (have && have.n >= chat.n)) return state
      return { ...state, chats: { ...state.chats, [chat.id]: chat } }
    }
    case "message": {
      const { message } = u, all = under(state.messages, message.chat) ?? [], have = all.find((m) => m.id === message.id)
      if (state.gone.includes(message.chat) || (have && (have.n > message.n || (have.n === message.n && have.text.length >= message.text.length)))) return state
      const next = [...all.filter((m) => m !== have), message].sort((a, b) => a.created - b.created)
      return { ...state, messages: { ...state.messages, [message.chat]: next } }
    }
    case "text": {
      if (state.gone.includes(u.chat)) return state
      const all = under(state.messages, u.chat) ?? [], have = all.find((m) => m.id === u.message)
      if (!have || u.at > have.text.length) return state.reload.includes(u.chat) ? state : { ...state, reload: [...state.reload, u.chat] }
      // An answer only ever grows, so this one was overtaken by a copy that was loaded.
      if (u.at + u.text.length <= have.text.length) return state
      return { ...state, messages: { ...state.messages, [u.chat]: all.map((m) => (m === have ? { ...m, text: m.text.slice(0, u.at) + u.text } : m)) } }
    }
  }
}

/** Puts in a page of a chat's messages that was loaded. After the latest one, it needs no loading again. */
export function loaded(state: AppState, chat: string, messages: Message[], page: "latest" | "older" = "latest"): AppState {
  let from = state
  const first = messages[0]
  if (page === "latest" && first && state.old.includes(chat)) from = { ...state, messages: { ...state.messages, [chat]: (under(state.messages, chat) ?? []).filter((m) => m.created >= first.created) } }
  const next = messages.reduce((s, message) => apply(s, { kind: "message", message }), from)
  return page === "older" ? next : { ...next, reload: next.reload.filter((c) => c !== chat), old: next.old.filter((c) => c !== chat) }
}

/** The updates in the body of GET /v1/updates, but for those only a newer server knows. `place` is what to ask for next time as `after`. */
export async function* readUpdates(body: AsyncIterable<Uint8Array>): AsyncGenerator<{ place?: string; update: Update }> {
  const decoder = new TextDecoder()
  let rest = ""
  for await (const part of body) {
    rest += decoder.decode(part, { stream: true })
    for (let end; (end = rest.indexOf("\n\n")) >= 0;) {
      const lines = rest.slice(0, end).split("\n")
      rest = rest.slice(end + 2)
      const field = (name: string) => lines.find((l) => l.startsWith(`${name}: `))?.slice(name.length + 2)
      const data = field("data"), place = field("id")
      if (data === undefined) continue // a comment, which only keeps the connection open
      let update: unknown
      try { update = JSON.parse(data) } catch { bad("update") }
      if (unfamiliar(update)) continue
      yield { ...(place === undefined ? {} : { place }), update: parseUpdate(update) }
    }
  }
}
