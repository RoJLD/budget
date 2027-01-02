# Changelog

## Unreleased

### Changed

- The « Comptes » tab says when the data was last copied on this computer, by whom and where; an old copy, or none, is said as a
  trouble (kit 0.115.1).
- The kit is 0.114.0 (0.100.1 before): it asks before an app gives its data to another one.
- The kit is 0.100.1 (0.79.2 before). An app opened by its icon just as an update ends keeps its server: before, it could no longer be
  opened, stopped or updated until the computer restarted.
- The kit is 0.79.2 (0.59.0 before) and comes from its public repo, app-kit: `node setup.mjs --apply` needs no address any more. On a
  computer already set up, `update` still asks the former address, which does not have this version. Once: `node tools/app.mjs copy`,
  `node tools/app.mjs stop`, `git pull`, then `node setup.mjs --apply`. Later updates work as before.
- The copies of the data now go to `~/.brain/app-copies/budget/`, outside the app's folder. Those made before are in
  `data/backups/`, and go after 14 days.
- An app not linked to the hub asks GitHub for a new version when it starts, then once a day. It sends nothing of your data, and
  takes nothing by itself: `node tools/app.mjs update` says what is new.
- For the tests, `BUDGET_FILE` names another file than `data/budget.db`: the one that clicks everywhere no longer writes in it.
- The kit is 0.59.0: on a phone, tabs wrap onto a second line, where the last ones could be hidden past the edge. On a computer
  already set up, `node tools/app.mjs update --apply` takes it.
- With the kit 0.54.1, after an update, the page is all new, where the browser could keep part of the old one for hours. The
  first opening after this update can still show the old page.
- With the kit 0.54.0 (0.47.1 before), the server refuses a request over 32 MiB before reading it, a write sent by another
  site, and a visitor's address it cannot trust. On a computer already set up, `node tools/app.mjs update --apply` takes it.
- The copies of the data (`data/backups/`) are readable by their owner alone on Linux and macOS, the ones made before
  too once a `tools/app.mjs` command has run. Linking to a hub that has no file for this computer says which one to write.
- The data itself (`data/`) is closed to the machine's other users the same way, once the app starts or a command runs.
- `.github/dependabot.yml`: a weekly pull request for the CI's actions.

### Added

- « Prévision »: the balance of the next twelve months, from the averages of the statements, in a spreadsheet with Excel's functions, in
  French. The forecast is kept on this computer, and can be downloaded as an Excel file. The data file takes a new version at the
  first start; an older Budget then refuses to open it. The spreadsheet runs in a closed frame,
  without access to the rest of Budget nor to the internet. Until the kit allows that frame, the tab says that it is blocked.
- Categories and rules: « À valider » groups by merchant the lines no rule settled, with a guess; one choice settles them, and the
  next ones too. « Lignes » shows each line's category and changes it; « Règles » holds the rules and the categories.
- Transfers between two accounts are proposed as pairs, and leave the totals once confirmed.
- « Mois »: income, expenses and balance of a month, by category.
- The monthly totals are kept in a file for Patrimoine once its owner has allowed it, in « Mois »; « Comptes » cuts it, and the file
  is erased. No label, account or category. `HUB_DATA` alone no longer starts it. The data
  file takes a new version at the first start; an older Budget then refuses to open it.
- The page says that a new version is out, with what is new and « Mettre à jour et relancer », when the app is not linked to the hub.
- Installation without the hub: `setup.mjs` takes the kit `kit.json` names, then `tools/app.mjs` opens, updates (with a
  copy of the data and a way back), links to the hub and unlinks, the data where it is.
- Budget's look, « Billet » (`web/look.css`, `web/look.json`): the green of a banknote and a pink main button, by day and
  by night; the name and the tabs in a green bar; the titles in Zilla Slab, kept in `web/fonts/` (SIL Open Font License).
  The app keeps its own web manifest, for its green. Day or night is shared with the other apps of the same browser
  from kit 0.44.0 on.
- Accounts, named by the user; a name that looks like an account number is refused.
- Import of OFX (1.x and 2.x) and CSV statements: a preview first, then everything or nothing. The same file imported
  twice adds nothing, two identical operations of one day stay two lines, and an import can be undone.
- Lines already imported from a file of another format (same day, same amount) are shown as probable duplicates and
  left out unless asked for.
- The list of the lines, filtered by month, account and label, with the totals in and out.
- IBANs found in a label are reduced to their last four characters before anything is stored.
- CSV files with a payment service's or a neobank's French headings are read as published: pending and memo rows are
  ignored, and an odd quote in a label no longer makes a good file unreadable.
- An optional bank connection through Enable Banking, off until it is set up (`BANK-CONNECTION.md`): read only, a
  preview before anything is written. Its setting names the key's file. Not tried on the real service yet.
