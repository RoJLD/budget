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
| À valider | lines no rule settled, the most frequent merchant first; one choice settles the line and offers a rule |
| Mois | spent against budget by category; an overrun is said in words, not by colour alone |
| Lignes | every line, filtered by month, account and label |
| Importer | a statement is previewed, then confirmed; each past import can be undone whole |
| Comptes | the accounts and their compartment (personal or professional) |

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

## 5. Categorising (planned)

- Rules run in order and the first match wins. A choice made by hand is never overwritten by a rule.
- A transfer between the user's own accounts is proposed as a pair and leaves the totals once confirmed.
- A refund reduces the category it refunds.

## 6. Privacy

- Served on 127.0.0.1 only. API answers are `no-store`, so the browser keeps none of them.
- Logs never hold a label or an amount. An IBAN found in a label is cut to its last four characters before storage.
- The `data/` folder is ignored by git. Tests and fixtures hold invented data only.

## 7. Slices

| # | Slice | State |
|---|---|---|
| 1 | Accounts, OFX and CSV import with preview and undo, the list of lines | built |
| 2 | Categories, rules, À valider, transfers, refunds, payment service matching | planned |
| 3 | Monthly budgets, the Mois screen, split lines | planned |
| 4 | Monthly totals sent to the owner's other apps, backup and restore | planned |
