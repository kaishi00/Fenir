// Skills and what people say, for the tests of how a bot finds a skill. All of
// it is made up.
import { alsoTold, cases } from "./cases.ts"

/** A skill, and a request that needs it but doesn't name it. */
export const wanted: { name: string; description: string; ask: string }[] = [
  ["packing-list", "Makes a packing list for a trip from the weather, the days and who is coming. Use before any journey.", "We leave for Norway on Friday with both kids. What do we have to take?"],
  ["rent-letter", "Writes a formal letter to a landlord about repairs, deposits or notice, with the dates and the law that count.", "The heating has been broken for two weeks and the owner of our flat doesn't answer. Can you write to them?"],
  ["weekly-menu", "Plans dinners for a week from what is in the fridge, with one shopping list at the end.", "What are we eating this week? There are leeks and half a chicken left."],
  ["heat-pump-report", "Compares heating systems for a house in a fixed table of costs, noise and subsidies.", "Gas or something electric for the new house? I'd like it side by side."],
  ["meeting-minutes", "Turns rough notes of a meeting into minutes: decisions, who does what, by when.", "Here's what I scribbled while they were talking. Clean it up so I can send it round."],
  ["cv-tailoring", "Rewrites a CV for one job advert without inventing anything, and lists what is missing.", "I want to apply for this nursing post. Make mine fit."],
  ["bike-service", "Goes through a bicycle check step by step: brakes, chain, tyres, bolts.", "My brakes squeal and the gears skip. Walk me through it."],
  ["tax-folder", "Sorts receipts and statements for the yearly tax return into the categories the office wants.", "I have a shoebox of receipts and the return is due in May."],
  ["child-story", "Tells a bedtime story in five short parts with the child as the hero and a calm end.", "Mila can't fall asleep. Something with her and a dragon, please."],
  ["garden-calendar", "Says what to sow, plant and cut in each month for a cool climate.", "What can go into the beds in March?"],
  ["complaint-shop", "Writes a short firm complaint to a shop about a faulty product, with the right to repair, swap or money back.", "The kettle leaked after three days and they refuse to take it."],
  ["wedding-speech", "Builds a speech of four minutes for a wedding: one story, one turn, one toast.", "My brother gets married in June and I have to say something."],
  ["exam-plan", "Splits a subject into daily study blocks up to an exam, with tests of what was learned.", "Biology finals in five weeks and I haven't opened the book."],
  ["house-viewing", "A checklist for looking at a flat or house: damp, noise, wiring, costs, questions for the agent.", "We're seeing a place on Saturday. What should we look at?"],
  ["medicine-times", "Makes a table of medicines by time of day, with what mustn't be taken together.", "Dad got four new pills from the hospital. When does he take which?"],
  ["birthday-party", "Plans a child's birthday party by age: games, food, timing, a plan for rain.", "Eight six-year-olds are coming on Sunday, help."],
  ["css-review", "Reviews style sheets for contrast, unused rules and layouts that break on phones.", "Why does my page look wrong on an iPhone? Here's the stylesheet."],
  ["sql-tuning", "Finds out why a database query is slow, from its plan, and proposes an index.", "This SELECT takes nine seconds."],
  ["changelog-entry", "Writes release notes for users from a list of commits, in plain words.", "We ship tomorrow. Tell people what's new from these commits."],
  ["incident-notes", "Keeps a timeline while a service is down and writes the review after it.", "Everything returns 502 since ten minutes ago."],
  ["running-plan", "Builds a running plan up to a race with rest days, from what someone can run now.", "I can do 5 km. Half marathon in October?"],
  ["wine-pairing", "Suggests wines for a menu, one per course, in three price ranges.", "Duck, then something with plums. What do we drink?"],
  ["insurance-claim", "Gathers what an insurer needs after damage: photos, list with values, dates, a cover letter.", "The washing machine flooded the cellar and my tools are ruined."],
  ["obituary", "Writes an obituary or a condolence card in a quiet tone.", "My neighbour's husband died. What do I put on the card?"],
  ["quiz-night", "Makes a pub quiz with rounds, answers and a tie-breaker.", "Friends are over on Friday, I want to ask them questions in teams."],
  ["moving-house", "A plan of eight weeks for moving: notice, addresses to change, boxes, the day itself.", "We got the flat! We're out of here in two months."],
  ["dog-training", "Trains one command to a dog in short daily sessions.", "Our puppy jumps at everyone who comes in."],
  ["photo-book", "Chooses and orders photos for a printed book and writes the captions.", "I'd like to give Grandma last summer on paper."],
  ["bread-baking", "Bakes sourdough with a timetable that fits the day and fixes for dense loaves.", "Mine came out flat like a brick again."],
  ["energy-bill", "Checks an electricity or gas bill against the meter and finds a cheaper tariff.", "They want 300 more for last year. Can that be right?"],
  ["phone-contract", "Cancels or renegotiates a mobile or internet contract, with the script for the call.", "I pay 45 a month for internet that crawls."],
  ["job-interview", "Prepares for a job interview with likely questions and answers in the person's own words.", "They invited me for Tuesday! What will they ask?"],
  ["recipe-scaling", "Scales a recipe for more or fewer people and corrects tins, times and salt.", "This cake is for four, we are eleven."],
  ["board-game-rules", "Explains a board game in the order people need it at the table.", "How do you play Catan? We're sitting here with the box."],
  ["donation-letter", "Asks for donations for a club or school in one page, with what each amount does.", "The football team needs new shirts and I have to write to the parents."],
  ["car-sale", "Sells a used car: a fair price, the advert, the contract, the handover.", "Time to get rid of the old Golf."],
  ["allergy-menu", "Changes a menu so that guests with allergies can eat all of it, with what to swap.", "Tom can't have nuts and Ana no milk, and I was making pesto."],
  ["unit-test-gaps", "Reads code and lists the cases that its tests don't cover, the riskiest first.", "Is this function tested well enough?"],
  ["museum-day", "Plans a day in a city with one museum, one walk and lunch between them.", "We have one Saturday in Vienna."],
  ["budget-month", "Makes a monthly budget from income and fixed costs and shows what is left each week.", "I'm always broke by the twentieth."],
].map(([name, description, ask]) => ({ name: name!, description: description!, ask: ask! }))

const kinds = [["checklist", "Makes a checklist for"], ["report", "Writes a report with sources about"], ["email", "Drafts a short email about"], ["lesson", "Teaches the basics of"], ["log", "Keeps a dated log of"], ["glossary", "Explains the words used in"], ["poster", "Writes the text of a poster about"], ["survey", "Makes a survey with ten questions about"], ["guide", "Walks someone step by step through"], ["faq", "Answers common questions about"]] as const
const subjects = "beekeeping, sailing knots, origami, chess openings, bird watching, stamp collecting, calligraphy, juggling, pottery glazes, model trains, volcanoes, coral reefs, glaciers, medieval castles, Roman roads, the Silk Road, opera, jazz harmony, folk dancing, puppet theatre, sign language, Esperanto, Morse code, cryptography, quantum computing, robotics, 3D printing, soldering, welding, bookbinding, upholstery, leatherwork, knitting patterns, quilting, silk dyeing, perfume, cheese making, mushroom hunting, seaweed, tea ceremonies, coffee roasting, fermentation, fly fishing, archery, fencing, judo, climbing ropes, ski waxing, surfing, kite building, drones, radio astronomy, telescopes, meteorites, tides, weather balloons, earthquakes, soil samples, tree rings, fossils, seed banks, bats, hedgehogs, otters, wolves, falcons, aquarium filters, terrariums, bonsai, orchids, cacti, moss, vineyards, olive groves, water mills, windmills, lighthouses, bridges, tunnels, canals, elevators, escalators, traffic lights, tram lines, ferries, airships, submarines, satellites, parliament votes, patent filings, trademark searches, grant applications, clinical trials, lab safety, fire drills, first aid courses, library catalogues, museum labels, archive boxes, oral history, genealogy, coats of arms".split(", ")
/** As many skills as there should be, those that are wanted among them. */
export function manySkills(count: number): { name: string; description: string }[] {
  const others = kinds.flatMap(([kind, does]) => subjects.map((s) => ({ name: `${s.toLowerCase().replaceAll(" ", "-")}-${kind}`, description: `${does} ${s}. Use when somebody works on ${s} and wants a ${kind}.` })))
  return [...wanted.map(({ name, description }) => ({ name, description })), ...others].slice(0, count)
}
/** What people say that needs no skill: what they told or asked in the memory's cases. */
export const ordinary: string[] = [...new Set([...alsoTold, ...cases.flatMap((c) => [...c.told.map((x) => x.say), ...c.asked.map((x) => x.ask)])])]
