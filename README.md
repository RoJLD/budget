# Budget

A personal budget that stays on its owner's machine: bank statements imported by hand (OFX or CSV), kept in a local
SQLite file, shown on a local page in French. `SPEC.md` says what it does and what comes next, `CHANGELOG.md` what
changed.

## Tests

Node 24. The readers, the store and the API are tested without anything else from the project:

```bash
npm install --no-save --no-package-lock vitest@5.1.2 hono@4.13.23
npx vitest run tests/core.test.ts tests/db.test.ts tests/app.test.ts tests/banque.test.ts tests/setup.test.ts
```

## Installing it

The app runs on a private web kit (server, styles, service worker), installed beside these files and not published:
`kit.json` names the commit it takes. Without access to that kit, this repo is for reading. With it, Node 24 and git:

```bash
node setup.mjs --kit <the kit's folder or git address>            # the plan
node setup.mjs --kit <the kit's folder or git address> --apply    # the kit, the dependencies and, on Windows, the icons
```

| Then | What |
|---|---|
| `node tools/app.mjs open` | starts it and shows its page, after the day's copy of the data |
| `node tools/app.mjs update` | what is new; `--apply` copies the data, updates, checks, and goes back if it fails |
| `node tools/app.mjs link --hub <folder>` | links it to the hub, `unlink` takes it off; both plan first, `--apply` does it. The data does not move |
| `node tools/app.mjs status`, `stop`, `copy` | how it stands, stops it, copies the data now |

## Data

Statements and the database live in `data/`, which git ignores: never commit one. Every example here is invented. The
copies the app makes are in `data/backups/`, on the same disk: they undo a mistake, they do not replace a backup. A
new bank's CSV headings go in `src/core/csv.ts`, with a test.

An optional bank connection, off by default, sends requests to a third party: `BANK-CONNECTION.md`.

## Licence

All rights reserved, see `LICENSE`.
