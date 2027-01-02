// The « Prévision » screen: a sentence, three figures and a chart, read in the workbook shown below them. The workbook holds
// every sum (classeur.js); it is kept by Budget's server, on this computer, a second after each change.
import { actualiser, CAS, enregistrer, lire, nouveau, regler, REGLAGES, rouvrir } from "/classeur.js";

const $ = (id) => document.getElementById(id);
const euros = (n) => new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(n);
const ABREGE = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const de = (m) => (/^[ao]/.test(m) ? `d'${m}` : `de ${m}`);
const b64 = (u) => { let s = ""; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
const octets = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));

let outils, moteur, racine, ref, model, page;
let vues = "";        // the averages the workbook on screen was given
let revision = 0;
let perdues = [];
let version = 0;

// ---- The sentence, the figures, the chart
let frappe = 0, suite = 0;
function montrer() {
  const d = lire(model);
  clearTimeout(suite);
  // The first balance brings the chart, above its field: once it is typed, not at its first digit.
  if (d?.departEcrit && $("p-figure").hidden && document.activeElement === $("p-depart") && Date.now() - frappe < 800) {
    suite = setTimeout(montrer, 800);
    return;
  }
  $("p-chiffres").hidden = $("p-figure").hidden = !d?.departEcrit;
  $("p-avancer").hidden = !d || d.debut >= page.mois;
  if (!d) {
    $("p-phrase").textContent = "La prévision ne se calcule plus";
    $("p-detail").textContent = "Une formule du tableau est en erreur. Annule ta dernière saisie dans le tableau.";
    return;
  }
  const noms = d.soldes.map((_, i) => (Number(d.debut.slice(5)) - 1 + i) % 12), nom = (i) => MOIS[noms[i]];
  for (const k of REGLAGES) {
    const champ = $(`p-${k}`);
    if (document.activeElement !== champ && champ.getAttribute("aria-invalid") !== "true") champ.value = k === "depart" && !d.departEcrit ? "" : String(Math.round(d[k] * 100) / 100).replace(".", ",");
  }
  for (const b of document.querySelectorAll("[data-cas]")) { const c = CAS[b.dataset.cas]; b.setAttribute("aria-pressed", String(c.revenus === d.revenus && c.prix === d.prix)); }
  $("p-depart-nom").textContent = `Solde au 1er ${ABREGE[noms[0]]} (€)`;
  $("p-avancer").textContent = `La faire commencer en ${outils.nomMois(page.mois)}`;
  if (!d.departEcrit) {
    $("p-phrase").textContent = `Combien avais-tu au 1er ${outils.nomMois(d.debut)} ?`;
    $("p-detail").textContent = "Écris ce solde, tous comptes courants réunis : la prévision part de là.";
    return;
  }
  const bas = Math.min(...d.soldes), i = d.soldes.indexOf(bas), ecart = d.reserve - bas, sous = d.soldes.filter((s) => s < d.reserve).length;
  $("p-phrase").textContent = bas < 0 ? `Ton compte passerait dans le rouge : ${euros(bas)} fin ${nom(i)}` : ecart > 0 ? `Ton solde descendrait à ${euros(bas)} fin ${nom(i)}` : "Ta réserve tiendrait toute l'année";
  $("p-detail").textContent = ecart > 0 ? `C'est ${euros(ecart)} sous la réserve que tu veux garder. ${sous > 1 ? `${sous} mois sont concernés.` : "C'est le seul mois concerné."}` : `Le point le plus bas serait ${euros(bas)}, à la fin ${de(nom(i))}.`;
  $("p-fin-mois").textContent = `Solde fin ${nom(11)}`;
  $("p-fin").textContent = euros(d.soldes[11]);
  $("p-reste").textContent = euros(d.reste);
  $("p-sous").textContent = String(sous);
  const [an, m] = d.debut.split("-").map(Number);
  $("p-legende").textContent = `Solde en fin de mois, ${de(outils.nomMois(d.debut))} à ${outils.nomMois(new Date(Date.UTC(an, m + 10, 1)).toISOString().slice(0, 7))}. En pointillé, la réserve à garder ; en rose, les mois en dessous.`;
  dessiner(d, i, noms);
}
function dessiner(d, creux, noms) {
  const svg = $("p-graphe"), L = svg.clientWidth, A = 220, g = 4, bas = 24, haut = 26;
  if (!L) return;
  const max = Math.max(d.reserve, ...d.soldes, 1), min = Math.min(0, d.reserve, ...d.soldes), y = (v) => haut + ((max - v) / (max - min)) * (A - haut - bas);
  const pas = L / 12, tout = L > 700;
  const el = (n, attributs, texte = "") => { const e = document.createElementNS("http://www.w3.org/2000/svg", n); for (const [k, v] of Object.entries(attributs)) e.setAttribute(k, v); e.textContent = texte; return e; };
  svg.setAttribute("viewBox", `0 0 ${L} ${A}`);
  svg.setAttribute("aria-label", `Solde en fin de mois : ${d.soldes.map((s, i) => `${MOIS[noms[i]]} ${euros(s)}`).join(", ")}`);
  svg.replaceChildren(...d.soldes.flatMap((s, i) => {
    const sous = s < d.reserve, x = i * pas + g, milieu = x + pas / 2 - g;
    return [el("rect", { x, y: Math.min(y(s), y(0)), width: pas - 2 * g, height: Math.max(1, Math.abs(y(s) - y(0))), rx: 3, class: sous ? "sous" : "ok" }),
      ...(tout || i === creux || (i === 11 && creux < 9) ? [el("text", { x: Math.min(Math.max(milieu, 24), L - 24), y: Math.min(y(s), y(0)) - 6, "text-anchor": "middle", class: sous ? "fort" : "" }, euros(s))] : []),
      el("text", { x: milieu, y: A - 6, "text-anchor": "middle", class: "mois" }, tout ? ABREGE[noms[i]] : MOIS[noms[i]][0].toUpperCase())];
  }), el("line", { x1: 0, x2: L, y1: y(d.reserve), y2: y(d.reserve), class: "reserve" }));
}
function source() {
  const { lus, provisoire } = page;
  const mois = lus.length === 1 ? outils.nomMois(lus[0]) : `${lus.length} mois, ${de(outils.nomMois(lus.at(-1) ?? page.mois))} à ${outils.nomMois(lus[0] ?? page.mois)}`;
  const lu = !lus.length ? "Aucun mois fini dans tes comptes perso : écris tes montants dans « Ta valeur »."
    : provisoire ? `Moyennes provisoires (${mois}) : aucun de ces mois n'est complet, il reste des lignes à valider ou un relevé à importer.`
      : `Moyennes de tes relevés : ${mois}, sans les virements entre tes comptes.`;
  $("p-source").textContent = `${lu}${perdues.length ? ` Pas de place trouvée dans le tableau pour : ${perdues.join(", ")}.` : ""}`;
}

// ---- Keeping the workbook
let attente = 0, aGarder = false, envoi = null, arrete = false;
function changer() {
  aGarder = true;
  clearTimeout(attente);
  attente = setTimeout(garder, 1000);
}
/** Writes what changed, one request at a time; resolves once all is written, or refused. */
function garder() {
  clearTimeout(attente);
  return envoi ??= (async () => {
    while (aGarder && !arrete) {
      aGarder = false;
      try {
        ({ revision } = await outils.api("/api/prevision", "POST", { classeur: b64(enregistrer(model)), revision }));
        $("p-etat").textContent = "Enregistré sur ta machine.";
      } catch (e) {
        aGarder = true;
        arrete = e.statut === 409; // the other window's work stays; this one is no longer written
        $("p-etat").textContent = `Pas enregistré : ${e.message}`;
        return;
      }
    }
  })().finally(() => { envoi = null; });
}
window.addEventListener("pagehide", () => {
  releve();
  if (aGarder && !arrete && !envoi) fetch("/api/prevision", { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify({ classeur: b64(enregistrer(model)), revision }) }).catch(() => undefined);
});
/** The grid does not tell its changes: the engine's queue of them does, longer than a byte once there is one. */
function releve() {
  if (!model || model.flushSendQueue().length < 2) return;
  montrer();
  changer();
}

// ---- The grid, in Budget's colours
const nuit = () => { const t = document.documentElement.dataset.theme; return t ? t === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches; };
const JOUR = { "--palette-primary-main": "#0f6353", "--palette-sheet-outline-color": "#0f6353", "--palette-sheet-header-background": "#edf6f2", "--palette-sheet-header-corner-background": "#edf6f2", "--palette-sheet-header-selected-background": "#cfe3db", "--palette-sheet-grid-color": "#dcebe5" };
const NUIT = { "--palette-primary-main": "#7ed0ba", "--palette-sheet-outline-color": "#7ed0ba", "--palette-sheet-header-background": "#142621", "--palette-sheet-header-corner-background": "#142621", "--palette-common-white": "#0b1714" };
function grille() {
  if (!model) return;
  const themeVariables = nuit() ? { ...moteur.darkThemeVariables, ...NUIT } : JOUR;
  moteur.flushSync(() => racine.render(moteur.createElement(moteur.IronCalc, { key: version, ref, model, themeVariables, rootContainer: $("p-grille") })));
  ref.current?.setLanguage("fr-FR");
}
function poser(nouveauModele) {
  model = nouveauModele;
  model.flushSendQueue();
  version++;
  aGarder = arrete = false;
  $("p-corps").hidden = $("p-exporter").hidden = false;
  $("p-repartir").hidden = false;
  for (const k of REGLAGES) $(`p-${k}`).setAttribute("aria-invalid", "false");
  grille();
  source();
  montrer();
}

/** The engine, once: its bytes come from this server like the rest. */
async function demarrer() {
  if (moteur) return;
  document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: "/ironcalc/ironcalc.css" }));
  const m = await import("/ironcalc/ironcalc.js");
  const res = await fetch("/ironcalc/engine.wasm");
  if (!res.ok) throw new Error("Un fichier du tableur manque : mets Budget à jour.");
  const code = await res.arrayBuffer();
  try {
    await m.start(code);
  } catch (e) {
    throw /unsafe-eval|Content Security Policy/i.test(e.message) ? new Error("La règle de sécurité de l'app bloque encore le tableur. Le reste de Budget n'est pas touché.") : e;
  }
  await m.init();
  moteur = m;
  racine = m.createRoot($("p-grille"));
  ref = m.createRef();
  setInterval(releve, 200);
  new window.ResizeObserver(() => { if (model && !$("p-corps").hidden) montrer(); }).observe($("p-annonce"));
  new window.MutationObserver(grille).observe(document.documentElement, { attributeFilter: ["data-theme"] });
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", grille);
}

let ouverture = null;
/** Opens the screen, or brings it up to date with what was imported or classified since. */
export function ouvrir(o) {
  outils = o;
  return ouverture ??= (async () => {
    if (!moteur) $("p-detail").textContent = "Chargement du tableur (4 Mo)…";
    await demarrer();
    releve();
    await garder();
    if (aGarder) return; // a change that could not be written is not thrown away
    page = await outils.api("/api/prevision");
    const cle = JSON.stringify([page.mois, page.lus, page.provisoire, page.moyennes]);
    if (model && cle === vues && page.revision === revision) return;
    charger(cle);
  })().finally(() => { ouverture = null; });
}
function charger(cle) {
  const { Model } = moteur;
  let m;
  perdues = [];
  if (page.classeur) {
    try {
      m = rouvrir(Model, octets(page.classeur));
      perdues = actualiser(m, page.moyennes);
      m = rouvrir(Model, enregistrer(m)); // so that « Annuler » does not undo the new averages
    } catch {
      model = undefined;
      $("p-corps").hidden = $("p-exporter").hidden = true;
      $("p-repartir").hidden = false;
      $("p-phrase").textContent = "Ta prévision enregistrée ne se lit plus";
      $("p-detail").textContent = "Rien n'a été effacé. Tu peux en commencer une autre, à partir de tes relevés.";
      return;
    }
  } else m = nouveau(Model, { moyennes: page.moyennes, debut: page.mois, etroit: window.innerWidth < 600 });
  revision = page.revision;
  vues = cle;
  poser(m);
}

// ---- The fields and the buttons write in the workbook
const apres = () => { ref.current?.workbook?.refresh(); releve(); };
for (const k of REGLAGES) $(`p-${k}`).addEventListener("input", (e) => {
  frappe = Date.now();
  const v = e.target.value.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".").replace("\u2212", "-");
  const vide = v === "" && (k === "depart" || k === "reserve");
  const bon = vide || /^[+-]?\d{1,9}(\.\d{1,4})?$/.test(v);
  e.target.setAttribute("aria-invalid", String(!bon));
  if (bon && regler(model, k, vide ? "" : Number(v))) apres();
});
for (const b of document.querySelectorAll("[data-cas]")) b.addEventListener("click", () => {
  for (const [k, v] of Object.entries(CAS[b.dataset.cas])) { $(`p-${k}`).setAttribute("aria-invalid", "false"); regler(model, k, v); }
  apres();
});
$("p-avancer").addEventListener("click", () => {
  regler(model, "debut", page.mois);
  regler(model, "depart", "");
  apres();
  $("p-depart").focus();
});
$("p-exporter").addEventListener("click", () => {
  const url = URL.createObjectURL(new window.Blob([enregistrer(model)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  Object.assign(document.createElement("a"), { href: url, download: `prevision-${page.mois}.xlsx` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
});
$("p-repartir").addEventListener("click", () => {
  if (!window.confirm("Effacer cette prévision et repartir des moyennes de tes relevés ? Tes valeurs, ta réserve et tes dépenses prévues seront perdues.")) return;
  outils.act($("p-repartir"), "p-etat", async () => {
    await envoi;
    clearTimeout(attente);
    aGarder = false;
    await outils.api("/api/prevision", "DELETE");
    page = await outils.api("/api/prevision");
    charger(JSON.stringify([page.mois, page.lus, page.provisoire, page.moyennes]));
    return "Nouvelle prévision, à partir de tes relevés.";
  });
});
