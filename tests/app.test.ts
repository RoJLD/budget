import { describe, expect, it, vi } from "vitest";
import { createRoutes } from "../src/routes.ts";
import type { Apercu, Import, Ligne, Store } from "../src/store.ts";
import { BANQUE, bytes, compteOfx, memoryStore, ofx, operation } from "./helpers.ts";

function budget(store: Store = memoryStore()) {
  const app = createRoutes(store);
  const call = async <T = { error?: string }>(method: string, path: string, body?: unknown) => {
    const res = await app.request(path, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
    return { status: res.status, headers: res.headers, data: (await res.json()) as T };
  };
  const file = (text: string, more: object = {}) => ({ compte: 1, nom: "releve", contenu: Buffer.from(bytes(text)).toString("base64"), ...more });
  const lignes = async (query = "") => (await call<{ lignes: Ligne[]; total: number; entrees: number; sorties: number; mois: string[] }>("GET", `/api/lignes${query}`)).data;
  return { app, call, file, lignes };
}
async function withAccount() {
  const b = budget();
  expect((await b.call("POST", "/api/comptes", { nom: "Compte courant" })).status).toBe(201);
  return b;
}

describe("the API", () => {
  it("answers the hub's health check", async () => {
    const { status, data } = await budget().call("GET", "/api/health");
    expect([status, data]).toEqual([200, { ok: true, app: "budget" }]);
  });
  it("lets no answer with personal data be kept", async () => {
    const b = await withAccount();
    for (const path of ["/api/comptes", "/api/imports", "/api/lignes", "/api/lignes?mois=x"]) {
      expect((await b.call("GET", path)).headers.get("cache-control"), path).toBe("no-store");
    }
  });
  it("refuses a body another site's page could post", async () => {
    const res = await budget().app.request("/api/comptes", { method: "POST", headers: { "content-type": "text/plain" }, body: '{"nom":"X"}' });
    expect(res.status).toBe(400);
  });
  it("logs an internal error without the statement's words", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broken = { ...memoryStore(), comptes: () => Promise.reject(new Error("CAFE DU COIN -3,20")) };
    const { status, data } = await budget(broken).call("GET", "/api/comptes");
    expect([status, data.error]).toEqual([500, "Erreur interne."]);
    expect(JSON.stringify(log.mock.calls)).not.toContain("CAFE");
    log.mockRestore();
  });
});

describe("an account", () => {
  it("has a name of its own, never a number", async () => {
    const b = await withAccount();
    expect((await b.call("POST", "/api/comptes", { nom: " Compte  courant " })).status).toBe(409);
    expect((await b.call("POST", "/api/comptes", { nom: "" })).status).toBe(400);
    expect((await b.call("POST", "/api/comptes", { nom: "10278 0123 4567" })).status).toBe(400);
  });
  it("is removed once it holds no import", async () => {
    const b = await withAccount();
    const { data } = await b.call<{ id: string }>("POST", "/api/imports", b.file(BANQUE));
    expect((await b.call("DELETE", "/api/comptes/1")).status).toBe(409);
    await b.call("DELETE", `/api/imports/${data.id}`);
    expect((await b.call("DELETE", "/api/comptes/1")).status).toBe(200);
  });
});

describe("an import", () => {
  it("is previewed without writing, then written", async () => {
    const b = await withAccount();
    const { data } = await b.call<Apercu>("POST", "/api/imports/apercu", b.file(BANQUE));
    expect([data.nouvelles, data.connues, data.du, data.au]).toEqual([3, 0, "2026-11-02", "2026-11-15"]);
    expect((await b.lignes()).total).toBe(0);
    expect((await b.call("POST", "/api/imports", b.file(BANQUE))).status).toBe(201);
    const l = await b.lignes();
    expect([l.total, l.entrees, l.sorties, l.mois]).toEqual([3, 125000, -640, ["2026-11"]]);
  });
  it("adds nothing the second time, and only what is new from an overlapping file", async () => {
    const b = await withAccount();
    await b.call("POST", "/api/imports", b.file(BANQUE));
    expect((await b.call("POST", "/api/imports", b.file(BANQUE))).status).toBe(409);
    // The next export holds a third coffee of that day and a later line.
    const next = BANQUE.replace("15/11", "02/11/2026;02/11/2026;-3,20;;CAFE DU COIN;990,40\n15/11") + "20/11/2026;20/11/2026;-9,00;;LIVRE;2 231,40\n";
    const { data } = await b.call<{ nouvelles: number; connues: number }>("POST", "/api/imports", b.file(next));
    expect([data.nouvelles, data.connues]).toEqual([2, 3]);
    expect((await b.lignes()).total).toBe(5);
  });
  it("keeps two accounts apart", async () => {
    const b = await withAccount();
    await b.call("POST", "/api/comptes", { nom: "Autre" });
    await b.call("POST", "/api/imports", b.file(BANQUE));
    expect((await b.call("POST", "/api/imports", b.file(BANQUE, { compte: 2 }))).status).toBe(201);
    expect((await b.lignes("?compte=2")).total).toBe(3);
  });
  it("leaves out the probable duplicates of another format, unless asked", async () => {
    const b = await withAccount();
    await b.call("POST", "/api/imports", b.file(BANQUE));
    const same = ofx(compteOfx("1", operation("A", "20261102", "-3.20", "CB CAFE") + operation("B", "20261120", "-9.00", "LIVRE")));
    expect((await b.call<Apercu>("POST", "/api/imports/apercu", b.file(same))).data).toMatchObject({ nouvelles: 1, probables: 1 });
    const { data } = await b.call<{ nouvelles: number; ecartees: number }>("POST", "/api/imports", b.file(same));
    expect([data.nouvelles, data.ecartees]).toEqual([1, 1]);
    expect((await b.call("POST", "/api/imports", b.file(same, { avec_probables: true }))).status).toBe(201);
    expect((await b.lignes()).total).toBe(5);
  });
  it("writes nothing when a row is unreadable, until the user leaves it out", async () => {
    const b = await withAccount();
    const text = `${BANQUE}31/02/2026;;-1,00;;IMPOSSIBLE;\n`;
    expect((await b.call("POST", "/api/imports", b.file(text))).status).toBe(409);
    expect((await b.lignes()).total).toBe(0);
    expect((await b.call("POST", "/api/imports", b.file(text, { sans_refusees: true }))).status).toBe(201);
    expect((await b.lignes()).total).toBe(3);
  });
  it("offers the accounts of a file that holds several", async () => {
    const b = await withAccount();
    const text = ofx(compteOfx("00011111", operation("A", "20261102", "-1.00", "X")), compteOfx("00022222", operation("B", "20261103", "-2.00", "Y")));
    const { status, data } = await b.call<{ comptes: string[] }>("POST", "/api/imports/apercu", b.file(text));
    expect([status, data.comptes.length]).toEqual([409, 2]);
    expect((await b.call<Apercu>("POST", "/api/imports/apercu", b.file(text, { compte_fichier: 1 }))).data.nouvelles).toBe(1);
  });
  it("is undone whole, and can be made again", async () => {
    const b = await withAccount();
    await b.call("POST", "/api/imports", b.file(BANQUE));
    const [made] = (await b.call<{ imports: Import[] }>("GET", "/api/imports")).data.imports;
    expect((await b.call("DELETE", `/api/imports/${made?.id}`)).data).toEqual({ retirees: 3 });
    expect((await b.call("DELETE", `/api/imports/${made?.id}`)).status).toBe(404);
    expect((await b.lignes()).total).toBe(0);
    expect((await b.call("POST", "/api/imports", b.file(BANQUE))).status).toBe(201);
  });
  it("refuses an unknown account, an empty file and a file too large", async () => {
    const b = await withAccount();
    expect((await b.call("POST", "/api/imports/apercu", b.file(BANQUE, { compte: 9 }))).status).toBe(404);
    expect((await b.call("POST", "/api/imports/apercu", b.file(""))).status).toBe(400);
    expect((await b.call("POST", "/api/imports/apercu", b.file("x".repeat(9 * 1024 * 1024)))).status).toBe(413);
  });
});

it("the lines are filtered by month, account and text, a wildcard read as itself", async () => {
  const b = await withAccount();
  await b.call("POST", "/api/imports", b.file(BANQUE));
  expect((await b.lignes("?mois=2026-10")).total).toBe(0);
  expect((await b.lignes("?mois=2026-11&texte=cafe")).total).toBe(2);
  expect((await b.lignes("?texte=%25")).total).toBe(0);
  expect((await b.call("GET", "/api/lignes?mois=novembre")).status).toBe(400);
});
