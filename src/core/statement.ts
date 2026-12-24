// What a statement file gives once read, whatever its format, and what makes two operations the same one.
import { key } from "./text.ts";

/** One operation of the file. `ref` is the bank's own identifier, when it gives one. */
export interface Operation {
  date: string;
  libelle: string;
  montant: number;
  ref?: string;
}

/** A row that gives no operation: `refusee` could not be read, `ignoree` is not an operation (pending, cancelled). */
export interface Rejet {
  rang: number;
  motif: string;
  genre: "refusee" | "ignoree";
}

export interface Releve {
  format: "ofx" | "csv" | "banque";
  operations: Operation[];
  rejets: Rejet[];
  /** What the reader chose and the user should check. */
  remarques: string[];
}

/** A request or a file refused whole; its message is shown as it is. */
export class Refus extends Error {
  readonly status: 400 | 404 | 409 | 422 | 502;
  /** The accounts to choose from, when the file holds several. */
  readonly comptes: string[] | undefined;
  constructor(message: string, status: 400 | 404 | 409 | 422 | 502 = 422, comptes?: string[]) {
    super(message);
    this.status = status;
    this.comptes = comptes;
  }
}

/**
 * One key per operation, in the file's order (SPEC.md §4, « Never twice »). The bank's identifier when it gives one,
 * with the day and the amount (some banks reuse an identifier); else the day, the amount, the label and the rank
 * among the file's identical operations: two identical coffees of one day are two lines, and stay two when the file
 * is imported again.
 */
export function keysOf(operations: readonly Operation[]): string[] {
  const seen = new Map<string, number>();
  return operations.map((o) => {
    if (o.ref) return `ref|${o.ref}|${o.date}|${o.montant}`;
    const base = `txt|${o.date}|${o.montant}|${key(o.libelle)}`;
    const rank = (seen.get(base) ?? 0) + 1;
    seen.set(base, rank);
    return `${base}|${rank}`;
  });
}
