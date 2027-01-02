// What Patrimoine may read, through the kit: nothing without an answer, the file after a yes, no file after a no. Bound to the
// kit: it runs where the kit is laid. The answers and the data are a throwaway folder's, never the owner's.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { linksRoutes, linkedRoot } from "@hub/web-kit/links/node";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app.ts";
import { ECHANGE } from "../src/partage.ts";
import { createRoutes } from "../src/routes.ts";
import { bytes, memoryStore } from "./helpers.ts";

let dir = "";
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "budget-")); vi.stubEnv("BRAIN_HOME", dir); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

const post = (app: { request: typeof fetch | ((path: string, init: RequestInit) => Response | Promise<Response>) }, path: string, body: object) =>
  app.request(`http://127.0.0.1:8920${path}`, { method: "POST", headers: { "content-type": "application/json", host: "127.0.0.1:8920", origin: "http://127.0.0.1:8920" }, body: JSON.stringify(body) });

it("writes the totals after a yes alone, and erases them after a no", async () => {
  const store = memoryStore();
  await store.ajouterCompte("Courant");
  const app = createRoutes(store, { api: null }, () => linkedRoot(ECHANGE));
  app.route("/", linksRoutes({ app: "budget", root: dir, env: {}, links: [{ ...ECHANGE, fromName: "Budget", toName: "Patrimoine", what: "x" }] }));
  const contenu = Buffer.from(bytes("Date;Libellé;Montant\n02/11/2026;EXEMPLE;-1,00\n")).toString("base64");
  const fichier = join(dir, "app-shared", "budget", "shared", "personal", "budget", "mois.json");

  expect((await post(app, "/api/imports", { compte: 1, nom: "a", contenu })).status).toBe(201);
  expect(existsSync(join(dir, "app-shared"))).toBe(false);
  expect((await post(app, "/api/app/links", { ...ECHANGE, allowed: true })).status).toBe(200);
  expect((JSON.parse(readFileSync(fichier, "utf8")) as { records: object[] }).records).toHaveLength(1);
  expect((await post(app, "/api/app/links", { ...ECHANGE, allowed: false })).status).toBe(200);
  expect(existsSync(fichier)).toBe(false);
  expect((await post(app, "/api/categories", { nom: "Exemple", sens: "depense" })).status).toBe(201);
  expect(existsSync(fichier)).toBe(false);
});

it("asks for that exchange alone", async () => {
  const res = await createApp().request("http://127.0.0.1:8920/api/app/links", { headers: { host: "127.0.0.1:8920" } });
  const { links } = (await res.json()) as { links: object[] };
  expect(links).toMatchObject([{ ...ECHANGE, state: "asked" }]);
});
