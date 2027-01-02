// The closed frame: the grid and its engine, IronCalc, alone with the workbook. Budget's page (prevision.js) puts it in a sandbox
// without an origin, and its own policy lets it reach nothing. It only talks with that page, by messages.
/* global Classeur, IronCalcGrid, parent */
(() => {
  const { createElement, createRef, createRoot, darkThemeVariables, flushSync, init, IronCalc, Model, start } = IronCalcGrid;
  const JOUR = { "--palette-primary-main": "#0f6353", "--palette-sheet-outline-color": "#0f6353", "--palette-sheet-header-background": "#edf6f2", "--palette-sheet-header-corner-background": "#edf6f2", "--palette-sheet-header-selected-background": "#cfe3db", "--palette-sheet-grid-color": "#dcebe5" };
  const NUIT = { ...darkThemeVariables, "--palette-primary-main": "#7ed0ba", "--palette-sheet-outline-color": "#7ed0ba", "--palette-sheet-header-background": "#142621", "--palette-sheet-header-corner-background": "#142621", "--palette-common-white": "#0b1714" };
  const place = document.getElementById("grille"), ref = createRef();
  let racine, model, version = 0, nuit = false, perdues = [];

  // A page without an origin has no storage, and the grid keeps there the mark of its own copies: a memory does as well.
  const memoire = new Map();
  Object.defineProperty(window, "sessionStorage", { value: { getItem: (k) => memoire.get(k) ?? null, setItem: (k, v) => memoire.set(k, String(v)), removeItem: (k) => memoire.delete(k) } });

  const dire = (message) => parent.postMessage(message, location.origin); // the address this page came from: Budget's own
  const etat = (change) => dire({ type: "etat", version, change, lu: Classeur.lire(model), fichier: Classeur.enregistrer(model), perdues });
  /** The grid does not tell its changes: the engine's queue of them does, longer than a byte once there is one. */
  function releve() {
    if (model && model.flushSendQueue().length > 1) etat(true);
  }
  function dessiner() {
    document.documentElement.classList.toggle("nuit", nuit);
    if (!model) return;
    flushSync(() => racine.render(createElement(IronCalc, { key: version, ref, model, themeVariables: nuit ? NUIT : JOUR, rootContainer: place })));
    ref.current?.setLanguage("fr-FR");
  }

  const faire = {
    async moteur({ moteur }) {
      await start(moteur);
      await init();
      racine = createRoot(place);
      setInterval(releve, 200);
      dire({ type: "ouvert" });
    },
    ouvrir(m) {
      ({ version, nuit } = m);
      perdues = [];
      try {
        if (m.classeur) {
          const garde = Classeur.rouvrir(Model, m.classeur);
          perdues = Classeur.actualiser(garde, m.moyennes);
          model = Classeur.rouvrir(Model, Classeur.enregistrer(garde)); // so that « Annuler » does not undo the new averages
        } else model = Classeur.nouveau(Model, m);
      } catch (e) {
        if (!m.classeur) throw e;
        model = undefined;
        dire({ type: "ouvert", lisible: false });
        return;
      }
      model.flushSendQueue();
      dessiner();
      etat(false);
      dire({ type: "ouvert", lisible: true });
    },
    regler({ valeurs }) {
      if (!model) return;
      for (const [nom, valeur] of Object.entries(valeurs)) Classeur.regler(model, nom, valeur);
      ref.current?.workbook?.refresh();
      releve();
    },
    theme(m) {
      ({ nuit } = m);
      dessiner();
    },
    point() {
      releve();
      dire({ type: "point" });
    },
  };
  window.addEventListener("message", async (e) => {
    if (e.source !== parent || !Object.hasOwn(faire, e.data?.type)) return;
    try {
      await faire[e.data.type](e.data);
    } catch (x) {
      dire({ type: "erreur", message: String(x?.message ?? x) });
    }
  });
  dire({ type: "pret" });
})();
