// OFX statements, 1.x (SGML, tags not closed) and 2.x (XML), read by the same few tags.
import { Refus, type Releve } from "./statement.ts";
import { cleanLabel } from "./text.ts";
import { cents, day, guessDecimal } from "./values.ts";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const plain = (s: string) =>
  s.replace(/&(?:#(\d{1,6})|([a-z]+));/gi, (all: string, n: string | undefined, name: string | undefined) =>
    n ? (Number(n) <= 0x10ffff ? String.fromCodePoint(Number(n)) : all) : (ENTITIES[(name ?? "").toLowerCase()] ?? all));

const tag = (block: string, name: string) => plain(new RegExp(`<${name}>([^<\\r\\n]*)`, "i").exec(block)?.[1] ?? "").trim();

export const looksOfx = (text: string) => /<OFX>/i.test(text);

/** Reads one account's statement. A file with several asks for `compte`, the account's place in the file. */
export function readOfx(text: string, compte?: number): Releve {
  const blocks = text.split(/<(?:CC)?STMTRS>/i).slice(1);
  if (!blocks.length) throw new Refus("Ce fichier OFX ne contient aucun relevé de compte.");
  if (blocks.length > 1 && compte === undefined) {
    // Named by their last four characters only, enough for the user to tell them apart.
    throw new Refus("Ce fichier contient plusieurs comptes : choisis lequel importer.", 409,
      blocks.map((b, i) => `Compte ${i + 1} (…${tag(b, "ACCTID").slice(-4)})`));
  }
  const block = blocks[compte ?? 0];
  if (block === undefined) throw new Refus("Ce compte n'est pas dans le fichier.");
  const devise = tag(block, "CURDEF").toUpperCase();
  if (devise && devise !== "EUR") throw new Refus(`Ce relevé est en ${devise} : seul l'euro est pris en charge.`);
  const rows = block.split(/<STMTTRN>/i).slice(1);
  const decimal = guessDecimal(rows.map((r) => tag(r, "TRNAMT")));
  const out: Releve = { format: "ofx", operations: [], rejets: [], remarques: [] };
  rows.forEach((row, i) => {
    try {
      const date = day(tag(row, "DTPOSTED").replace(/^(\d{4})(\d{2})(\d{2}).*$/, "$1-$2-$3"), "ymd");
      const name = tag(row, "NAME");
      const memo = tag(row, "MEMO");
      const full = !memo || name.includes(memo) ? name : memo.startsWith(name) ? memo : `${name} ${memo}`;
      const ref = tag(row, "FITID");
      out.operations.push({ date, libelle: cleanLabel(full) || "(sans libellé)", montant: cents(tag(row, "TRNAMT"), decimal), ...(ref ? { ref } : {}) });
    } catch (e) {
      out.rejets.push({ rang: i + 1, motif: (e as Error).message, genre: "refusee" });
    }
  });
  return out;
}
