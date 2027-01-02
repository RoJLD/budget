// The forecast's workbook: made from the averages, brought up to date, and read. All the sums are its formulas; the page
// only reads them. It takes the engine's Model and no browser, so the tests run it as it is.
export const PREVISION = 0, HYPOTHESES = 1, LECTURE = 2;
export const REGLAGES = ["depart", "reserve", "revenus", "prix"];
/** The cases: what the incomes and the prices do, in %. */
export const CAS = { prudent: { revenus: -5, prix: 5 }, normal: { revenus: 0, prix: 2 }, favorable: { revenus: 3, prix: 1 } };
const MOIS = 12, TOTAL = MOIS + 2, TETE = 6, FIN = 200;
/** What a rise of the prices leaves as it is until its contract changes; the user says otherwise in the sheet. */
const FIXES = ["Logement", "Abonnements et télécoms", "Assurances", "Impôts et taxes", "Frais bancaires"];
const LIGNES = { entrees: "Entrées", uneFois: "Prévues une fois", depenses: "Dépenses", reste: "Reste du mois", solde: "Solde en fin de mois" };
const EUROS = '#,##0 "€"';

const col = (c) => String.fromCharCode(64 + c);
/** A number as it is typed in French, where the decimal sign is a comma. */
const saisie = (n) => String(n).replace(".", ",");
const ecrire = (m, feuille, ligne, colonne, valeur) => m.setUserInput(feuille, ligne, colonne, String(valeur));
const style = (m, sheet, row, column, height, width, path, value) => m.updateRangeStyle({ sheet, row, column, height, width }, path, value);
/** What the user typed is text: a name that begins like a formula must not become one. */
const texte = (nom) => (/^[=+\-@']/.test(nom) ? `'${nom}` : nom);
const nomEn = (m, feuille, ligne) => m.getCellContent(feuille, ligne, 1).replace(/^'/, "").trim();
function ligneDe(m, feuille, nom, de = 1) {
  for (let l = de; l <= FIN; l++) if (nomEn(m, feuille, l) === nom) return l;
  return 0;
}

/** The formulas of one category's row, whose assumptions are at the row `h` of the other sheet. */
function ligneCategorie(m, ligne, h, { nom, sens }) {
  ecrire(m, PREVISION, ligne, 1, texte(nom));
  const H = (c) => `Hypothèses!$${c}$${h}`;
  const base = `SI(${H("C")}="";${H("B")};${H("C")})`;
  for (let c = 2; c < TOTAL; c++) {
    ecrire(m, PREVISION, ligne, c, sens === "revenu" ? `=${base}*(1+Hypothèses!$B$3)` : `=${base}*(1+SI(${H("D")}="oui";Hypothèses!$B$4;0))^(${c - 1}/12)`);
  }
  ecrire(m, PREVISION, ligne, TOTAL, `=SOMME(B${ligne}:M${ligne})`);
  style(m, PREVISION, ligne, 1, 1, TOTAL, "font.b", "false");
  style(m, PREVISION, ligne, 2, 1, MOIS + 1, "num_fmt", "#,##0");
}
function hypothese(m, h, { nom, sens, moyenne }) {
  [texte(nom), saisie(moyenne / 100), "", sens === "revenu" ? "" : FIXES.includes(nom) ? "non" : "oui"].forEach((v, i) => ecrire(m, HYPOTHESES, h, i + 1, v));
}
function somme(m, ligne, de, a) {
  for (let c = 2; c < TOTAL; c++) ecrire(m, PREVISION, ligne, c, a < de ? "0" : `=SOMME(${col(c)}${de}:${col(c)}${a})`);
}

/** A new workbook. `moyennes`: one per category, in cents, an expense positive. `debut`: its first month, AAAA-MM. */
export function nouveau(Model, { moyennes, debut, etroit = false }) {
  const m = new Model("Prévision", "fr", "Europe/Paris", "fr");
  m.pauseEvaluation();
  m.renameSheet(PREVISION, "Prévision");
  for (const [i, nom] of [[HYPOTHESES, "Hypothèses"], [LECTURE, "Lecture"]]) { m.newSheet(); m.renameSheet(i, nom); }

  const h = (l, c, v) => ecrire(m, HYPOTHESES, l, c, v);
  [["Solde de départ", ""], ["Réserve à garder", ""], ["Évolution des revenus", "0%"], ["Hausse des prix sur l'an", "2%"], ["Premier mois", `01/${debut.slice(5)}/${debut.slice(0, 4)}`]]
    .forEach(([nom, v], i) => { h(i + 1, 1, nom); h(i + 1, 2, v); });
  ["Catégorie", "Moyenne par mois", "Ta valeur", "Suit les prix"].forEach((t, i) => h(TETE, i + 1, t));
  ["Dépense prévue une fois", "Mois", "Montant"].forEach((t, i) => h(TETE, i + 6, t));
  const liste = [...moyennes.filter((x) => x.sens === "revenu"), ...moyennes.filter((x) => x.sens !== "revenu")];
  liste.forEach((x, i) => hypothese(m, TETE + 1 + i, x));
  const n = FIN - TETE;
  for (const [l, c, haut, large, format] of [[1, 2, 2, 1, EUROS], [3, 2, 2, 1, "0.0%"], [5, 2, 1, 1, "mmm yyyy"], [TETE + 1, 2, n, 2, EUROS], [TETE + 1, 7, n, 1, "mmm yyyy"], [TETE + 1, 8, n, 1, EUROS]])
    style(m, HYPOTHESES, l, c, haut, large, "num_fmt", format);
  style(m, HYPOTHESES, TETE, 1, 1, 8, "font.b", "true");
  [190, 130, 90, 100, 30, 200, 95, 95].forEach((w, i) => m.setColumnsWidth(HYPOTHESES, i + 1, i + 1, w));

  const revenus = liste.filter((x) => x.sens === "revenu").length;
  const entrees = 2 + revenus, uneFois = entrees + 1 + liste.length - revenus, depenses = uneFois + 1, reste = depenses + 1, solde = reste + 1;
  ecrire(m, PREVISION, 1, 1, "Catégorie");
  ecrire(m, PREVISION, 1, TOTAL, "Total");
  liste.forEach((x, i) => ligneCategorie(m, i < revenus ? 2 + i : 3 + i, TETE + 1 + i, x));
  Object.entries({ entrees, uneFois, depenses, reste, solde }).forEach(([k, l]) => ecrire(m, PREVISION, l, 1, LIGNES[k]));
  somme(m, entrees, 2, entrees - 1);
  somme(m, depenses, entrees + 1, uneFois);
  for (let c = 2; c < TOTAL; c++) {
    const C = col(c), avant = col(c - 1);
    ecrire(m, PREVISION, 1, c, c === 2 ? "=Hypothèses!$B$5" : `=MOIS.DECALER(${avant}1;1)`);
    // Any day of the month will do: « 14/07/2027 » is July.
    ecrire(m, PREVISION, uneFois, c, `=SOMME.SI.ENS(Hypothèses!$H$${TETE + 1}:$H$${FIN};Hypothèses!$G$${TETE + 1}:$G$${FIN};">="&${C}$1;Hypothèses!$G$${TETE + 1}:$G$${FIN};"<"&MOIS.DECALER(${C}$1;1))`);
    ecrire(m, PREVISION, reste, c, `=${C}${entrees}-${C}${depenses}`);
    ecrire(m, PREVISION, solde, c, `=${c === 2 ? "Hypothèses!$B$1" : `${avant}${solde}`}+${C}${reste}`);
  }
  for (const l of [entrees, uneFois, depenses, reste]) ecrire(m, PREVISION, l, TOTAL, `=SOMME(B${l}:M${l})`);
  style(m, PREVISION, 1, 2, 1, MOIS, "num_fmt", "mmm yy");
  style(m, PREVISION, 1, 2, 1, MOIS + 1, "alignment.horizontal", "right");
  for (const l of [entrees, uneFois, depenses, reste, solde]) style(m, PREVISION, l, 2, 1, MOIS + 1, "num_fmt", "#,##0");
  for (const l of [1, entrees, depenses, reste, solde]) style(m, PREVISION, l, 1, 1, TOTAL, "font.b", "true");
  m.addConditionalFormatting(PREVISION, `B${solde}:M${solde}`, { type: "CellIs", operator: "LessThan", formula: "Hypothèses!$B$2", formula2: null, stop_if_true: false,
    format: { fill: { color: "#F5BFD0" }, font: { color: "#3A0D1D", b: true } } });
  m.setColumnsWidth(PREVISION, 1, 1, etroit ? 150 : 178);
  m.setColumnsWidth(PREVISION, 2, MOIS + 1, 66);
  m.setColumnsWidth(PREVISION, TOTAL, TOTAL, 74);
  m.setFrozenColumnsCount(PREVISION, 1);
  m.setFrozenRowsCount(PREVISION, 1);

  // What the page reads, on a hidden sheet: its references follow a row that is moved or renamed, and its plain format
  // does not change with the one the user gives to a cell.
  for (let c = 2; c < TOTAL; c++) ecrire(m, LECTURE, 1, c - 1, `=Prévision!${col(c)}${solde}`);
  ecrire(m, LECTURE, 2, 1, `=Prévision!N${reste}`);
  ["$B$1", "$B$2", "$B$3", "$B$4", "$B$5"].forEach((r, i) => ecrire(m, LECTURE, 3, i + 1, `=Hypothèses!${r}`));
  ecrire(m, LECTURE, 4, 1, '=SI(Hypothèses!$B$1="";0;1)');
  style(m, LECTURE, 1, 1, 4, MOIS, "num_fmt", "0.0000");
  m.hideSheet(LECTURE);
  m.resumeEvaluation();
  m.evaluate();
  m.setSelectedSheet(PREVISION);
  return rouvrir(Model, enregistrer(m)); // read again, so that « Annuler » does not undo the making of the workbook
}

/** The workbook as an .xlsx file: an open format, which another version of the engine, or Excel, reads as well. */
export const enregistrer = (m) => m.toXlsx();
export function rouvrir(Model, octets) {
  const m = Model.fromXlsx(octets, "Prévision", "fr", "Europe/Paris", "fr");
  m.evaluate();
  return m;
}

/**
 * The statements' averages written again in a workbook kept from before; « Ta valeur » is never touched. A category it does not have
 * gets its row in both sheets. Gives the names it could not place, where the user took away the rows it goes by.
 */
export function actualiser(m, moyennes) {
  const connues = new Map(moyennes.map((x) => [x.nom, x]));
  let libre = 0;
  for (let l = TETE + 1; l <= FIN; l++) {
    const nom = nomEn(m, HYPOTHESES, l);
    if (!nom && !libre && [2, 3, 4].every((c) => !m.getCellContent(HYPOTHESES, l, c))) libre = l;
    const ici = m.getCellContent(HYPOTHESES, l, 2);
    if (!nom || (!connues.has(nom) && !ici)) continue;
    const voulu = saisie((connues.get(nom)?.moyenne ?? 0) / 100);
    if (ici !== voulu) ecrire(m, HYPOTHESES, l, 2, voulu);
    connues.delete(nom);
  }
  const perdues = [];
  for (const x of connues.values()) {
    if (!x.moyenne) continue;
    const entrees = ligneDe(m, PREVISION, LIGNES.entrees, 2), uneFois = ligneDe(m, PREVISION, LIGNES.uneFois, 2), depenses = ligneDe(m, PREVISION, LIGNES.depenses, 2);
    const at = x.sens === "revenu" ? entrees : uneFois;
    if (!libre || !entrees || !at || (x.sens !== "revenu" && depenses !== uneFois + 1)) { perdues.push(x.nom); continue; }
    hypothese(m, libre, x);
    m.insertRows(PREVISION, at, 1);
    ligneCategorie(m, at, libre, x);
    if (x.sens === "revenu") somme(m, at + 1, 2, at);
    else somme(m, depenses + 1, entrees + 1, uneFois + 1);
    for (libre += 1; libre <= FIN && [1, 2, 3, 4].some((c) => m.getCellContent(HYPOTHESES, libre, c)); libre++);
    if (libre > FIN) libre = 0;
  }
  return perdues;
}

const nombre = (m, l, c) => {
  const t = m.getFormattedCellValue(LECTURE, l, c).replace(/[\s\u00a0\u202f]/g, "").replace("\u2212", "-").replace(",", ".");
  return t === "" ? NaN : Number(t);
};
/** AAAA-MM of a spreadsheet's date, counted in days from 1899-12-30. */
const moisDe = (jours) => (jours > 0 ? new Date(Date.UTC(1899, 11, 30) + Math.floor(jours) * 864e5).toISOString().slice(0, 7) : "");
/** What the page shows, in euros and in %, or null when a formula is in error. */
export function lire(m) {
  const soldes = Array.from({ length: MOIS }, (_, i) => nombre(m, 1, i + 1));
  const [depart, reserve, revenus, prix, premier] = [1, 2, 3, 4, 5].map((c) => nombre(m, 3, c));
  const lu = { soldes, reste: nombre(m, 2, 1) / MOIS, depart, reserve, revenus: arrondi(revenus * 100), prix: arrondi(prix * 100), debut: moisDe(premier), departEcrit: nombre(m, 4, 1) === 1 };
  return [...soldes, lu.reste, depart, reserve, revenus, prix].every(Number.isFinite) && lu.debut ? lu : null;
}
const arrondi = (n) => Math.round(n * 100) / 100;

/** Writes an assumption where the workbook now has it: a row inserted above moved it. */
export function regler(m, nom, valeur) {
  const colonne = { depart: 1, reserve: 2, revenus: 3, prix: 4, debut: 5 }[nom];
  const [, c, l] = /!\$?([A-Z])\$?(\d+)$/.exec(m.getCellContent(LECTURE, 3, colonne)) ?? [];
  if (!l) return false;
  const v = nom === "debut" ? `01/${valeur.slice(5)}/${valeur.slice(0, 4)}` : valeur === "" ? "" : saisie(valeur) + (nom === "revenus" || nom === "prix" ? "%" : "");
  ecrire(m, HYPOTHESES, Number(l), c.charCodeAt(0) - 64, v);
  return true;
}
