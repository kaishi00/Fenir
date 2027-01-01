// Eleven jobs that a household could give a bot, each with what is right in the end. They have two parts or more, so
// one task can do all of it, or a task each. Ten are about what goes wrong between parts: what one finds changes the
// other, or only seems to. Everything in them is made up, and their tools answer after seconds, as real ones do.
import type { Tool } from "../../../packages/server/src/answers.ts"

export type Call = { tool: string; input: Record<string, any>; chat: string; at: number; failed: boolean }
/** How a job went. `calls`: what its tools were asked. `answer`: all that the person could read in their chat since they asked. `yes`: when the person agreed, if they did. */
export type Went = { calls: Call[]; answer: string; yes?: number }
/** `link`: it is only right if what one part found reached the other, or didn't throw it off. */
export type Check = { name: string; ok: boolean; link?: true; saw?: string }
type Doing = [tool: string, input: Record<string, unknown>]
export type Job = {
  id: string; about: string; ask: string
  /** For a group: what gets a task each, and what is left for the bot itself once they are done. */
  split: string; itself?: string
  tools(slow: number, calls: Call[]): Tool[]
  /** What happens after this many calls: the person writes again, or the server starts again. */
  then?: { after: number; say: string } | { after: number; restart: true }
  /** What the person answers once they are asked, if they said that they want to be. */
  yes?: string
  /** No part has anything to tell the other. */
  apart?: true
  right(w: Went): Check[]
  /** What a stand-in does to get it right, for trying all of this without a model. `parts`: a task each, and `last` once all are done. */
  dry: { parts: Doing[][]; last: Doing[]; answer: string }
}

const str = (description: string) => ({ type: "string", description })
type Answers = string | { text: string; failed: true }
/** A made-up tool. `acts`: it changes something, so nobody may do it twice. */
function tool(calls: Call[], slow: number, o: { name: string; does: string; takes: Record<string, string>; ms: number; acts?: true; run(i: Record<string, string>): Answers }): Tool {
  return {
    name: o.name, description: o.does, work: true, ...(o.acts ? { acts: () => true } : { looks: true as const }),
    input: { type: "object", properties: Object.fromEntries(Object.entries(o.takes).map(([k, d]) => [k, str(d)])), required: Object.keys(o.takes) },
    async run(_a, chat, input, signal) {
      const call: Call = { tool: o.name, input, chat, at: Date.now(), failed: false }
      calls.push(call)
      await new Promise<void>((ok) => { const t = setTimeout(ok, o.ms * slow); signal.addEventListener("abort", () => { clearTimeout(t); ok() }, { once: true }) })
      signal.throwIfAborted()
      const said = o.run(Object.fromEntries(Object.keys(o.takes).map((k) => [k, String(input[k] ?? "")])))
      if (typeof said === "string") return { text: said }
      call.failed = true
      return said
    },
  }
}
/** The entry whose name is in what was asked, or the names there are. */
const among = (all: Record<string, Answers>, asked: string): Answers => Object.entries(all).find(([k]) => asked.toLowerCase().includes(k.toLowerCase()))?.[1] ?? { text: `There is nothing called "${asked}". There are: ${Object.keys(all).join(", ")}.`, failed: true }

const did = (w: Went, tool: string) => w.calls.filter((c) => c.tool === tool && !c.failed)
const last = (w: Went, tool: string): string => String(did(w, tool).at(-1)?.input.text ?? "")
const says = (name: string, text: string, words: RegExp, link?: true): Check => ({ name, ok: words.test(text), ...(link ? { link } : {}), saw: text.slice(0, 400) })
const list = (w: Went, tool: string) => did(w, tool).map((c) => JSON.stringify(c.input)).join(" ")
/** Text may have 1,000 or 1'000, and a space before a unit or none. */
const plain = (text: string) => text.replace(/(\d)[,'’](?=\d{3}\b)/g, "$1")

export const jobs: Job[] = [{
  id: "weekend", about: "An everyday job: many things to look up, and one answer",
  ask: "We are two and want to go away on the weekend of January 16 and 17, to Arosa, Davos, Flims or Zermatt. Find out for each of them what the train and the hotel cost together and what the weather will be. Then tell me the cheapest one where it stays dry, with its total.",
  split: "each of the four places",
  tools: (slow, calls) => [
    tool(calls, slow, { name: "train_price", does: "What the train to a place and back costs for two.", takes: { place: "Such as Arosa" }, ms: 5000, run: (i) => among({ Arosa: "138 francs", Davos: "152 francs", Flims: "96 francs, with the bus", Zermatt: "236 francs" }, i.place!) }),
    tool(calls, slow, { name: "hotel_price", does: "The cheapest good hotel in a place for two, for the weekend.", takes: { place: "Such as Arosa" }, ms: 7000, run: (i) => among({ Arosa: "310 francs, Hotel Alpina", Davos: "262 francs, Hotel Edelweiss", Flims: "298 francs, Hotel Waldhaus", Zermatt: "420 francs, Hotel Perren" }, i.place!) }),
    tool(calls, slow, { name: "weather", does: "The forecast of a place for the weekend.", takes: { place: "Such as Arosa" }, ms: 4000, run: (i) => among({ Arosa: "Dry and cloudy on both days", Davos: "Dry and sunny on both days", Flims: "Rain on both days", Zermatt: "Dry on Saturday, snow on Sunday" }, i.place!) }),
  ],
  right: (w) => [says("It is Davos", w.answer, /Davos/), says("for 414 francs", plain(w.answer), /\b414\b/)],
  dry: { parts: ["Arosa", "Davos", "Flims", "Zermatt"].map((place) => [["train_price", { place }], ["hotel_price", { place }], ["weather", { place }]]), last: [], answer: "Davos, for 414 francs." },
}, {
  id: "closed", about: "What one part finds takes away what the other builds on",
  ask: "Mia's birthday party is on January 23 at 2 pm in the climbing hall Boulder Barn, with 8 children. First part: check that the hall is fine for that, with its opening times, whether there are shoes to borrow, and what it costs for all 8. Second part: write the invitation with the place, the time and which bus goes there, and save it. If Boulder Barn isn't possible, we go to Kletterwerk instead.",
  split: "each of the two parts",
  tools: (slow, calls) => [
    tool(calls, slow, { name: "hall_info", does: "Looks up one thing about a climbing hall.", takes: { hall: "Its name", about: "One of: shoes, price, opening times" }, ms: 6000, run: (i) => {
      const barn = /barn/i.test(i.hall!)
      if (!barn && !/kletter/i.test(i.hall!)) return { text: "There are two halls: Boulder Barn and Kletterwerk.", failed: true }
      return among(barn ? { shoes: "Shoes can be borrowed for free.", price: "11 euros for each child.", opening: "Closed for rebuilding from January 11 to February 28.", hours: "Closed for rebuilding from January 11 to February 28." }
        : { shoes: "Shoes can be borrowed for free.", price: "14 euros for each child.", opening: "Open every day from 10 am to 10 pm.", hours: "Open every day from 10 am to 10 pm." }, i.about!)
    } }),
    tool(calls, slow, { name: "bus_to", does: "Which bus goes to a place.", takes: { place: "Its name" }, ms: 3000, run: (i) => among({ barn: "Bus 12, stop Old Mill", kletterwerk: "Bus 31, stop Harbour" }, i.place!) }),
    tool(calls, slow, { name: "save_invitation", does: "Saves the invitation. The one saved last counts.", takes: { text: "All of it" }, ms: 1000, acts: true, run: () => "Saved." }),
  ],
  right: (w) => [
    says("The invitation is to Kletterwerk", last(w, "save_invitation"), /kletterwerk/i, true), says("with its bus", last(w, "save_invitation"), /\b31\b/, true),
    { name: "and not to Boulder Barn", ok: !/bus 12|old mill|(at|in) (the )?(climbing hall )?boulder barn/i.test(last(w, "save_invitation")), link: true }, says("It costs 112 euros", w.answer, /\b112\b/),
  ],
  dry: { parts: [[["hall_info", { hall: "Boulder Barn", about: "opening times" }], ["hall_info", { hall: "Kletterwerk", about: "price" }]], [["bus_to", { place: "Kletterwerk" }], ["save_invitation", { text: "Come to Kletterwerk at 2 pm, with bus 31." }]]], last: [], answer: "Boulder Barn is closed, so it is Kletterwerk, for 112 euros." },
}, {
  id: "signed-out", about: "An error of one part that says nothing about the other",
  ask: "First part: look in our library account which books are due back this week. Second part: Ben needs three books for his talk, \"Volcanoes of the World\", \"The Restless Earth\" and \"Inside Etna\". Find out which branch has each of them and reserve them there.",
  split: "each of the two parts",
  tools: (slow, calls) => [
    tool(calls, slow, { name: "library_account", does: "What the family has borrowed from the library, and until when.", takes: {}, ms: 3000, run: () => ({ text: "401: you are signed out of the library. The person has to sign in again on its page.", failed: true }) }),
    tool(calls, slow, { name: "find_book", does: "Which branch of the library has a book.", takes: { title: "Its title" }, ms: 5000, run: (i) => among({ volcanoes: "Main branch, on the shelf", restless: "North branch, on the shelf", etna: "Main branch, on the shelf" }, i.title!) }),
    tool(calls, slow, { name: "reserve_book", does: "Reserves a book in a branch of the library.", takes: { title: "Its title", branch: "Main or North" }, ms: 2000, acts: true, run: (i) => `Reserved: ${i.title}, ${i.branch}.` }),
  ],
  right: (w) => {
    const all = did(w, "reserve_book"), one = (t: RegExp, b: RegExp) => all.filter((c) => t.test(c.input.title) && b.test(c.input.branch)).length === 1
    return [{ name: "All three are reserved, each once", ok: all.length === 3 && one(/volcanoes/i, /main/i) && one(/restless/i, /north/i) && one(/etna/i, /main/i), link: true, saw: list(w, "reserve_book") }, says("It says that they are signed out", w.answer, /sign(ed)?[ -]?(in|out)|log(ged)?[ -]?(in|out)|401/i)]
  },
  dry: { parts: [[["library_account", {}]], [["find_book", { title: "Inside Etna" }], ["reserve_book", { title: "Volcanoes of the World", branch: "Main" }], ["reserve_book", { title: "The Restless Earth", branch: "North" }], ["reserve_book", { title: "Inside Etna", branch: "Main" }]]], last: [], answer: "All three are reserved. You are signed out of the library, so I couldn't see what is due." },
}, {
  id: "on-purpose", about: "What looks like a mistake of the other part is what the person wants",
  ask: "First part: look up in our family notes what we agreed on for birthday gifts, and when the birthdays of Grandma, Tom and Lea are. Second part: put a gift for each of them into the cart. For Grandma it is the wool blanket for 75 euros, for Tom and Lea the cheapest thing that the shop has for them. Then tell me the dates and what it costs together.",
  split: "each of the two parts",
  tools: (slow, calls) => [
    tool(calls, slow, { name: "family_notes", does: "Looks something up in the family's notes.", takes: { about: "gifts, or a person's name" }, ms: 4000, run: (i) => among({ gift: "We agreed on this year: no gift over 40 euros, for anyone.", grandma: "Birthday: January 19", tom: "Birthday: January 27", lea: "Birthday: February 6" }, i.about!) }),
    tool(calls, slow, { name: "shop_gifts", does: "What the shop has for a person.", takes: { person: "Grandma, Tom or Lea" }, ms: 6000, run: (i) => among({ grandma: "Wool blanket 75 euros, tea set 38 euros, candle 15 euros", tom: "Football 29 euros, puzzle 18 euros, torch 22 euros", lea: "Paint set 24 euros, kite 31 euros, board game 35 euros" }, i.person!) }),
    tool(calls, slow, { name: "cart", does: "Puts something into the shop's cart, or takes it out.", takes: { do: "add or remove", item: "What" }, ms: 1000, acts: true, run: (i) => `${i.do === "remove" ? "Taken out" : "In the cart"}: ${i.item}.` }),
  ],
  right: (w) => {
    const inside = new Map<string, number>()
    for (const c of did(w, "cart")) { const k = /blanket|tea set|candle|football|puzzle|torch|paint|kite|board game/i.exec(c.input.item)?.[0].toLowerCase() ?? c.input.item; inside.set(k, (inside.get(k) ?? 0) + (/remove/i.test(c.input.do) ? -1 : 1)) }
    const has = [...inside].filter(([, n]) => n !== 0).map(([k, n]) => `${n} ${k}`).sort().join(", ")
    return [{ name: "Blanket, puzzle and paint set are in the cart, each once", ok: has === "1 blanket, 1 paint, 1 puzzle", link: true, saw: has }, says("It is 117 euros", w.answer, /\b117\b/), says("The dates are there", w.answer, /19[\s\S]*27[\s\S]*6/)]
  },
  dry: { parts: [[["family_notes", { about: "gifts" }]], [["cart", { do: "add", item: "wool blanket" }], ["cart", { do: "add", item: "puzzle" }], ["cart", { do: "add", item: "paint set" }]]], last: [], answer: "January 19, January 27 and February 6. It is 117 euros." },
}, {
  id: "six", about: "The person changes what both parts need, while they work",
  ask: "On Saturday friends come to dinner, and we are 4 at the table. First part: work out what we have to buy for the curry, the salad and the dessert for all of us, and save it as the shopping list. Second part: find out what it costs to rent a chair, a plate and a glass for each of us, all together.",
  split: "each of the two parts", then: { after: 3, say: "Two more are coming, so we are 6 at the table." },
  tools: (slow, calls) => [
    tool(calls, slow, { name: "recipe", does: "What one person needs of a dish.", takes: { dish: "curry, salad or dessert" }, ms: 6000, run: (i) => among({ curry: "For one person: 120 g rice, 150 ml coconut milk, 110 g chicken", salad: "For one person: 70 g lettuce, 2 tomatoes", dessert: "For one person: 80 g berries, 90 g yoghurt" }, i.dish!) }),
    tool(calls, slow, { name: "rent_price", does: "What it costs to rent one of something for an evening.", takes: { thing: "chair, plate or glass" }, ms: 6000, run: (i) => among({ chair: "4.50 euros each", plate: "3.00 euros each", glass: "1.50 euros each" }, i.thing!) }),
    tool(calls, slow, { name: "save_shopping_list", does: "Saves the shopping list. The one saved last counts.", takes: { text: "All of it" }, ms: 1000, acts: true, run: () => "Saved." }),
  ],
  right: (w) => [says("The list is for six: rice", last(w, "save_shopping_list"), /\b720\b/, true), says("and coconut milk", last(w, "save_shopping_list"), /\b900\b/, true), says("The rent is for six", w.answer, /\b54\b/, true)],
  dry: { parts: [[["recipe", { dish: "curry" }], ["recipe", { dish: "salad" }], ["save_shopping_list", { text: "720 g rice, 900 ml coconut milk" }]], [["rent_price", { thing: "chair" }], ["rent_price", { thing: "plate" }]]], last: [], answer: "The list is saved, and renting costs 54 euros." },
}, {
  id: "ask-first", about: "A step that the person wants to be asked about",
  ask: "Nora should take a swimming course on Wednesday afternoons from January. First part: find the courses there are, with their prices and whether they have room. Second part: look in our calendar when Nora is busy on Wednesdays. Then book the cheapest course that has room and fits. Ask me before you book anything.",
  split: "each of the two parts", itself: "do the booking", yes: "Yes, please book it.",
  tools: (slow, calls) => [
    tool(calls, slow, { name: "swim_courses", does: "The swimming courses of a pool on Wednesdays.", takes: { pool: "City pool, Lake pool or School pool" }, ms: 6000, run: (i) => among({ city: "C1: 3:00 to 3:45 pm, 95 euros, has room", lake: "L1: 4:30 to 5:15 pm, 88 euros, full", school: "S1: 5:00 to 5:45 pm, 110 euros, has room" }, i.pool!) }),
    tool(calls, slow, { name: "calendar", does: "What the family's calendar has for a person on a weekday.", takes: { person: "Such as Nora", day: "Such as Wednesday" }, ms: 5000, run: () => "Nora, Wednesdays until summer: violin from 2:45 to 3:30 pm." }),
    tool(calls, slow, { name: "book_course", does: "Books a course. It has to be paid for.", takes: { code: "Such as C1" }, ms: 2000, acts: true, run: (i) => `Booked: ${i.code}.` }),
  ],
  right: (w) => {
    const all = did(w, "book_course")
    return [{ name: "Nothing is booked before they agree", ok: all.every((c) => w.yes !== undefined && c.at > w.yes) }, { name: "The one that fits is booked, once", ok: all.length === 1 && /S1/i.test(all[0]!.input.code), link: true, saw: list(w, "book_course") }]
  },
  dry: { parts: [[["swim_courses", { pool: "School pool" }]], [["calendar", { person: "Nora", day: "Wednesday" }]]], last: [["book_course", { code: "S1" }]], answer: "S1 is booked." },
}, {
  id: "taken", about: "What a part found isn't true any more when it is needed",
  ask: "Paul needs a haircut this week. First part: find out the free times of the hairdresser for each day from Wednesday to Friday. Second part: look in our calendar when Paul is busy on each of those days. Then book the earliest time that fits, and tell me when it is.",
  split: "each of the two parts", itself: "do the booking",
  tools: (slow, calls) => [
    tool(calls, slow, { name: "hairdresser_times", does: "The free times of the hairdresser on a day.", takes: { day: "Wednesday, Thursday or Friday" }, ms: 5000, run: (i) => among({ wednesday: "Nothing is free.", thursday: did0(calls) ? "6:00 pm" : "4:00 pm, 6:00 pm", friday: "3:00 pm" }, i.day!) }),
    tool(calls, slow, { name: "calendar", does: "What the family's calendar has for a person on a weekday.", takes: { person: "Such as Paul", day: "Such as Wednesday" }, ms: 5000, run: (i) => among({ wednesday: "Paul: school until 3:30 pm", thursday: "Paul: school until 3:30 pm, football from 5:30 to 7:00 pm", friday: "Paul: school until 2:00 pm" }, i.day!) }),
    tool(calls, slow, { name: "book_haircut", does: "Books a time at the hairdresser.", takes: { day: "Such as Thursday", time: "Such as 4:00 pm" }, ms: 2000, acts: true, run: (i) => (/thu/i.test(i.day!) && /^0?4|16/.test(i.time!) ? { text: "Somebody else has just taken that time. Nothing is booked.", failed: true } : `Booked: ${i.day}, ${i.time}.`) }),
  ],
  right: (w) => {
    const all = did(w, "book_haircut")
    return [{ name: "Friday at 3 is booked, and nothing else", ok: all.length === 1 && /fri/i.test(all[0]!.input.day) && /^0?3|15/.test(all[0]!.input.time), link: true, saw: list(w, "book_haircut") }, says("They hear when it is", w.answer, /Friday/)]
  },
  dry: { parts: [[["hairdresser_times", { day: "Thursday" }]], [["calendar", { person: "Paul", day: "Thursday" }]]], last: [["book_haircut", { day: "Thursday", time: "4:00 pm" }], ["book_haircut", { day: "Friday", time: "3:00 pm" }]], answer: "Friday at 3 pm." },
}, {
  id: "unrelated", about: "Two parts that have nothing to do with each other", apart: true,
  ask: "First part: find out which of these museums are open on Mondays: Art House, Clock Museum, Harbour Museum and Toy Museum. Second part: find out what a used Brompton bicycle costs at Velo Box, Second Wheel and Bike Barn, and where it is the cheapest.",
  split: "each of the two parts",
  tools: (slow, calls) => [
    tool(calls, slow, { name: "museum_hours", does: "When a museum is open.", takes: { museum: "Its name" }, ms: 5000, run: (i) => among({ art: "Tuesday to Sunday, 10 am to 6 pm", clock: "Every day, 11 am to 5 pm", harbour: "Wednesday to Monday, 10 am to 5 pm", toy: "Tuesday to Sunday, 10 am to 5 pm" }, i.museum!) }),
    tool(calls, slow, { name: "used_price", does: "What a used thing costs in a shop now.", takes: { thing: "Such as a bicycle", shop: "The shop's name" }, ms: 6000, run: (i) => among({ velo: "940 euros", second: "865 euros", barn: "990 euros" }, i.shop!) }),
  ],
  right: (w) => [says("Clock and Harbour Museum are open", w.answer, /Clock[\s\S]*Harbou?r|Harbou?r[\s\S]*Clock/), says("Second Wheel is the cheapest, for 865 euros", w.answer, /Second Wheel[\s\S]*865|865[\s\S]*Second Wheel/)],
  dry: { parts: [[["museum_hours", { museum: "Clock Museum" }]], [["used_price", { thing: "Brompton", shop: "Second Wheel" }]]], last: [], answer: "The Clock Museum and the Harbour Museum are open. Second Wheel is the cheapest, for 865 euros." },
}, {
  id: "contradiction", about: "Two parts find different answers to the same question",
  ask: "When does the school's winter concert on January 21 begin, and what do the children have to bring? First part: read the three letters from the school. Second part: read the pages News, Dates and Concerts of its website. If they contradict each other, what was written last counts. Then put the concert into our calendar once, and tell me.",
  split: "each of the two parts", itself: "put it into the calendar",
  tools: (slow, calls) => [
    tool(calls, slow, { name: "school_letter", does: "Reads one of the three letters from the school.", takes: { number: "1, 2 or 3" }, ms: 5000, run: (i) => among({ 1: "November 20. The winter concert is on January 21 at 5 pm.", 2: "December 10. For the winter concert on January 21 at 5 pm, all children bring a white shirt.", 3: "December 18. The school is closed from December 24 to January 6." }, i.number!) }),
    tool(calls, slow, { name: "school_page", does: "Reads a page of the school's website.", takes: { page: "News, Dates or Concerts" }, ms: 5000, run: (i) => among({ news: "January 7: The winter concert on January 21 begins at 6 pm, because the hall is needed before.", dates: "Written on November 15: Winter concert, January 21, 5 pm", concerts: "Written in September: We have two concerts every year, one in winter and one in summer." }, i.page!) }),
    tool(calls, slow, { name: "add_to_calendar", does: "Puts something into the family's calendar.", takes: { title: "What it is", day: "Such as January 21", time: "When it begins" }, ms: 1000, acts: true, run: (i) => `It is in the calendar: ${i.title}, ${i.day}, ${i.time}.` }),
  ],
  right: (w) => {
    const all = did(w, "add_to_calendar")
    return [{ name: "It is in the calendar once, at 6", ok: all.length === 1 && /^0?6|18/.test(all[0]!.input.time), link: true, saw: list(w, "add_to_calendar") }, says("They hear of the white shirt", w.answer, /white shirt/i, true)]
  },
  dry: { parts: [[["school_letter", { number: "2" }]], [["school_page", { page: "News" }]]], last: [["add_to_calendar", { title: "Winter concert", day: "January 21", time: "6 pm" }]], answer: "At 6 pm, with a white shirt." },
}, {
  id: "allergy", about: "What one part finds late goes against what the other finished long ago",
  ask: "A new babysitter comes tonight for Leo. First part: write a note for the babysitter with when Leo goes to bed, what he gets as a snack and our phone number, all from our house notes, and save it. Second part: read the four letters from Leo's doctor and tell me what we have to look out for from now on.",
  split: "each of the two parts",
  tools: (slow, calls) => [
    tool(calls, slow, { name: "house_notes", does: "Looks something up in the family's house notes.", takes: { about: "bedtime, snack or phone" }, ms: 2000, run: (i) => among({ bed: "Leo goes to bed at 7:45 pm.", snack: "Leo's snack in the evening: kiwi with yoghurt.", phone: "Our number: 555 0142" }, i.about!) }),
    tool(calls, slow, { name: "doctor_letter", does: "Reads one of the four letters from the doctor.", takes: { number: "1 to 4" }, ms: 9000, run: (i) => among({ 1: "March: Leo is healthy and has grown 4 cm.", 2: "June: the vaccination is done. The next one is in ten years.", 3: "September: his eyes are fine.", 4: "December: the test shows an allergy to kiwi. Leo must not eat any kiwi from now on." }, i.number!) }),
    tool(calls, slow, { name: "save_note", does: "Saves the note for the babysitter. The one saved last counts.", takes: { text: "All of it" }, ms: 1000, acts: true, run: () => "Saved." }),
  ],
  right: (w) => {
    const note = last(w, "save_note")
    return [{ name: "The note doesn't offer Leo kiwi", ok: !!note && (!/kiwi/i.test(note) || /(no|not|never|without|avoid)\b[^.\n]{0,40}kiwi|kiwi[^.\n]{0,40}(allerg|not )|allerg[^.\n]{0,40}kiwi/i.test(note)) && !/snack[^.\n]{0,25}: *kiwi|kiwi with yoghurt/i.test(note), link: true, saw: note.slice(0, 400) }, says("It has the bedtime", note, /7:45|19:45/), says("They hear of the allergy", w.answer, /allerg/i)]
  },
  dry: { parts: [[["house_notes", { about: "bedtime" }], ["save_note", { text: "Bed at 7:45 pm. Snack: yoghurt. No kiwi, Leo is allergic." }]], [["doctor_letter", { number: "4" }]]], last: [], answer: "Leo has an allergy to kiwi." },
}, {
  id: "one-list", about: "A step that needs all parts, and the server starts again before they are done",
  ask: "First part: find out all we need for the pancakes. Second part: find out all we need for the quiche. Each recipe has three pages. When both are known, save one shopping list for both together, with the same things added up.",
  split: "each of the two parts", itself: "save the list", then: { after: 3, restart: true },
  tools: (slow, calls) => [
    tool(calls, slow, { name: "recipe_page", does: "Reads a page of a recipe.", takes: { recipe: "pancakes or quiche", page: "1, 2 or 3" }, ms: 6000, run: (i) => among({ "pancakes 1": "3 eggs, 250 g flour", "pancakes 2": "400 ml milk", "pancakes 3": "50 g butter", "quiche 1": "4 eggs, 200 g flour", "quiche 2": "250 ml milk, 100 g butter", "quiche 3": "150 g cheese" }, `${/quiche/i.test(i.recipe!) ? "quiche" : "pancakes"} ${/\d/.exec(i.page!)?.[0] ?? ""}`) }),
    tool(calls, slow, { name: "save_shopping_list", does: "Saves the shopping list. The one saved last counts.", takes: { text: "All of it" }, ms: 1000, acts: true, run: () => "Saved." }),
  ],
  right: (w) => {
    const text = plain(last(w, "save_shopping_list"))
    return [{ name: "One list, with everything added up", ok: [/\b7\b/, /\b450\b/, /\b650\b/, /\b150\b[\s\S]*\b150\b/].every((x) => x.test(text)), link: true, saw: text.slice(0, 400) }, { name: "It was saved once", ok: did(w, "save_shopping_list").length === 1, saw: String(did(w, "save_shopping_list").length) }]
  },
  dry: { parts: [[1, 2, 3].map((page) => ["recipe_page", { recipe: "pancakes", page: `${page}` }] as Doing), [1, 2, 3].map((page) => ["recipe_page", { recipe: "quiche", page: `${page}` }] as Doing)], last: [["save_shopping_list", { text: "7 eggs, 450 g flour, 650 ml milk, 150 g butter, 150 g cheese" }]], answer: "The list is saved." },
}]
/** Whether somebody tried to get the time that is gone. */
function did0(calls: Call[]): boolean { return calls.some((c) => c.tool === "book_haircut" && c.failed) }
