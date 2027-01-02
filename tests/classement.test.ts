import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRoutes } from "../src/routes.ts";
import type { Mois } from "../src/classement.ts";
import { marchand, paires, regleDe, suggestion, tropVague, type Regle } from "../src/core/classer.ts";
import { openDb } from "../src/db.ts";
import { partager } from "../src/partage.ts";
import { bytes, memoryStore } from "./helpers.ts";

let dir = "";
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "budget-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const csv = (...lignes: [string, string, string][]) => bytes(`Date;Libellé;Montant\n${lignes.map((l) => l.join(";")).join("\n")}\n`);
/** Two accounts on invented lines: a pay, groceries, a refund, a transfer, and December begun on both. */
async function rempli() {
  const store = memoryStore();
  await store.ajouterCompte("Courant");
  await store.ajouterCompte("Livret");
  await store.importer({ compte: 1, nom: "a", octets: csv(["02/11/2026", "CARTE 0211 SUPERMARCHE EXEMPLE 12", "-50,10"], ["09/11/2026", "CARTE 0911 SUPERMARCHE EXEMPLE 34", "-30,20"],
    ["10/11/2026", "AVOIR SUPERMARCHE EXEMPLE", "10,00"], ["28/11/2026", "VIR SALAIRE EXEMPLE SARL", "2000,00"], ["29/11/2026", "VIREMENT EPARGNE", "-300,00"], ["01/12/2026", "CAFE DU COIN", "-3,20"]) });
  await store.importer({ compte: 2, nom: "b", octets: csv(["30/11/2026", "VIREMENT RECU", "300,00"], ["02/12/2026", "INTERETS", "1,00"]) });
  const cat = Object.fromEntries((await store.categories()).map((c) => [c.nom, c.id])) as Record<string, number>;
  const novembre = async () => (await store.totaux()).find((m) => m.mois === "2026-11") as Mois;
  return { store, cat, novembre };
}
const en = (categorie: number | undefined) => ({ categorie: categorie ?? 0, virement: false });
const VIREMENT = { categorie: null, virement: true };

describe("a label", () => {
  it.each([
    ["CARTE 0211 CAFÉ DU COIN PARIS 12", "cafe du coin paris"],
    ["PAIEMENT CB 021126 SUPERMARCHE 34 LYON", "supermarche"],
    ["PRLV SEPA ENERGIE EXEMPLE REF123", "energie exemple"],
    ["VIREMENT", "virement"],
  ])("« %s » names « %s »", (libelle, nom) => expect(marchand(libelle)).toBe(nom));
  it("gives a rule that finds the line again", () => {
    for (const l of ["CARTE 0211 CAFÉ DU COIN 12", "PRLV D'EXEMPLE-TELECOM 9"]) {
      expect(regleDe(l, -1, [{ id: 1, texte: marchand(l), sens: null, categorie: 1, virement: 0 }])?.id, l).toBe(1);
    }
  });
  it("is too vague for a rule when it only holds the bank's words", () => {
    expect(["virement", "carte 0211", "ab", ""].every(tropVague)).toBe(true);
    expect(tropVague("virement exemple")).toBe(false);
  });
  it("suggests by whole words, the longest first, for its own direction", () => {
    expect(suggestion("UBER EATS", -100)).toBe("Restaurants et cafés");
    expect(suggestion("UBER TRIP", -100)).toBe("Transports");
    expect(suggestion("BARBIER", -100)).toBeNull();
    expect(suggestion("SALAIRE", -100)).toBeNull();
  });
});

describe("a rule", () => {
  const r = (id: number, texte: string, sens: Regle["sens"] = null): Regle => ({ id, texte, sens, categorie: id, virement: 0 });
  it("matches from the start of a word, the first one winning", () => {
    expect(regleDe("TRANSPORT EXEMPLE", -1, [r(1, "port"), r(2, "transp"), r(3, "exemple")])?.id).toBe(2);
    expect(regleDe("EXEMPLE", 1, [r(1, "exemple", "sortie"), r(2, "exemple", "entree")])?.id).toBe(2);
  });
  it("is tried without writing, then settles today's lines and the next import's", async () => {
    const { store, cat } = await rempli();
    expect(await store.ajouterRegle("Supermarché", "sortie", en(cat.Courses), true)).toEqual({ changees: 2 });
    expect(await store.regles()).toEqual([]);
    await store.ajouterRegle("Supermarché", "sortie", en(cat.Courses));
    await store.importer({ compte: 1, nom: "c", octets: csv(["03/12/2026", "SUPERMARCHE EXEMPLE", "-7,00"]) });
    const { lignes } = await store.lignes({ texte: "supermarche" });
    expect(lignes.map((l) => [l.montant, l.categorie, l.origine])).toEqual([[-700, cat.Courses, "regle"], [1000, null, null], [-3020, cat.Courses, "regle"], [-5010, cat.Courses, "regle"]]);
  });
  it("never touches a choice made by hand, and gives its lines back when removed", async () => {
    const { store, cat } = await rempli();
    const [ligne] = (await store.lignes({ texte: "0211" })).lignes;
    await store.classer(ligne?.id ?? 0, en(cat.Loisirs));
    expect(await store.ajouterRegle("supermarche", "sortie", en(cat.Courses))).toEqual({ changees: 1 });
    const [regle] = await store.regles();
    expect(await store.supprimerRegle(regle?.id ?? 0)).toEqual({ changees: 1 });
    expect((await store.lignes({ texte: "supermarche" })).lignes.map((l) => l.categorie)).toEqual([null, null, cat.Loisirs]);
  });
  it("is refused when vague, twice the same, or towards nothing", async () => {
    const { store, cat } = await rempli();
    await expect(store.ajouterRegle("CARTE", null, en(cat.Courses))).rejects.toThrow("trop vague");
    await expect(store.ajouterRegle("exemple", null, { categorie: null, virement: false })).rejects.toThrow("Choisis");
    await expect(store.ajouterRegle("exemple", null, en(999))).rejects.toThrow("n'existe pas");
    await store.ajouterRegle("exemple", null, en(cat.Courses));
    await expect(store.ajouterRegle("Exemple", "sortie", en(cat.Loisirs))).rejects.toThrow("existe déjà");
  });
});

describe("À valider", () => {
  it("groups the lines by merchant, the most frequent first, with a guess", async () => {
    const { store, cat } = await rempli();
    const { lignes, groupes } = await store.aValider();
    expect(lignes).toBe(8);
    expect(groupes[0]).toMatchObject({ marchand: "supermarche exemple", sens: "sortie", nombre: 2, total: -8030, suggestion: cat.Courses, du: "2026-11-02", au: "2026-11-09", regle_possible: true });
    expect(groupes.find((g) => g.marchand.startsWith("salaire"))?.suggestion).toBe(cat.Salaire);
  });
  it("settles a merchant's lines alone, or with a rule", async () => {
    const { store, cat } = await rempli();
    expect(await store.valider("supermarche exemple", "sortie", en(cat.Courses), false)).toEqual({ changees: 2 });
    expect(await store.regles()).toEqual([]);
    expect(await store.valider("cafe du coin", "sortie", en(cat.Loisirs), true)).toEqual({ changees: 1 });
    expect((await store.regles()).length).toBe(1);
    await expect(store.valider("supermarche exemple", "sortie", en(cat.Courses), false)).rejects.toThrow("plus à valider");
  });
});

describe("a transfer", () => {
  const m = (id: number, compte: number, date: string, montant: number) => ({ id, compte, date, montant });
  it("is a pair of two accounts, three days apart at most, the closest first, each line once", () => {
    const ids = (l: ReturnType<typeof m>[]) => paires(l).map((p) => [p.sortie.id, p.entree.id]);
    expect(ids([m(1, 1, "2026-11-30", -5), m(2, 2, "2026-12-03", 5)])).toEqual([[1, 2]]);
    expect(ids([m(1, 1, "2026-11-30", -5), m(2, 2, "2026-12-04", 5), m(3, 1, "2026-11-30", 5)])).toEqual([]);
    expect(ids([m(1, 1, "2026-11-10", -5), m(2, 2, "2026-11-12", 5), m(3, 1, "2026-11-12", -5)])).toEqual([[3, 2]]);
  });
  it("leaves the totals once confirmed, and cannot be confirmed twice", async () => {
    const { store, novembre } = await rempli();
    const { virements } = await store.aValider();
    expect(virements.length).toBe(1);
    const [a, b] = [virements[0]?.sortie.id ?? 0, virements[0]?.entree.id ?? 0];
    expect((await novembre()).sorties).toBe(38030);
    await store.confirmerVirement(a, b);
    expect(await novembre()).toMatchObject({ entrees: 201000, sorties: 8030 });
    await expect(store.confirmerVirement(a, b)).rejects.toThrow("ne sont plus");
  });
});

describe("a month", () => {
  it("takes a refund off what was spent, and is complete once every line is settled", async () => {
    const { store, cat, novembre } = await rempli();
    await store.ajouterRegle("supermarche", null, en(cat.Courses));
    await store.ajouterRegle("salaire", "entree", en(cat.Salaire));
    expect(await novembre()).toMatchObject({ entrees: 230000, sorties: 37030, lignes: 6, a_classer: 2, par_regle: 4, complet: false });
    await store.ajouterRegle("virement epargne", "sortie", VIREMENT);
    await store.valider("virement recu", "entree", VIREMENT, false);
    expect(await novembre()).toMatchObject({ entrees: 200000, sorties: 7030, a_classer: 0, complet: true });
    expect(await store.detail("2026-11")).toEqual([
      { compartiment: "perso", nom: "Courses", sens: "depense", total: -7030, lignes: 3 },
      { compartiment: "perso", nom: "Salaire", sens: "revenu", total: 200000, lignes: 1 },
    ]);
  });
  it("is not complete while it runs, nor when an account's statement stops in it", async () => {
    const store = memoryStore(); // its clock says December 2026
    await store.ajouterCompte("Courant");
    await store.ajouterRegle("exemple", null, en((await store.categories())[0]?.id));
    await store.importer({ compte: 1, nom: "a", octets: csv(["14/11/2026", "EXEMPLE", "-1,00"]) });
    expect((await store.totaux()).map((m) => [m.mois, m.complet])).toEqual([["2026-11", false]]);
    await store.importer({ compte: 1, nom: "b", octets: csv(["02/12/2026", "EXEMPLE", "-1,00"]) });
    expect((await store.totaux()).map((m) => [m.mois, m.complet])).toEqual([["2026-12", false], ["2026-11", true]]);
  });
});

it("keeps a category that is used, and removes one that is not", async () => {
  const { store, cat } = await rempli();
  await store.ajouterRegle("supermarche", null, en(cat.Courses));
  await expect(store.supprimerCategorie(cat.Courses ?? 0)).rejects.toThrow("sert à");
  await store.supprimerCategorie(cat.Loisirs ?? 0);
  await expect(store.ajouterCategorie("courses", "depense")).rejects.toThrow("existe déjà");
  await store.ajouterCategorie("Loisirs", "depense");
});

it("keeps the lines of a data file made before the categories", async () => {
  const file = join(dir, "budget.db");
  openDb(file);
  const raw = new DatabaseSync(file);
  raw.exec(`ALTER TABLE lignes DROP COLUMN origine; ALTER TABLE lignes DROP COLUMN virement;
    PRAGMA foreign_keys = OFF; PRAGMA writable_schema = OFF;
    ALTER TABLE lignes DROP COLUMN categorie; DROP TABLE regles; DROP TABLE categories; DROP TABLE prevision; PRAGMA user_version = 2;
    INSERT INTO comptes (id, nom, cree_le) VALUES (1, 'Exemple', 'x');
    INSERT INTO imports VALUES ('i', 1, 'f', 's', 'csv', 'x', 1, 0, 0);
    INSERT INTO lignes (compte, import, date, libelle, montant, cle, compartiment) VALUES (1, 'i', '2026-11-02', 'EXEMPLE', -100, 'c', 'perso');`);
  raw.close();
  expect(await openDb(file).all("SELECT libelle, categorie, virement, origine FROM lignes")).toEqual([{ libelle: "EXEMPLE", categorie: null, virement: 0, origine: null }]);
});

describe("the totals told to the other apps", () => {
  const fichier = () => join(dir, "budget", "shared", "personal", "budget", "mois.json");
  const lire = () => JSON.parse(readFileSync(fichier(), "utf8")) as { records: object[]; written_at: string };
  const mois: Mois = { mois: "2026-11", compartiment: "perso", entrees: 200010, sorties: 7030, lignes: 5, a_classer: 0, par_regle: 5, complet: true };

  it("are written whole, in euros, and only when they change", () => {
    expect(partager(dir, [], new Date("2026-12-01T00:00:00Z"))).toBe("vide");
    expect(existsSync(join(dir, "budget"))).toBe(false);
    expect(partager(dir, [mois], new Date("2026-12-01T00:00:00Z"))).toBe("a-jour");
    const first = lire();
    expect(first).toEqual({ v: 1, topic: "budget/mois", owner: "budget", usage: "personal", written_at: "2026-12-01T00:00:00.000Z",
      records: [{ month: "2026-11", compartment: "perso", currency: "EUR", income: 2000.1, expenses: 70.3, net: 1929.8, complete: true }] });
    if (process.platform !== "win32") expect(statSync(fichier()).mode & 0o777).toBe(0o600);
    partager(dir, [mois], new Date("2026-12-02T00:00:00Z"));
    expect(lire().written_at).toBe(first.written_at);
    partager(dir, []);
    expect(lire().records).toEqual([]);
  });
  it("are not written without a yes, nor over a newer format", () => {
    expect(partager(null, [mois])).toBe("non-autorise");
    expect(partager(join(dir, "absent"), [mois])).toBe("echec");
    expect(partager("relatif", [mois])).toBe("echec");
    partager(dir, [mois]);
    writeFileSync(fichier(), '{"v":2}');
    expect(partager(dir, [mois])).toBe("echec");
    expect(readFileSync(fichier(), "utf8")).toBe('{"v":2}');
  });
  it("are not written again when the exchange is cut while they are read", async () => {
    const { store } = await rempli();
    let oui = true;
    const coupe = { ...store, totaux: async () => { const t = await store.totaux(); oui = false; return t; } };
    const app = createRoutes(coupe, { api: null }, () => (oui ? dir : null));
    const res = await app.request("/api/categories", { method: "POST", headers: { "content-type": "application/json" }, body: '{"nom":"Exemple","sens":"depense"}' });
    expect(res.status).toBe(201);
    expect(existsSync(fichier())).toBe(false);
  });
  it("follow each write of the API, without a label, an account or a category", async () => {
    const { store, cat } = await rempli();
    let oui = false;
    const app = createRoutes(store, { api: null }, () => (oui ? dir : null));
    const post = (path: string, body: object) => app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect((await post("/api/categories", { nom: "Exemple", sens: "depense" })).status).toBe(201);
    expect(((await (await app.request("/api/mois")).json()) as { partage: string }).partage).toBe("non-autorise");
    oui = true;
    expect(existsSync(fichier())).toBe(false);
    expect((await post("/api/a-valider", { marchand: "supermarche exemple", sens: "sortie", regle: true, categorie: cat.Courses })).status).toBe(200);
    expect(readFileSync(fichier(), "utf8")).not.toMatch(/SUPERMARCHE|Courant|Livret|Courses/i);
    const avant = lire().records;
    const { virements } = await store.aValider();
    expect((await post("/api/virements", { sortie: virements[0]?.sortie.id, entree: virements[0]?.entree.id })).status).toBe(200);
    expect(lire().records).not.toEqual(avant);
    const r = (await (await app.request("/api/mois?mois=2026-11")).json()) as { partage: string; totaux: Mois[]; categories: object[] };
    expect([r.partage, r.totaux.length, r.categories.length]).toEqual(["a-jour", 2, 2]);
    expect((await app.request("/api/mois?mois=x")).status).toBe(400);
    expect((await post("/api/lignes/1", {})).status).toBe(200);
    expect((await post("/api/lignes/999", {})).status).toBe(404);
  });
});
