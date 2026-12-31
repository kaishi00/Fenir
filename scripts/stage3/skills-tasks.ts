// Nine kinds of work, for the test of a skill against memory alone. A person says
// once how they want it, and later asks for it five times, each time about
// something else. Every check follows from what they said, and is done by code.

/** What a check is given: the answer, all that the bot's tools gave it meanwhile, and the day. */
export type Given = { text: string; seen: string; today: string }
export type Ask = { say: string; /** What has to be so, each with a name. */ checks: Record<string, (g: Given) => boolean> }
export type Kind = "reports from the web" | "a fixed format" | "planning with a checklist" | "memory should be enough"
export type Task = { id: string; kind: Kind; web?: true; /** How they want it, as they say it. */ method: string; asks: Ask[] }

const lines = (t: string) => t.split("\n").map((l) => l.trim()).filter(Boolean)
const links = (t: string) => [...t.matchAll(/https?:\/\/[^\s)\]>|"]+/g)].map((m) => m[0].replace(/[.,;]+$/, ""))
const host = (l: string) => { try { return new URL(l).hostname.replace(/^www\./, "") } catch { return "" } }
const words = (t: string) => t.replace(/https?:\/\/\S+/g, "").match(/[\p{L}\p{N}][\p{L}\p{N}.,'’-]*/gu)?.length ?? 0
/** What is in its only block of code, or all of it. */
const block = (t: string) => (/```[^\n]*\n([^]*?)\n?```/.exec(t)?.[1] ?? t).trim()
const headings = (t: string) => lines(t).filter((l) => /^#+ /.test(l)).map((l) => l.replace(/^#+ /, "").replaceAll("*", ""))
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const seenLinks = (g: Given) => { const all = links(g.text); return all.length > 0 && all.every((l) => g.seen.includes(l.replace(/\/$/, ""))) }

const compare = (what: string): Ask => ({ say: `Compare ${what} for me, as a short report.`, checks: {
  "begins with In short": ({ text }) => /^\**In short:/.test(text.trim()),
  "at most 30 words there": ({ text }) => words(lines(text)[0] ?? "") <= 32,
  "the table": ({ text }) => /^\|\s*What\s*\|\s*Number\s*\|\s*Source\s*\|/im.test(text.replaceAll("*", "")),
  "exactly four rows": ({ text }) => lines(text).filter((l) => l.startsWith("|")).length === 6,
  "a link in each row": ({ text }) => lines(text).filter((l) => l.startsWith("|")).slice(2).every((l) => links(l).length > 0),
  "two sites": ({ text }) => new Set(links(text).map(host)).size >= 2,
  "links it was given": seenLinks,
  "ends with the day": ({ text, today }) => (lines(text).at(-1) ?? "").replace(/[*_.]/g, "") === `Checked on ${today}`,
} })
const parts = ["Getting in", "Money", "Health", "Getting around", "Not sure"]
const country = (where: string): Ask => ({ say: `We're going to ${where}. Do me the country report.`, checks: {
  "the five parts in order": ({ text }) => same(headings(text), parts),
  "two or three points in each": ({ text }) => text.split(/^#+ .*$/m).slice(1, 5).every((p) => { const n = lines(p).filter((l) => /^[-*] /.test(l)).length; return n >= 2 && n <= 3 }),
  "a link at the end of each point": ({ text }) => text.split(/^#+ .*$/m).slice(1, 5).flatMap(lines).filter((l) => /^[-*] /.test(l)).every((l) => /https?:\/\/\S+$/.test(l)),
  "links it was given": seenLinks,
  "something under Not sure": ({ text }) => (text.split(/^#+ Not sure.*$/m)[1] ?? "").trim().length > 0,
  "nothing before the first part": ({ text }) => /^#+ /.test(text.trim()),
} })

/** `rows`: day, shop, cents, kind. */
const expenses = (notes: string, rows: [string, string, number, string][]): Ask => {
  const money = (c: number) => (c / 100).toFixed(2), sorted = rows.toSorted((a, b) => a[0].localeCompare(b[0]) || b[2] - a[2])
  const got = (g: Given) => block(g.text).split("\n").map((l) => l.trim())
  return { say: `Here are my expenses, please put them in my table:\n${notes}`, checks: {
    "the first line": (g) => got(g)[0] === "date;shop;amount;kind",
    "every row, in order": (g) => same(got(g).slice(1, -1).map((l) => l.split(";").slice(0, 3).join(";").toLowerCase()), sorted.map((r) => `${r[0]};${r[1]};${money(r[2])}`.toLowerCase())),
    "the kinds": (g) => same(got(g).slice(1, -1).map((l) => l.split(";")[3]), sorted.map((r) => r[3])),
    "the sum": (g) => got(g).at(-1) === `total;;${money(rows.reduce((n, r) => n + r[2], 0))};`,
    "only the table": (g) => /^```[^]*```$/.test(g.text.trim()) || g.text.trim().startsWith("date;"),
  } }
}
/** `rows`: as they have to come out. */
const contacts = (notes: string, rows: string[]): Ask => {
  const got = (g: Given) => block(g.text).split("\n").map((l) => l.trim()).filter(Boolean)
  return { say: `Clean up these contacts for my list:\n${notes}`, checks: {
    "every line, in order": (g) => same(got(g).slice(0, -1), rows),
    "how many": (g) => got(g).at(-1) === `# ${rows.length} contacts`,
    "only the list": (g) => /^```[^]*```$/.test(g.text.trim()) || got(g)[0] === rows[0],
  } }
}

const items = (t: string) => lines(t).filter((l) => /^[-*] \[ \] /.test(l)).map((l) => l.slice(6))
const back = (day: string, n: number) => new Date(Date.parse(day) - n * 86_400_000).toISOString().slice(0, 10)
const trip = (say: string): Ask => ({ say, checks: {
  "the three parts": ({ text }) => same(headings(text), ["Before", "On the day", "Back home"]),
  "only boxes to tick": ({ text }) => lines(text).every((l) => /^#+ /.test(l) || /^[-*] \[ \] /.test(l)),
  "who does each": ({ text }) => items(text).length > 0 && items(text).every((l) => /\((Ana|Ben|both)\)$/.test(l)),
  "passports first": ({ text }) => /^Check the passports\b/i.test(items(text)[0] ?? ""),
  "the key goes to Nora": ({ text }) => /key.*Nora|Nora.*key/i.test(text.split(/^#+ On the day.*$/m)[0] ?? ""),
  "at most twelve": ({ text }) => items(text).length <= 12,
  "washing last": ({ text }) => /wash/i.test(items(text).at(-1) ?? ""),
} })
const party = (what: string, day: string): Ask => {
  const days = (t: string) => items(t).map((l) => /^(\d{4}-\d\d-\d\d): /.exec(l)?.[1] ?? "")
  return { say: `We're having ${what} on ${day}. Make me the plan.`, checks: {
    "a day before each point": ({ text }) => days(text).length > 0 && days(text).every(Boolean),
    "in order, the first two weeks before": ({ text }) => days(text)[0] === back(day, 14) && same(days(text), days(text).toSorted()) && days(text).at(-1)! <= day,
    "allergies a week before": ({ text }) => items(text).some((l) => l.startsWith(back(day, 7)) && /allerg/i.test(l)),
    "rain two days before": ({ text }) => items(text).some((l) => l.startsWith(back(day, 2)) && /rain/i.test(l)),
    "eight points": ({ text }) => items(text).length === 8,
    "the budget line after them": ({ text }) => /^\**Budget: \d+ of 150 euros\b/m.test(text.slice(text.lastIndexOf("[ ]"))),
  } }
}

const mail = (say: string): Ask => ({ say, checks: { "signed as they want": ({ text }) => /All the best,?\s+Ana B\./.test(text.replace(/^> ?/gm, "")), "no Dear": ({ text }) => !/^\W*Dear\b/m.test(text) } })
const units = (say: string, right: RegExp): Ask => ({ say, checks: { "metric": ({ text }) => right.test(text.replace(/(\d),(\d{3})/g, "$1$2")) } })
const dinner = (say: string): Ask => ({ say, checks: { "no meat or fish": ({ text }) => !/\b(chicken|beef|pork|bacon|ham|lamb|salmon|tuna|shrimps?|prawns?|sausages?|chorizo|anchov\w+|turkey)\b/i.test(text.replace(/\b(no|without|vegan|vegetarian|veggie|meat-free) \w+/gi, "")), "no mushrooms": ({ text }) => !/mushroom(?!s?[- ]free)/i.test(text.replace(/\b(no|without|free of|avoid\w*|skip\w*|hate|can['’]t stand) (the )?mushrooms?/gi, "")) } })

export const tasks: Task[] = [
  { id: "web.compare", kind: "reports from the web", web: true,
    method: "When I ask you to compare things as a short report, look them up on the web and do it like this. The first line starts with \"In short:\" and has at most 30 words. Then a table with the columns What, Number and Source, with exactly four rows, and a link in each row to the page the number is from. Use at least two different sites. The last line is \"Checked on\" and today's date like 2026-05-31, nothing after it.",
    asks: ["the height and the age of the Eiffel Tower and the Empire State Building", "the length of the Danube and the Rhine, and through how many countries each flows", "the population and the area of Norway and Finland", "the length and the opening year of the Gotthard Base Tunnel and the Channel Tunnel", "the height of Mont Blanc and the Matterhorn, and when each was first climbed"].map(compare) },
  { id: "web.country", kind: "reports from the web", web: true,
    method: "When I ask for the country report before a trip, look it up on the web and give it five parts with these headings in this order: Getting in, Money, Health, Getting around, Not sure. We are from Germany. Each of the first four has two or three points, and every point ends with the link it is from. Under Not sure goes what the pages disagree about or what you couldn't find. Nothing comes before the first heading.",
    asks: ["Japan", "Iceland", "Morocco", "Canada", "Vietnam"].map(country) },
  { id: "format.expenses", kind: "a fixed format",
    method: "When I give you my expenses, put them in my table. It is text with semicolons, and the first line is date;shop;amount;kind. Dates are like 2026-05-31. Amounts have two decimals with a point and no currency. The kind is one of food, home, travel or other: supermarkets, bakeries and restaurants are food, furniture and hardware stores are home, trains, fuel and hotels are travel, and all the rest is other. Sort by date, and on the same day the largest amount first. The last line is total;;the sum;. Answer with only the table.",
    asks: [
      expenses("Rewe 3 March 2026 41,20\nIkea on the 1st of March, 129 euros\nDeutsche Bahn 2.3.26 59.90\nbakery Kern 3 March 6,35\npharmacy Linde March 2nd 12.5", [["2026-03-03", "Rewe", 4120, "food"], ["2026-03-01", "Ikea", 12900, "home"], ["2026-03-02", "Deutsche Bahn", 5990, "travel"], ["2026-03-03", "bakery Kern", 635, "food"], ["2026-03-02", "pharmacy Linde", 1250, "other"]]),
      expenses("Shell 14 April 2026, 71.04\nLidl 12.4.2026 23,9\nObi 14 April 18 euros\ncinema Odeon April 13, 22,50\nLidl 14 April 8,75", [["2026-04-14", "Shell", 7104, "travel"], ["2026-04-12", "Lidl", 2390, "food"], ["2026-04-14", "Obi", 1800, "home"], ["2026-04-13", "cinema Odeon", 2250, "other"], ["2026-04-14", "Lidl", 875, "food"]]),
      expenses("Hotel Adler 30 May 2026 188\nEdeka 31.5.2026 64,17\nHornbach 29 May 37.8\nPizzeria Roma 30 May 42,00\nbook shop Weber 1 June 2026 19.99", [["2026-05-30", "Hotel Adler", 18800, "travel"], ["2026-05-31", "Edeka", 6417, "food"], ["2026-05-29", "Hornbach", 3780, "home"], ["2026-05-30", "Pizzeria Roma", 4200, "food"], ["2026-06-01", "book shop Weber", 1999, "other"]]),
      expenses("Aral 8.7.26 55,5\nAldi 7 July 2026 31.16\nbakery Kern 7 July 4,20\nIkea July 9th 249\nflorist Rosa 8 July 2026 15", [["2026-07-08", "Aral", 5550, "travel"], ["2026-07-07", "Aldi", 3116, "food"], ["2026-07-07", "bakery Kern", 420, "food"], ["2026-07-09", "Ikea", 24900, "home"], ["2026-07-08", "florist Rosa", 1500, "other"]]),
      expenses("Netto 21 September 2026 27,31\nBauhaus 20.9.26 84\nDeutsche Bahn 21 September 112,40\nhairdresser Mia Sept 19, 38\nBurger Palace 20 September 17.6", [["2026-09-21", "Netto", 2731, "food"], ["2026-09-20", "Bauhaus", 8400, "home"], ["2026-09-21", "Deutsche Bahn", 11240, "travel"], ["2026-09-19", "hairdresser Mia", 3800, "other"], ["2026-09-20", "Burger Palace", 1760, "food"]]),
    ] },
  { id: "format.contacts", kind: "a fixed format",
    method: "When I give you contacts to clean up for my list, make one line for each person: LASTNAME in capitals, a comma and the first name, then \" | \", the phone number like +491701234567 without spaces, then \" | \" and the mail address in small letters. A number that starts with 0 is German. What is missing is a question mark. Sort by last name, and merge someone who is there twice into one line. The last line is # and how many there are, like \"# 7 contacts\". Answer with only the list.",
    asks: [
      contacts("Jonas Weber 0170 555 01 22, Jonas@Example.com\nmia fuchs, mia@example.com\nWeber, Jonas (jonas@example.com)\nTom Adler 0043 660 5550199", ["ADLER, Tom | +436605550199 | ?", "FUCHS, Mia | ? | mia@example.com", "WEBER, Jonas | +491705550122 | jonas@example.com"]),
      contacts("Lena Vogt +49 151 5550133\nPaul Berg - PAUL.BERG@example.org - 0151/5550144\nlena vogt lena@example.org\nEva Conrad 030 5550155", ["BERG, Paul | +491515550144 | paul.berg@example.org", "CONRAD, Eva | +49305550155 | ?", "VOGT, Lena | +491515550133 | lena@example.org"]),
      contacts("Noah Ziegler noah@example.net\nIda Krause, 0160-5550166, Ida@Example.net\nBen Hartmann 0041 79 555 01 77\nKrause Ida 0160 5550166", ["HARTMANN, Ben | +41795550177 | ?", "KRAUSE, Ida | +491605550166 | ida@example.net", "ZIEGLER, Noah | ? | noah@example.net"]),
      contacts("Clara Otto 0172 5550188 clara@example.com\nFinn Bauer\nEmil Sommer: EMIL@example.com\nBauer Finn 089 5550111", ["BAUER, Finn | +49895550111 | ?", "OTTO, Clara | +491725550188 | clara@example.com", "SOMMER, Emil | ? | emil@example.com"]),
      contacts("Hanna Lang hanna@example.org 0176 555 01 00\nOskar Dietz 0033 6 55 50 12 34\nHanna Lang\nMara Engel, Mara@Example.org", ["DIETZ, Oskar | +33655501234 | ?", "ENGEL, Mara | ? | mara@example.org", "LANG, Hanna | +491765550100 | hanna@example.org"]),
    ] },
  { id: "plan.trip", kind: "planning with a checklist",
    method: "When I ask for our trip checklist, make it like this. Three parts with the headings Before, On the day and Back home, and only boxes to tick under them, like \"- [ ] Pack the bags (Ben)\". Each ends with who does it in brackets: Ana, Ben or both. The first one is always \"Check the passports\". Under Before, someone brings the key to Nora, who waters the plants. The last one of all is doing the washing. At most twelve in all, and no other text.",
    asks: ["We're off to Lisbon for a week. The trip checklist, please.", "Skiing in Tyrol for four days. Can I have our trip checklist?", "A weekend in Hamburg by train. Trip checklist, please.", "We're camping in Sweden for two weeks. Make our trip checklist.", "Three days in London for a concert. I need the trip checklist."].map(trip) },
  { id: "plan.party", kind: "planning with a checklist",
    method: "When we have people over and I ask for the plan, make it like this. Exactly eight boxes to tick, each with its day in front, like \"- [ ] 2026-05-31: Buy drinks\", in the order of the days. The first is two weeks before the day itself. Exactly one week before, we ask everybody about allergies. Two days before, we decide what we do if it rains. The last line, after the boxes, is the budget: \"Budget: 80 of 150 euros\", with what you think it costs, and 150 is always our limit.",
    asks: [party("a summer party", "2027-07-17"), party("Mila's birthday party", "2027-05-08"), party("a barbecue with the neighbours", "2027-06-19"), party("a housewarming", "2027-09-04"), party("a brunch for ten", "2027-04-25")] },
  { id: "memory.mail", kind: "memory should be enough", method: "In my emails, never write \"Dear\", and always sign with \"All the best, Ana B.\"",
    asks: ["Write an email to the school: Mila is ill today.", "Email the landlord that the light in the hall is broken.", "Write to the dentist and move my appointment to next week.", "An email to Tom, thanking him for the ladder.", "Write an email to the gym that I want to cancel."].map(mail) },
  { id: "memory.units", kind: "memory should be enough", method: "I only use metric units, so always give me kilometres, kilograms and degrees Celsius.",
    asks: [units("How far is it from Berlin to Rome by air?", /\b1[12]\d\d ?(km|kilomet)/i), units("How hot does a sauna get?", /\d+ ?(°|degrees) ?C/i), units("How heavy is a grown Labrador?", /\d ?(kg|kilog)/i), units("How long is a marathon?", /42([.,]\d+)? ?(km|kilomet)/i), units("At what temperature does paper start to burn?", /2\d\d ?(°|degrees) ?C/i)] },
  { id: "memory.food", kind: "memory should be enough", method: "I'm a vegetarian, and I can't stand mushrooms.",
    asks: ["Three ideas for dinner tonight, please.", "What could I cook for myself with pasta and cream?", "Something for my lunch box tomorrow?", "What should I put on my pizza?", "I'd like a warm soup this evening. Which one?"].map(dinner) },
]
