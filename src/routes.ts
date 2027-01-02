// Budget's routes, on any host: its API under /api/. The hub's health check reads GET /api/health. Every other answer
// holds personal data: `no-store`, so the page keeps none of it on the device (SPEC.md §6).
import { dirname } from "node:path";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Choix } from "./classement.ts";
import type { Sens } from "./core/classer.ts";
import { Refus } from "./core/statement.ts";
import { dataFile, openDb } from "./db.ts";
import type { EnableBanking } from "./enablebanking.ts";
import { createLiaisons, type Liaisons } from "./liaisons.ts";
import { partager } from "./partage.ts";
import { loadBanque } from "./setting.ts";
import { createStore, type Fichier, type Store } from "./store.ts";

/** The largest file taken, before its base64: years of statements are far below. */
export const MAX_OCTETS = 8 * 1024 * 1024;

async function body(c: Context): Promise<Record<string, unknown>> {
  // A page of another site can post text without asking, never JSON: the browser would ask this server first.
  if (!/^application\/json\b/i.test(c.req.header("content-type") ?? "")) throw new Refus("Le corps doit être du JSON.", 400);
  const data: unknown = await c.req.json().catch(() => null);
  if (typeof data !== "object" || data === null || Array.isArray(data)) throw new Refus("Le corps doit être un objet JSON.", 400);
  return data as Record<string, unknown>;
}

const id = (value: unknown): number => {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1) throw new Refus("Identifiant illisible.", 400);
  return n;
};

function sens(value: unknown): Sens {
  if (value !== "entree" && value !== "sortie") throw new Refus("Sens illisible.", 400);
  return value;
}
const choix = (b: Record<string, unknown>): Choix => ({
  categorie: b.categorie === undefined || b.categorie === null ? null : id(b.categorie),
  virement: b.virement === true,
});

function fichier(b: Record<string, unknown>): Fichier {
  if (typeof b.contenu !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(b.contenu)) throw new Refus("Le fichier est vide ou illisible.", 400);
  const octets = new Uint8Array(Buffer.from(b.contenu, "base64"));
  const place = b.compte_fichier;
  if (place !== undefined && (typeof place !== "number" || !Number.isInteger(place) || place < 0)) throw new Refus("Compte du fichier illisible.", 400);
  return { compte: id(b.compte), nom: typeof b.nom === "string" ? b.nom : "", octets, ...(place === undefined ? {} : { compteFichier: place }) };
}

/**
 * The routes on the store given, else on the app's own file, opened at the first request that needs it. `banque` is the
 * optional bank connection, by default the one set up beside the app's own file: without it, its routes say so and
 * nothing else changes. `commun` gives the folder Patrimoine reads, or null as
 * long as the owner has not allowed that exchange: it is asked before each write.
 */
export function createRoutes(
  given?: Store,
  banque: { api: EnableBanking | null; liaisons?: Liaisons } = { api: given ? null : loadBanque(dirname(dataFile())) },
  commun: () => string | null = () => null,
): Hono {
  let opened = given;
  let linked = banque.liaisons;
  const { api } = banque;
  const reglee = !!(linked || api);
  const store = () => (opened ??= createStore(openDb(dataFile())));
  const liaisons = () => {
    if (linked) return linked;
    if (!api) throw new Refus("La connexion aux banques n'est pas réglée : importe un fichier.", 404);
    return (linked = createLiaisons(openDb(dataFile()), store(), api));
  };
  const dire = async () => {
    if (commun() === null) return;
    const totaux = await store().totaux();
    // Asked again: the owner may have cut the exchange meanwhile, and the file just erased must not come back.
    partager(commun(), totaux);
  };
  const app = new Hono();
  app.get("/api/health", (c) => c.json({ ok: true, app: "budget" }));

  app.use("/api/*", async (c, next) => {
    await next();
    // A write that is done stays done when the other apps cannot be told: the Mois screen says so.
    if (c.req.method !== "GET" && c.res.ok) await dire().catch(() => undefined);
    if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store");
  });
  const limit = bodyLimit({ maxSize: Math.ceil((MAX_OCTETS * 4) / 3) + 4096, onError: (c) => c.json({ error: "Ce fichier est trop gros (8 Mo au plus)." }, 413) });
  app.onError((e, c) => {
    c.header("Cache-Control", "no-store");
    if (e instanceof Refus) return c.json({ error: e.message, ...(e.comptes ? { comptes: e.comptes } : {}) }, e.status);
    // The message may quote a line of the statement: the log gets the error's kind and place alone.
    console.error(`budget: ${c.req.method} ${c.req.routePath}: ${e.name}`);
    return c.json({ error: "Erreur interne." }, 500);
  });

  app.get("/api/comptes", async (c) => c.json({ comptes: await store().comptes() }));
  app.post("/api/comptes", limit, async (c) => {
    const b = await body(c);
    return c.json(await store().ajouterCompte(String(b.nom ?? ""), b.compartiment === undefined ? undefined : String(b.compartiment)), 201);
  });
  app.delete("/api/comptes/:id", async (c) => {
    await store().supprimerCompte(id(c.req.param("id")));
    return c.json({ ok: true });
  });

  app.get("/api/imports", async (c) => c.json({ imports: await store().imports() }));
  app.post("/api/imports/apercu", limit, async (c) => c.json(await store().apercu(fichier(await body(c)))));
  app.post("/api/imports", limit, async (c) => {
    const b = await body(c);
    return c.json(await store().importer(fichier(b), { sansRefusees: b.sans_refusees === true, avecProbables: b.avec_probables === true }), 201);
  });
  app.delete("/api/imports/:id", async (c) => c.json(await store().annuler(c.req.param("id"))));

  app.get("/api/banque", async (c) => c.json({ reglee, liaisons: reglee ? await liaisons().liste() : [] }));
  app.get("/api/banque/banques", async (c) => c.json({ banques: await liaisons().banques(c.req.query("pays") ?? "FR") }));
  app.post("/api/banque/demandes", limit, async (c) => {
    const b = await body(c);
    return c.json(await liaisons().demander(String(b.banque ?? ""), String(b.pays ?? "FR")), 201);
  });
  app.post("/api/banque/retour", limit, async (c) => c.json(await liaisons().terminer(String((await body(c)).adresse ?? "")), 201));
  app.post("/api/banque/apercu", limit, async (c) => {
    const b = await body(c);
    return c.json(await liaisons().apercu(String(b.liaison ?? ""), String(b.uid ?? ""), id(b.compte), String(b.du ?? "")));
  });
  app.post("/api/banque/imports", limit, async (c) => {
    const b = await body(c);
    return c.json(await liaisons().importer(String(b.jeton ?? ""), { sansRefusees: b.sans_refusees === true, avecProbables: b.avec_probables === true }), 201);
  });
  app.delete("/api/banque/:id", async (c) => c.json(await liaisons().retirer(c.req.param("id"))));

  app.get("/api/categories", async (c) => c.json({ categories: await store().categories() }));
  app.post("/api/categories", limit, async (c) => {
    const b = await body(c);
    return c.json(await store().ajouterCategorie(String(b.nom ?? ""), String(b.sens ?? "")), 201);
  });
  app.delete("/api/categories/:id", async (c) => {
    await store().supprimerCategorie(id(c.req.param("id")));
    return c.json({ ok: true });
  });
  app.get("/api/regles", async (c) => c.json({ regles: await store().regles() }));
  app.post("/api/regles", limit, async (c) => {
    const b = await body(c);
    return c.json(await store().ajouterRegle(String(b.texte ?? ""), b.sens ? sens(b.sens) : null, choix(b), b.essai === true), b.essai === true ? 200 : 201);
  });
  app.delete("/api/regles/:id", async (c) => c.json(await store().supprimerRegle(id(c.req.param("id")))));

  app.get("/api/a-valider", async (c) => c.json(await store().aValider()));
  app.post("/api/a-valider", limit, async (c) => {
    const b = await body(c);
    return c.json(await store().valider(String(b.marchand ?? ""), sens(b.sens), choix(b), b.regle === true));
  });
  app.post("/api/virements", limit, async (c) => {
    const b = await body(c);
    await store().confirmerVirement(id(b.sortie), id(b.entree));
    return c.json({ ok: true });
  });
  app.post("/api/lignes/:id", limit, async (c) => {
    await store().classer(id(c.req.param("id")), choix(await body(c)));
    return c.json({ ok: true });
  });

  /** The months' totals and one month by category; asking tells the other apps too, as a month ends without a write. */
  app.get("/api/mois", async (c) => {
    const totaux = await store().totaux();
    const mois = c.req.query("mois") || totaux[0]?.mois;
    return c.json({ totaux, mois: mois ?? null, categories: mois ? await store().detail(mois) : [], partage: partager(commun(), totaux) });
  });

  app.get("/api/prevision", async (c) => c.json(await store().prevision()));
  app.post("/api/prevision", limit, async (c) => {
    const b = await body(c);
    if (typeof b.revision !== "number" || !Number.isSafeInteger(b.revision) || b.revision < 0) throw new Refus("Révision illisible.", 400);
    return c.json(await store().garderPrevision(String(b.classeur ?? ""), b.revision));
  });
  app.delete("/api/prevision", async (c) => {
    await store().oublierPrevision();
    return c.json({ ok: true });
  });

  app.get("/api/lignes", async (c) => {
    const { mois, compte, texte } = c.req.query();
    return c.json(await store().lignes({ ...(mois ? { mois } : {}), ...(compte ? { compte: id(compte) } : {}), ...(texte ? { texte } : {}) }));
  });
  return app;
}
