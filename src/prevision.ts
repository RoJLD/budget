// The twelve-month forecast: what the statements say of an ordinary month, and the workbook its owner changes, kept as it is.
// The sums are the workbook's own, in the page (web/classeur.js); nothing here reads it.
import type { createClassement } from "./classement.ts";
import { Refus } from "./core/statement.ts";
import type { Db } from "./db.ts";

/** An ordinary month is read on the last complete ones, this many at most. */
const MOIS_LUS = 6;
/** Twenty times a workbook of ours: far above what a person types. */
export const MAX_CLASSEUR = 512 * 1024;

export interface Moyenne {
  nom: string;
  sens: "depense" | "revenu";
  /** In cents, by month: what came in, or what was spent, positive. */
  moyenne: number;
}
export interface Prevision {
  /** The current month, the first one of a new forecast. */
  mois: string;
  /** The months read, the newest first. */
  lus: string[];
  /** None of them is complete: the averages may move. */
  provisoire: boolean;
  moyennes: Moyenne[];
  /** The workbook kept, an .xlsx in base64, and its revision: 0 when there is none. */
  classeur: string | null;
  revision: number;
}

export function createPrevision(db: Db, classement: Pick<ReturnType<typeof createClassement>, "totaux" | "detail" | "categories">, now: () => Date) {
  return {
    /** The personal accounts alone: a company's money is not the household's. */
    async prevision(): Promise<Prevision> {
      const mois = now().toISOString().slice(0, 7);
      const finis = (await classement.totaux()).filter((m) => m.compartiment === "perso" && m.mois < mois);
      const complets = finis.filter((m) => m.complet);
      const lus = (complets.length ? complets : finis).slice(0, MOIS_LUS).map((m) => m.mois);
      const sommes = new Map<string, { nom: string; sens: Moyenne["sens"]; total: number }>();
      for (const m of lus) {
        for (const c of await classement.detail(m)) {
          if (c.compartiment !== "perso") continue;
          const nom = c.nom ?? (c.sens === "revenu" ? "Entrées à valider" : "Sorties à valider");
          const s = sommes.get(nom) ?? { nom, sens: c.sens, total: 0 };
          s.total += c.sens === "revenu" ? c.total : -c.total;
          sommes.set(nom, s);
        }
      }
      const moyennes = lus.length
        ? [...sommes.values()].map(({ nom, sens, total }) => ({ nom, sens, moyenne: Math.round(total / lus.length) + 0 })).sort((a, b) => b.moyenne - a.moyenne)
        : (await classement.categories()).map(({ nom, sens }) => ({ nom, sens, moyenne: 0 }));
      const garde = await db.first<{ classeur: string; revision: number }>("SELECT classeur, revision FROM prevision");
      return { mois, lus, provisoire: lus.length > 0 && !complets.length, moyennes, classeur: garde?.classeur ?? null, revision: garde?.revision ?? 0 };
    },

    /** Keeps the workbook. `revision` is the one the page started from: another window's work is never written over. */
    async garderPrevision(classeur: string, revision: number): Promise<{ revision: number }> {
      // An .xlsx is a zip: « PK » and two more bytes, which base64 always begins so.
      if (!/^UEsDB[A-Za-z0-9+/]+={0,2}$/.test(classeur)) throw new Refus("Ce classeur est vide ou illisible.", 400);
      if (classeur.length > (MAX_CLASSEUR * 4) / 3) throw new Refus("Ce classeur est trop gros (512 Ko au plus).", 400);
      const quand = now().toISOString();
      const fait = revision === 0
        ? await db.run("INSERT INTO prevision (id, classeur, revision, modifie_le) VALUES (1, ?, 1, ?) ON CONFLICT (id) DO NOTHING", [classeur, quand])
        : await db.run("UPDATE prevision SET classeur = ?, revision = revision + 1, modifie_le = ? WHERE id = 1 AND revision = ?", [classeur, quand, revision]);
      if (!fait) throw new Refus("La prévision a changé dans une autre fenêtre : recharge la page.", 409);
      return { revision: revision + 1 };
    },

    /** Forgets the workbook: the next one starts from the statements. */
    async oublierPrevision(): Promise<void> {
      await db.run("DELETE FROM prevision");
    },
  };
}
