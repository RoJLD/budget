// The « Prévision » screen: a sentence, three figures and a chart, read in the workbook shown below them. The workbook holds
// every sum (classeur.js); it is kept by Budget's server, on this computer, a second after each change.
//
// The spreadsheet's code is not ours: it runs in a closed frame (tableur/index.html), which has no origin. From there it reads
// neither this page nor Budget's API, and sends nothing out. It gets the averages and the workbook, and answers with numbers and a file.
const $ = (id) => document.getElementById(id);
const euros = (n) => new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(n);
const ABREGE = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const de = (m) => (/^[ao]/.test(m) ? `d'${m}` : `de ${m}`);
const REGLAGES = ["depart", "reserve", "revenus", "prix"];
/** The cases: what the incomes and the prices do, in %. */
const CAS = { prudent: { revenus: -5, prix: 5 }, normal: { revenus: 0, prix: 2 }, favorable: { revenus: 3, prix: 1 } };
const b64 = (u) => { let s = ""; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
const octets = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));

let outils, page, cadre;
let d = null;         // what the workbook says, or null when a formula is in error
let fichier = null;   // the workbook as it is now, an .xlsx
let vues = "";        // the averages the workbook on screen was given
let revision = 0;
let perdues = [];
let version = 0;

// ---- The sentence, the figures, the chart
let frappe = 0, suite = 0;
function montrer() {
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
        ({ revision } = await outils.api("/api/prevision", "POST", { classeur: b64(fichier), revision }));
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
  if (aGarder && !arrete && !envoi) fetch("/api/prevision", { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify({ classeur: b64(fichier), revision }) }).catch(() => undefined);
});

// ---- The closed frame
const nuit = () => { const t = document.documentElement.dataset.theme; return t ? t === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches; };
// « * »: a frame without an origin has no other address. The page's own policy keeps another site from taking its place.
const dire = (message, transfert = []) => cadre.contentWindow.postMessage(message, "*", transfert);
const attendus = new Map(); // the answers waited for, by the message's type
const attendre = (type) => new Promise((resolve, reject) => { attendus.set(type, { resolve, reject }); });
const BLOQUE = "La règle de sécurité de l'app bloque encore le tableur. Le reste de Budget n'est pas touché.";

/** What the frame says is checked like a stranger's: numbers, a month, a file. */
function etat(m) {
  const nombres = (v) => Array.isArray(v) && v.every(Number.isFinite);
  const l = m.lu;
  const bon = l && nombres(l.soldes) && l.soldes.length === 12 && nombres([l.reste, l.depart, l.reserve, l.revenus, l.prix]) && /^\d{4}-(0[1-9]|1[0-2])$/.test(l.debut);
  if (!(m.fichier instanceof Uint8Array)) return;
  d = bon ? l : null;
  fichier = m.fichier;
  perdues = Array.isArray(m.perdues) ? m.perdues.map(String) : [];
  montrer();
  if (m.change) changer();
}
window.addEventListener("message", (e) => {
  if (!cadre || e.source !== cadre.contentWindow || !e.data) return;
  const { type, version: v, message } = e.data;
  if (type === "etat" && v === version) etat(e.data);
  const attendu = attendus.get(type === "erreur" ? "ouvert" : type);
  if (type === "erreur") attendu?.reject(new Error(/unsafe-eval|Content Security Policy/i.test(message) ? BLOQUE : `Le tableur ne démarre pas : ${message}`));
  else attendu?.resolve(e.data);
});

/** The frame, once, and the engine's bytes: it may not fetch them itself. */
async function demarrer() {
  if (cadre) return;
  const res = await fetch("/ironcalc/engine.wasm");
  if (!res.ok) throw new Error("Un fichier du tableur manque : mets Budget à jour.");
  const moteur = await res.arrayBuffer();
  const pret = attendre("pret");
  cadre = Object.assign(document.createElement("iframe"), { title: "Tableau de la prévision", src: "/tableur/index.html" });
  cadre.setAttribute("sandbox", "allow-scripts");
  cadre.setAttribute("allow", "clipboard-read; clipboard-write");
  // Its scripts have run by then: without a word from them, the browser refused the page.
  cadre.addEventListener("load", () => setTimeout(() => attendus.get("pret").reject(new Error(BLOQUE)), 500));
  $("p-grille").replaceChildren(cadre);
  try {
    await pret;
    const ouvert = attendre("ouvert");
    dire({ type: "moteur", moteur }, [moteur]);
    await ouvert;
  } catch (e) {
    cadre.remove();
    cadre = undefined;
    throw e;
  }
  new window.ResizeObserver(() => { if (fichier && !$("p-corps").hidden) montrer(); }).observe($("p-annonce"));
  const theme = () => dire({ type: "theme", nuit: nuit() });
  new window.MutationObserver(theme).observe(document.documentElement, { attributeFilter: ["data-theme"] });
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", theme);
}

let ouverture = null;
/** Opens the screen, or brings it up to date with what was imported or classified since. */
export function ouvrir(o) {
  outils = o;
  return ouverture ??= (async () => {
    if (!cadre) $("p-detail").textContent = "Chargement du tableur (4 Mo)…";
    await demarrer();
    if (fichier) {
      const point = attendre("point");
      dire({ type: "point" }); // what was typed a moment ago comes before its answer
      await point;
    }
    await garder();
    if (aGarder) return; // a change that could not be written is not thrown away
    page = await outils.api("/api/prevision");
    const cle = JSON.stringify([page.mois, page.lus, page.provisoire, page.moyennes]);
    if (fichier && cle === vues && page.revision === revision) return;
    await charger(cle);
  })().finally(() => { ouverture = null; });
}
async function charger(cle) {
  // Shown first: a grid measures the place it has.
  $("p-corps").hidden = false;
  const ouvert = attendre("ouvert");
  version++;
  dire({ type: "ouvrir", version, classeur: page.classeur ? octets(page.classeur) : null, moyennes: page.moyennes, debut: page.mois, etroit: window.innerWidth < 600, nuit: nuit() });
  aGarder = arrete = false;
  for (const k of REGLAGES) $(`p-${k}`).setAttribute("aria-invalid", "false");
  const { lisible } = await ouvert;
  $("p-repartir").hidden = false;
  $("p-corps").hidden = $("p-exporter").hidden = !lisible;
  if (!lisible) {
    fichier = null;
    $("p-phrase").textContent = "Ta prévision enregistrée ne se lit plus";
    $("p-detail").textContent = "Rien n'a été effacé. Tu peux en commencer une autre, à partir de tes relevés.";
    return;
  }
  revision = page.revision;
  vues = cle;
  source();
}

// ---- The fields and the buttons write in the workbook
const regler = (valeurs) => dire({ type: "regler", valeurs });
for (const k of REGLAGES) $(`p-${k}`).addEventListener("input", (e) => {
  frappe = Date.now();
  const v = e.target.value.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".").replace("\u2212", "-");
  const vide = v === "" && (k === "depart" || k === "reserve");
  const bon = vide || /^[+-]?\d{1,9}(\.\d{1,4})?$/.test(v);
  e.target.setAttribute("aria-invalid", String(!bon));
  if (bon) regler({ [k]: vide ? "" : Number(v) });
});
for (const b of document.querySelectorAll("[data-cas]")) b.addEventListener("click", () => {
  for (const k of Object.keys(CAS[b.dataset.cas])) $(`p-${k}`).setAttribute("aria-invalid", "false");
  regler(CAS[b.dataset.cas]);
});
$("p-avancer").addEventListener("click", () => {
  regler({ debut: page.mois, depart: "" });
  $("p-depart").focus();
});
$("p-exporter").addEventListener("click", () => {
  const url = URL.createObjectURL(new window.Blob([fichier], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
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
    await charger(JSON.stringify([page.mois, page.lus, page.provisoire, page.moyennes]));
    return "Nouvelle prévision, à partir de tes relevés.";
  });
});
