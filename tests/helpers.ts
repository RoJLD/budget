// A Budget in memory, and the invented statements the tests read. Nobody's real operation is in this repo.
import { openDb } from "../src/db.ts";
import { createStore } from "../src/store.ts";

export function memoryStore() {
  let tick = Date.parse("2026-12-24T10:00:00Z");
  return createStore(openDb(":memory:"),() => new Date((tick += 1000)));
}

export const bytes = (text: string) => new TextEncoder().encode(text);

/** A debit and credit CSV, as French banks write them: two identical coffees on one day. */
export const BANQUE = `Date;Date de valeur;Débit;Crédit;Libellé;Solde
02/11/2026;02/11/2026;-3,20;;CAFE DU COIN;996,80
02/11/2026;02/11/2026;-3,20;;CAFE DU COIN;993,60
15/11/2026;16/11/2026;;1 250,00;VIREMENT EXEMPLE SARL;2 243,60
`;

export const operation = (ref: string, date: string, montant: string, name: string) =>
  `<STMTTRN>\n<TRNTYPE>OTHER\n<DTPOSTED>${date}\n<TRNAMT>${montant}\n<FITID>${ref}\n<NAME>${name}\n</STMTTRN>\n`;
export const compteOfx = (numero: string, operations: string, devise = "EUR") =>
  `<STMTTRNRS><STMTRS>\n<CURDEF>${devise}\n<BANKACCTFROM>\n<ACCTID>${numero}\n</BANKACCTFROM>\n<BANKTRANLIST>\n${operations}</BANKTRANLIST>\n</STMTRS></STMTTRNRS>\n`;
export const ofx = (...comptes: string[]) => `OFXHEADER:100\nDATA:OFXSGML\n\n<OFX><BANKMSGSRSV1>\n${comptes.join("")}</BANKMSGSRSV1></OFX>\n`;
