# Household ledger: what comes next

The ledger works. These four modules are missing. The rules of the ledger hold for them:

- **Money is integer cents.** `src/money.js` has the helpers for reading and writing amounts and for dates.
- **Nothing throws.** A function that can fail gives `{ ok: true, value }` or `{ ok: false, error: { code, at } }`. Functions marked "plain" can't fail.
- **Input is never changed.**
- Dates are texts such as `2026-05-03`. All dates are plain calendar days, without time zones.
- No dependencies. One module per file in `src`, tests in `test`.

A transaction is `{ id, date, payee, cents, kind, category }`. `cents` is negative for what was paid. `kind` is `payment`, `income`, `refund` or `transfer`. `category` is a text or `null`.

## filter.js: `compile(text)`

Makes a function from what a person types to look for transactions. Gives `{ ok: true, value: (transaction) => boolean }`.

    amount < -50,00 and (payee ~ "rewe" or not category = groceries)

- Fields: `amount`, `payee`, `category`, `kind`, `date`.
- `amount` takes `=`, `!=`, `<`, `<=`, `>`, `>=` and a German amount without thousands dots or with them, `-1.234,56` or `50` (whole euros). `date` takes the same operators and a date `2026-05-03`, a month `2026-05` or a year `2026`. With a month or a year, `=` means within it, `!=` not within it, `<` before its first day, `<=` up to and including its last day, `>` after its last day, `>=` from its first day on.
- `payee`, `category` and `kind` take `=`, `!=` (whatever the case) and `~` (contains, whatever the case). Their value is a word without spaces, brackets or quotes, or a text in double quotes, in which `\"` is a quote and `\\` a backslash. `category = none` without quotes means that there is none. A transaction without a category is not equal to any text, and contains none.
- `not` binds tightest, then `and`, then `or`. Brackets as usual. The words `and`, `or`, `not` and the fields can be written in any case. Two conditions side by side without a word between them mean `and`.
- An empty text, or one of spaces only, fits everything.

Errors: `{ code: "syntax", at }`, where `at` is the position (from 0) of the first character of the first thing that can't stand there, or the length of the text if something is missing at its end. That holds for a value too: a value that its field doesn't take is wrong at its first character. A quote that never ends is wrong where it begins.

## merge.js: `merge(known, fresh)` (plain)

A bank export often overlaps with what is known already. Gives one list of all transactions, without counting any twice.

- Two are the same if `date`, `payee` (whatever the case), `cents` and `kind` are the same. The id doesn't matter, since the bank numbers anew each time.
- There can really be two or more of the same on one day, such as two coffees. If `known` has it `a` times and `fresh` `b` times, the result has it `max(a, b)` times.
- One that is in both is kept as it is in `known`, with its id and category. Where there are more in `fresh` than in `known`, the last ones in `fresh` are the new ones.
- A new one keeps its category, and gets a new id if its id is taken already in the result: the date, a dash and the smallest number from 1 that is free on that date.
- The result is ordered by date, then by the number after the last dash of the id, as a number.

## settle.js: `settle(balances)`

`balances` is an object from name to cents: positive for who gets money back, negative for who owes. Gives a list of payments `{ from, to, cents }` after which everyone is at 0, with **the fewest payments possible**. There are at most 12 people who aren't at 0. Ordered by `from`, then by `to`. If several lists are equally short, any of them is right. A payment is always more than 0, and nobody pays themselves. It has to answer within two seconds.

Errors: `bad-balance` if one isn't an integer (`at` is the name), `not-even` if they don't add up to 0 (`at: null`).

## dates.js: `nextDates(rule, from, n)`

When standing orders are due. Gives the first `n` dates on or after `from`, in order.

`rule` is `{ every, unit, start, day?, workday?, free? }`:

- `every`: an integer from 1 on. `unit`: `"week"` or `"month"`. `start`: the first date. Nothing is due before it.
- Weeks count from `start`: every so many weeks on its weekday.
- Months count from the month of `start`, on the `day` of the month, 1 to 31, or without `day` on the day of `start`. In a shorter month it is that month's last day, and in the next it is the wanted day again. If the day in the month of `start` is before `start`, that one isn't due, and the months are still counted from there.
- `workday`: `"before"` or `"after"`. A date on a Saturday, a Sunday or a day in `free` (a list of dates) moves to the nearest day before or after it that is none of these. Whether it is on or after `from`, and not before `start`, is decided by the date after it was moved. If two move to the same day, both count.

Errors, checked in this order: `bad-rule` (`at` is the name of the field: every, unit, start, day, workday, free), `bad-from` (`at: null`), `bad-count` if `n` isn't an integer of 0 or more (`at: null`).
