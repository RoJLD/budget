// The operations an open banking intermediary returns, read into the same shape as a statement file. The fields are
// those of Enable Banking's API reference (Transaction, TransactionStatus): https://enablebanking.com/docs/api/reference/
import { keysOf, type Operation, type Releve } from "./statement.ts";
import { cleanLabel, key } from "./text.ts";
import { cents, day } from "./values.ts";

type Row = Record<string, unknown>;
const row = (value: unknown): Row => (typeof value === "object" && value !== null ? (value as Row) : {});
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

const NOT_BOOKED: Record<string, string> = {
  PDNG: "opération en attente",
  HOLD: "montant réservé, pas encore débité",
  SCHD: "opération à venir",
  CNCL: "opération annulée",
  RJCT: "opération refusée",
};

/** What the bank wrote, preceded by the other party when it does not already say who. */
function label(t: Row, credit: boolean): string {
  const lines = Array.isArray(t.remittance_information) ? t.remittance_information.map(text).filter(Boolean) : [];
  const said = lines.join(" ");
  const party = text(row(credit ? t.debtor : t.creditor).name);
  const named = party && !key(said).includes(key(party)) ? `${party} ${said}` : said;
  return cleanLabel(named || text(row(t.bank_transaction_code).description)) || "(sans libellé)";
}

/** Only booked operations in euros become lines; the amount's sign comes from the direction the bank gives. */
export function readTransactions(list: readonly unknown[]): Releve {
  const operations: Operation[] = [];
  const out: Releve = { format: "banque", operations, rejets: [], remarques: [] };
  list.forEach((item, i) => {
    const t = row(item);
    const status = text(t.status);
    if (status !== "BOOK") {
      out.rejets.push({ rang: i + 1, motif: NOT_BOOKED[status] ?? "état inconnu, opération non comptabilisée", genre: "ignoree" });
      return;
    }
    try {
      const money = row(t.transaction_amount);
      const devise = text(money.currency).toUpperCase();
      if (devise !== "EUR") throw new Error(`devise ${devise || "absente"} : seul l'euro est pris en charge`);
      const sense = text(t.credit_debit_indicator);
      if (sense !== "CRDT" && sense !== "DBIT") throw new Error("sens de l'opération absent");
      // Some banks pad the cents: 12.5000 is 12.50.
      const value = cents(text(money.amount).replace(/(\.\d{2})0+$/, "$1"), ".");
      if (value < 0 && sense === "CRDT") throw new Error("montant négatif sur un crédit");
      const size = Math.abs(value);
      const ref = text(t.entry_reference);
      operations.push({
        date: day(text(t.booking_date) || text(t.value_date) || text(t.transaction_date), "ymd"),
        libelle: label(t, sense === "CRDT"),
        montant: sense === "DBIT" && size ? -size : size,
        ...(ref ? { ref } : {}),
      });
    } catch (e) {
      out.rejets.push({ rang: i + 1, motif: (e as Error).message, genre: "refusee" });
    }
  });
  const twice = operations.length - new Set(keysOf(operations)).size;
  if (twice) out.remarques.push(`${twice} opération(s) portent le même identifiant, le même jour et le même montant qu'une autre : comptées une seule fois. À vérifier sur ton relevé.`);
  return out;
}
