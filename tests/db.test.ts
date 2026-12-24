import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openDb } from "../src/db.ts";

let dir = "";
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "budget-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const add = "INSERT INTO comptes (nom, cree_le) VALUES (?, '2026-12-24')";

it("keeps its data when opened again", async () => {
  const file = join(dir, "budget.db");
  await openDb(file).run(add, ["Exemple"]);
  expect(await openDb(file).all("SELECT nom FROM comptes")).toEqual([{ nom: "Exemple" }]);
});

it("writes a batch whole or not at all", async () => {
  const db = openDb(":memory:");
  await expect(db.batch([{ sql: add, params: ["A"] }, { sql: add, params: ["A"] }])).rejects.toThrow("UNIQUE");
  expect(await db.all("SELECT nom FROM comptes")).toEqual([]);
  expect(await db.batch([{ sql: add, params: ["A"] }, { sql: add, params: ["B"] }])).toEqual([1, 1]);
});

it("refuses a file a newer version wrote", () => {
  const file = join(dir, "budget.db");
  new DatabaseSync(file).exec("PRAGMA user_version = 99");
  expect(() => openDb(file)).toThrow("newer version");
});
