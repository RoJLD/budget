// The forecast, on invented lines: the averages the server reads, the workbook it keeps, and the sums of that workbook,
// run on the very engine the page loads.
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { createRoutes } from "../src/routes.ts";
import type { Moyenne } from "../src/prevision.ts";
import { bytes, memoryStore } from "./helpers.ts";

/** The frame's files are plain scripts, which leave one global each. */
const charger = async (fichier: string, nom: string) => {
  await import(new URL(`../web/${fichier}`, import.meta.url).href);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- plain JavaScript, without types
  return (globalThis as Record<string, any>)[nom];
};
const classeur = await charger("tableur/classeur.js", "Classeur");

const csv = (...lignes: [string, string, string][]) => bytes(`Date;Libellé;Montant\n${lignes.map((l) => l.join(";")).join("\n")}\n`);
/** Two complete months, and December begun: the pay, the groceries less a refund, one transfer. */
async function rempli() {
  const store = memoryStore();
  await store.ajouterCompte("Courant");
  await store.importer({ compte: 1, nom: "a", octets: csv(["01/10/2026", "VIR SALAIRE EXEMPLE", "1800,00"], ["12/10/2026", "SUPERMARCHE EXEMPLE", "-100,00"],
    ["05/11/2026", "SUPERMARCHE EXEMPLE", "-60,00"], ["06/11/2026", "AVOIR SUPERMARCHE EXEMPLE", "10,00"], ["28/11/2026", "VIR SALAIRE EXEMPLE", "2000,00"],
    ["29/11/2026", "VIREMENT EPARGNE", "-300,00"], ["01/12/2026", "SUPERMARCHE EXEMPLE", "-999,00"]) });
  const cat = Object.fromEntries((await store.categories()).map((c) => [c.nom, c.id])) as Record<string, number>;
  const classer = async () => {
    await store.ajouterRegle("supermarche", null, { categorie: cat.Courses ?? 0, virement: false });
    await store.ajouterRegle("salaire", null, { categorie: cat.Salaire ?? 0, virement: false });
    await store.ajouterRegle("virement epargne", null, { categorie: null, virement: true });
  };
  return { store, classer };
}

describe("the averages", () => {
  it("take the complete months, without the transfers nor the month begun", async () => {
    const { store, classer } = await rempli();
    await classer();
    expect(await store.prevision()).toEqual({ mois: "2026-12", lus: ["2026-11", "2026-10"], provisoire: false, classeur: null, revision: 0,
      moyennes: [{ nom: "Salaire", sens: "revenu", moyenne: 190_000 }, { nom: "Courses", sens: "depense", moyenne: 7_500 }] });
  });
  it("say they are provisional while lines wait for a category", async () => {
    const { store } = await rempli();
    const p = await store.prevision();
    expect(p.provisoire).toBe(true);
    expect(p.moyennes.map((m) => m.nom).sort()).toEqual(["Entrées à valider", "Sorties à valider"]);
  });
  it("leave a company's account out, and give every category at zero without a statement", async () => {
    const store = memoryStore();
    await store.ajouterCompte("Société", "business");
    await store.importer({ compte: 1, nom: "a", octets: csv(["12/10/2026", "FOURNISSEUR EXEMPLE", "-100,00"]) });
    const p = await store.prevision();
    expect([p.lus, p.provisoire, p.moyennes.length]).toEqual([[], false, (await store.categories()).length]);
    expect(p.moyennes.every((m) => m.moyenne === 0)).toBe(true);
  });
});

describe("the workbook kept", () => {
  const A = "UEsDBAAA", B = "UEsDBBBB";
  it("comes back, and another window's work is never written over", async () => {
    const routes = createRoutes(memoryStore());
    const post = (body: unknown) => routes.request("/api/prevision", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect(await (await post({ classeur: A, revision: 0 })).json()).toEqual({ revision: 1 });
    expect((await post({ classeur: B, revision: 0 })).status).toBe(409);
    expect(await (await post({ classeur: B, revision: 1 })).json()).toEqual({ revision: 2 });
    expect((await post({ classeur: A, revision: 1 })).status).toBe(409);
    expect((await post({ classeur: "pas un classeur", revision: 2 })).status).toBe(400);
    expect((await post({ classeur: A })).status).toBe(400);
    expect(await (await routes.request("/api/prevision")).json()).toMatchObject({ classeur: B, revision: 2 });
    await routes.request("/api/prevision", { method: "DELETE" });
    expect(await (await routes.request("/api/prevision")).json()).toMatchObject({ classeur: null, revision: 0 });
  });
});

describe("the workbook's sums", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the engine has no types here
  let Model: any;
  beforeAll(async () => {
    const moteur = await charger("ironcalc/ironcalc.js", "IronCalcGrid");
    await moteur.start(readFileSync(new URL("../web/ironcalc/engine.wasm", import.meta.url)));
    Model = moteur.Model;
  });
  const moyennes: Moyenne[] = [{ nom: "Salaire", sens: "revenu", moyenne: 200_000 }, { nom: "Logement", sens: "depense", moyenne: 90_050 }, { nom: "Courses", sens: "depense", moyenne: 30_000 }];
  const neuf = () => classeur.nouveau(Model, { moyennes, debut: "2026-12" });
  const H = classeur.HYPOTHESES, P = classeur.PREVISION;

  it("start from the averages, the rent out of the rise of the prices", () => {
    const m = neuf();
    for (const [k, v] of [["depart", "1000,5"], ["reserve", "500"]]) classeur.regler(m, k, v);
    const lu = classeur.lire(m);
    let solde = 1000.5;
    const attendus = Array.from({ length: 12 }, (_, i) => (solde += 2000 - 900.5 - 300 * 1.02 ** ((i + 1) / 12)));
    lu.soldes.forEach((s: number, i: number) => expect(s).toBeCloseTo(attendus[i] as number, 2));
    expect(lu).toMatchObject({ depart: 1000.5, reserve: 500, revenus: 0, prix: 2, debut: "2026-12", departEcrit: true });
  });
  it("take the owner's value before the average, and an expense on any day of its month", () => {
    const m = neuf(), avant = classeur.lire(m).soldes;
    m.setUserInput(H, 8, 3, "1000"); // the rent: 99,50 more a month
    ["Vacances", "14/02/2027", "600"].forEach((v, i) => m.setUserInput(H, 7, 6 + i, v));
    const apres = classeur.lire(m).soldes;
    expect(apres[0] - avant[0]).toBeCloseTo(-99.5, 2);
    expect(apres[1] - avant[1]).toBeCloseTo(-199, 2);
    expect(apres[2] - avant[2]).toBeCloseTo(-898.5, 2);
  });
  it("are read and set where they moved to, a row inserted or renamed, kept in an .xlsx", () => {
    const m = neuf();
    m.insertRows(P, 3, 1);
    m.insertRows(H, 2, 1);
    m.setUserInput(P, 10, 1, "Autre nom");
    expect(classeur.regler(m, "reserve", "750")).toBe(true);
    expect(classeur.regler(m, "prix", "-1.5")).toBe(true);
    expect(classeur.regler(m, "debut", "2027-03")).toBe(true);
    const lu = classeur.lire(m);
    expect(lu).toMatchObject({ reserve: 750, prix: -1.5, debut: "2027-03" });
    expect(classeur.lire(classeur.rouvrir(Model, classeur.enregistrer(m)))).toEqual(lu);
  });
  it("say nothing rather than a wrong number when a formula breaks", () => {
    const m = neuf();
    m.setUserInput(P, 5, 2, "=1/0");
    expect(classeur.lire(m)).toBeNull();
  });
  it("follow the new statements, the owner's own values kept", () => {
    const m = neuf();
    m.setUserInput(H, 9, 3, "250");
    const avant = classeur.lire(m).soldes;
    expect(classeur.actualiser(m, [{ nom: "Salaire", sens: "revenu", moyenne: 210_000 }, { nom: "Courses", sens: "depense", moyenne: 99_900 },
      { nom: "Aides", sens: "revenu", moyenne: 5_000 }, { nom: "Impôts et taxes", sens: "depense", moyenne: 4_000 }, { nom: "Loisirs", sens: "depense", moyenne: 0 }])).toEqual([]);
    const apres = classeur.lire(m).soldes;
    // +100 of pay, +50 of help, -40 of tax, and the rent gone from the statements: +900,50
    expect(apres[0] - avant[0]).toBeCloseTo(1010.5, 2);
    expect(apres[11] - avant[11]).toBeCloseTo(12 * 1010.5, 1);
    expect(Array.from({ length: 11 }, (_, i) => m.getFormattedCellValue(P, i + 1, 1))).toEqual(
      ["Catégorie", "Salaire", "Aides", "Entrées", "Logement", "Courses", "Impôts et taxes", "Prévues une fois", "Dépenses", "Reste du mois", "Solde en fin de mois"]);
  });
  it("name the category that finds no place, and write a name as text", () => {
    const m = neuf();
    m.setUserInput(P, 3, 1, "Mes entrées");
    expect(classeur.actualiser(m, [...moyennes, { nom: "Aides", sens: "revenu", moyenne: 100 }])).toEqual(["Aides"]);
    const f = classeur.nouveau(Model, { moyennes: [{ nom: "=1/0", sens: "depense", moyenne: 100 }], debut: "2026-12" });
    expect(f.getFormattedCellValue(H, 7, 1)).toBe("=1/0");
    expect(classeur.lire(f)).not.toBeNull();
    expect(classeur.actualiser(f, [{ nom: "=1/0", sens: "depense", moyenne: 200 }])).toEqual([]);
    expect(f.getFormattedCellValue(H, 8, 1)).toBe("");
  });
});
