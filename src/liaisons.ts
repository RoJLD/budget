// The bank connections, an option beside the import of files: the consents given, the account each one feeds, and what
// was fetched but not yet imported, which stays in memory only.
import { readTransactions } from "./core/openbanking.ts";
import { Refus, type Releve } from "./core/statement.ts";
import type { Db } from "./db.ts";
import type { EnableBanking } from "./enablebanking.ts";
import type { Store } from "./store.ts";

const HALF_HOUR = 30 * 60_000;

export interface Liaison {
  id: string;
  banque: string;
  pays: string;
  jusqu_au: string;
  active: boolean;
  comptes: { uid: string; nom: string; compte: number | null }[];
}

export function createLiaisons(db: Db, store: Store, api: EnableBanking, now: () => Date = () => new Date()) {
  const fetched = new Map<string, { compte: number; nom: string; releve: Releve; at: number }>();
  const trouver = async (id: string) => {
    const found = await db.first<{ id: string; banque: string; session: string; jusqu_au: string }>(
      "SELECT id, banque, session, jusqu_au FROM liaisons WHERE id = ? AND session IS NOT NULL", [id]);
    if (!found) throw new Refus("Cette connexion n'existe pas.", 404);
    return found;
  };
  const active = (jusquAu: string) => Date.parse(jusquAu) > now().getTime();

  return {
    banques: async (pays: string) => {
      if (!/^[A-Z]{2}$/.test(pays)) throw new Refus("Pays illisible (deux lettres).", 400);
      return (await api.banques(pays)).map(({ nom }) => nom);
    },

    async liste(): Promise<Liaison[]> {
      const comptes = await db.all<{ liaison: string; uid: string; nom: string; compte: number | null }>("SELECT liaison, uid, nom, compte FROM liaison_comptes ORDER BY nom");
      return (await db.all<Omit<Liaison, "active" | "comptes">>("SELECT id, banque, pays, jusqu_au FROM liaisons WHERE session IS NOT NULL ORDER BY banque, cree_le"))
        .map((l) => ({ ...l, active: active(l.jusqu_au), comptes: comptes.filter((c) => c.liaison === l.id).map(({ uid, nom, compte }) => ({ uid, nom, compte })) }));
    },

    /** Asks for a consent; the user gives it at the bank, on the address returned. */
    async demander(nom: string, pays: string): Promise<{ url: string }> {
      const banque = (await api.banques(pays)).find((b) => b.nom === nom);
      if (!banque) throw new Refus("Cette banque n'est pas dans la liste.", 404);
      const id = crypto.randomUUID();
      const { url, jusquAu } = await api.demander(banque, id);
      await db.batch([
        { sql: "DELETE FROM liaisons WHERE session IS NULL AND cree_le < ?", params: [new Date(now().getTime() - 86_400_000).toISOString()] },
        { sql: "INSERT INTO liaisons (id, banque, pays, jusqu_au, cree_le) VALUES (?, ?, ?, ?, ?)", params: [id, banque.nom, banque.pays, jusquAu, now().toISOString()] },
      ]);
      return { url };
    },

    /** The address the bank sent the user back to: its `state` must be one asked for here and not used yet. */
    async terminer(adresse: string): Promise<{ comptes: number }> {
      let query: URLSearchParams;
      try {
        query = new URL(adresse.trim()).searchParams;
      } catch {
        throw new Refus("Colle l'adresse entière de la page de retour.", 400);
      }
      const asked = await db.first<{ id: string; jusqu_au: string }>("SELECT id, jusqu_au FROM liaisons WHERE id = ? AND session IS NULL", [query.get("state") ?? ""]);
      if (!asked) throw new Refus("Cette adresse ne répond à aucune demande en cours : recommence la connexion.", 409);
      const code = query.get("code");
      if (!code) {
        await db.run("DELETE FROM liaisons WHERE id = ?", [asked.id]);
        throw new Refus("La banque n'a pas donné l'accord.", 409);
      }
      const opened = await api.ouvrir(code);
      if (!opened.comptes.length) {
        await api.fermer(opened.session).catch(() => undefined);
        await db.run("DELETE FROM liaisons WHERE id = ?", [asked.id]);
        throw new Refus("La banque n'a donné accès à aucun compte lisible.", 409);
      }
      // A renewed consent: each account keeps the Budget account it fed, and leaves the older connection.
      const known = await db.all<{ empreinte: string; compte: number }>("SELECT empreinte, compte FROM liaison_comptes WHERE compte IS NOT NULL");
      await db.batch([
        { sql: "UPDATE liaisons SET session = ?, jusqu_au = ? WHERE id = ?", params: [opened.session, Number.isNaN(Date.parse(opened.jusquAu)) ? asked.jusqu_au : opened.jusquAu, asked.id] },
        ...opened.comptes.flatMap((c) => [
          { sql: "DELETE FROM liaison_comptes WHERE empreinte = ?", params: [c.empreinte] },
          { sql: "INSERT INTO liaison_comptes (liaison, uid, empreinte, nom, compte) VALUES (?, ?, ?, ?, ?)",
            params: [asked.id, c.uid, c.empreinte, c.nom, known.find((k) => k.empreinte === c.empreinte)?.compte ?? null] },
        ]),
        { sql: "DELETE FROM liaisons WHERE session IS NOT NULL AND id NOT IN (SELECT liaison FROM liaison_comptes)" },
      ]);
      return { comptes: opened.comptes.length };
    },

    /** Reads the operations since a day and shows what an import would do; nothing is written. */
    async apercu(id: string, uid: string, compte: number, du: string) {
      const liaison = await trouver(id);
      if (!active(liaison.jusqu_au)) throw new Refus("L'accord donné à la banque a expiré : connecte-la de nouveau.", 409);
      const today = now().toISOString().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(du) || Number.isNaN(Date.parse(du)) || du > today) throw new Refus("Date de début illisible ou à venir.", 400);
      if (!(await store.comptes()).some((c) => c.id === compte)) throw new Refus("Ce compte n'existe pas.", 404);
      if (!(await db.run("UPDATE liaison_comptes SET compte = ? WHERE liaison = ? AND uid = ?", [compte, id, uid]))) throw new Refus("Ce compte n'est pas dans la connexion.", 404);
      const recu = { compte, nom: `${liaison.banque}, depuis le ${du.split("-").reverse().join("/")}`, releve: readTransactions(await api.operations(uid, du)) };
      for (const [k, v] of fetched) if (now().getTime() - v.at > HALF_HOUR) fetched.delete(k);
      const jeton = crypto.randomUUID();
      fetched.set(jeton, { ...recu, at: now().getTime() });
      return { ...(await store.apercu(recu)), jeton };
    },

    /** Imports what the preview showed, without asking the bank again: many allow four requests a day. */
    async importer(jeton: string, choix: { sansRefusees?: boolean; avecProbables?: boolean }) {
      const recu = fetched.get(jeton);
      if (!recu || now().getTime() - recu.at > HALF_HOUR) throw new Refus("Cet aperçu n'est plus en mémoire : demande-le de nouveau.", 409);
      const done = await store.importer(recu, choix);
      fetched.delete(jeton);
      return done;
    },

    /** Forgets the connection here in every case; `ferme` says whether the consent was ended at the bank too. */
    async retirer(id: string): Promise<{ ferme: boolean }> {
      const liaison = await trouver(id);
      const ferme = !active(liaison.jusqu_au) || await api.fermer(liaison.session).then(() => true, () => false);
      await db.run("DELETE FROM liaisons WHERE id = ?", [id]);
      return { ferme };
    },
  };
}
export type Liaisons = ReturnType<typeof createLiaisons>;
