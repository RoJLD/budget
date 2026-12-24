// The calls Budget makes to Enable Banking, an open banking intermediary, and no other: the banks' list, the user's
// consent, the transactions, the end of the consent. Never a payment: that part of the API is not written here.
// Nothing is called unless the owner has set an application identifier and a private key (BANK-CONNECTION.md).
import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import { Refus } from "./core/statement.ts";

const API = "https://api.enablebanking.com";
const DAY = 86_400_000;
/** A bank may allow less, never more: the consents of the European rule last 180 days at most. */
const LONGEST = 180 * DAY;
const PAGES = 200;

export interface Reglage {
  application: string;
  /** The application's RSA private key, PEM. */
  cle: string;
  /** An address registered with the application: the bank sends the user back there. */
  retour: string;
}
export interface BanqueListee {
  nom: string;
  pays: string;
  /** The longest consent it accepts, in milliseconds. */
  duree: number;
}
export interface CompteBanque {
  uid: string;
  /** Stable from one consent to the next, unlike `uid`. */
  empreinte: string;
  nom: string;
}

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (typeof value === "object" && value !== null ? (value as Json) : {});
const str = (value: unknown): string => (typeof value === "string" ? value : "");
const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

export function createEnableBanking(reglage: Reglage, options: { fetch?: typeof fetch; now?: () => Date } = {}) {
  const ask = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());
  const cle: KeyObject = createPrivateKey(reglage.cle);
  if (cle.asymmetricKeyType !== "rsa") throw new Error("the application's key is not an RSA key");
  if (new URL(reglage.retour).protocol !== "https:") throw new Error("the return address must be https");

  function token(): string {
    const iat = Math.floor(now().getTime() / 1000);
    const head = `${b64({ typ: "JWT", alg: "RS256", kid: reglage.application })}.${b64({ iss: "enablebanking.com", aud: "api.enablebanking.com", iat, exp: iat + 300 })}`;
    return `${head}.${sign("RSA-SHA256", Buffer.from(head), cle).toString("base64url")}`;
  }

  async function call(method: string, path: string, body?: object): Promise<Json> {
    let res: Response;
    try {
      res = await ask(`${API}${path}`, {
        method,
        headers: { authorization: `Bearer ${token()}`, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new Refus("Enable Banking ne répond pas. Rien n'a été changé.", 502);
    }
    const data = obj(await res.json().catch(() => null));
    if (res.ok) return data;
    // The answer's own words may quote the account: only its code, a constant, is shown.
    const code = /^[A-Z_]{3,60}$/.test(str(data.error)) ? ` (${str(data.error)})` : "";
    if (res.status === 401) throw new Refus(`Enable Banking refuse la clé de l'application${code}.`, 502);
    if (res.status === 429) throw new Refus(`Trop de demandes pour aujourd'hui : la banque en limite souvent le nombre à quatre par jour${code}.`, 502);
    throw new Refus(`Enable Banking a répondu ${res.status}${code}.`, 502);
  }

  return {
    async banques(pays: string): Promise<BanqueListee[]> {
      const { aspsps } = await call("GET", `/aspsps?${new URLSearchParams({ country: pays })}`);
      return (Array.isArray(aspsps) ? aspsps : []).map(obj)
        .filter((a) => str(a.name) && (!Array.isArray(a.psu_types) || a.psu_types.includes("personal")))
        .map((a) => ({ nom: str(a.name), pays: str(a.country) || pays, duree: Math.min(LONGEST, Number(a.maximum_consent_validity) * 1000 || 0) }));
    },

    /** The address where the user gives the consent, at the bank. Only the transactions are asked for. */
    async demander(banque: BanqueListee, state: string): Promise<{ url: string; jusquAu: string }> {
      if (banque.duree < DAY) throw new Refus("Cette banque n'accepte pas d'accord d'au moins un jour.");
      const jusquAu = new Date(now().getTime() + banque.duree - 60_000).toISOString();
      const data = await call("POST", "/auth", {
        access: { valid_until: jusquAu, balances: false, transactions: true },
        aspsp: { name: banque.nom, country: banque.pays },
        state,
        redirect_url: reglage.retour,
        psu_type: "personal",
        language: "fr",
      });
      const url = str(data.url);
      if (!/^https:\/\//.test(url)) throw new Refus("Enable Banking n'a pas donné d'adresse où aller.", 502);
      return { url, jusquAu };
    },

    async ouvrir(code: string): Promise<{ session: string; jusquAu: string; comptes: CompteBanque[] }> {
      const data = await call("POST", "/sessions", { code });
      const session = str(data.session_id);
      if (!session) throw new Refus("Enable Banking n'a pas ouvert l'accès.", 502);
      const comptes = (Array.isArray(data.accounts) ? data.accounts : []).map(obj)
        // Without a uid, the bank says that the account cannot be read (closed, blocked).
        .filter((a) => str(a.uid) && str(a.identification_hash))
        .map((a) => {
          const end = str(obj(a.account_id).iban).replace(/\s/g, "").slice(-4);
          // Not `name`, the holder's; nor `details`, which the holder may have filled with a number.
          return { uid: str(a.uid), empreinte: str(a.identification_hash), nom: `${str(a.product).replace(/\d{5,}/g, "…").slice(0, 60) || "Compte"}${end ? ` …${end}` : ""}` };
        });
      return { session, jusquAu: str(obj(data.access).valid_until), comptes };
    },

    /** Every transaction since a day, all pages. */
    async operations(uid: string, du: string): Promise<unknown[]> {
      const query = new URLSearchParams({ date_from: du });
      // Beyond 90 days, the intermediary itself looks for the longest period the bank gives.
      if (now().getTime() - Date.parse(du) > 89 * DAY) query.set("strategy", "longest");
      const all: unknown[] = [];
      const seen = new Set<string>();
      for (let page = 0; page < PAGES; page++) {
        const data = await call("GET", `/accounts/${encodeURIComponent(uid)}/transactions?${query}`);
        if (!Array.isArray(data.transactions)) throw new Refus("La réponse d'Enable Banking est illisible.", 502);
        all.push(...data.transactions);
        // A page may be empty and still announce another one.
        const next = str(data.continuation_key);
        if (!next) return all;
        if (seen.has(next)) break;
        seen.add(next);
        query.set("continuation_key", next);
      }
      throw new Refus("La liste des opérations ne se termine pas : rien n'a été lu. Choisis une date plus récente.", 502);
    },

    async fermer(session: string): Promise<void> {
      await call("DELETE", `/sessions/${encodeURIComponent(session)}`);
    },
  };
}
export type EnableBanking = ReturnType<typeof createEnableBanking>;
