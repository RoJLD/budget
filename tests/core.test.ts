import { describe, expect, it } from "vitest";
import { readCsv, rows } from "../src/core/csv.ts";
import { readOfx } from "../src/core/ofx.ts";
import { keysOf } from "../src/core/statement.ts";
import { cleanLabel, decode, isIban, key } from "../src/core/text.ts";
import { cents, day, guessDecimal, guessOrder } from "../src/core/values.ts";
import { BANQUE, compteOfx, ofx, operation } from "./helpers.ts";

describe("an amount", () => {
  it("is read to the cent, in either notation", () => {
    for (const [raw, mark, want] of [
      ["-3,20", ",", -320], ["1 250,00", ",", 125000], ["1\u202f250,5 €", ",", 125050], ["1.250,00", ",", 125000], ["12", ",", 1200],
      ["-1,250.75", ".", -125075], ["+4.10", ".", 410], ["\u22127,00", ",", -700], ["7,00-", ",", -700], [",5", ",", 50], ["-0,00", ",", 0],
    ] as const) expect(cents(raw, mark), raw).toBe(want);
    expect(Object.is(cents("-0,00", ","), 0)).toBe(true);
  });
  it("is refused rather than guessed", () => {
    for (const raw of ["", "abc", "1,234", "1,2,3", "12.34,5", "-5-", "--5", ","]) expect(() => cents(raw, ","), raw).toThrow("illisible");
  });
  it("tells its decimal mark from the column", () => {
    expect(guessDecimal(["1,250.75", "3.10"])).toBe(".");
    expect(guessDecimal(["1.250,75", "12"])).toBe(",");
  });
});

describe("a date", () => {
  it("is read in its order, a time dropped, an impossible day refused", () => {
    expect(day("2/11/26", "dmy")).toBe("2026-11-02");
    expect(day("11/02/2026", "mdy")).toBe("2026-11-02");
    expect(day("2026-11-02 08:15:00", "ymd")).toBe("2026-11-02");
    for (const bad of ["31/02/2026", "", "hier"]) expect(() => day(bad, "dmy")).toThrow("illisible");
  });
  it("says when the order cannot be told", () => {
    expect(guessOrder(["02/11/2026", "15/11/2026"])).toEqual({ order: "dmy", sure: true });
    expect(guessOrder(["11/15/2026"])).toEqual({ order: "mdy", sure: true });
    expect(guessOrder(["02/11/2026"])).toEqual({ order: "dmy", sure: false });
    expect(guessOrder(["2026-11-02"])).toEqual({ order: "ymd", sure: true });
  });
});

describe("a text", () => {
  it("is decoded from UTF-8 or Windows-1252", () => {
    expect(decode(new TextEncoder().encode("\ufeffDébit"))).toBe("Débit");
    expect(decode(Uint8Array.from([0x44, 0xe9, 0x62, 0x69, 0x74]))).toBe("Débit");
    expect(key("  Libellé  (opération) ")).toBe("libelle operation");
  });
  it("loses its IBANs, and nothing that only looks like one", () => {
    // The example IBAN of the French standard, not an account.
    expect(isIban("FR1420041010050500013M02606")).toBe(true);
    expect(cleanLabel("VIR  FR14 2004 1010 0505 0001 3M02 606 LOYER")).toBe("VIR IBAN …2606 LOYER");
    expect(cleanLabel("CB12 CAFE PAUL NICE CENTRE")).toBe("CB12 CAFE PAUL NICE CENTRE");
  });
});

describe("a CSV statement", () => {
  it("is read by its headings, debit and credit", () => {
    const r = readCsv(BANQUE);
    expect(r.operations.map((o) => [o.date, o.montant, o.libelle])).toEqual([
      ["2026-11-02", -320, "CAFE DU COIN"], ["2026-11-02", -320, "CAFE DU COIN"], ["2026-11-15", 125000, "VIREMENT EXEMPLE SARL"],
    ]);
    expect(r.rejets).toEqual([]);
    expect(r.remarques[0]).toContain("« Débit »");
  });
  it("takes an unsigned debit as an expense, and headings after a preamble", () => {
    const r = readCsv("Compte exemple\n\nDate;Libellé;Débit;Crédit\n20/11/2026;PAIN;1,10;\n");
    expect(r.operations[0]?.montant).toBe(-110);
  });
  it("counts a fee beside a gross amount, not beside a net one", () => {
    expect(readCsv("Completed Date,Description,Amount,Fee,Currency,State\n2026-11-02 08:00:00,Shop,-10.00,0.50,EUR,COMPLETED\n").operations[0]?.montant).toBe(-1050);
    expect(readCsv("Date,Name,Gross,Fee,Net\n20/11/2026,Shop,100.00,-3.00,97.00\n").operations[0]?.montant).toBe(9700);
  });
  it("sets aside what is not finished, and refuses another currency or an unreadable row, each with its place", () => {
    const r = readCsv("Date,Description,Amount,Currency,State\n2026-11-02,A,-1.00,EUR,PENDING\n2026-11-02,B,-1.00,USD,COMPLETED\n2026-11-02,C,x,EUR,COMPLETED\n2026-11-02,D,-1.00,EUR,COMPLETED\n");
    expect(r.operations.map((o) => o.libelle)).toEqual(["D"]);
    expect(r.rejets.map((x) => [x.rang, x.genre])).toEqual([[2, "ignoree"], [3, "refusee"], [4, "refusee"]]);
  });
  it("keeps separators, quotes and line breaks inside quotes", () => {
    expect(rows('a;"b;""c""\nd"\r\ne;f', ";")).toEqual([["a", 'b;"c"\nd'], ["e", "f"]]);
    expect(() => rows('a;"b', ";")).toThrow("coupé");
  });
  // The headings are those open-source importers read; the rows are invented.
  it("is read with a payment service's French headings, long and short", () => {
    const full = readCsv(`"Date","Heure","Fuseau horaire","Nom","Type","État","Devise","Avant commission","Commission","Net","Solde","Numéro de transaction","Impact sur le solde"
"20/11/2026","10:00:00","CET","Boutique; exemple","Paiement","Terminé","EUR","-1 787,68","0,00","-1 787,68","0,00","T1","Débit"
"20/11/2026","10:00:01","CET","","Virement bancaire","En attente","EUR","5,00","0,00","5,00","5,00","T2","Crédit"
"21/11/2026","10:00:00","CET","Client exemple","Paiement","Terminé","EUR","100,00","-3,00","97,00","97,00","T3","Crédit"
"22/11/2026","10:00:00","CET","Réserve","Suspension","Terminé","EUR","-9,00","0,00","-9,00","97,00","T4","Mémo"
`);
    expect(full.operations.map((o) => [o.libelle, o.montant, o.ref])).toEqual([["Boutique; exemple", -178768, "T1"], ["Client exemple", 9700, "T3"]]);
    expect(full.rejets.map((x) => x.genre)).toEqual(["ignoree", "ignoree"]);
    const short = readCsv(`"Date","Heure","Fuseau horaire","Nom","Type","État","Devise","Montant","Numéro de transaction"\n"20/11/2026","10:00:00","CET","Boutique","Paiement","Terminé","EUR","-12,34","T1"\n`);
    expect(short.operations[0]).toMatchObject({ montant: -1234, ref: "T1" });
  });
  it("is read with a neobank's French headings, at the day it was booked, its fee counted", () => {
    const r = readCsv(`Type,Produit,Date de début,Date de fin,Description,Montant,Frais,Devise,État,Solde
Paiement par carte,Actuel,2026-11-01 23:50:00,2026-11-03 08:00:00,Boutique,-10.00,0.50,EUR,TERMINÉ,89.50
Paiement par carte,Actuel,2026-11-04 09:00:00,,Boutique,-1.00,0.00,EUR,EN ATTENTE,
`);
    expect(r.operations).toEqual([{ date: "2026-11-03", libelle: "Boutique", montant: -1050 }]);
    expect(r.rejets.map((x) => x.genre)).toEqual(["ignoree"]);
  });
  it("is read past an odd quote in a label, whatever the separator tried first", () => {
    expect(readCsv(`Date,Description,Amount\n2026-11-02,a;"b,-1.00\n`).operations[0]).toMatchObject({ montant: -100 });
  });
  it("is refused when its columns are unknown",() => expect(() => readCsv("un;deux\n1;2\n")).toThrow("colonnes"));
});

describe("an OFX statement", () => {
  it("is read from SGML and from XML alike", () => {
    const sgml = readOfx(ofx(compteOfx("00012345", operation("A1", "20261102120000[+1:CET]", "-3.20", "CAFE &amp; CO"))));
    expect(sgml.operations).toEqual([{ date: "2026-11-02", libelle: "CAFE & CO", montant: -320, ref: "A1" }]);
    const xml = readOfx("<OFX><STMTRS><CURDEF>EUR</CURDEF><STMTTRN><DTPOSTED>20261102</DTPOSTED><TRNAMT>-3,20</TRNAMT><FITID>A1</FITID><NAME>CAFE</NAME><MEMO>PARIS</MEMO></STMTTRN></STMTRS></OFX>");
    expect(xml.operations).toEqual([{ date: "2026-11-02", libelle: "CAFE PARIS", montant: -320, ref: "A1" }]);
  });
  it("asks which account when it holds several, showing four characters of each", () => {
    const text = ofx(compteOfx("00011111", operation("A", "20261102", "-1.00", "X")), compteOfx("00022222", operation("B", "20261103", "-2.00", "Y")));
    try {
      readOfx(text);
      expect.unreachable();
    } catch (e) {
      expect((e as { comptes: string[] }).comptes).toEqual(["Compte 1 (…1111)", "Compte 2 (…2222)"]);
    }
    expect(readOfx(text, 1).operations.map((o) => o.libelle)).toEqual(["Y"]);
  });
  it("refuses another currency, an empty file, and says which operation is unreadable", () => {
    expect(() => readOfx(ofx(compteOfx("1", "", "USD")))).toThrow("USD");
    expect(() => readOfx("<OFX></OFX>")).toThrow("aucun relevé");
    expect(readOfx(ofx(compteOfx("1", operation("A", "20261399", "-1.00", "X")))).rejets).toHaveLength(1);
  });
});

it("two identical operations of one file have two keys, the same at each reading", () => {
  const keys = keysOf(readCsv(BANQUE).operations);
  expect(new Set(keys).size).toBe(3);
  expect(keysOf(readCsv(BANQUE).operations)).toEqual(keys);
});
