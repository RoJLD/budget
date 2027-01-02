// The optional bank connection, against an invented intermediary that answers in the documented format. No network, no
// real key: the RSA key is made for the test, the bank, the accounts and the operations do not exist.
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createRoutes } from "../src/routes.ts";
import { readTransactions } from "../src/core/openbanking.ts";
import { openDb } from "../src/db.ts";
import { createEnableBanking } from "../src/enablebanking.ts";
import { createLiaisons, type Liaison } from "../src/liaisons.ts";
import { loadBanque } from "../src/setting.ts";
import { createStore, type Apercu } from "../src/store.ts";
import { BANQUE, bytes } from "./helpers.ts";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const DEPART = Date.parse("2026-11-20T10:00:00Z");
const JOUR = 86_400_000;

const tx = (ref: string | null, date: string, amount: string, sense: "DBIT" | "CRDT", label: string, more: object = {}) => ({
  entry_reference: ref, transaction_amount: { currency: "EUR", amount }, credit_debit_indicator: sense, status: "BOOK", booking_date: date, remittance_information: [label], ...more,
});
const CAFES = [tx("a1", "2026-11-02", "3.20", "DBIT", "CAFE DU COIN"), tx("a2", "2026-11-02", "3.20", "DBIT", "CAFE DU COIN")];
const VIREMENT = tx("a3", "2026-11-15", "1250.00", "CRDT", "SALAIRE", { debtor: { name: "Exemple SARL" } });

function monde() {
  let at = DEPART;
  let consents = 0;
  const asked: { method: string; url: URL; body: Record<string, unknown>; token: string }[] = [];
  const answers = {
    status: 200,
    error: {} as object,
    pages: [CAFES, [], [VIREMENT]] as object[][],
    accounts: () => [{ uid: `uid-${consents}`, identification_hash: "empreinte-1", name: "Camille Exemple", product: "Compte courant", account_id: { iban: "FR7630006000011234567890189" } }] as object[],
  };
  const fake = (async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    asked.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : {}, token: new Headers(init.headers).get("authorization") ?? "" });
    if (answers.status !== 200) return Response.json(answers.error, { status: answers.status });
    if (url.pathname === "/aspsps") {
      return Response.json({ aspsps: [
        { name: "Banque Exemple", country: "FR", psu_types: ["personal"], maximum_consent_validity: 90 * 86_400 },
        { name: "Banque des Entreprises", country: "FR", psu_types: ["business"], maximum_consent_validity: 90 * 86_400 },
      ] });
    }
    if (url.pathname === "/auth") return Response.json({ url: "https://auth.example.test/start", authorization_id: "x" });
    if (url.pathname === "/sessions") {
      consents++;
      return Response.json({ session_id: `session-${consents}`, accounts: answers.accounts(), access: { valid_until: new Date(at + 90 * JOUR).toISOString() } });
    }
    if (method === "DELETE") return Response.json({ message: "OK" });
    const page = Number(url.searchParams.get("continuation_key") ?? "0");
    return Response.json({ transactions: answers.pages[page], continuation_key: page + 1 < answers.pages.length ? String(page + 1) : null });
  }) as unknown as typeof fetch;

  const now = () => new Date(at);
  const db = openDb(":memory:");
  const store = createStore(db, now);
  const api = createEnableBanking({ application: "app-exemple", cle: privateKey, retour: "https://localhost/retour" }, { fetch: fake, now });
  const app = createRoutes(store, { api, liaisons: createLiaisons(db, store, api, now) });
  const call = async <T = { error: string }>(method: string, path: string, body?: unknown) => {
    const res = await app.request(path, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
    return { status: res.status, headers: res.headers, data: (await res.json()) as T };
  };
  const connecter = async () => {
    await call("POST", "/api/banque/demandes", { banque: "Banque Exemple", pays: "FR" });
    const state = String(asked.at(-1)?.body.state);
    return call<{ comptes: number; error?: string }>("POST", "/api/banque/retour", { adresse: `https://localhost/retour?state=${state}&code=code-1` });
  };
  const liste = async () => (await call<{ reglee: boolean; liaisons: Liaison[] }>("GET", "/api/banque")).data.liaisons;
  const apercu = async (du = "2026-11-01") => {
    const [l] = await liste();
    return call<Apercu & { jeton: string; error?: string }>("POST", "/api/banque/apercu", { liaison: l?.id, uid: l?.comptes[0]?.uid, compte: 1, du });
  };
  return { asked, answers, db, call, connecter, liste, apercu, avancer: (ms: number) => { at += ms; } };
}
async function connected() {
  const m = monde();
  await m.call("POST", "/api/comptes", { nom: "Compte courant" });
  expect((await m.connecter()).data).toEqual({ comptes: 1 });
  return m;
}

describe("the transactions", () => {
  it("become lines, signed by their direction, with the other party when the label does not name it", () => {
    expect(readTransactions([...CAFES, VIREMENT]).operations.map(({ libelle, montant }) => [libelle, montant]))
      .toEqual([["CAFE DU COIN", -320], ["CAFE DU COIN", -320], ["Exemple SARL SALAIRE", 125000]]);
  });
  it("are left out when not booked, and refused when unsure", () => {
    const r = readTransactions([
      { ...CAFES[0], status: "PDNG" }, { ...CAFES[0], status: "OTHR" },
      { ...CAFES[0], transaction_amount: { currency: "USD", amount: "3.20" } }, { ...CAFES[0], credit_debit_indicator: undefined },
      { ...CAFES[0], booking_date: null }, { ...CAFES[0], transaction_amount: { currency: "EUR", amount: "3.205" } }, null,
    ]);
    expect(r.operations).toEqual([]);
    expect(r.rejets.map((x) => x.genre)).toEqual(["ignoree", "ignoree", "refusee", "refusee", "refusee", "refusee", "ignoree"]);
  });
  it("read padded cents, a negative debit, another date, and hide an IBAN", () => {
    const [o] = readTransactions([tx(null, "", "-12.5000", "DBIT", "VIR FR7630006000011234567890189", { value_date: "2026-11-03" })]).operations;
    expect(o).toEqual({ date: "2026-11-03", libelle: "VIR IBAN …0189", montant: -1250 });
  });
  it("say when the bank gives one identifier to two operations", () => {
    expect(readTransactions([CAFES[0], CAFES[0]]).remarques).toHaveLength(1);
  });
});

describe("without a setting", () => {
  it("the connection is off and makes no request", async () => {
    const app = createRoutes(createStore(openDb(":memory:")));
    expect(await (await app.request("/api/banque")).json()).toEqual({ reglee: false, liaisons: [] });
    expect((await app.request("/api/banque/banques")).status).toBe(404);
  });
  it("reads the setting and the key it names; an unreadable one leaves the connection off, without quoting it", () => {
    const dir = mkdtempSync(join(tmpdir(), "budget-"));
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const set = (value: string) => writeFileSync(join(dir, "enable-banking.json"), value);
    try {
      expect(loadBanque(dir)).toBeNull();
      expect(log).not.toHaveBeenCalled();
      const cle = join(dir, "cle.pem");
      writeFileSync(cle, privateKey);
      set(JSON.stringify({ application: "a", retour: "https://localhost/", cle }));
      expect(loadBanque(dir)).not.toBeNull();
      for (const bad of ["{secret", JSON.stringify({ application: "a", retour: "https://localhost/", cle: "cle.pem" }), JSON.stringify({ application: "a", retour: "https://localhost/", cle: join(dir, "absente-secret") })]) {
        set(bad);
        expect(loadBanque(dir)).toBeNull();
      }
      expect(log).toHaveBeenCalledTimes(3);
      expect(JSON.stringify(log.mock.calls)).not.toContain("secret");
    } finally {
      log.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("refuses a return address that is not https, or a key that is not RSA", () => {
    expect(() => createEnableBanking({ application: "a", cle: privateKey, retour: "http://localhost/" })).toThrow("https");
    const ec = generateKeyPairSync("ec", { namedCurve: "P-256", privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
    expect(() => createEnableBanking({ application: "a", cle: ec.privateKey, retour: "https://localhost/" })).toThrow("RSA");
  });
});

describe("a connection", () => {
  it("signs its requests with a short token and asks for the transactions only", async () => {
    const m = await connected();
    const [head = "", claims = "", signature = ""] = (m.asked[0]?.token ?? "").replace("Bearer ", "").split(".");
    expect(verify("RSA-SHA256", Buffer.from(`${head}.${claims}`), createPublicKey(publicKey), Buffer.from(signature, "base64url"))).toBe(true);
    expect(JSON.parse(Buffer.from(head, "base64url").toString())).toEqual({ typ: "JWT", alg: "RS256", kid: "app-exemple" });
    expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toEqual({ iss: "enablebanking.com", aud: "api.enablebanking.com", iat: DEPART / 1000, exp: DEPART / 1000 + 300 });
    const auth = m.asked.find((a) => a.url.pathname === "/auth");
    expect(auth?.body).toMatchObject({ aspsp: { name: "Banque Exemple", country: "FR" }, psu_type: "personal", redirect_url: "https://localhost/retour", access: { balances: false, transactions: true } });
    expect(Date.parse(String((auth?.body.access as { valid_until: string }).valid_until)) - DEPART).toBeLessThan(90 * JOUR);
    expect(m.asked.every((a) => a.url.origin === "https://api.enablebanking.com" && !a.url.pathname.startsWith("/payments"))).toBe(true);
  });
  it("lists the banks open to a private person", async () => {
    expect((await monde().call("GET", "/api/banque/banques?pays=FR")).data).toEqual({ banques: ["Banque Exemple"] });
  });
  it("keeps neither the holder's name nor the account number", async () => {
    const m = await connected();
    expect((await m.liste())[0]?.comptes).toEqual([{ uid: "uid-1", nom: "Compte courant …0189", compte: null }]);
    const stored = JSON.stringify([await m.db.all("SELECT * FROM liaisons"), await m.db.all("SELECT * FROM liaison_comptes")]);
    expect(stored).not.toMatch(/Camille|30006000011234567890/);
    expect((await m.call("GET", "/api/banque")).headers.get("cache-control")).toBe("no-store");
  });
  it("accepts a return address once, and only one it asked for", async () => {
    const m = await connected();
    const state = String(m.asked.find((a) => a.url.pathname === "/auth")?.body.state);
    const before = m.asked.length;
    for (const adresse of [`https://localhost/retour?state=${state}&code=code-1`, "https://localhost/retour?state=autre&code=code-1", "https://localhost/retour?code=code-1"]) {
      expect((await m.call("POST", "/api/banque/retour", { adresse })).status).toBe(409);
    }
    expect((await m.call("POST", "/api/banque/retour", { adresse: "code-1" })).status).toBe(400);
    expect(m.asked.length).toBe(before);
  });
  it("forgets a request the user refused at the bank", async () => {
    const m = monde();
    await m.call("POST", "/api/banque/demandes", { banque: "Banque Exemple", pays: "FR" });
    const state = String(m.asked.at(-1)?.body.state);
    expect((await m.call("POST", "/api/banque/retour", { adresse: `https://localhost/retour?state=${state}&error=access_denied` })).status).toBe(409);
    expect(await m.db.all("SELECT id FROM liaisons")).toEqual([]);
  });
  it("is closed at the bank when removed, and forgotten even if that fails", async () => {
    const m = await connected();
    expect((await m.call("DELETE", `/api/banque/${(await m.liste())[0]?.id}`)).data).toEqual({ ferme: true });
    expect([m.asked.at(-1)?.method, m.asked.at(-1)?.url.pathname]).toEqual(["DELETE", "/sessions/session-1"]);
    await m.connecter();
    m.answers.status = 500;
    expect((await m.call("DELETE", `/api/banque/${(await m.liste())[0]?.id}`)).data).toEqual({ ferme: false });
    expect(await m.liste()).toEqual([]);
  });
});

describe("an import from the bank", () => {
  it("reads every page, writes nothing before the confirmation, then does not ask the bank again", async () => {
    const m = await connected();
    const { data } = await m.apercu();
    expect([data.nouvelles, data.du, data.au]).toEqual([3, "2026-11-02", "2026-11-15"]);
    expect(m.asked.slice(-3).map((a) => a.url.search)).toEqual(["?date_from=2026-11-01", "?date_from=2026-11-01&continuation_key=1", "?date_from=2026-11-01&continuation_key=2"]);
    expect((await m.call<{ total: number }>("GET", "/api/lignes")).data.total).toBe(0);
    const before = m.asked.length;
    expect((await m.call("POST", "/api/banque/imports", { jeton: data.jeton })).data).toMatchObject({ nouvelles: 3, connues: 0 });
    expect(m.asked.length).toBe(before);
    expect((await m.call("POST", "/api/banque/imports", { jeton: data.jeton })).status).toBe(409);
    expect((await m.apercu("2026-11-10")).data).toMatchObject({ nouvelles: 0, connues: 3 });
  });
  it("shows as probable duplicates the lines a file already brought, and the other way round", async () => {
    const file = { compte: 1, nom: "releve", contenu: Buffer.from(bytes(BANQUE)).toString("base64") };
    const a = await connected();
    await a.call("POST", "/api/imports", file);
    expect((await a.apercu()).data).toMatchObject({ nouvelles: 0, probables: 3 });
    const b = await connected();
    await b.call("POST", "/api/banque/imports", { jeton: (await b.apercu()).data.jeton });
    expect((await b.call("POST", "/api/imports/apercu", file)).data).toMatchObject({ nouvelles: 0, probables: 3 });
  });
  it("asks for the longest history beyond 90 days", async () => {
    const m = await connected();
    await m.apercu("2026-01-01");
    expect(m.asked.at(-1)?.url.searchParams.get("strategy")).toBe("longest");
  });
  it("forgets a preview after half an hour", async () => {
    const m = await connected();
    const { jeton } = (await m.apercu()).data;
    m.avancer(31 * 60_000);
    expect((await m.call("POST", "/api/banque/imports", { jeton })).status).toBe(409);
  });
  it("stops when the pages never end", async () => {
    const m = await connected();
    m.answers.pages = new Array(300).fill([]);
    expect((await m.apercu()).status).toBe(502);
  });
  it("needs a consent still valid; a new one keeps the account it fed", async () => {
    const m = await connected();
    await m.apercu();
    m.avancer(91 * JOUR);
    const before = m.asked.length;
    expect((await m.apercu("2027-02-01")).status).toBe(409);
    expect(m.asked.length).toBe(before);
    await m.connecter();
    const list = await m.liste();
    expect(list).toHaveLength(1);
    expect(list[0]?.comptes).toEqual([{ uid: "uid-2", nom: "Compte courant …0189", compte: 1 }]);
  });
  it("says why the intermediary refused, without quoting its words", async () => {
    const m = await connected();
    m.answers.status = 429;
    m.answers.error = { message: "Camille Exemple FR76", error: "ASPSP_RATE_LIMIT_EXCEEDED" };
    const { status, data } = await m.apercu();
    expect(status).toBe(502);
    expect(data.error).toContain("quatre par jour (ASPSP_RATE_LIMIT_EXCEEDED)");
    expect(data.error).not.toContain("Camille");
  });
  it("lets an account be removed once it holds no import, connected or not", async () => {
    const m = await connected();
    await m.apercu();
    expect((await m.call("DELETE", "/api/comptes/1")).status).toBe(200);
    expect((await m.liste())[0]?.comptes[0]?.compte).toBeNull();
  });
});
