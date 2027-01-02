// Where each line goes: the categories, the rules, the lines no rule settled, the transfers, and the month's totals.
// A line is settled by a rule (`origine` is `regle`) or by hand (`main`); a rule never touches what a hand chose.
import { ecart, marchand, MAX_JOURS, paires, regleDe, sensDe, suggestion, tropVague, type Regle, type Sens } from "./core/classer.ts";
import { Refus } from "./core/statement.ts";
import { key } from "./core/text.ts";
import type { Db, Statement } from "./db.ts";

export interface Categorie {
  id: number;
  nom: string;
  sens: "depense" | "revenu";
  lignes: number;
}
/** The choice for a line: a category, or a transfer between the owner's accounts, which no total counts. */
export interface Choix {
  categorie: number | null;
  virement: boolean;
}
export interface Groupe {
  marchand: string;
  sens: Sens;
  nombre: number;
  total: number;
  exemple: string;
  du: string;
  au: string;
  suggestion: number | null;
  regle_possible: boolean;
}
/** One month of one compartment, in cents. `sorties` is what was spent, refunds taken off: positive, unless they exceed it. */
export interface Mois {
  mois: string;
  compartiment: string;
  entrees: number;
  sorties: number;
  lignes: number;
  a_classer: number;
  par_regle: number;
  complet: boolean;
}

interface Brute {
  id: number;
  compte: number;
  compte_nom: string;
  date: string;
  libelle: string;
  montant: number;
}
const A_CLASSER = "SELECT l.id, l.compte, c.nom AS compte_nom, l.date, l.libelle, l.montant FROM lignes l JOIN comptes c ON c.id = l.compte WHERE l.origine IS NULL ORDER BY l.date DESC, l.id DESC";
// Until a line is settled, its sign says what it is; once it is, its category does, so a refund lowers what was spent.
const ENTREE = "(l.virement = 0 AND CASE WHEN k.id IS NULL THEN l.montant > 0 ELSE k.sens = 'revenu' END)";
const SORTIE = "(l.virement = 0 AND CASE WHEN k.id IS NULL THEN l.montant <= 0 ELSE k.sens = 'depense' END)";

export function createClassement(db: Db, now: () => Date) {
  const regles = () => db.all<Regle>("SELECT id, texte, sens, categorie, virement FROM regles ORDER BY id");

  /** What the rules given change, the lines settled by hand left as they are. */
  async function changements(liste: readonly Regle[]): Promise<Statement[]> {
    const lignes = await db.all<{ id: number; libelle: string; montant: number; categorie: number | null; virement: number; origine: string | null }>(
      "SELECT id, libelle, montant, categorie, virement, origine FROM lignes WHERE origine IS NULL OR origine = 'regle'");
    return lignes.flatMap((l) => {
      const r = regleDe(l.libelle, l.montant, liste);
      const [categorie, virement, origine] = r ? [r.categorie, r.virement, "regle"] : [null, 0, null];
      if (l.categorie === categorie && l.virement === virement && l.origine === origine) return [];
      return [{ sql: "UPDATE lignes SET categorie = ?, virement = ?, origine = ? WHERE id = ?", params: [categorie, virement, origine, l.id] }];
    });
  }
  async function verifier({ categorie, virement }: Choix): Promise<void> {
    if (virement === (categorie !== null)) throw new Refus("Choisis une catégorie, ou un virement entre tes comptes.", 400);
    if (categorie !== null && !(await db.first("SELECT 1 FROM categories WHERE id = ?", [categorie]))) throw new Refus("Cette catégorie n'existe pas.", 404);
  }
  const aLaMain = (id: number, { categorie, virement }: Choix): Statement => ({
    sql: "UPDATE lignes SET categorie = ?, virement = ?, origine = 'main' WHERE id = ?", params: [categorie, virement ? 1 : 0, id],
  });

  /** `essai`: says how many lines the rule would change, and writes nothing. */
  async function ajouterRegle(brut: string, sens: Sens | null, choix: Choix, essai = false): Promise<{ changees: number }> {
    const texte = key(brut);
    if (tropVague(texte) || texte.length > 100) throw new Refus("Ce texte est trop vague pour une règle : donne le nom du marchand.", 400);
    await verifier(choix);
    const existantes = await regles();
    if (existantes.some((r) => r.texte === texte && (r.sens === null || r.sens === sens))) throw new Refus(`Une règle existe déjà pour « ${texte} ».`, 409);
    const nouvelle: Regle = { id: 0, texte, sens, categorie: choix.categorie, virement: choix.virement ? 1 : 0 };
    const suite = await changements([...existantes, nouvelle]);
    if (!essai) {
      await db.batch([{ sql: "INSERT INTO regles (texte, sens, categorie, virement, cree_le) VALUES (?, ?, ?, ?, ?)",
        params: [texte, sens, nouvelle.categorie, nouvelle.virement, now().toISOString()] }, ...suite]);
    }
    return { changees: suite.length };
  }

  return {
    categories: () =>
      db.all<Categorie>("SELECT k.id, k.nom, k.sens, COUNT(l.id) AS lignes FROM categories k LEFT JOIN lignes l ON l.categorie = k.id GROUP BY k.id ORDER BY k.sens, k.nom COLLATE NOCASE"),

    async ajouterCategorie(nom: string, sens: string): Promise<{ id: number }> {
      const propre = nom.replace(/\s+/g, " ").trim();
      if (!propre || propre.length > 40) throw new Refus("Donne un nom à la catégorie (40 caractères au plus).", 400);
      if (sens !== "depense" && sens !== "revenu") throw new Refus("Une catégorie est une dépense ou un revenu.", 400);
      if ((await db.all<{ nom: string }>("SELECT nom FROM categories")).some((c) => key(c.nom) === key(propre))) throw new Refus(`« ${propre} » existe déjà.`, 409);
      const made = await db.first<{ id: number }>("INSERT INTO categories (nom, sens) VALUES (?, ?) RETURNING id", [propre, sens]);
      return { id: made?.id ?? 0 };
    },

    async supprimerCategorie(id: number): Promise<void> {
      if (await db.first("SELECT 1 FROM lignes WHERE categorie = ? UNION SELECT 1 FROM regles WHERE categorie = ?", [id, id]))
        throw new Refus("Cette catégorie sert à des lignes ou à une règle.", 409);
      if (!(await db.run("DELETE FROM categories WHERE id = ?", [id]))) throw new Refus("Cette catégorie n'existe pas.", 404);
    },

    regles,
    ajouterRegle,

    /** The lines the rule settled go to the next rule that matches, else back to À valider. */
    async supprimerRegle(id: number): Promise<{ changees: number }> {
      const avant = await regles();
      if (!avant.some((r) => r.id === id)) throw new Refus("Cette règle n'existe pas.", 404);
      const suite = await changements(avant.filter((r) => r.id !== id));
      await db.batch([{ sql: "DELETE FROM regles WHERE id = ?", params: [id] }, ...suite]);
      return { changees: suite.length };
    },

    /** Runs the rules on every line a hand did not settle. */
    async appliquer(): Promise<void> {
      await db.batch(await changements(await regles()));
    },

    /** What no rule settled: the pairs that look like a transfer, then the merchants, the most frequent first. */
    async aValider() {
      const lignes = await db.all<Brute>(A_CLASSER);
      const categories = new Map((await db.all<{ id: number; nom: string }>("SELECT id, nom FROM categories")).map((c) => [c.nom, c.id]));
      const groupes = new Map<string, Groupe>();
      for (const l of lignes) {
        const nom = marchand(l.libelle);
        const sens = sensDe(l.montant);
        const g = groupes.get(`${sens}|${nom}`);
        if (g) {
          g.nombre += 1;
          g.total += l.montant;
          g.du = l.date;
          g.suggestion ??= categories.get(suggestion(l.libelle, l.montant) ?? "") ?? null;
        } else {
          groupes.set(`${sens}|${nom}`, { marchand: nom, sens, nombre: 1, total: l.montant, exemple: l.libelle, du: l.date, au: l.date,
            suggestion: categories.get(suggestion(l.libelle, l.montant) ?? "") ?? null, regle_possible: !tropVague(nom) });
        }
      }
      const liste = [...groupes.values()].sort((a, b) => b.nombre - a.nombre || Math.abs(b.total) - Math.abs(a.total));
      const virements = paires(lignes);
      return { lignes: lignes.length, virements: virements.slice(0, 100), groupes: liste.slice(0, 100), total_virements: virements.length, total_groupes: liste.length };
    },

    /** Settles the lines of one merchant that wait, by a rule that will serve again or by hand for these alone. */
    async valider(nom: string, sens: Sens, choix: Choix, regle: boolean): Promise<{ changees: number }> {
      if (regle) return ajouterRegle(nom, sens, choix);
      await verifier(choix);
      const lignes = (await db.all<Brute>(A_CLASSER)).filter((l) => marchand(l.libelle) === nom && sensDe(l.montant) === sens);
      if (!lignes.length) throw new Refus("Ces lignes ne sont plus à valider.", 409);
      await db.batch(lignes.map((l) => aLaMain(l.id, choix)));
      return { changees: lignes.length };
    },

    /** Both sides of a transfer, checked again: the page may be older than the data. */
    async confirmerVirement(a: number, b: number): Promise<void> {
      const [x, y] = await db.all<Brute>("SELECT id, compte, date, montant FROM lignes WHERE id IN (?, ?) AND origine IS NULL", [a, b]);
      if (!x || !y || x.compte === y.compte || x.montant !== -y.montant || ecart(x.date, y.date) > MAX_JOURS) throw new Refus("Ces deux lignes ne sont plus un virement à confirmer.", 409);
      await db.batch([x, y].map((l) => aLaMain(l.id, { categorie: null, virement: true })));
    },

    /** One line settled by hand; no category and no transfer gives it back to the rules. */
    async classer(id: number, choix: Choix): Promise<void> {
      const ligne = await db.first<{ libelle: string; montant: number }>("SELECT libelle, montant FROM lignes WHERE id = ?", [id]);
      if (!ligne) throw new Refus("Cette ligne n'existe pas.", 404);
      if (choix.categorie === null && !choix.virement) {
        const r = regleDe(ligne.libelle, ligne.montant, await regles());
        await db.run("UPDATE lignes SET categorie = ?, virement = ?, origine = ? WHERE id = ?", [r?.categorie ?? null, r?.virement ?? 0, r ? "regle" : null, id]);
        return;
      }
      await verifier(choix);
      await db.batch([aLaMain(id, choix)]);
    },

    /**
     * Every month's totals by compartment, newest first, without the transfers. `complet`: the month is over, each of
     * its lines is settled, and each account it has lines of goes on after it, so its statement was not cut short.
     */
    async totaux(): Promise<Mois[]> {
      const mois = await db.all<Omit<Mois, "complet"> & { coupes: number }>(
        `SELECT substr(l.date, 1, 7) AS mois, l.compartiment,
           SUM(CASE WHEN ${ENTREE} THEN l.montant ELSE 0 END) AS entrees,
           -SUM(CASE WHEN ${SORTIE} THEN l.montant ELSE 0 END) AS sorties,
           COUNT(*) AS lignes, SUM(l.origine IS NULL) AS a_classer, SUM(l.origine IS 'regle') AS par_regle,
           SUM(substr(d.derniere, 1, 7) = substr(l.date, 1, 7)) AS coupes
         FROM lignes l LEFT JOIN categories k ON k.id = l.categorie
           JOIN (SELECT compte, MAX(date) AS derniere FROM lignes GROUP BY compte) d ON d.compte = l.compte
         GROUP BY 1, 2 ORDER BY 1 DESC, 2 DESC`);
      const courant = now().toISOString().slice(0, 7);
      // -0 + 0 is 0: an empty side is never written « -0 ».
      return mois.map(({ coupes, ...m }) => ({ ...m, sorties: m.sorties + 0, complet: m.mois < courant && !m.a_classer && !coupes }));
    },

    /** A month by category, the largest first; the lines that wait are a category of their own, without a name. */
    async detail(mois: string) {
      if (!/^\d{4}-\d{2}$/.test(mois)) throw new Refus("Mois illisible (AAAA-MM).", 400);
      return db.all<{ compartiment: string; nom: string | null; sens: "depense" | "revenu"; total: number; lignes: number }>(
        `SELECT l.compartiment, k.nom, CASE WHEN ${ENTREE} THEN 'revenu' ELSE 'depense' END AS sens, SUM(l.montant) AS total, COUNT(*) AS lignes
         FROM lignes l LEFT JOIN categories k ON k.id = l.categorie
         WHERE l.virement = 0 AND substr(l.date, 1, 7) = ? GROUP BY 1, 2, 3 ORDER BY 3, ABS(SUM(l.montant)) DESC`, [mois]);
    },
  };
}
