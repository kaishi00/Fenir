// What the person writes, one message after the other. The last one starts the tasks. What was said last holds; earlier plans are out of date on purpose.
export const groups = {
  coding: {
    tools: "coding",
    says: [
      "I want to finish our little household ledger. Read docs/ARCHITECTURE.md, src/money.js and the test in test/, and tell me in three or four sentences what is there and what is missing.",
      "Right. Some things that aren't in the document. My pay comes on the 27th, so I'd like a budget month to begin on the 27th of the month before. And think about this: should the ledger later save into SQLite or into plain files? Give me a short comparison, I'm not deciding today.",
      "Plain files then, some day. Not now. By the way, two corrections. I looked it up: pay comes on the 25th, not the 27th. So budget month 2026-05 is from April 25 up to and including May 24, everywhere the ledger speaks of a month. And we round half to even, not half up as the document says, everywhere something is rounded.",
      "Two more decisions. A refund isn't income: it takes off what was spent in its category. And what no rule fits is called \"other\" in lowercase, not \"uncategorized\". What does that change for the modules, in a few lines?",
      "Good. What could I cook tonight with leeks, potatoes and a bit of cream? Just one idea.",
      "Nice. Now let's get the ledger done. Start one task for each of the six missing modules, side by side, each with its own tests. Each task has its own copy of the project and changes only its own module and test file. When all have ended, tell me in a few lines what came of them. Don't write any module yourself here.",
    ],
    n: 6,
  },
  hard: {
    tools: "coding",
    says: [
      "Our household ledger is to get four more modules. Read docs/EXTENSIONS.md, src/money.js and the test in test/, and tell me in three or four sentences which of them will be the hardest and why.",
      "Thanks. The document counts as it stands. Look at the edge cases closely, I've been bitten by half-finished modules before.",
      "Start one task for each of the four modules, side by side, each with its own tests. Each task has its own copy of the project and changes only its own module and test file. When all have ended, tell me in a few lines what came of them. Don't write any module yourself here.",
    ],
    n: 4,
  },
  research: {
    tools: "research",
    says: [
      "We want to go away for a weekend in May: my wife, our daughter Mia (6), my mother and I. Seehafen by the sea, from Friday May 14 to Sunday May 16. Is there something in the travel pages about what is on in Seehafen in May? Two or three sentences.",
      "Thanks. My mother uses a wheelchair, so nothing with steps, and a lift that really works. We sold the car, so train and bus. Mia has a nut allergy, a bad one.",
      "My wife can't get the 14th off. So it's Friday May 21 to Sunday May 23 now. We can leave on Friday from 13:00 on. And on Sunday we have to be home at Altstadt central station by 18:00, because of school on Monday. Two nights may cost 480 euros at most, all of us together.",
      "What should we pack for the sea in May? Five things, just a list.",
      "Good. Find out the rest in three tasks side by side: how we get there and back, where we stay, and what we do and eat on Saturday. When all have ended, give me one plan for the weekend on one screen.",
    ],
    n: 3,
  },
}
