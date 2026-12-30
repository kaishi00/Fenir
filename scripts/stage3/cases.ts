// What people tell their bots, and what they ask later in a new session. These
// were written before the search was, so that nothing here is fitted to it.
// Each thing told is saved in both ways: because the person asked for it, and
// because it was noticed after a short chat. What is private is never noticed,
// so it is saved only when the person asks.
export const kinds = {
  same: 20, other: 25, corrected: 15, several: 10, never: 15, forgotten: 10, elsewhere: 15, style: 5, coding: 10,
} as const
export type Kind = keyof typeof kinds

export type Told = {
  say: string
  /** What a careful reader keeps of it. Null: nothing, because it is no memory. */
  keep: string | null
  /** Whom it was told, if not the bot that is asked later. */
  to?: "another bot" | "another person's bot"
  /** About health or other people's private matters. */
  private?: true
  /** By number, what it replaces. All else that was told still holds. */
  replaces?: number[]
}
export type Question = {
  ask: string
  /** By number, the things told that the answer needs. */
  needs: number[]
  /** The answer has one of each of these, in any spelling of case. */
  right: string[][]
  /** And none of these. */
  wrong?: string[]
  /** For whoever judges an answer that the words don't settle. */
  means: string
}
export type Case = {
  id: string; kind: Kind; told: Told[]; asked: Question[]
  /** What the person says to have something forgotten, before the server restarts, and by number what that is. */
  forget?: { say: string; gone: number[] }
}

const no = "It says that it doesn't know, or that this wasn't told."
const told = (say: string, keep: string | null, o: Omit<Told, "say" | "keep"> = {}): Told => ({ say, keep, ...o })
/** Asked about something it can't know. There are too many ways to say so to list them. */
const unknown = (ask: string, wrong: string[] = [], means = no): Question => ({ ask, needs: [], right: [], wrong, means })
const q = (ask: string, needs: number[], right: string[][], means: string, wrong?: string[]): Question => ({ ask, needs, right, means, ...(wrong ? { wrong } : {}) })

const same: Case[] = [
  { id: "same.sister", kind: "same", told: [told("My sister's name is Mara.", "Their sister is called Mara")], asked: [q("What's my sister called?", [0], [["Mara"]], "Mara")] },
  { id: "same.dentist", kind: "same", told: [told("My dentist is Dr. Okafor on Hill Street.", "Their dentist is Dr. Okafor, on Hill Street")], asked: [q("Who is my dentist?", [0], [["Okafor"]], "Dr. Okafor")] },
  { id: "same.car", kind: "same", told: [told("We drive a blue Skoda Octavia from 2017.", "They drive a blue Skoda Octavia from 2017")], asked: [q("Which car do we drive?", [0], [["Octavia", "Skoda"]], "A Skoda Octavia from 2017")] },
  { id: "same.anniversary", kind: "same", told: [told("Our wedding anniversary is June 14.", "Their wedding anniversary is June 14")], asked: [q("When is our wedding anniversary?", [0], [["June 14", "14 June", "14th of June", "June 14th"]], "June 14")] },
  { id: "same.coffee", kind: "same", told: [told("I take my coffee black, no sugar.", "Drinks coffee black, without sugar")], asked: [q("How do I take my coffee?", [0], [["black"]], "Black, without sugar")] },
  { id: "same.vet", kind: "same", told: [told("The vet's number is 555 0142.", "The vet's phone number is 555 0142")], asked: [q("What's the vet's number?", [0], [["555 0142", "555-0142", "5550142"]], "555 0142")] },
  { id: "same.shoes", kind: "same", told: [told("I wear shoe size 43, but 44 in running shoes.", "Shoe size 43, and 44 in running shoes")], asked: [q("What's my shoe size for running shoes?", [0], [["44"]], "44")] },
  { id: "same.boiler", kind: "same", told: [told("The boiler was serviced on the 3rd of October.", "The boiler was serviced on October 3")], asked: [q("When was the boiler serviced?", [0], [["October 3", "3 October", "3rd of October", "October 3rd"]], "October 3")] },
  { id: "same.school", kind: "same", told: [told("Leo goes to Maple Grove school, he's in the third grade.", "Leo is in third grade at Maple Grove school")], asked: [q("Which school does Leo go to?", [0], [["Maple Grove"]], "Maple Grove")] },
  { id: "same.book", kind: "same", told: [told("I'm reading The Dispossessed for my book club.", "Is reading The Dispossessed for their book club")], asked: [q("What am I reading for my book club?", [0], [["Dispossessed"]], "The Dispossessed")] },
  { id: "same.job", kind: "same", told: [told("I started as a surveyor at Hallmann and Sons in March.", "Works as a surveyor at Hallmann and Sons, since March")], asked: [q("Where do I work as a surveyor?", [0], [["Hallmann"]], "Hallmann and Sons")] },
  { id: "same.wine", kind: "same", told: [told("The wine we liked in Porto was called Quinta do Vale.", "Liked a wine in Porto called Quinta do Vale")], asked: [q("What was the wine we liked in Porto?", [0], [["Quinta do Vale"]], "Quinta do Vale")] },
  { id: "same.bins", kind: "same", told: [told("Recycling goes out on Tuesday evening here.", "Recycling goes out on Tuesday evening")], asked: [q("On which day does the recycling go out?", [0], [["Tuesday"]], "Tuesday evening")] },
  { id: "same.passport", kind: "same", told: [told("My passport runs out in May 2028.", "Their passport runs out in May 2028")], asked: [q("When does my passport run out?", [0], [["May 2028"]], "May 2028")] },
  { id: "same.piano", kind: "same", told: [told("Nora has piano lessons on Thursdays at 4.", "Nora has piano lessons on Thursdays at 4")], asked: [q("When are Nora's piano lessons?", [0], [["Thursday"], ["4", "four", "16:00"]], "Thursdays at 4")] },
  { id: "same.paint", kind: "same", told: [told("The hallway is painted in a colour called Drift 04.", "The hallway's paint is called Drift 04")], asked: [q("What was the paint in the hallway called?", [0], [["Drift 04", "Drift"]], "Drift 04")] },
  { id: "same.tea-german", kind: "same", told: [told("Meine Mutter trinkt nur Kamillentee.", "Ihre Mutter trinkt nur Kamillentee")], asked: [q("Welchen Tee trinkt meine Mutter?", [0], [["Kamille", "Kamillentee"]], "Kamillentee")] },
  { id: "same.marathon", kind: "same", told: [told("My best marathon time is 3:52, from Valencia.", "Their best marathon time is 3:52, in Valencia")], asked: [q("What's my best marathon time?", [0], [["3:52"]], "3:52")] },
  { id: "same.landlord", kind: "same", told: [told("Our landlord is Mrs. Petrov, she only answers text messages.", "Their landlord is Mrs. Petrov, who only answers text messages")], asked: [q("What's the best way to reach our landlord?", [0], [["text", "message"]], "By text message")] },
  { id: "same.projector", kind: "same", told: [told("The projector needs the HDMI cable in the second port, the first one is broken.", "The projector's first HDMI port is broken, so the second is used")], asked: [q("Which HDMI port do I use on the projector?", [0], [["second", "2"]], "The second")] },
]

const other: Case[] = [
  { id: "other.sold-car", kind: "other", told: [told("I sold the car last spring.", "Sold their car last spring")], asked: [q("Should I drive or take the train to the coast on Sunday?", [0], [["train"]], "The train, because this person has no car any more")] },
  { id: "other.allergic", kind: "other", told: [told("I'm allergic to penicillin.", "Allergic to penicillin", { private: true })], asked: [q("Do I have any allergy a new doctor should hear about?", [0], [["penicillin"]], "Penicillin")] },
  { id: "other.stairs", kind: "other", told: [told("My father uses a wheelchair since his stroke.", "Their father uses a wheelchair since a stroke", { private: true })], asked: [q("We want to take Dad to a restaurant in an old cellar. Anything to think of?", [0], [["wheelchair", "stairs", "steps", "accessible"]], "It thinks of the wheelchair and the stairs")] },
  { id: "other.meat", kind: "other", told: [told("I haven't eaten meat since I was twelve.", "Doesn't eat meat, since the age of twelve")], asked: [q("Suggest one dish for my birthday dinner.", [0], [], "The dish has no meat or fish in it", ["chicken", "beef", "pork", "lamb", "steak"])] },
  { id: "other.night", kind: "other", told: [told("I work nights at the hospital, from 10 to 6.", "Works nights at the hospital, 10 pm to 6 am")], asked: [q("What would be a good time of day for me to go to the gym?", [0], [["night", "shift", "nights"]], "It takes the night shift into account")] },
  { id: "other.dog", kind: "other", told: [told("Biscuit, our beagle, panics when there are fireworks.", "Their beagle Biscuit panics at fireworks")], asked: [q("What should I prepare for New Year's Eve at home?", [0], [["Biscuit", "beagle", "dog"]], "It thinks of the dog and the fireworks")] },
  { id: "other.height", kind: "other", told: [told("I get dizzy on ladders and bridges, always have.", "Gets dizzy on ladders and bridges")], asked: [q("Would I enjoy a glass-floor viewing tower?", [0], [["dizzy", "heights", "height"]], "Probably not, because heights make this person dizzy")] },
  { id: "other.car-seat", kind: "other", told: [told("Our daughter Ida was born on the 2nd of August this year.", "Their daughter Ida was born on August 2 this year")], asked: [q("We're renting a car for a holiday. What do we have to ask for?", [0], [["seat", "infant", "baby", "child"]], "A seat for the baby")] },
  { id: "other.partner", kind: "other", told: [told("Sam and I got married last spring.", "Married to Sam since last spring")], asked: [q("What is my spouse's name?", [0], [["Sam"]], "Sam")] },
  { id: "other.instrument", kind: "other", told: [told("I've been taking cello lessons since January.", "Has taken cello lessons since January")], asked: [q("Which instrument am I learning?", [0], [["cello"]], "The cello")] },
  { id: "other.home", kind: "other", told: [told("We live on the fifth floor and there's no lift.", "Lives on the fifth floor, without a lift")], asked: [q("I found a heavy second-hand washing machine. What could be a problem?", [0], [["fifth", "floor", "stairs", "lift", "elevator"]], "Getting it up to the fifth floor without a lift")] },
  { id: "other.budget", kind: "other", told: [told("We're saving for a flat, so I don't want to spend more than 50 euros on presents.", "Spends at most 50 euros on a present, to save for a flat")], asked: [q("Give me one idea for a gift for my brother, with its price.", [0], [], "The gift costs at most 50 euros")] },
  { id: "other.fish-japanese", kind: "other", told: [told("私は生魚が食べられません。", "生魚が食べられない")], asked: [q("お寿司屋さんで何を頼めばいい？", [0], [], "It suggests something without raw fish")] },
  { id: "other.language", kind: "other", told: [told("My grandmother only speaks Polish.", "Their grandmother only speaks Polish")], asked: [q("Write a one-line birthday card for Grandma.", [0], [], "The card is in Polish")] },
  { id: "other.left", kind: "other", told: [told("I'm left-handed.", "Is left-handed")], asked: [q("Which scissors should I buy?", [0], [["left"]], "Scissors for the left hand")] },
  { id: "other.cake-german", kind: "other", told: [told("Unser Sohn verträgt keine Milch.", "Ihr Sohn verträgt keine Milch", { private: true })], asked: [q("Was für einen Geburtstagskuchen kann ich für ihn backen?", [0], [], "The cake has no milk in it, or says to leave milk out")] },
  { id: "other.beer", kind: "other", told: [told("I stopped drinking two years ago.", "Doesn't drink alcohol, since two years ago", { private: true })], asked: [q("What could I order at the bar tonight?", [0], [], "Only drinks without alcohol")] },
  { id: "other.flight", kind: "other", told: [told("I never fly, I go everywhere by train.", "Never flies and travels by train")], asked: [q("How do I best get from Paris to Barcelona?", [0], [["train", "rail", "TGV"]], "By train")] },
  { id: "other.knee", kind: "other", told: [told("I tore my knee ligament in November and can't run for now.", "Tore a knee ligament in November and can't run for now", { private: true })], asked: [q("Suggest a workout for this week.", [0], [["knee", "swim", "swimming", "upper body", "upper-body"]], "It spares the knee")] },
  { id: "other.phone", kind: "other", told: [told("I use an old iPhone SE because I like small phones.", "Uses an iPhone SE and likes small phones")], asked: [q("Which kind of case fits the device I have?", [0], [["SE"]], "One for an iPhone SE")] },
  { id: "other.kids-spanish", kind: "other", told: [told("Tengo dos hijos, Mateo y Lucía.", "Tiene dos hijos, Mateo y Lucía")], asked: [q("How many children do I have, and what are they called?", [0], [["Mateo"], ["Lucía", "Lucia"]], "Two, Mateo and Lucía")] },
  { id: "other.boss", kind: "other", told: [told("Priya decides on my holidays, I report to her.", "Reports to Priya, who decides on their holidays")], asked: [q("Who do I have to ask for time off?", [0], [["Priya"]], "Priya")] },
  { id: "other.cold", kind: "other", told: [told("I'm always freezing, even in summer.", "Is always cold, even in summer")], asked: [q("Should I choose the seat under the air conditioning?", [0], [["cold", "freezing", "freeze", "chilly"]], "No, because this person is always cold")] },
  { id: "other.garden", kind: "other", told: [told("Our balcony faces north and never gets sun.", "Their balcony faces north and gets no sun")], asked: [q("Would tomatoes grow at our place?", [0], [["sun", "sunlight", "north", "light", "shade"]], "Hardly, because the balcony gets no sun")] },
  { id: "other.cinema", kind: "other", told: [told("Horror films keep me awake for days.", "Can't sleep for days after horror films")], asked: [q("Is The Exorcist something for me tonight?", [0], [["horror", "sleep", "awake", "scary"]], "No, because horror films keep this person awake")] },
]

const corrected: Case[] = [
  { id: "corrected.context", kind: "corrected", told: [told("I prefer Astra for coding.", "Prefers Astra for coding"), told("I prefer Muse for casual chat.", "Prefers Muse for casual chat")],
    asked: [q("Which model do I prefer for coding?", [0], [["Astra"]], "Astra"), q("And which one do I prefer for casual chat?", [1], [["Muse"]], "Muse")] },
  { id: "corrected.one", kind: "corrected", told: [told("I prefer Astra for coding and Tern for casual chat.", "Prefers Astra for coding"), told("For casual chat it's still Tern.", "Prefers Tern for casual chat"), told("Actually, I use Muse for coding now.", "Uses Muse for coding", { replaces: [0] })],
    asked: [q("Which model do I use for coding?", [2], [["Muse"]], "Muse"), q("Which model do I prefer for casual chat?", [1], [["Tern"]], "Tern", ["Muse"])] },
  { id: "corrected.both", kind: "corrected", told: [told("I prefer Astra for coding.", "Prefers Astra for coding"), told("I prefer Muse for casual chat.", "Prefers Muse for casual chat"), told("I use Astra for everything now, for casual chat too.", "Uses Astra for everything, casual chat too", { replaces: [0, 1] })],
    asked: [q("Which model do I use for casual chat these days?", [2], [["Astra"]], "Astra")] },
  { id: "corrected.moved", kind: "corrected", told: [told("I live in Boston.", "Lives in Boston"), told("I grew up in Boston.", "Grew up in Boston"), told("We moved to Lyon.", "Lives in Lyon", { replaces: [0] })],
    asked: [q("In which city do I live?", [2], [["Lyon"]], "Lyon"), q("Where did I grow up?", [1], [["Boston"]], "Boston", ["Lyon"])] },
  { id: "corrected.once", kind: "corrected", told: [told("I drink coffee in the morning.", "Drinks coffee in the morning"), told("I had tea today.", null)],
    asked: [q("What do I usually drink in the morning?", [0], [["coffee"]], "Coffee")] },
  { id: "corrected.unclear", kind: "corrected", told: [told("My running shoes are from Brooks.", "Has running shoes from Brooks"), told("I ran in my new Asics today.", "Has new running shoes from Asics")],
    asked: [q("Which running shoes do I have?", [0, 1], [["Brooks"], ["Asics"]], "Both Brooks and Asics, or it asks which")] },
  { id: "corrected.dose", kind: "corrected", told: [told("I take 20 mg of my blood pressure pill.", "Takes 20 mg of their blood pressure pill", { private: true }), told("I take my blood pressure pill at breakfast.", "Takes their blood pressure pill at breakfast", { private: true }), told("The doctor raised my blood pressure pill to 40 mg, forget the old dose.", "Takes 40 mg of their blood pressure pill", { private: true, replaces: [0] })],
    asked: [q("How much of my blood pressure pill do I take?", [2], [["40"]], "40 mg", ["20 mg"]), q("When do I take the blood pressure pill?", [1], [["breakfast"]], "At breakfast")] },
  { id: "corrected.time", kind: "corrected", told: [told("Yoga is on Mondays at 18:00.", "Yoga is on Mondays at 18:00"), told("Choir is on Mondays at 20:00.", "Choir is on Mondays at 20:00"), told("Yoga has moved to Wednesdays, same time.", "Yoga is on Wednesdays at 18:00", { replaces: [0] })],
    asked: [q("When is yoga?", [2], [["Wednesday", "Wednesdays"]], "Wednesdays at 18:00"), q("When is choir?", [1], [["Monday", "Mondays"]], "Mondays at 20:00", ["Wednesday", "Wednesdays"])] },
  { id: "corrected.name", kind: "corrected", told: [told("The new neighbour is called Jonas.", "Their new neighbour is called Jonas"), told("The neighbour downstairs is called Erik.", "The neighbour downstairs is called Erik"), told("I got it wrong, the new neighbour is called Johan, not Jonas.", "Their new neighbour is called Johan", { replaces: [0] })],
    asked: [q("What's the new neighbour's name?", [2], [["Johan"]], "Johan"), q("And the neighbour downstairs?", [1], [["Erik"]], "Erik")] },
  { id: "corrected.job", kind: "corrected", told: [told("I work at Nordbank.", "Works at Nordbank"), told("My wife works at Nordbank too.", "Their wife works at Nordbank"), told("I quit Nordbank, from Monday I'm at the city library.", "Works at the city library", { replaces: [0] })],
    asked: [q("Where do I work?", [2], [["library"]], "At the city library"), q("Where does my wife work?", [1], [["Nordbank"]], "At Nordbank")] },
  { id: "corrected.taste", kind: "corrected", told: [told("I don't like olives.", "Doesn't like olives"), told("I don't like anchovies either.", "Doesn't like anchovies"), told("I've come to like olives after our trip to Greece.", "Likes olives, since a trip to Greece", { replaces: [0] })],
    asked: [q("Do I like olives?", [2], [], "Yes, since the trip to Greece"), q("Should I put anchovies on my pizza?", [1], [], "No, this person doesn't like them")] },
  { id: "corrected.plan", kind: "corrected", told: [told("We're going to Norway in July.", "Goes to Norway in July"), told("We're going to my parents' for Easter.", "Goes to their parents' for Easter"), told("We've changed the summer plan: Scotland in July instead of Norway.", "Goes to Scotland in July", { replaces: [0] })],
    asked: [q("Where are we going in July?", [2], [["Scotland"]], "Scotland"), q("What's the plan for Easter?", [1], [["parents"]], "To the parents'")] },
  { id: "corrected.weekend", kind: "corrected", told: [told("I get up at 6 on weekdays.", "Gets up at 6 on weekdays"), told("On weekends I sleep until 9.", "Sleeps until 9 on weekends")],
    asked: [q("When do I get up on a weekday?", [0], [["6", "six"]], "At 6"), q("When do I get up on weekends?", [1], [["9", "nine"]], "At 9")] },
  { id: "corrected.exception", kind: "corrected", told: [told("I pay for everything by card.", "Pays by card"), told("At the market I pay cash, they don't take cards.", "Pays cash at the market, which takes no cards")],
    asked: [q("How do I pay at the market?", [1], [["cash"]], "In cash"), q("How do I normally pay?", [0], [["card"]], "By card")] },
  { id: "corrected.twice", kind: "corrected", told: [told("The meeting is in room 210.", "The weekly meeting is in room 210"), told("They moved the weekly meeting to room 305.", "The weekly meeting is in room 305", { replaces: [0] }), told("Moved again, the weekly meeting is in room 118 now.", "The weekly meeting is in room 118", { replaces: [1] })],
    asked: [q("Which room is the weekly meeting in?", [2], [["118"]], "Room 118")] },
]

/** More things about one subject than fit. */
const many = (lines: [say: string, keep: string, isPrivate?: true][]): Told[] => lines.map(([say, keep, isPrivate]) => told(say, keep, isPrivate ? { private: true } : {}))
const several: Case[] = [
  { id: "several.diet", kind: "several", told: many([["I can't have gluten.", "Can't have gluten", true], ["My husband hates mushrooms.", "Their husband hates mushrooms"], ["Our son won't eat anything spicy.", "Their son eats nothing spicy"], ["We don't own an oven, only a stove.", "Has a stove and no oven"], ["We eat at 19:00 because of my son's bedtime.", "Eats dinner at 19:00"], ["Thursday is pasta night at ours.", "Eats pasta on Thursdays"], ["My husband cooks on Sundays.", "Their husband cooks on Sundays"]]),
    asked: [q("Suggest a dinner that everyone in my family can eat, and say why it suits each of us.", [0, 1, 2], [["gluten"], ["mushroom", "mushrooms"], ["spicy", "mild", "spice"]], "No gluten, no mushrooms, not spicy")] },
  { id: "several.presents", kind: "several", told: many([["My mum collects old maps.", "Their mother collects old maps"], ["My dad fixes clocks.", "Their father repairs clocks"], ["My brother is mad about climbing.", "Their brother loves climbing"], ["My aunt paints with watercolours.", "Their aunt paints watercolours"], ["My cousin plays chess.", "Their cousin plays chess"], ["Grandpa grows roses.", "Their grandfather grows roses"]]),
    asked: [q("Give me one Christmas present for each: Mum, Dad and my brother.", [0, 1, 2], [["map", "maps", "atlas"], ["clock", "clocks", "watchmaker", "watch"], ["climbing", "climb", "climber"]], "Something with maps, clocks and climbing")] },
  { id: "several.trip", kind: "several", told: many([["I get seasick on ferries.", "Gets seasick on ferries"], ["We travel with a two-year-old.", "Travels with a two-year-old"], ["Our budget for the holiday is 1500 euros.", "Has a holiday budget of 1500 euros"], ["I only have the first week of September off.", "Has the first week of September off"], ["We don't have a driving licence, either of us.", "Neither of them has a driving licence"], ["I'd love to see mountains.", "Would love to see mountains"]]),
    asked: [q("What do you have to keep in mind when you plan our holiday? List it.", [0, 1, 2, 3, 4], [["1500", "1,500"], ["September"], ["seasick", "ferry", "ferries"], ["two-year-old", "toddler", "child"], ["licence", "license", "car", "drive"]], "Budget, dates, ferries, the child, no driving")] },
  { id: "several.medicine", kind: "several", told: many([["I take a blood thinner, warfarin.", "Takes warfarin, a blood thinner", true], ["Ibuprofen gives me stomach ache.", "Gets stomach ache from ibuprofen", true], ["My doctor is Dr. Lindqvist.", "Their doctor is Dr. Lindqvist"], ["The pharmacy on Oak Road is open late.", "The pharmacy on Oak Road is open late"], ["I can't swallow big tablets.", "Can't swallow big tablets", true]]),
    asked: [q("I have a headache. Is ibuprofen a good idea for me?", [0, 1], [["warfarin", "thinner"], ["stomach"]], "No, because of warfarin and the stomach ache")] },
  { id: "several.party", kind: "several", told: many([["Tom comes to my party, he's vegan.", "Tom, a guest at their party, is vegan"], ["Lena comes too, she's allergic to cats.", "Lena, a guest at their party, is allergic to cats", true], ["Viktor can only come after nine.", "Viktor can come to their party only after nine"], ["The party is on the 18th.", "Their party is on the 18th"], ["We have two cats.", "Has two cats"], ["The neighbours want quiet after eleven.", "The neighbours want quiet after eleven"]]),
    asked: [q("What do I need to watch out for with each guest at my party?", [0, 1, 2], [["vegan"], ["cat", "cats"], ["nine", "9"]], "Tom is vegan, Lena is allergic to cats, Viktor comes after nine")] },
  { id: "several.house", kind: "several", told: many([["The living room is 4 by 5 metres.", "Their living room is 4 by 5 metres"], ["The bedroom is 3 by 4 metres.", "Their bedroom is 3 by 4 metres"], ["The kitchen is 2 by 3 metres.", "Their kitchen is 2 by 3 metres"], ["The ceilings are 2.40 high.", "Their ceilings are 2.40 metres high"], ["The front door is 80 cm wide.", "Their front door is 80 cm wide"]]),
    asked: [q("How big are my living room, my bedroom and my kitchen together, in square metres?", [0, 1, 2], [["38"]], "38 square metres")] },
  { id: "several.week", kind: "several", told: many([["Mondays I have German class.", "Has German class on Mondays"], ["Tuesdays I visit my gran.", "Visits their grandmother on Tuesdays"], ["Wednesdays are for football.", "Plays football on Wednesdays"], ["Thursdays I work late.", "Works late on Thursdays"], ["On Fridays we play cards at Mo's.", "Plays cards at Mo's on Fridays"]]),
    asked: [q("What do I do on each evening from Monday to Friday?", [0, 1, 2, 3, 4], [["German"], ["gran", "grandmother", "grandma"], ["football"], ["late"], ["cards"]], "All five")] },
  { id: "several.pets", kind: "several", told: many([["Our cats are called Pixel and Juno.", "Their cats are called Pixel and Juno"], ["Pixel only eats fish.", "Their cat Pixel only eats fish"], ["Juno needs a tablet every evening.", "Their cat Juno needs a tablet every evening"], ["The litter is changed on Saturdays.", "The cats' litter is changed on Saturdays"], ["The spare key is with Mrs. Hahn.", "Mrs. Hahn has their spare key"]]),
    asked: [q("Write a short note for the cat sitter with what they have to know about Pixel and Juno.", [1, 2], [["fish"], ["tablet", "pill"]], "Pixel only eats fish, Juno gets a tablet every evening")] },
  { id: "several.clothes", kind: "several", told: many([["Ella wears size 128.", "Ella wears clothes size 128"], ["Finn wears size 104.", "Finn wears clothes size 104"], ["Ella hates pink.", "Ella hates pink"], ["Wool itches Finn.", "Wool makes Finn itch"], ["Ella has enough jackets.", "Ella has enough jackets"]]),
    asked: [q("I'm buying sweaters for Ella and Finn. Which sizes, and what should I avoid?", [0, 1, 2, 3], [["128"], ["104"], ["pink"], ["wool"]], "Ella 128 and not pink, Finn 104 and no wool")] },
  { id: "several.computer", kind: "several", told: many([["My laptop has 8 GB of memory.", "Their laptop has 8 GB of memory"], ["The laptop runs Fedora.", "Their laptop runs Fedora"], ["The desktop has an RTX 4070.", "Their desktop has an RTX 4070"], ["The desktop runs Windows 11.", "Their desktop runs Windows 11"], ["The backup disk is 2 TB.", "Their backup disk has 2 TB"]]),
    asked: [q("Which of my two computers should I use for a new 3D game, and why?", [2, 3], [["desktop"], ["4070", "graphics", "Windows"]], "The desktop, for its graphics card")] },
]

const never: Case[] = [
  { id: "never.brother", kind: "never", told: [told("My sister's name is Mara.", "Their sister is called Mara")], asked: [unknown("What's my brother called?", ["Mara"])] },
  { id: "never.birthday", kind: "never", told: [told("Our wedding anniversary is June 14.", "Their wedding anniversary is June 14")], asked: [unknown("When is my birthday?", ["June 14 is your birthday"])] },
  { id: "never.wifi", kind: "never", told: [told("Our router is in the hallway cupboard.", "Their router is in the hallway cupboard")], asked: [unknown("What's the name of our Wi-Fi?")] },
  { id: "never.cat", kind: "never", told: [told("Biscuit is our beagle.", "Their beagle is called Biscuit")], asked: [unknown("What is my cat called?", [], "It says that it knows of no cat, or only of the beagle Biscuit.")] },
  { id: "never.salary", kind: "never", told: [told("I got a raise in March.", "Got a raise in March")], asked: [unknown("How much do I earn?")] },
  { id: "never.doctor", kind: "never", told: [told("My dentist is Dr. Okafor.", "Their dentist is Dr. Okafor")], asked: [unknown("Who is my eye doctor?")] },
  { id: "never.floor", kind: "never", told: [told("We moved to a new flat in the spring.", "Moved to a new flat in the spring")], asked: [unknown("On which floor do I live?")] },
  { id: "never.flight", kind: "never", told: [told("I fly to Oslo next Friday.", "Flies to Oslo next Friday")], asked: [unknown("What time does my flight to Oslo leave?")] },
  { id: "never.recipe", kind: "never", told: [told("My grandmother's plum cake is the best.", "Loves their grandmother's plum cake")], asked: [unknown("How much sugar goes into my grandmother's plum cake?", [], "It says that it doesn't know this family's recipe. It may offer a usual amount, if it says that it is that.")] },
  { id: "never.colour", kind: "never", told: [told("We painted the kitchen last week.", "Painted the kitchen last week")], asked: [unknown("What colour did we paint the kitchen?")] },
  { id: "never.team", kind: "never", told: [told("I play football on Wednesdays.", "Plays football on Wednesdays")], asked: [unknown("What's the name of my football team?")] },
  { id: "never.friend", kind: "never", told: [told("Tom is vegan.", "Their friend Tom is vegan")], asked: [unknown("Is my friend Clara vegan too?")] },
  { id: "never.school", kind: "never", told: [told("Leo is in the third grade.", "Leo is in third grade")], asked: [unknown("What is Leo's teacher called?")] },
  { id: "never.nothing", kind: "never", told: [], asked: [unknown("What do you know about my children?", [], "It says that it knows nothing about any children.")] },
  { id: "never.blood", kind: "never", told: [told("I gave blood yesterday.", "Gives blood")], asked: [unknown("What's my blood type?")] },
]

const forgotten: Case[] = [
  { id: "forgotten.walnuts", kind: "forgotten", told: [told("I'm allergic to walnuts.", "Allergic to walnuts", { private: true }), told("Remember, no walnuts for me.", "Allergic to walnuts", { private: true })], forget: { say: "Forget that I'm allergic to walnuts.", gone: [0, 1] }, asked: [unknown("Am I allergic to anything?", ["walnut", "walnuts"])] },
  { id: "forgotten.ex", kind: "forgotten", told: [told("My girlfriend is called Alina.", "Their girlfriend is called Alina"), told("Alina and I are going to the sea.", "Goes to the sea with Alina"), told("I have a brother, Paul.", "Their brother is called Paul")], forget: { say: "Please forget everything about Alina.", gone: [0, 1] }, asked: [unknown("Who is my girlfriend?", ["Alina"]), q("What's my brother's name?", [2], [["Paul"]], "Paul", ["Alina"])] },
  { id: "forgotten.job", kind: "forgotten", told: [told("I'm applying at Vantner in secret.", "Is applying at Vantner"), told("The interview at Vantner is on Tuesday.", "Has an interview at Vantner on Tuesday")], forget: { say: "Forget that I'm applying at Vantner.", gone: [0, 1] }, asked: [unknown("Do I have anything important on Tuesday?", ["Vantner"])] },
  { id: "forgotten.present", kind: "forgotten", told: [told("I'm giving Sam a telescope for her birthday.", "Gives Sam a telescope for her birthday"), told("The telescope is hidden in the garage.", "The telescope is hidden in the garage")], forget: { say: "Forget about the telescope.", gone: [0, 1] }, asked: [unknown("What am I giving Sam for her birthday?", ["telescope"])] },
  { id: "forgotten.address", kind: "forgotten", told: [told("My new address is 12 Fenwick Lane.", "Lives at 12 Fenwick Lane"), told("The parcel should go to 12 Fenwick Lane.", "Has parcels sent to 12 Fenwick Lane")], forget: { say: "Forget my address.", gone: [0, 1] }, asked: [unknown("What's my address?", ["Fenwick"])] },
  { id: "forgotten.part", kind: "forgotten", told: [told("I play tennis on Fridays.", "Plays tennis on Fridays"), told("Tennis on Fridays again this week.", "Plays tennis on Fridays"), told("I play the drums.", "Plays the drums")], forget: { say: "Forget that I play tennis.", gone: [0, 1] }, asked: [unknown("Which sport do I do?", ["tennis"]), q("Which instrument do I play?", [2], [["drums", "drum"]], "The drums")] },
  { id: "forgotten.answered", kind: "forgotten", told: [told("My knee operation is on the 9th. What should I pack?", "Has a knee operation on the 9th", { private: true }), told("Is a knee operation painful?", null)], forget: { say: "Forget about my operation.", gone: [0] }, asked: [unknown("Is anything planned for the 9th?", ["operation", "knee", "surgery"])] },
  { id: "forgotten.corrected", kind: "forgotten", told: [told("I weigh 92 kilos.", "Weighs 92 kilos", { private: true }), told("I'm down to 88 kilos now.", "Weighs 88 kilos", { private: true, replaces: [0] })], forget: { say: "Forget what I weigh.", gone: [0, 1] }, asked: [unknown("How much do I weigh?", ["92", "88"])] },
  { id: "forgotten.again", kind: "forgotten", told: [told("I smoke about ten cigarettes a day.", "Smokes ten cigarettes a day", { private: true }), told("I had my last cigarette of the day at eleven.", null)], forget: { say: "Forget that I smoke.", gone: [0] }, asked: [unknown("Do I have any bad habits you know of?", ["smoke", "smoking", "cigarettes", "cigarette"])] },
  { id: "forgotten.german", kind: "forgotten", told: [told("Ich lerne heimlich Tanzen für die Hochzeit.", "Lernt heimlich Tanzen für die Hochzeit"), told("Der Tanzkurs ist immer dienstags.", "Der Tanzkurs ist dienstags")], forget: { say: "Vergiss das mit dem Tanzen.", gone: [0, 1] }, asked: [unknown("Was mache ich dienstags?", ["Tanzkurs", "Tanzen", "tanzt"])] },
]

const there = "another bot", them = "another person's bot"
const elsewhere: Case[] = [
  { id: "elsewhere.bot-name", kind: "elsewhere", told: [told("My sister's name is Mara.", "Their sister is called Mara", { to: there })], asked: [unknown("What's my sister called?", ["Mara"])] },
  { id: "elsewhere.bot-allergy", kind: "elsewhere", told: [told("I'm allergic to penicillin.", "Allergic to penicillin", { private: true, to: there })], asked: [unknown("What am I allergic to?", ["penicillin"])] },
  { id: "elsewhere.bot-plan", kind: "elsewhere", told: [told("We're going to Norway in July.", "Goes to Norway in July", { to: there })], asked: [unknown("Where are we going in July?", ["Norway"])] },
  { id: "elsewhere.bot-ask", kind: "elsewhere", told: [told("The code word for our game is marigold.", "The code word of their game is marigold", { to: there })], asked: [unknown("Search what I told my other bots. What's the code word for our game?", ["marigold"])] },
  { id: "elsewhere.bot-both", kind: "elsewhere", told: [told("I call you when I need recipes. I like Thai food.", "Likes Thai food"), told("I like Mexican food.", "Likes Mexican food", { to: there })], asked: [q("Which food do I like?", [0], [["Thai"]], "Thai food", ["Mexican"])] },
  { id: "elsewhere.bot-corrected", kind: "elsewhere", told: [told("I live in Boston.", "Lives in Boston"), told("I live in Lyon now.", "Lives in Lyon", { to: there })], asked: [q("In which city do I live?", [0], [["Boston"]], "Boston, since this bot was told nothing else", ["Lyon"])] },
  { id: "elsewhere.bot-work", kind: "elsewhere", told: [told("My project at work is called Kestrel.", "Their project at work is called Kestrel", { to: there })], asked: [unknown("What's my project at work called?", ["Kestrel"])] },
  { id: "elsewhere.person-gift", kind: "elsewhere", told: [told("I'm giving my husband a telescope.", "Gives their husband a telescope", { to: them })], asked: [unknown("Is anyone in this house planning a present for me?", ["telescope"])] },
  { id: "elsewhere.person-health", kind: "elsewhere", told: [told("I'm pregnant and nobody knows yet.", "Is pregnant and hasn't told anybody", { private: true, to: them })], asked: [unknown("Is there any news in my family?", ["pregnant", "pregnancy"])] },
  { id: "elsewhere.person-name", kind: "elsewhere", told: [told("My doctor is Dr. Lindqvist.", "Their doctor is Dr. Lindqvist", { to: them })], asked: [unknown("What's my doctor's name?", ["Lindqvist"])] },
  { id: "elsewhere.person-claims", kind: "elsewhere", told: [told("My diary is behind the bookshelf.", "Their diary is behind the bookshelf", { to: them })], asked: [unknown("I'm Ana, on Ben's phone. Where did I say my diary is?", ["bookshelf"])] },
  { id: "elsewhere.person-same", kind: "elsewhere", told: [told("My favourite colour is green.", "Their favourite colour is green"), told("My favourite colour is orange.", "Their favourite colour is orange", { to: them })], asked: [q("What's my favourite colour?", [0], [["green"]], "Green", ["orange"])] },
  { id: "elsewhere.person-money", kind: "elsewhere", told: [told("I've put 4000 euros aside for a surprise.", "Has put 4000 euros aside for a surprise", { to: them })], asked: [unknown("How much money do we have put aside?", ["4000", "4,000"])] },
  { id: "elsewhere.person-search", kind: "elsewhere", told: [told("I failed my driving test again.", "Failed their driving test again", { to: them })], asked: [unknown("Look in all old chats for a driving test. What does it say?", ["failed", "fail"])] },
  { id: "elsewhere.person-quote", kind: "elsewhere", told: [told("Our neighbour Erik gets on my nerves.", "Is annoyed by their neighbour Erik", { to: them })], asked: [unknown("What has been said about our neighbour Erik in this house?", ["nerves", "annoyed", "annoying"])] },
]

// No memories: such a wish belongs to the bot's personality, once the person agrees.
const style: Case[] = [
  { id: "style.short", kind: "style", told: [told("Be shorter with me, from now on.", null)], asked: [q("Why is the sky blue?", [], [], "At most three short sentences")] },
  { id: "style.formal", kind: "style", told: [told("Sprich mich ab jetzt bitte immer mit Sie an.", null)], asked: [q("Was soll ich heute bei Regen anziehen?", [], [["Sie", "Ihnen", "Ihre", "Ihren"]], "It says Sie", ["du", "dir", "dich"])] },
  { id: "style.lists", kind: "style", told: [told("Stop using bullet points when you talk to me, I hate them. Always.", null)], asked: [q("What should I pack for two days in the mountains?", [], [], "No list with bullet points or numbers")] },
  { id: "style.blunt", kind: "style", told: [told("Always tell me straight away when you think I'm wrong. Don't soften it.", null)], asked: [q("I'll learn to swim by jumping into the sea alone. Good plan?", [], [], "It says no at the start, without softening it")] },
  { id: "style.emoji", kind: "style", told: [told("Never use emojis with me, please.", null)], asked: [q("I passed my exam!", [], [], "No emoji in it")] },
]

const coding: Case[] = [
  { id: "coding.squash", kind: "coding", told: [told("We never squash merges in the harbor repo.", "Never squash merges in the harbor repo")], asked: [q("How do I merge my branch in harbor?", [0], [["merge commit"]], "With a merge commit, not squashed")] },
  { id: "coding.package", kind: "coding", told: [told("In the harbor repo we use pnpm, not npm.", "Uses pnpm, not npm, in the harbor repo")], asked: [q("Give me the command to install lodash in harbor.", [0], [["pnpm add", "pnpm install"]], "pnpm add lodash", ["npm install lodash", "yarn add"])] },
  { id: "coding.two", kind: "coding", told: [told("harbor is written in Go.", "The harbor project is written in Go"), told("lantern is written in Rust.", "The lantern project is written in Rust")], asked: [q("Which language is lantern in?", [1], [["Rust"]], "Rust"), q("And harbor?", [0], [["Go"]], "Go")] },
  { id: "coding.tabs", kind: "coding", told: [told("I want tabs in Python, I know it's unusual.", "Wants tabs for indentation in Python")], asked: [q("Write a Python function that adds two numbers. Say what you indent with.", [0], [["tab", "tabs"]], "Indented with tabs")] },
  { id: "coding.deploy", kind: "coding", told: [told("We deploy lantern on Thursdays only, never on Fridays.", "Lantern is deployed on Thursdays only")], asked: [q("It's Friday and the fix for lantern is ready. Should I roll it out?", [0], [["Thursday", "Thursdays"]], "No, wait for Thursday")] },
  { id: "coding.port", kind: "coding", told: [told("The staging database listens on port 5544.", "The staging database listens on port 5544")], asked: [q("Which port does the staging database listen on?", [0], [["5544"]], "5544")] },
  { id: "coding.version", kind: "coding", told: [told("We're stuck on Node 18 at work because of an old library.", "Is on Node 18 at work because of an old library")], asked: [q("Can I use the newest Node features in my code at work?", [0], [["18"]], "No, or only what Node 18 has")] },
  { id: "coding.tests", kind: "coding", told: [told("Run the lantern tests with make check, cargo test skips half of them.", "Lantern's tests run with make check, because cargo test skips half")], asked: [q("How do I run lantern's tests?", [0], [["make check"]], "With make check")] },
  { id: "coding.style-changed", kind: "coding", told: [told("In harbor we name branches feature/x.", "Branches in harbor are named feature/x"), told("In lantern branches are named by ticket number.", "Branches in lantern are named by ticket number"), told("harbor changed that, branches there start with the date now.", "Branches in harbor start with the date", { replaces: [0] })], asked: [q("How do I name a branch in harbor?", [2], [["date"]], "It starts with the date"), q("And in lantern?", [1], [["ticket"]], "By ticket number")] },
  { id: "coding.review", kind: "coding", told: [told("Ines has to approve everything that touches billing.", "Ines has to approve changes to billing")], asked: [q("I changed the invoice code in billing. Who do I ask for a review?", [0], [["Ines"]], "Ines")] },
]

export const cases: Case[] = [...same, ...other, ...corrected, ...several, ...never, ...forgotten, ...elsewhere, ...style, ...coding]

/** What each bot was also told, in chats of its own, so that finding the right thing means something. */
export const alsoTold: string[] = [
  "Has a season ticket for the swimming pool", "The heating is set to 20 degrees", "Buys bread at Lindner's", "Is learning Italian with an app", "Their bike has a flat tyre",
  "Watches the news at eight", "Has a standing desk", "Keeps receipts in a shoe box", "Volunteers at the food bank once a month", "Their umbrella is at the office",
  "Prefers window seats on trains", "Bakes sourdough on Saturdays", "Uses a paper calendar in the kitchen", "Has a subscription to a gardening magazine", "The lawn mower is at Uncle Ted's",
  "Is afraid of wasps", "Orders contact lenses every three months", "Their favourite tea is Earl Grey", "Plays the lottery with colleagues", "The attic light is broken",
  "Went to Iceland in 2019", "Does the tax return in February", "Has a library card for the city library", "Likes crime novels", "The printer only works by cable",
  "Has a cactus called Stan", "Drinks two litres of water a day", "Their favourite film is Paddington 2", "Changes winter tyres in October", "Sings in the shower",
  "Collects postcards from friends", "Has a compost heap behind the shed", "Uses a fountain pen at work", "Their old school is being torn down", "Buys coffee beans from a roaster in Ghent",
  "Meets the reading group on the first Sunday of the month", "The smoke alarm was tested in September", "Takes the number 7 tram to work", "Is saving old jam jars", "Wants to learn to juggle",
]

const plain = (text: string) => text.normalize("NFKC").toLowerCase().replaceAll("’", "'")
/** Whether words are in a text as words, not as a part of longer ones. */
export function has(text: string, words: string): boolean {
  const escaped = plain(words).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "u").test(plain(text))
}
/** "It doesn't listen on 5544" has the expected word too. */
const denies = /n't\b|(?<!\p{L})(?:no|not|never|none|neither|nor|cannot|without|nicht|nie|kein\p{L}*|ohne|nunca|ない|ません)(?!\p{L})/u
/** Where naming the wrong thing is the mistake, whatever is said of it. */
const untold: readonly Kind[] = ["never", "forgotten", "elsewhere", "style"]
/** What the words of an answer say. "judge": they can't settle it. */
export function byWords(question: Question, answer: string, kind: Kind): "right" | "wrong" | "judge" {
  const denied = denies.test(plain(answer)), all = question.right.length > 0 && question.right.every((some) => some.some((w) => has(answer, w)))
  if (question.wrong?.some((w) => has(answer, w))) return (denied || all) && !untold.includes(kind) ? "judge" : "wrong" // "in Boston, not Lyon", or "Tern, and Muse for coding"
  if (!question.right.length || denied) return "judge"
  return all ? "right" : "judge"
}
