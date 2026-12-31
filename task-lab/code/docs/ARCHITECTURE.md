# Household ledger

A small library that turns bank statements into a monthly picture of what a household spends. It has no dependencies and no I/O: every function gets plain values and gives plain values. Node 22 or newer, ES modules, no build step.

## Rules for every module

- **Money is integer cents.** Never a float, never a string, except where text is read or written. `src/money.js` has the helpers. Use them instead of writing new ones.
- **Nothing throws.** A function that can fail gives `{ ok: true, value }` or `{ ok: false, error: { code, at } }`. `at` says where: a line number for text, an index for a list, otherwise `null`. A wrong type is an error too, not an exception. Functions marked "plain" below can't fail and give their value directly.
- **Input is never changed.** Give new objects and arrays.
- **Order is part of the result.** Lists of transactions are ordered by date, then by id. Lists of categories are ordered by name.
- **Dates are texts** such as `2026-05-03`. A month is `2026-05`.
- Rounding is half up.
- One module per file in `src`, with only the exports named here. Tests are in `test`, one file per module.

## A transaction

    { id, date, payee, cents, kind, category }

- `cents` is negative for what was paid and positive for what came in.
- `kind` is `payment`, `income`, `refund` or `transfer`. A transfer moves money between the household's own accounts and is never spending or income.
- `category` is a text or `null` while nobody has decided.

## Modules

### parse.js: `parseStatement(text)`

Reads the bank's export. The first line is `Date;Text;Amount;Type`. Fields are separated by semicolons and never quoted. `Date` is `DD.MM.YYYY`. `Amount` is in German format, such as `-1.234,56`. `Type` is `Lastschrift` or `Kartenzahlung` (payment), `Gehalt` (income), `Gutschrift` (refund) or `Umbuchung` (transfer). Empty lines are skipped. `id` is the date, a dash and the number of the transaction on that date in the file, from 1: `2026-05-03-1`. `category` is `null`. Payees lose spaces at both ends, and several spaces become one.

Errors: `bad-header` at line 1, and `bad-line` at the first line that has a wrong number of fields, an impossible date, a bad amount or an unknown type. Lines are counted from 1, empty ones included. A value that isn't a text is `bad-header` at line 1.

### categorize.js: `categorize(transactions, rules)` (plain)

`rules` is a list of `{ match, category }`. A rule fits if the payee contains `match`, whatever the case. If several fit, the longest `match` wins, and of equally long ones the first. A transaction that has a category keeps it. Without a rule it gets the category `uncategorized`. Transfers always stay `null`.

### split.js: `split(cents, weights)`

Shares an amount among people by weight, so that the parts add up exactly. Everyone gets their share rounded towards zero first. The cents left over go one each to those with the largest remainder, and of equal ones to the first. Works for negative amounts the same way, with the signs turned. Gives the parts in the order of the weights.

Errors: `bad-amount` if the amount isn't an integer (`at: null`), `bad-weights` if there are none, if one isn't a finite number of 0 or more (`at` is its index), or if all are 0 (`at: null`).

### recurring.js: `recurring(transactions)` (plain)

Finds what is paid again and again: payments to the same payee, whatever the case, in at least three budget months in a row, exactly one in each of them, where no amount is more than 10% away from the first one. Gives `{ payee, cents, months }`, with the payee and the amount of the newest one, and all months of that run in order. If a payee has several runs, only the newest counts. Ordered by payee.

### budget.js: `budget(transactions, limits, month)`

`limits` is an object from category to cents a month, as positive numbers. Gives one entry per category that has a limit or spending in that budget month: `{ category, spent, limit, percent, over }`. `spent` is positive. `limit` and `percent` are `null` without a limit. `percent` is a whole number. `over` is true if more was spent than the limit.

Errors: `bad-month` if it isn't a real month (`at: null`), `bad-limit` if a limit isn't a positive integer (`at` is the category).

### report.js: `report(transactions, month)`

A text for the family chat, one line each, joined with `\n`, no line break at the end:

    May 2026: 1.234,56 € spent, 3.000,00 € came in
    Per day: 41,15 €
    groceries: 512,30 €
    rent: 722,26 €

The categories are those with spending, the largest first, and of equal ones by name. Per day divides what was spent by the number of days in that budget month. A month with nothing in it gives only the line `May 2026: nothing yet`. A transaction without a category counts like one that no rule fits.

Error: `bad-month` (`at: null`).
