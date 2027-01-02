// What settles a line without a hand: the merchant read in its label, the rules, the pairs that look like a transfer.
// Pure: nothing here reads the database, and nothing leaves the machine.
import { key } from "./text.ts";

export type Sens = "entree" | "sortie";
export const sensDe = (montant: number): Sens => (montant > 0 ? "entree" : "sortie");

/** A rule: the text to find (already a key), for one direction or both, and what it says of the line. */
export interface Regle {
  id: number;
  texte: string;
  sens: Sens | null;
  categorie: number | null;
  virement: number;
}

/** What a bank writes before the merchant's name; alone, these words name nobody. */
const BRUIT = new Set(["achat", "avis", "carte", "cb", "cheque", "chq", "d", "de", "debit", "des", "du", "en", "emis", "faveur", "facture",
  "inst", "instantane", "le", "paiement", "par", "prelevement", "prlv", "psc", "recu", "retrait", "sepa", "vers", "vir", "virement", "web"]);

/** Whether a rule on this text would catch lines that have nothing in common. */
export const tropVague = (texte: string) => texte.length < 3 || texte.split(" ").every((w) => BRUIT.has(w) || /^\d+$/.test(w));

/**
 * The merchant of a label: four words at most, after the bank's own words, up to the first number (a date, a card, a
 * reference). It is a run of the label's key, so a rule made from it finds the same lines again.
 */
export function marchand(libelle: string): string {
  const words = key(libelle).split(" ");
  const start = words.findIndex((w) => !BRUIT.has(w) && !/\d/.test(w));
  if (start < 0) return words.join(" ");
  const rest = words.slice(start, start + 4);
  const end = rest.findIndex((w) => /\d/.test(w));
  return (end < 0 ? rest : rest.slice(0, end)).join(" ");
}

/** The text is found at the start of a word: « cafe » is in « CAFÉ DU COIN », « port » is not in « TRANSPORT ». */
const contient = (cle: string, texte: string) => ` ${cle}`.includes(` ${texte}`);

/** The first rule that matches, in the order given. */
export function regleDe(libelle: string, montant: number, regles: readonly Regle[]): Regle | null {
  const cle = key(libelle);
  return regles.find((r) => (r.sens === null || r.sens === sensDe(montant)) && contient(cle, r.texte)) ?? null;
}

// A first guess, shown and never applied by itself: words of everyday labels, and the category the app starts with.
const INDICES: [Sens, string, string[]][] = [
  ["sortie", "Courses", ["aldi", "auchan", "boulangerie", "carrefour", "casino", "franprix", "intermarche", "leclerc", "lidl", "monoprix", "picard", "supermarche"]],
  ["sortie", "Restaurants et cafés", ["bar", "brasserie", "burger", "cafe", "deliveroo", "mcdonald", "pizzeria", "restaurant", "uber eats"]],
  ["sortie", "Transports", ["autoroute", "essence", "parking", "peage", "ratp", "sncf", "station service", "taxi", "uber"]],
  ["sortie", "Logement", ["edf", "engie", "foncia", "loyer", "syndic", "veolia"]],
  ["sortie", "Abonnements et télécoms", ["bouygues telecom", "canal", "free mobile", "netflix", "orange", "sfr", "spotify"]],
  ["sortie", "Santé", ["dentiste", "docteur", "dr", "laboratoire", "opticien", "pharmacie"]],
  ["sortie", "Assurances", ["assurance", "axa", "macif", "maif", "matmut", "mutuelle"]],
  ["sortie", "Impôts et taxes", ["dgfip", "direction generale des finances", "impot"]],
  ["sortie", "Frais bancaires", ["commission", "cotisation carte", "frais"]],
  ["sortie", "Loisirs", ["cinema", "fnac", "librairie", "theatre"]],
  ["entree", "Salaire", ["paie", "salaire"]],
];
export function suggestion(libelle: string, montant: number): string | null {
  const cle = key(libelle);
  // The longest word found wins: « uber eats » before « uber ».
  let best: { nom: string; taille: number } | null = null;
  for (const [sens, nom, mots] of INDICES) {
    if (sens !== sensDe(montant)) continue;
    for (const mot of mots) if (` ${cle} `.includes(` ${mot} `) && mot.length > (best?.taille ?? 0)) best = { nom, taille: mot.length };
  }
  return best?.nom ?? null;
}

export interface Mouvement {
  id: number;
  compte: number;
  date: string;
  montant: number;
}
const JOUR = 86_400_000;
export const MAX_JOURS = 3;
/** Days between two dates. */
export const ecart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / JOUR;

/** The same amount out of one account and into another, three days apart at most. The closest dates first; a line is in one pair only. */
export function paires<T extends Mouvement>(lignes: readonly T[]): { sortie: T; entree: T }[] {
  const entrees = new Map<number, T[]>();
  for (const l of lignes) if (l.montant > 0) entrees.set(l.montant, [...(entrees.get(l.montant) ?? []), l]);
  const possibles = lignes.filter((l) => l.montant < 0).flatMap((sortie) =>
    (entrees.get(-sortie.montant) ?? [])
      .map((entree) => ({ sortie, entree, jours: ecart(sortie.date, entree.date) }))
      .filter((p) => p.entree.compte !== sortie.compte && p.jours <= MAX_JOURS));
  const prises = new Set<number>();
  return possibles.sort((a, b) => a.jours - b.jours || a.sortie.id - b.sortie.id || a.entree.id - b.entree.id).flatMap(({ sortie, entree }) => {
    if (prises.has(sortie.id) || prises.has(entree.id)) return [];
    prises.add(sortie.id).add(entree.id);
    return [{ sortie, entree }];
  });
}
