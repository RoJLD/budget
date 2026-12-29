// The kit's own check of its pages, kept here because Budget has a store of its own beside the kit's: a click never empties
// what someone is typing. The app starts on two throwaway files, and every field is filled, every button clicked, in
// this machine's browser. Skipped where there is no Chrome, Chromium or Edge.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { findBrowser, probeApp } from "@hub/web-kit/testing/pages";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const env = { BUDGET_DB: "{tmp}/app.db", BUDGET_FILE: "{tmp}/budget.db" };
const examples = ["Compte exemple", "Livret exemple"].map((nom) => ({ path: "/api/comptes", body: { nom } }));

it.skipIf(!findBrowser())("a click never empties what is being typed", async () => {
  expect(await probeApp({ root, env, examples, pages: ["/"] })).toEqual([]);
}, 180_000);
