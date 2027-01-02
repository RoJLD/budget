// Budget's page: the lines, the import (preview, then confirm), the accounts. What a statement holds is written with
// textContent only, never as HTML, and none of it is kept on the device: the API answers `no-store`.
const $ = (id) => document.getElementById(id);
const euros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const montant = (cents) => euros.format(cents / 100);
const jour = (d) => d.split("-").reverse().join("/");
const nomMois = (m) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });
const pluriel = (n, un, des) => `${n} ${n > 1 ? des : un}`;

/** An element: its properties, then its children (texts or elements). */
function h(name, props = {}, ...children) {
  const el = Object.assign(document.createElement(name), props);
  el.append(...children);
  return el;
}

class ApiError extends Error {
  constructor(message, data, statut = 0) {
    super(message);
    this.data = data;
    this.statut = statut;
  }
}
async function api(path, method = "GET", body) {
  const res = await fetch(path, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) })
    .catch(() => { throw new ApiError("Le serveur de Budget ne répond pas.", {}); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || `Le serveur a répondu ${res.status}.`, data, res.status);
  return data;
}
/** A button's action, by the kit's convention: busy until the answer, the outcome written in the status line. */
const act = (button, status, fn) => {
  if (button.getAttribute("aria-busy") === "true") return;
  hubui.busy(button, fn, { status: $(status), ok: (text) => text || "", error: (e) => e.message }).catch(() => undefined);
};

// ---- The tabs: the address keeps the one shown.
const TABS = ["valider", "mois", "prevision", "lignes", "importer", "regles", "comptes"];
function montrer(tab, focus = false) {
  for (const t of TABS) {
    const on = t === tab;
    const button = $(`tab-${t}`);
    button.setAttribute("aria-selected", String(on));
    button.tabIndex = on ? 0 : -1;
    $(t).hidden = !on;
    if (on && focus) button.focus();
  }
  window.history.replaceState(null, "", `#${tab}`);
  if (tab === "prevision") prevision();
}
/** The forecast and its spreadsheet (4 MB) are read when the tab first opens; each opening takes the averages of the moment. */
const prevision = () => import("/prevision.js").then((p) => p.ouvrir({ api, act, nomMois }))
  .catch((e) => { $("p-phrase").textContent = "La prévision n'a pas pu s'ouvrir"; $("p-detail").textContent = e.message; });
for (const [i, t] of TABS.entries()) {
  $(`tab-${t}`).addEventListener("click", () => montrer(t));
  $(`tab-${t}`).addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (step) montrer(TABS[(i + step + TABS.length) % TABS.length], true);
  });
}

const options = (select, list, first) => {
  const kept = select.value;
  select.replaceChildren(...(first ? [h("option", { value: "" }, first)] : []), ...list.map(([value, text]) => h("option", { value }, text)));
  if ([...select.options].some((o) => o.value === kept)) select.value = kept;
};

// ---- The choices: a category, or a transfer between the owner's accounts
let categories = [];
const VIREMENT = "virement";
/** The options for a line's direction, its usual categories first: money in on an expense is a refund. */
function choixPour(sens, first) {
  const groupe = (genre, label) => h("optgroup", { label }, ...categories.filter((c) => c.sens === genre).map((c) => h("option", { value: String(c.id) }, c.nom)));
  const depenses = groupe("depense", sens === "entree" ? "Remboursement de" : "Dépenses");
  const revenus = groupe("revenu", sens === "sortie" ? "En moins de" : "Revenus");
  return [h("option", { value: "" }, first), ...(sens === "entree" ? [revenus, depenses] : [depenses, revenus]), h("option", { value: VIREMENT }, "Virement entre mes comptes")];
}
const lireChoix = (value) => {
  if (!value) throw new Error("Choisis d'abord une catégorie.");
  return value === VIREMENT ? { virement: true } : { categorie: Number(value) };
};
const nomChoix = (l) => l.virement ? "Virement entre mes comptes" : categories.find((c) => c.id === l.categorie)?.nom ?? "À valider";

// ---- À valider: what no rule settled
async function valider() {
  const r = await api("/api/a-valider");
  $("tab-valider").textContent = r.lignes ? `À valider (${r.lignes})` : "À valider";
  $("v-total").textContent = r.lignes ? `${pluriel(r.lignes, "ligne attend", "lignes attendent")} une catégorie.` : "Rien à valider.";
  const table = (titre, colonnes, lignes) => lignes.length ? [h("h2", {}, titre), h("div", { className: "scroll" }, h("table", { className: "tbl" },
    h("thead", {}, h("tr", {}, ...colonnes.map((c) => h("th", { scope: "col", className: c === "Montant" ? "montant" : "" }, c)))), h("tbody", {}, ...lignes)))] : [];
  const reste = (n, total) => total > n ? [h("p", { className: "mute" }, `Les ${n} premiers sur ${total} ; les suivants viennent ensuite.`)] : [];

  $("v-virements").replaceChildren(...table("Virements entre tes comptes ?", ["Date", "De", "Vers", "Montant", ""], r.virements.map(({ sortie, entree }) => {
    const oui = h("button", { type: "button", className: "btn" }, "C'est un virement");
    oui.setAttribute("aria-label", `C'est un virement : ${montant(entree.montant)} le ${jour(sortie.date)}`);
    oui.addEventListener("click", () => act(oui, "v-etat", async () => {
      await api("/api/virements", "POST", { sortie: sortie.id, entree: entree.id });
      await classement();
      return "Virement confirmé : il ne compte plus dans les totaux.";
    }));
    return h("tr", {}, h("td", {}, jour(sortie.date)), h("td", {}, `${sortie.compte_nom} · ${sortie.libelle}`), h("td", {}, `${entree.compte_nom} · ${entree.libelle}`), h("td", { className: "montant" }, montant(entree.montant)), h("td", {}, oui));
  })), ...reste(r.virements.length, r.total_virements));

  $("v-groupes").replaceChildren(...table("Par marchand", ["Libellé", "Lignes", "Montant", "Catégorie", ""], r.groupes.map((g, i) => {
    const choix = h("select", { id: `v-${i}` }, ...choixPour(g.sens, "Choisir…"));
    choix.setAttribute("aria-label", `Catégorie de ${g.marchand}`);
    if (g.suggestion) choix.value = String(g.suggestion);
    const regle = h("input", { type: "checkbox", id: `v-${i}-regle`, checked: g.regle_possible, disabled: !g.regle_possible });
    const ok = h("button", { type: "button", className: "btn" }, "Valider");
    ok.setAttribute("aria-label", `Valider ${g.marchand}`);
    ok.addEventListener("click", () => act(ok, "v-etat", async () => {
      const { changees } = await api("/api/a-valider", "POST", { marchand: g.marchand, sens: g.sens, regle: regle.checked, ...lireChoix(choix.value) });
      await classement();
      return `${pluriel(changees, "ligne classée", "lignes classées")}.`;
    }));
    return h("tr", {}, h("td", {}, g.exemple, h("div", { className: "mute" }, g.nombre > 1 ? `du ${jour(g.du)} au ${jour(g.au)}` : jour(g.du))), h("td", {}, String(g.nombre)), h("td", { className: "montant" }, montant(g.total)),
      h("td", {}, choix, h("div", {}, regle, " ", h("label", { htmlFor: regle.id }, g.regle_possible ? `Toujours pour « ${g.marchand} »` : "Libellé trop vague pour une règle"))), h("td", {}, ok));
  })), ...reste(r.groupes.length, r.total_groupes));
}

// ---- The month
const PARTAGE = {
  "a-jour": "Patrimoine peut lire le total de chaque mois (entrées, dépenses, solde), sans libellé, ni compte, ni catégorie. Tu peux couper cet échange dans l'onglet Comptes.",
  vide: "Rien à transmettre à Patrimoine pour l'instant.",
  "non-autorise": "Rien n'est transmis à Patrimoine.",
  echec: "Totaux non transmis à Patrimoine : le dossier commun de tes apps ne répond pas ou refuse le fichier.",
};
async function mois() {
  const r = await api(`/api/mois?${new window.URLSearchParams({ mois: $("m-mois").value })}`);
  options($("m-mois"), [...new Set(r.totaux.map((t) => t.mois))].map((m) => [m, nomMois(m)]));
  $("m-partage").textContent = PARTAGE[r.partage];
  const ici = r.totaux.filter((t) => t.mois === r.mois);
  if (!ici.length && r.totaux.length) { // the month shown has lost its lines
    $("m-mois").selectedIndex = 0;
    return mois();
  }
  $("m-etat").textContent = ici.length ? "" : "Aucune ligne : importe un premier relevé.";
  $("m-detail").replaceChildren(...ici.flatMap((t) => {
    const lignes = r.categories.filter((c) => c.compartiment === t.compartiment);
    const etat = t.complet ? "Mois complet."
      : t.a_classer ? `Provisoire : ${pluriel(t.a_classer, "ligne reste", "lignes restent")} à valider.`
        : "Provisoire : le mois n'est pas fini, ou un relevé s'arrête avant sa fin.";
    return [h("h2", {}, t.compartiment === "business" ? "Professionnel" : "Perso"),
      h("p", {}, `Entrées ${montant(t.entrees)} · dépenses ${montant(t.sorties)} · solde ${montant(t.entrees - t.sorties)}`),
      h("p", { className: "mute" }, `${etat} ${Math.floor((100 * t.par_regle) / t.lignes)} % des lignes classées par une règle.`),
      ...(lignes.length ? [h("div", { className: "scroll" }, h("table", { className: "tbl" },
        h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Catégorie"), h("th", { scope: "col" }, "Lignes"), h("th", { scope: "col", className: "montant" }, "Montant"))),
        h("tbody", {}, ...lignes.map((c) => h("tr", {}, h("td", {}, c.nom ?? (c.sens === "revenu" ? "Entrées à valider" : "Sorties à valider")), h("td", {}, String(c.lignes)), h("td", { className: "montant" }, montant(c.total)))))))] : [])];
  }));
}
$("m-mois").addEventListener("change", () => mois().catch((e) => { $("m-etat").textContent = e.message; }));

// ---- The rules and the categories
async function regles() {
  const { regles: list } = await api("/api/regles");
  $("r-choix").replaceChildren(...choixPour("", "Choisir…"));
  const POUR = { entree: " (entrées)", sortie: " (sorties)" };
  $("r-liste").replaceChildren(list.length ? h("ol", { className: "simple" }, ...list.map((r) => {
    const retirer = h("button", { type: "button", className: "btn" }, "Retirer");
    retirer.setAttribute("aria-label", `Retirer la règle ${r.texte}`);
    retirer.addEventListener("click", () => act(retirer, "r-etat", async () => {
      const { changees } = await api(`/api/regles/${r.id}`, "DELETE");
      await classement();
      return `Règle retirée, ${pluriel(changees, "ligne changée", "lignes changées")}.`;
    }));
    return h("li", {}, `« ${r.texte} »${POUR[r.sens] ?? ""} : ${nomChoix(r)} `, retirer);
  })) : h("p", { className: "mute" }, "Aucune règle."));
  $("k-liste").replaceChildren(h("ul", { className: "simple" }, ...categories.map((c) => {
    const retirer = h("button", { type: "button", className: "btn" }, "Retirer");
    retirer.setAttribute("aria-label", `Retirer la catégorie ${c.nom}`);
    retirer.addEventListener("click", () => act(retirer, "k-etat", async () => {
      await api(`/api/categories/${c.id}`, "DELETE");
      await classement();
      return `« ${c.nom} » retirée.`;
    }));
    return h("li", {}, `${c.nom} (${c.sens === "revenu" ? "revenu" : "dépense"}, ${pluriel(c.lignes, "ligne", "lignes")}) `, ...(c.lignes ? [] : [retirer]));
  })));
}
const regleSaisie = () => ({ texte: $("r-texte").value, ...($("r-sens").value ? { sens: $("r-sens").value } : {}), ...lireChoix($("r-choix").value) });
$("r-essai").addEventListener("click", () => act($("r-essai"), "r-etat", async () => {
  const { changees } = await api("/api/regles", "POST", { ...regleSaisie(), essai: true });
  return `Cette règle changerait ${pluriel(changees, "ligne", "lignes")}. Rien n'est encore écrit.`;
}));
$("r-form").addEventListener("submit", (e) => {
  e.preventDefault();
  act($("r-ajouter"), "r-etat", async () => {
    const { changees } = await api("/api/regles", "POST", regleSaisie());
    $("r-form").reset();
    await classement();
    return `Règle ajoutée, ${pluriel(changees, "ligne classée", "lignes classées")}.`;
  });
});
$("k-form").addEventListener("submit", (e) => {
  e.preventDefault();
  act($("k-ajouter"), "k-etat", async () => {
    const nom = $("k-nom").value.trim();
    await api("/api/categories", "POST", { nom, sens: $("k-sens").value });
    $("k-nom").value = "";
    await classement();
    return `« ${nom} » ajoutée.`;
  });
});
/** Everything a choice changes, read again. */
async function classement() {
  categories = (await api("/api/categories")).categories;
  await Promise.all([valider(), mois(), regles(), lignes()]);
}

// ---- The lines
/** The category of a line; pressed, it becomes the choice. */
function caseCategorie(l) {
  const cell = h("td", {});
  const bouton = h("button", { type: "button", className: "btn" }, nomChoix(l));
  bouton.setAttribute("aria-label", `Catégorie de ${l.libelle} : ${nomChoix(l)}. Changer`);
  bouton.addEventListener("click", () => {
    const choix = h("select", {}, ...choixPour(l.montant > 0 ? "entree" : "sortie", "Laisser les règles décider"));
    choix.setAttribute("aria-label", `Catégorie de ${l.libelle}`);
    choix.value = l.virement ? VIREMENT : String(l.categorie ?? "");
    const ok = h("button", { type: "button", className: "btn" }, "Garder");
    ok.addEventListener("click", () => act(ok, "l-etat", async () => {
      await api(`/api/lignes/${l.id}`, "POST", choix.value ? lireChoix(choix.value) : {});
      await classement();
      return "Ligne classée.";
    }));
    cell.replaceChildren(h("div", { className: "actions" }, choix, ok));
    choix.focus();
  });
  cell.append(bouton);
  return cell;
}
let demande = 0;
async function lignes() {
  const mine = ++demande;
  const query = new window.URLSearchParams();
  for (const k of ["mois", "compte", "texte"]) if ($(`f-${k}`).value) query.set(k, $(`f-${k}`).value);
  try {
    const r = await api(`/api/lignes?${query}`);
    if (mine !== demande) return; // a later question has been asked
    options($("f-mois"), r.mois.map((m) => [m, nomMois(m)]), "Tous");
    $("l-total").textContent = r.total
      ? `${pluriel(r.total, "ligne", "lignes")} · entrées ${montant(r.entrees)} · sorties ${montant(r.sorties)}, virements compris${r.total > r.lignes.length ? ` · les ${r.lignes.length} plus récentes affichées` : ""}`
      : query.size ? "Aucune ligne pour ce filtre." : "Aucune ligne : importe un premier relevé.";
    $("l-table").hidden = !r.total;
    $("l-table").tBodies[0].replaceChildren(...r.lignes.map((l) =>
      h("tr", {}, h("td", {}, jour(l.date)), h("td", {}, l.libelle), h("td", {}, l.compte_nom), caseCategorie(l), h("td", { className: "montant" }, montant(l.montant)))));
  } catch (e) {
    if (mine === demande) $("l-total").textContent = e.message;
  }
}
$("f-mois").addEventListener("change", lignes);
$("f-compte").addEventListener("change", lignes);
let attente;
$("f-texte").addEventListener("input", () => { clearTimeout(attente); attente = setTimeout(lignes, 200); });

// ---- The accounts
async function comptes() {
  const { comptes: list } = await api("/api/comptes");
  options($("f-compte"), list.map((c) => [String(c.id), c.nom]), "Tous");
  options($("i-compte"), list.map((c) => [String(c.id), c.nom]));
  $("i-apercu").disabled = !list.length;
  if (!list.length) $("i-etat").textContent = "Ajoute d'abord un compte dans l'onglet Comptes.";
  else if ($("i-etat").textContent.startsWith("Ajoute d'abord")) $("i-etat").textContent = "";
  $("c-liste").replaceChildren(list.length
    ? h("ul", { className: "simple" }, ...list.map((c) => {
      const retirer = h("button", { type: "button", className: "btn" }, "Retirer");
      retirer.setAttribute("aria-label", `Retirer ${c.nom}`);
      retirer.addEventListener("click", () => act(retirer, "c-etat", async () => {
        await api(`/api/comptes/${c.id}`, "DELETE");
        await comptes();
        return `« ${c.nom} » retiré.`;
      }));
      return h("li", {}, `${c.nom} (${c.compartiment === "business" ? "professionnel" : "perso"}, ${pluriel(c.lignes, "ligne", "lignes")}) `, ...(c.lignes ? [] : [retirer]));
    }))
    : h("p", { className: "mute" }, "Aucun compte."));
}
$("c-form").addEventListener("submit", (e) => {
  e.preventDefault();
  act($("c-ajouter"), "c-etat", async () => {
    const nom = $("c-nom").value.trim();
    await api("/api/comptes", "POST", { nom, compartiment: $("c-comp").value });
    $("c-nom").value = "";
    await comptes();
    return `« ${nom} » ajouté.`;
  });
});

// ---- The import
const base64 = (file) => new Promise((resolve, reject) => {
  const reader = new window.FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
  reader.onerror = () => reject(new Error("Ce fichier ne se lit pas."));
  reader.readAsDataURL(file);
});
const STATUTS = { nouvelle: "nouvelle", connue: "déjà connue", probable: "doublon probable" };

function oublierApercu() {
  $("i-resultat").hidden = true;
  $("i-resultat").replaceChildren();
}
function oublierPlace() {
  $("i-place-champ").hidden = true;
  $("i-place").replaceChildren();
}
$("i-fichier").addEventListener("change", () => { oublierApercu(); oublierPlace(); $("i-etat").textContent = ""; });
$("i-compte").addEventListener("change", oublierApercu);
$("i-place").addEventListener("change", oublierApercu);

/** The preview, whatever it came from; `chemin` is where its import is asked for. */
function apercu(r, demandeImport, chemin = "/api/imports") {
  const refusees = r.rejets.filter((x) => x.genre === "refusee").length;
  const ignorees = r.rejets.length - refusees;
  const compte = [pluriel(r.nouvelles, "nouvelle", "nouvelles"), pluriel(r.connues, "déjà connue", "déjà connues")];
  if (r.probables) compte.push(pluriel(r.probables, "doublon probable", "doublons probables"));
  if (ignorees) compte.push(pluriel(ignorees, "ignorée", "ignorées"));
  if (refusees) compte.push(pluriel(refusees, "illisible", "illisibles"));

  const sans = h("input", { type: "checkbox", id: "i-sans" });
  const avec = h("input", { type: "checkbox", id: "i-avec" });
  const confirmer = h("button", { type: "button", className: "btn primary" }, "Importer");
  const regler = () => { confirmer.disabled = !(r.nouvelles + (avec.checked ? r.probables : 0)) || (refusees > 0 && !sans.checked); };
  sans.addEventListener("change", regler);
  avec.addEventListener("change", regler);
  regler();
  confirmer.addEventListener("click", () => act(confirmer, "i-etat", async () => {
    const fait = await api(chemin, "POST", { ...demandeImport, sans_refusees: sans.checked, avec_probables: avec.checked });
    $("i-form").reset();
    oublierApercu();
    oublierPlace();
    await tout();
    return `${pluriel(fait.nouvelles, "ligne importée", "lignes importées")}.`;
  }));

  const montrees = r.operations.slice(0, 200);
  $("i-resultat").replaceChildren(
    h("h2", {}, "Aperçu"),
    h("p", {}, `${compte.join(" · ")}${r.du ? ` · du ${jour(r.du)} au ${jour(r.au)}` : ""}`),
    ...r.remarques.map((t) => h("p", { className: "mute" }, t)),
    ...(r.rejets.length ? [h("details", { open: refusees > 0 }, h("summary", {}, "Lignes écartées"),
      h("ul", { className: "simple" }, ...r.rejets.slice(0, 50).map((x) => h("li", {}, `${r.format === "csv" ? "Ligne" : "Opération"} ${x.rang} : ${x.motif}`))))] : []),
    ...(refusees ? [h("p", {}, sans, " ", h("label", { htmlFor: "i-sans" }, "Importer sans les lignes illisibles"))] : []),
    ...(r.probables ? [h("p", {}, avec, " ", h("label", { htmlFor: "i-avec" }, "Importer aussi les doublons probables (même jour et même montant qu'une ligne venue d'un autre format)"))] : []),
    h("div", { className: "actions" }, confirmer),
    h("div", { className: "scroll" }, h("table", { className: "tbl" },
      h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Date"), h("th", { scope: "col" }, "Libellé"), h("th", { scope: "col", className: "montant" }, "Montant"), h("th", { scope: "col" }, "État"))),
      h("tbody", {}, ...montrees.map((o) => h("tr", {}, h("td", {}, jour(o.date)), h("td", {}, o.libelle), h("td", { className: "montant" }, montant(o.montant)), h("td", {}, STATUTS[o.statut])))))),
    ...(r.operations.length > montrees.length ? [h("p", { className: "mute" }, `Les ${montrees.length} premières sur ${r.operations.length}.`)] : []),
  );
  $("i-resultat").hidden = false;
}

$("i-form").addEventListener("submit", (e) => {
  e.preventDefault();
  act($("i-apercu"), "i-etat", async () => {
    oublierApercu();
    const file = $("i-fichier").files[0];
    const demandeImport = { compte: Number($("i-compte").value), nom: file.name, contenu: await base64(file), ...($("i-place").options.length ? { compte_fichier: Number($("i-place").value) } : {}) };
    try {
      apercu(await api("/api/imports/apercu", "POST", demandeImport), demandeImport);
    } catch (error) {
      if (error.data?.comptes) {
        options($("i-place"), error.data.comptes.map((c, i) => [String(i), c]));
        $("i-place-champ").hidden = false;
      }
      throw error;
    }
    return "Aperçu prêt : rien n'est encore écrit.";
  });
});

async function imports() {
  const { imports: list } = await api("/api/imports");
  $("i-liste").replaceChildren(list.length
    ? h("ul", { className: "simple" }, ...list.map((i) => {
      const annuler = h("button", { type: "button", className: "btn" }, "Annuler cet import");
      annuler.setAttribute("aria-label", `Annuler l'import ${i.fichier}`);
      annuler.addEventListener("click", () => {
        if (!window.confirm(`Retirer les ${pluriel(i.nouvelles, "ligne", "lignes")} de « ${i.fichier} » ?${i.main ? ` ${pluriel(i.main, "choix fait", "choix faits")} à la main ${i.main > 1 ? "seront perdus" : "sera perdu"}.` : ""}`)) return;
        act(annuler, "i-annule", async () => {
          const { retirees } = await api(`/api/imports/${i.id}`, "DELETE");
          oublierApercu();
          await tout();
          return `${pluriel(retirees, "ligne retirée", "lignes retirées")}.`;
        });
      });
      return h("li", {}, `${new Date(i.importe_le).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })} · ${i.fichier} · ${i.compte_nom} · ${pluriel(i.nouvelles, "ligne", "lignes")} `, annuler);
    }))
    : h("p", { className: "mute" }, "Aucun import."));
}

// ---- The bank connection, shown only once the owner has set it up
let paysListe = "FR";
const ilYA = (jours) => new Date(Date.now() - jours * 86400000).toISOString().slice(0, 10);

/** One account of a connection: the Budget account it feeds, the first day to read, the preview. */
function compteBanque(l, c, i) {
  const choix = [...$("i-compte").options].map((o) => h("option", { value: o.value }, o.textContent));
  const vers = h("select", { id: `b-${l.id}-${i}` }, ...choix);
  if (c.compte) vers.value = String(c.compte);
  const du = h("input", { type: "date", id: `b-${l.id}-${i}-du`, value: ilYA(30), max: ilYA(0) });
  const voir = h("button", { type: "button", className: "btn", disabled: !choix.length }, "Voir les opérations");
  voir.setAttribute("aria-label", `Voir les opérations de ${c.nom}`);
  voir.addEventListener("click", () => act(voir, "b-etat", async () => {
    oublierApercu();
    const r = await api("/api/banque/apercu", "POST", { liaison: l.id, uid: c.uid, compte: Number(vers.value), du: du.value });
    apercu(r, { jeton: r.jeton }, "/api/banque/imports");
    $("i-resultat").scrollIntoView({ block: "nearest" });
    return "Aperçu prêt, au-dessus : rien n'est encore écrit.";
  }));
  return h("div", { className: "actions" }, h("strong", {}, c.nom),
    h("div", { className: "field" }, h("label", { htmlFor: vers.id }, "Vers le compte"), vers),
    h("div", { className: "field" }, h("label", { htmlFor: du.id }, "Depuis le"), du), voir);
}
async function banque() {
  const { reglee, liaisons } = await api("/api/banque");
  $("b").hidden = !reglee;
  $("b-liste").replaceChildren(...liaisons.map((l) => {
    const retirer = h("button", { type: "button", className: "btn" }, "Retirer cette connexion");
    retirer.setAttribute("aria-label", `Retirer la connexion ${l.banque}`);
    retirer.addEventListener("click", () => {
      if (!window.confirm(`Retirer la connexion ${l.banque} ? Les lignes déjà importées restent.`)) return;
      act(retirer, "b-etat", async () => {
        const { ferme } = await api(`/api/banque/${l.id}`, "DELETE");
        await banque();
        return ferme ? "Connexion retirée." : "Connexion oubliée ici, mais l'accord n'a pas pu être fermé : retire-le aussi sur le site de ta banque.";
      });
    });
    return h("section", {}, h("h3", {}, l.banque),
      h("p", { className: "mute" }, l.active ? `Accord valable jusqu'au ${new Date(l.jusqu_au).toLocaleDateString("fr-FR")}.` : "Accord expiré : demande l'accès de nouveau."),
      ...(l.active ? l.comptes.map((c, i) => compteBanque(l, c, i)) : []),
      h("div", { className: "actions" }, retirer));
  }));
}
$("b-lister").addEventListener("click", () => act($("b-lister"), "b-etat", async () => {
  const pays = $("b-pays").value.trim().toUpperCase();
  const { banques } = await api(`/api/banque/banques?${new window.URLSearchParams({ pays })}`);
  paysListe = pays;
  options($("b-banque"), banques.map((n) => [n, n]));
  $("b-demander").disabled = !banques.length;
  return `${pluriel(banques.length, "banque", "banques")}.`;
}));
$("b-form").addEventListener("submit", (e) => {
  e.preventDefault();
  act($("b-demander"), "b-etat", async () => {
    const { url } = await api("/api/banque/demandes", "POST", { banque: $("b-banque").value, pays: paysListe });
    $("b-lien").href = url;
    $("b-retour").hidden = false;
    return "Ouvre le lien, donne l'accord, puis reviens ici.";
  });
});
$("b-retour").addEventListener("submit", (e) => {
  e.preventDefault();
  act($("b-terminer"), "b-etat", async () => {
    const { comptes: n } = await api("/api/banque/retour", "POST", { adresse: $("b-adresse").value });
    $("b-retour").reset();
    $("b-retour").hidden = true;
    await banque();
    return `${pluriel(n, "compte connecté", "comptes connectés")}.`;
  });
});

const tout = async () => { await comptes(); await Promise.all([imports(), classement(), banque()]); };
montrer(TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "lignes");
tout().catch((e) => { $("l-total").textContent = e.message; });

// The status chip (the kit's /ui/status.js): online, offline, error, in the same corner in every app.
hubui.status.mount({ health: "/api/health", keep: "/api/hub/keep" });
// The browser installs the app and opens its shell offline (the kit's PWA piece); a refusal changes nothing.
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => undefined);

// The notifications (the kit's push helper), shown only where they can work.
import("/kit/push.js")
  .then(async (push) => {
    if (!push.pushSupported()) return;
    const state = await push.pushState();
    if (!state.publicKey) return;
    const show = async (note) => {
      const on = !!(await push.currentSubscription());
      $("push-state").textContent = note || (on ? "actives sur cet appareil" : push.permission() === "denied" ? "refusées dans ce navigateur" : "désactivées");
      $("push-on").hidden = on;
      $("push-off").hidden = !on;
      $("push-test").hidden = !on || !state.sending;
    };
    const press = (id, fn, ok) => hubui.act($(id), fn, { status: $("push-state"), ok: () => show(ok), error: (e) => show(e.message) });
    press("push-on", () => push.subscribe({ label: navigator.platform || "" }));
    press("push-off", () => push.unsubscribe());
    press("push-test", () => push.sendTest(), "actives ; notification de test envoyée");
    await show();
    $("push").hidden = false;
  })
  .catch(() => undefined);

// A version that is out (the kit's ADR-2026-12-26-kit-update-notice): a band at the top, its news, « Mettre à jour et relancer ».
// The kit's server looks for it; nothing shows when the hub opens the app.
import("/kit/update.js").then(({ mountUpdate }) => mountUpdate({ app: "Budget" })).catch(() => undefined);

// What Patrimoine may read (the kit's « Apps reliées »): asked once in the month, changed in the accounts. Hidden on another device.
import("/kit/links.js").then(({ mountLinks }) => {
  const text = {
    how: "Cela reste sur cet ordinateur. Tu pourras couper cet échange dans l'onglet Comptes.",
    trouble: "Le fichier de tes réponses est illisible : rien n'est transmis. Réponds de nouveau ci-dessous.",
    "trouble.newer": "Tes réponses ont été écrites par une version plus récente : rien n'est transmis. Mets cette app à jour.",
    "error.folder": "Le dossier commun de tes apps n'est pas accessible. Branche son disque, puis recommence.",
    "error.newer-format": "Tes réponses ont été écrites par une version plus récente. Mets cette app à jour.",
    "error.busy": "Une autre app enregistre une réponse. Recommence dans un instant.",
    error: "La réponse n'a pas pu être enregistrée. Recommence.",
  };
  const onAnswer = () => mois().catch(() => undefined);
  return Promise.all([mountLinks("#m-liens", { asked: true, text, onAnswer }), mountLinks("#c-liens", { text, onAnswer })]);
}).catch(() => undefined);

// When the data was last copied on this computer, and where. Hidden on another device.
import("/kit/copies.js").then(({ mountCopies }) => mountCopies("#c-copies")).catch(() => undefined);
