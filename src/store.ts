// Budget's store: the accounts, the imports (previewed, confirmed whole, undone whole) and the lines.
import { createClassement } from "./classement.ts";
import { readCsv } from "./core/csv.ts";
import { looksOfx, readOfx } from "./core/ofx.ts";
import { keysOf, Refus, type Operation, type Rejet, type Releve } from "./core/statement.ts";
import { decode } from "./core/text.ts";
import type { Db, Value } from "./db.ts";
import { createPrevision } from "./prevision.ts";

export interface Compte {
  id: number;
  nom: string;
  devise: string;
  compartiment: string;
  lignes: number;
}
export interface Import {
  id: string;
  compte: number;
  compte_nom: string;
  fichier: string;
  format: string;
  importe_le: string;
  nouvelles: number;
  connues: number;
  ecartees: number;
  /** Lines settled by hand: undoing the import loses those choices. */
  main: number;
}
export interface Ligne {
  id: number;
  compte: number;
  compte_nom: string;
  date: string;
  libelle: string;
  montant: number;
  compartiment: string;
  categorie: number | null;
  virement: number;
  origine: "regle" | "main" | null;
}

/** A file given for an account. `compteFichier` picks the account of an OFX file that holds several. */
export interface Fichier {
  compte: number;
  nom: string;
  octets: Uint8Array;
  compteFichier?: number;
}

/** Operations received from a bank connection, already read. */
export interface Recu {
  compte: number;
  nom: string;
  releve: Releve;
}

/** `probable`: the same day and amount came from a file of another format, so the keys cannot tell. */
export type Statut = "nouvelle" | "connue" | "probable";
export interface Apercu {
  format: string;
  operations: (Omit<Operation, "ref"> & { statut: Statut })[];
  rejets: Rejet[];
  remarques: string[];
  nouvelles: number;
  connues: number;
  probables: number;
  du: string | null;
  au: string | null;
}

const COMPARTIMENTS = ["perso", "business"];

export function createStore(db: Db, now: () => Date = () => new Date()) {
  const classement = createClassement(db, now);
  async function compte(id: number) {
    const found = await db.first<{ id: number; compartiment: string }>("SELECT id, compartiment FROM comptes WHERE id = ?", [id]);
    if (!found) throw new Refus("Ce compte n'existe pas.", 404);
    return found;
  }

  function releveDe(f: Fichier): Releve {
    const text = decode(f.octets);
    return looksOfx(text) ? readOfx(text, f.compteFichier) : readCsv(text);
  }

  async function lire(f: Fichier | Recu) {
    await compte(f.compte);
    const releve = "releve" in f ? f.releve : releveDe(f);
    // A connection and a file name the same operation differently: their keys are of different kinds.
    const cles = keysOf(releve.operations).map((c) => (releve.format === "banque" ? `api|${c}` : c));
    const connues = new Set<string>();
    // The stored lines whose key is of the other kind (the bank's identifier or the text), by day and amount.
    const autres = new Map<string, number>();
    const dates = releve.operations.map((o) => o.date).sort();
    if (dates.length) {
      const stored = await db.all<{ cle: string; date: string; montant: number }>(
        "SELECT cle, date, montant FROM lignes WHERE compte = ? AND date BETWEEN ? AND ?", [f.compte, dates[0] ?? "", dates.at(-1) ?? ""]);
      const kinds = new Set(cles.map((c) => c.slice(0, 3)));
      for (const s of stored) {
        connues.add(s.cle);
        if (!kinds.has(s.cle.slice(0, 3))) autres.set(`${s.date}|${s.montant}`, (autres.get(`${s.date}|${s.montant}`) ?? 0) + 1);
      }
    }
    const statuts = releve.operations.map((o, i): Statut => {
      const cle = cles[i] ?? "";
      if (connues.has(cle)) return "connue";
      connues.add(cle);
      const at = `${o.date}|${o.montant}`;
      const left = autres.get(at) ?? 0;
      if (!left) return "nouvelle";
      autres.set(at, left - 1);
      return "probable";
    });
    return { releve, cles, statuts, du: dates[0] ?? null, au: dates.at(-1) ?? null };
  }
  const count = (statuts: readonly Statut[], s: Statut) => statuts.filter((x) => x === s).length;

  return {
    ...classement,
    ...createPrevision(db, classement, now),

    comptes: () =>
      db.all<Compte>("SELECT c.id, c.nom, c.devise, c.compartiment, COUNT(l.id) AS lignes FROM comptes c LEFT JOIN lignes l ON l.compte = c.id GROUP BY c.id ORDER BY c.nom"),

    async ajouterCompte(nom: string, compartiment = "perso"): Promise<{ id: number }> {
      const propre = nom.replace(/\s+/g, " ").trim();
      if (!propre || propre.length > 60) throw new Refus("Donne un nom au compte (60 caractères au plus).", 400);
      if (/\d{8,}/.test(propre.replace(/[ .-]/g, ""))) throw new Refus("Ce nom ressemble à un numéro de compte : choisis un nom, comme « Compte courant ».", 400);
      if (!COMPARTIMENTS.includes(compartiment)) throw new Refus("Compartiment inconnu.", 400);
      if (await db.first("SELECT 1 FROM comptes WHERE nom = ?", [propre])) throw new Refus(`« ${propre} » existe déjà.`, 409);
      const made = await db.first<{ id: number }>("INSERT INTO comptes (nom, compartiment, cree_le) VALUES (?, ?, ?) RETURNING id", [propre, compartiment, now().toISOString()]);
      return { id: made?.id ?? 0 };
    },

    async supprimerCompte(id: number): Promise<void> {
      await compte(id);
      if (await db.first("SELECT 1 FROM imports WHERE compte = ?", [id])) throw new Refus("Ce compte a des imports : annule-les d'abord.", 409);
      await db.run("DELETE FROM comptes WHERE id = ?", [id]);
    },

    /** What an import would do; writes nothing. */
    async apercu(f: Fichier | Recu): Promise<Apercu> {
      const { releve, statuts, du, au } = await lire(f);
      return {
        format: releve.format,
        operations: releve.operations.map(({ date, libelle, montant }, i) => ({ date, libelle, montant, statut: statuts[i] ?? "nouvelle" })),
        rejets: releve.rejets,
        remarques: releve.remarques,
        nouvelles: count(statuts, "nouvelle"),
        connues: count(statuts, "connue"),
        probables: count(statuts, "probable"),
        du,
        au,
      };
    },

    /**
     * Writes the new lines, all or none. Unreadable rows stop the import unless the user accepts to leave them out;
     * probable duplicates are left out unless the user asks for them.
     */
    async importer(f: Fichier | Recu, choix: { sansRefusees?: boolean; avecProbables?: boolean } = {}): Promise<{ id: string; nouvelles: number; connues: number; ecartees: number }> {
      const { releve, cles, statuts } = await lire(f);
      const refusees = releve.rejets.filter((r) => r.genre === "refusee").length;
      if (refusees && !choix.sansRefusees) throw new Refus(`${refusees} ligne(s) illisible(s) : rien n'a été importé.`, 409);
      const garder = releve.operations.map((o, i) => ({ o, cle: cles[i] ?? "", statut: statuts[i] }))
        .filter(({ statut }) => statut === "nouvelle" || (statut === "probable" && choix.avecProbables));
      if (!garder.length) throw new Refus("Rien de nouveau dans ce fichier.", 409);
      const id = crypto.randomUUID();
      const octets = "releve" in f ? new TextEncoder().encode(JSON.stringify(releve)) : new Uint8Array(f.octets);
      const sha = Buffer.from(await crypto.subtle.digest("SHA-256", octets)).toString("hex");
      const { compartiment } = await compte(f.compte);
      const connues = count(statuts, "connue");
      const ecartees = releve.rejets.length + releve.operations.length - garder.length - connues;
      await db.batch([
        { sql: "INSERT INTO imports (id, compte, fichier, sha256, format, importe_le, nouvelles, connues, ecartees) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
          params: [id, f.compte, f.nom.slice(0, 200), sha, releve.format, now().toISOString(), garder.length, connues, ecartees] },
        ...garder.map(({ o, cle }) => ({
          sql: "INSERT INTO lignes (compte, import, date, libelle, montant, cle, compartiment) VALUES (?, ?, ?, ?, ?, ?, ?)",
          params: [f.compte, id, o.date, o.libelle, o.montant, cle, compartiment] as Value[],
        })),
      ]);
      await classement.appliquer();
      return { id, nouvelles: garder.length, connues, ecartees };
    },

    imports: () =>
      db.all<Import>("SELECT i.id, i.compte, c.nom AS compte_nom, i.fichier, i.format, i.importe_le, i.nouvelles, i.connues, i.ecartees, (SELECT COUNT(*) FROM lignes l WHERE l.import = i.id AND l.origine = 'main') AS main FROM imports i JOIN comptes c ON c.id = i.compte ORDER BY i.importe_le DESC, i.rowid DESC LIMIT 50"),

    /** Removes an import and its lines. */
    async annuler(id: string): Promise<{ retirees: number }> {
      const [retirees = 0, gone = 0] = await db.batch([
        { sql: "DELETE FROM lignes WHERE import = ?", params: [id] },
        { sql: "DELETE FROM imports WHERE id = ?", params: [id] },
      ]);
      if (!gone) throw new Refus("Cet import n'existe pas.", 404);
      return { retirees };
    },

    /** The lines, newest first, filtered; the totals are those of the whole filter, not of the page shown. */
    async lignes(filtre: { mois?: string; compte?: number; texte?: string } = {}): Promise<{ lignes: Ligne[]; total: number; entrees: number; sorties: number; mois: string[] }> {
      const where = ["1 = 1"];
      const params: Value[] = [];
      if (filtre.mois) {
        if (!/^\d{4}-\d{2}$/.test(filtre.mois)) throw new Refus("Mois illisible (AAAA-MM).", 400);
        where.push("substr(l.date, 1, 7) = ?");
        params.push(filtre.mois);
      }
      if (filtre.compte !== undefined) {
        where.push("l.compte = ?");
        params.push(filtre.compte);
      }
      if (filtre.texte?.trim()) {
        where.push("instr(lower(l.libelle), lower(?)) > 0");
        params.push(filtre.texte.trim());
      }
      const from = `FROM lignes l JOIN comptes c ON c.id = l.compte WHERE ${where.join(" AND ")}`;
      const sums = await db.first<{ total: number; entrees: number | null; sorties: number | null }>(
        `SELECT COUNT(*) AS total, SUM(MAX(l.montant, 0)) AS entrees, SUM(MIN(l.montant, 0)) AS sorties ${from}`, params);
      return {
        lignes: await db.all<Ligne>(`SELECT l.id, l.compte, c.nom AS compte_nom, l.date, l.libelle, l.montant, l.compartiment, l.categorie, l.virement, l.origine ${from} ORDER BY l.date DESC, l.id DESC LIMIT 500`, params),
        total: sums?.total ?? 0,
        entrees: sums?.entrees ?? 0,
        sorties: sums?.sorties ?? 0,
        mois: (await db.all<{ m: string }>("SELECT DISTINCT substr(date, 1, 7) AS m FROM lignes ORDER BY m DESC")).map((r) => r.m),
      };
    },
  };
}
export type Store = ReturnType<typeof createStore>;
