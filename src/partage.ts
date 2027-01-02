// The month's totals, told to the owner's other apps: Patrimoine reads how much is saved each month, once the owner has
// allowed it (app.ts). The file is budget/shared/personal/budget/mois.json in the folder that answer names, the kit's feed
// format 1 (SPEC.md §7). It stays on this computer, readable by its owner alone, and holds no label, no account and no category.
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import type { Mois } from "./classement.ts";

/** The exchange the owner allows or not, in the three words both apps use. */
export const ECHANGE = { from: "budget", to: "patrimoine", topic: "budget/mois" };
/** `non-autorise`: the owner has not said yes. `vide`: nothing to tell yet. `echec`: the folder refused. */
export type EtatPartage = "a-jour" | "vide" | "non-autorise" | "echec";

export const enregistrements = (mois: readonly Mois[]) =>
  mois.map((m) => ({
    month: m.mois,
    compartment: m.compartiment,
    currency: "EUR",
    income: m.entrees / 100,
    expenses: m.sorties / 100,
    net: (m.entrees - m.sorties) / 100,
    complete: m.complet,
  })).sort((a, b) => (a.month + a.compartment < b.month + b.compartment ? -1 : 1));

/** The file as it stands; null when it is not JSON: it is then written again. */
function lire(path: string): { v?: unknown; records?: unknown } | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as { v?: unknown; records?: unknown } | null;
  } catch {
    return null;
  }
}

/** Writes the file when the totals changed, whole. Never made for a first empty list, emptied when every line is gone. */
export function partager(racine: string | null, mois: readonly Mois[], now = new Date()): EtatPartage {
  if (racine === null) return "non-autorise";
  // A disk not mounted: nothing is made in its place.
  if (!isAbsolute(racine) || !existsSync(racine)) return "echec";
  const path = join(racine, "budget", "shared", "personal", "budget", "mois.json");
  const records = enregistrements(mois);
  const draft = `${path}.${randomUUID()}.tmp`;
  try {
    if (!existsSync(path)) {
      if (!records.length) return "vide";
    } else {
      const feed = lire(path);
      if (typeof feed?.v === "number" && feed.v > 1) return "echec"; // a newer Budget's file is never overwritten
      if (feed?.v === 1 && JSON.stringify(feed.records) === JSON.stringify(records)) return "a-jour";
    }
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(draft, JSON.stringify({ v: 1, topic: ECHANGE.topic, owner: "budget", usage: "personal", written_at: now.toISOString(), records }) + "\n", { mode: 0o600 });
    chmodSync(draft, 0o600);
    renameSync(draft, path);
    return "a-jour";
  } catch {
    rmSync(draft, { force: true });
    return "echec";
  }
}
