# Budget: specification

Where the everyday money goes each month, without tedious typing. Status: proposed, 2026-12-24.

## 1. Purpose

- For one person, on their own machine. Once a week, a quick pass over the lines the rules did not settle; once a
  month, a review.
- It works when at least 95 % of a month's lines are categorised without a correction and the review takes less than
  15 minutes.
- Out of scope: investments, a company's books, shared household accounts, and paying anything. Budget only reads.

## 2. Screens

| Screen | What it does |
|---|---|
| À valider | the pairs that look like a transfer, then the lines no rule settled, the most frequent merchant first; one choice settles a merchant's lines and offers a rule |
| Mois | income, expenses and balance by compartment, then by category. Planned: spent against budget, an overrun said in words, not by colour alone |
| Prévision | the balance at the end of each of the next twelve months, in a sentence, three figures and a chart, above the spreadsheet that computes it (§9) |
| Lignes | every line, filtered by month, account and label; its category, changed by hand |
| Règles | the rules in their order, a new one tried before it is written; the categories |
| Importer | a statement is previewed, then confirmed; each past import can be undone whole |
| Comptes | the accounts and their compartment (personal or professional); what other apps may read |

## 3. Data

Amounts are integers in cents, signed: an expense is negative. Everything is in one SQLite file, `data/budget.db`.
An account is a name; no IBAN, no login and no bank access. The schema and its versions are in `src/db.ts`.

## 4. Importing

- Formats: OFX (1.x and 2.x) and CSV. CSV columns are found by their headings, never by their position. What the
  reader chose is shown in the preview.
- A line's key is the bank's own reference when there is one, with the day and the amount. Otherwise it is the day,
  the amount, the label and the rank among identical lines of the file. So a file imported again adds nothing, and
  two identical coffees on one day stay two lines.
- An unreadable row blocks the import until the user accepts to leave it out. The import is then written whole or not
  at all.
- Euro only. A pending operation is ignored; a fee written beside a gross amount is added to the expense.
- A payment service's statement repeats purchases the bank already shows. Matching the two so they count once is
  planned; until then, import only the bank's side.

## 5. Categorising

- Rules run in order and the first match wins. A choice made by hand is never overwritten by a rule.
- A rule is a text, found from the start of a word without case, accents or punctuation, for money in, out or both. One made
  of the bank's own words alone (« virement », « carte ») is refused.
- A merchant is read in the label: what follows the bank's words, up to the first number. A category guessed from
  everyday words is shown for it, never applied by itself. Nothing is asked outside the app.
- A transfer between the user's own accounts is proposed as a pair (the same amount, two accounts, three days apart at
  most) and leaves the totals once confirmed. One whose other side is not in Budget is marked on its own line.
- A refund reduces the category it refunds.
- Undoing an import says how many choices made by hand go with it.

## 6. Privacy

- Served on 127.0.0.1 only. API answers are `no-store`, so the browser keeps none of them.
- Logs never hold a label or an amount. An IBAN found in a label is cut to its last four characters before storage.
- The `data/` folder is ignored by git. Tests and fixtures hold invented data only.

## 7. The totals told to Patrimoine

Only once the owner has allowed it, in the page (the kit's `links` piece: `budget` gives `budget/mois` to `patrimoine`): no
answer is a no, a yes writes the file at once, and a no erases it. The answer and the folder are in `~/.brain/app-links.json`.

`<that folder>/budget/shared/personal/budget/mois.json`, the kit's feed format 1: `v`, `topic` (`budget/mois`), `owner`
(`budget`), `usage` (`personal`), `written_at` (UTC), `records`. One record per month and compartment:

| Key | What |
|---|---|
| `month`, `compartment` | `2026-11`, `perso` or `business` |
| `currency` | always `EUR`: every amount is already in euros |
| `income`, `expenses`, `net` | the month without the confirmed transfers; `expenses` is positive, refunds taken off (negative if they exceed it); `net` is income less expenses |
| `complete` | `true` when the month is over, all its lines are settled, and each account it has lines of has a later one |

- A reader leaves a month with `complete: false` out of its averages: it will change. Until a line is settled, its sign
  says whether it is income or an expense. `complete` cannot see a gap between two statements, nor an account never imported.
- An account's last month stays incomplete until a later line comes.
- The records are all there is: a month not there has no line. The file is first written once there is one, then replaced
  whole at each change; one of a higher `v` is never overwritten.

## 8. Slices

| # | Slice | State |
|---|---|---|
| 1 | Accounts, OFX and CSV import with preview and undo, the list of lines | built |
| 2 | Categories, rules, À valider, transfers, refunds, the month's totals and their file for Patrimoine | built |
| 3 | The twelve-month forecast, in a spreadsheet | built; its tab says that the spreadsheet is blocked until the kit gives its closed frame a policy of its own |
| 4 | Payment service matching, monthly budgets by category, split lines | planned |
| 5 | Backup and restore | planned |

## 9. The forecast

`design/prevision-maquette.png` is the mockup the owner accepted, on invented data: the screen keeps its colours, words and shapes.

- The averages come from the personal accounts: the last six complete months at most, without the transfers. With no complete
  month they use the finished ones and say they are provisional. Lines without a category are in « Entrées à valider » or
  « Sorties à valider ». A large expense already paid raises its category's average: « Ta valeur » corrects it.
- The workbook has two sheets. « Prévision » has a row per category and a column per month. « Hypothèses » holds the opening
  balance, the reserve, the change in income and prices, each average, the owner's own value beside it, and the expenses planned once.
  Every sum is a formula of the workbook; the page only reads its results, through a hidden sheet whose references follow a row
  that moves.
- At each opening the averages are written again. « Ta valeur » and the rest are never touched; a category not seen before gets its row.
- One forecast is kept, as an .xlsx in `data/budget.db`, a second after each change. A change made in another window is refused, never
  overwritten. A workbook that no longer reads is kept until the owner starts again.
- Saved by this engine, an .xlsx loses the charts and the Excel tables it may hold: Budget writes only workbooks of its own,
  never a file of the owner's.
- The engine and its grid are IronCalc (MIT or Apache-2.0), served by the app from `web/ironcalc/`, at a fixed version;
  `node scripts/ironcalc/build.mjs` makes that folder again.
- That code runs in a closed frame, `web/tableur/index.html`: a sandbox without an origin, which reads neither the page nor the API,
  and sends nothing out. The page gives it the averages and the workbook, never a line of a statement, and checks what it answers.
  The frame alone runs WebAssembly, so it needs a policy of its own, which only the kit can set: `sandbox allow-scripts;
  default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self';
  connect-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'`. Every other page keeps the kit's strict one.
