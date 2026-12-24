// CSV statements. No bank's layout is wired in: the columns are found by their headings, whatever their order, and
// what the reader chose is told (SPEC.md §4.1).
import { Refus, type Releve } from "./statement.ts";
import { cleanLabel, key } from "./text.ts";
import { cents, day, guessDecimal, guessOrder } from "./values.ts";

/** The rows of a delimited text, quotes read as RFC 4180 has them. */
export function rows(text: string, separator: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && !cell.trim()) {
      cell = "";
      quoted = true;
    } else if (c === separator) {
      row.push(cell);
      cell = "";
    } else if (c === "\n") {
      row.push(cell);
      out.push(row);
      row = [];
      cell = "";
    } else if (c !== "\r") cell += c;
  }
  if (quoted) throw new Refus("Ce fichier CSV est coupé : un guillemet n'est jamais refermé.");
  if (cell || row.length) {
    row.push(cell);
    out.push(row);
  }
  return out;
}

// Each column's headings, compared by key() (no case, no accent), the preferred one first.
const HEADINGS = {
  date: ["date operation", "date d operation", "date de l operation", "completed date", "date de fin", "date", "date comptable", "booking date"],
  montant: ["montant", "net", "amount", "montant eur", "montant net"],
  debit: ["debit", "debit eur", "debit euros"],
  credit: ["credit", "credit eur", "credit euros"],
  libelle: ["libelle", "libelle operation", "description", "name", "nom", "libelle simplifie", "designation"],
  devise: ["devise", "currency"],
  frais: ["frais", "fee"],
  etat: ["etat", "state", "status", "statut"],
  effet: ["impact sur le solde", "balance impact"],
  ref: ["transaction id", "numero de transaction", "n de transaction", "reference operation"],
} as const;
type Column = keyof typeof HEADINGS;
type Columns = Partial<Record<Column, number>>;

function columns(header: readonly string[]): Columns {
  const keys = header.map(key);
  const found: Columns = {};
  for (const [name, wanted] of Object.entries(HEADINGS) as [Column, readonly string[]][]) {
    const at = wanted.map((w) => keys.indexOf(w)).find((i) => i >= 0);
    if (at !== undefined) found[name] = at;
  }
  return found;
}
const complete = (c: Columns) =>
  c.date !== undefined && c.libelle !== undefined && (c.montant !== undefined || (c.debit !== undefined && c.credit !== undefined));

const DONE = ["", "completed", "complete", "termine", "terminee", "effectue", "effectuee"];

function table(text: string): { header: string[]; body: { row: string[]; rang: number }[] } {
  let cut: unknown;
  for (const separator of [";", ",", "\t"]) {
    if (!text.includes(separator)) continue;
    let all: string[][];
    try {
      all = rows(text, separator);
    } catch (e) {
      // Another separator may leave a quote open: that reading is not the file's.
      cut ??= e;
      continue;
    }
    // The headings may follow a few lines about the account.
    const start = all.slice(0, 30).findIndex((r) => complete(columns(r)));
    if (start < 0) continue;
    const body = all.slice(start + 1).map((row, i) => ({ row, rang: start + 2 + i })).filter(({ row }) => row.some((c) => c.trim()));
    return { header: all[start] ?? [], body };
  }
  if (cut) throw cut;
  throw new Refus("Je ne reconnais pas les colonnes de ce fichier : il faut une date, un libellé et un montant (ou un débit et un crédit).");
}

export function readCsv(text: string): Releve {
  const { header, body } = table(text);
  const col = columns(header);
  const title = (c: Column) => (header[col[c] ?? -1] ?? "").trim();
  const at = (row: readonly string[], c: Column) => (row[col[c] ?? -1] ?? "").trim();
  const single = col.montant !== undefined;
  const net = single && key(title("montant")).split(" ").includes("net");
  const decimal = guessDecimal(body.flatMap(({ row }) => [at(row, "montant"), at(row, "debit"), at(row, "credit")]));
  const { order, sure } = guessOrder(body.map(({ row }) => at(row, "date")));

  const used: Column[] = single ? ["date", "libelle", "montant"] : ["date", "libelle", "debit", "credit"];
  const out: Releve = { format: "csv", operations: [], rejets: [], remarques: [`Colonnes lues : ${used.map((c) => `« ${title(c)} »`).join(", ")}.`] };
  if (!sure && body.length) out.remarques.push("Dates lues comme jour/mois : vérifie-les, le fichier ne permet pas de trancher.");

  const amount = (row: readonly string[]): number => {
    if (single) {
      const frais = at(row, "frais");
      // A fee written beside a gross amount leaves the account too; a net amount already holds it.
      return cents(at(row, "montant"), decimal) - (frais && !net ? Math.abs(cents(frais, decimal)) : 0);
    }
    const debit = at(row, "debit");
    const credit = at(row, "credit");
    if (!debit && !credit) throw new Error("ni débit ni crédit");
    // Some banks sign the debit, some do not.
    return (credit ? cents(credit, decimal) : 0) - (debit ? Math.abs(cents(debit, decimal)) : 0);
  };

  for (const { row, rang } of body) {
    if (!DONE.includes(key(at(row, "etat")))) {
      out.rejets.push({ rang, motif: `opération non terminée (${at(row, "etat")})`, genre: "ignoree" });
      continue;
    }
    if (key(at(row, "effet")) === "memo") {
      out.rejets.push({ rang, motif: "ligne pour mémoire, sans effet sur le solde", genre: "ignoree" });
      continue;
    }
    try {
      const devise = at(row, "devise").toUpperCase();
      if (devise && devise !== "EUR") throw new Error(`devise ${devise} : seul l'euro est pris en charge`);
      const ref = at(row, "ref");
      out.operations.push({
        date: day(at(row, "date"), order),
        libelle: cleanLabel(at(row, "libelle")) || "(sans libellé)",
        montant: amount(row),
        ...(ref ? { ref } : {}),
      });
    } catch (e) {
      out.rejets.push({ rang, motif: (e as Error).message, genre: "refusee" });
    }
  }
  return out;
}
