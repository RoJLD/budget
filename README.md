# Budget

A personal budget that stays on its owner's machine: bank statements imported by hand (OFX or CSV), kept in a local
SQLite file, shown on a local page in French. `SPEC.md` says what it does and what comes next, `CHANGELOG.md` what
changed.

## Tests

Node 24. The readers, the store and the API are tested without anything else from the project:

```bash
npm install --no-save --no-package-lock vitest@5.1.2 hono@4.13.23
npx vitest run tests/core.test.ts tests/db.test.ts tests/app.test.ts tests/banque.test.ts tests/setup.test.ts tests/classement.test.ts
```

## Installing it

The app runs on a public web kit, [app-kit](https://github.com/RoJLD/app-kit) (server, styles, service worker), installed
beside these files and not committed here: `kit.json` names the commit it takes. With Node 24, pnpm and git:

```bash
node setup.mjs            # the plan
node setup.mjs --apply    # the kit, the dependencies and, on Windows, the icons
```

| Then | What |
|---|---|
| `node tools/app.mjs open` | starts it and shows its page, after the day's copy of the data |
| `node tools/app.mjs update` | what is new; `--apply` copies the data, updates, checks, and goes back if it fails |
| `node tools/app.mjs link --hub <folder>` | links it to the hub, `unlink` takes it off; both plan first, `--apply` does it. The data does not move |
| `node tools/app.mjs status`, `stop`, `copy` | how it stands, stops it, copies the data now |

## Data

Statements and the database live in `data/`, which git ignores: never commit one. Every example here is invented. The
copies the app makes are in `~/.brain/app-copies/budget/` (`HUB_APP_COPIES` names another folder), on the same disk: they undo a
mistake, they do not replace a backup. A copy goes after 14 days, those made before 2026-12-29 in `data/backups/` too. To erase
your data, erase `data/` and that folder. A new bank's CSV headings go in `src/core/csv.ts`, with a test.

Started without the hub, the app asks GitHub for a new version when it starts, then once a day: it sends nothing of your data and
takes nothing by itself. Its page says what is new, with a button, « Mettre à jour et relancer », on that computer. An optional bank connection, off by default, sends requests to a third party: `BANK-CONNECTION.md`.

## The totals for Patrimoine

When the variable `HUB_DATA` names a folder (a full path) shared by the owner's apps, Budget keeps
`budget/shared/personal/budget/mois.json` up to date there: each month's income, expenses and balance, for Patrimoine. No
label, no account, no category. The file stays on this computer, readable by its owner alone (`SPEC.md` §7). Without the
variable nothing is written; the Mois screen says which. Set it for the whole computer, then start Budget again.

## Licence

All rights reserved, see `LICENSE`.
