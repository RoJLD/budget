# The bank connection (optional)

Budget reads statement files. As an option, it can also fetch the operations through
[Enable Banking](https://enablebanking.com/docs/faq/), a licensed open banking intermediary. It is off until its owner
sets it up, and the import of files works the same either way.

**Not tried on the real service yet.** The code follows the [API reference](https://enablebanking.com/docs/api/reference/)
and is tested against invented answers in that format. Even the intermediary's sandbox needs an account.

## What it does, and what it does not

- It reads operations. It asks for no balance, and the payment part of the API is not written.
- The operations pass through the intermediary's servers. With a file, they do not.
- Nothing is fetched by itself: the owner presses a button, sees a preview, then confirms.
- Only booked operations in euros are kept. Lines a file already brought are shown as probable duplicates.
- The account holder's name is not kept, and an account number is reduced to its last four characters.

## Conditions, as published on 2026-12-24

- The "restricted mode" is for one's own accounts, linked beforehand in the intermediary's control panel.
- A consent lasts as long as the bank allows, at most 180 days here, then has to be given again.
- Many banks allow four background reads a day. Budget sends no header claiming that the user is present, so its reads
  count as such. An import uses what the preview fetched and does not ask again.
- The full history is often available only for a short time after the consent, then the last 90 days.

## Setting it up

These steps are the owner's: they create an account, accept terms and handle a key.

1. Create the account and register an application, for account information only. Its return address must be `https`. No
   page has to answer there: the owner copies the address the browser shows. Whether the control panel accepts an
   address on `localhost` is not known. An address on someone else's site would show them the code, which is of no use
   without the key.
2. Link the accounts to the application in the control panel.
3. Save the private key where the machine keeps its secrets, readable by its owner only. Never in this folder.
4. Write `data/enable-banking.json`, which git ignores. `cle` is the key's file, an absolute path:

   ```json
   { "application": "the application's identifier", "retour": "https://the-return-address/", "cle": "/path/to/the/key" }
   ```

5. Restart Budget. « Récupérer depuis la banque » appears in the tab « Importer ». If it does not, the server's log
   says that the setting or the key is unreadable.

To stop: remove the connection in Budget, which ends the consent, then delete the two files.
