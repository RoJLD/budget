# Budget

A personal budget that stays on its owner's machine: bank statements imported by hand (OFX or CSV), kept in a local
SQLite file, shown on a local page in French. `SPEC.md` says what it does and what comes next, `CHANGELOG.md` what
changed.

## Tests

Node 24. The readers, the store and the API are tested without anything else from the project:

```bash
npm install --no-save --no-package-lock vitest@5.1.2 hono@4.13.23
npx vitest run tests/core.test.ts tests/db.test.ts tests/app.test.ts tests/banque.test.ts
```

The app itself runs on a private web kit (server, styles, service worker) that is installed beside these files and is
not published. `kit.json` declares it. This repo is therefore for reading, not for running the app.

## Data

Statements and the database live in `data/`, which git ignores: never commit one. Every example here is invented. A
new bank's CSV headings go in `src/core/csv.ts`, with a test.

An optional bank connection, off by default, sends requests to a third party: `BANK-CONNECTION.md`.

## Licence

All rights reserved, see `LICENSE`.
