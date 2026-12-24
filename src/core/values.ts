// The two values every statement holds, an amount and a date, read strictly: a doubt is an error, never a guess kept.

export type Decimal = "," | ".";
export type DateOrder = "dmy" | "mdy" | "ymd";

/** An amount in cents, signed. Throws on anything it cannot read to the cent. */
export function cents(raw: string, decimal: Decimal): number {
  const text = raw.replace(/[\s'’€]/g, "").replace(/^EUR|EUR$/i, "").replace(/\u2212/g, "-");
  const group = decimal === "," ? "." : ",";
  const m = /^([+-]?)([\d.,]+)(-?)$/.exec(text);
  const [whole = "", part = "", extra] = (m?.[2] ?? "").split(decimal);
  const groups = whole.split(group);
  const grouped = groups.length === 1 || (/^\d{1,3}$/.test(groups[0] ?? "") && groups.slice(1).every((g) => /^\d{3}$/.test(g)));
  const digits = groups.join("");
  if (!m || extra !== undefined || !grouped || !/^\d*$/.test(digits) || !/^\d{0,2}$/.test(part) || !(digits || part) || (m[1] && m[3])) {
    throw new Error(`montant illisible : « ${raw.trim()} »`);
  }
  const value = Number(digits || "0") * 100 + Number(part.padEnd(2, "0"));
  if (!Number.isSafeInteger(value)) throw new Error(`montant hors limites : « ${raw.trim()} »`);
  return value !== 0 && (m[1] === "-" || m[3] === "-") ? -value : value;
}

/** The decimal mark a column of amounts uses: the last mark of a value, followed by one or two digits. */
export function guessDecimal(values: readonly string[]): Decimal {
  let comma = 0;
  let dot = 0;
  for (const v of values) {
    const m = /([.,])\d{1,2}\D*$/.exec(v.trim());
    if (m?.[1] === ",") comma++;
    if (m?.[1] === ".") dot++;
  }
  return dot > comma ? "." : ",";
}

const pad = (n: number) => String(n).padStart(2, "0");

/** A calendar day as YYYY-MM-DD; a time after it is dropped. Throws when the day does not exist. */
export function day(raw: string, order: DateOrder): string {
  const m = /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})(?:[ T].*)?$/.exec(raw.trim());
  const [a, b, c] = [Number(m?.[1]), Number(m?.[2]), Number(m?.[3])];
  const [year, mo, d] = order === "ymd" ? [a, b, c] : order === "dmy" ? [c, b, a] : [c, a, b];
  const y = year < 100 ? year + 2000 : year;
  const at = new Date(Date.UTC(y, mo - 1, d));
  if (!m || y < 1990 || y > 2100 || at.getUTCMonth() !== mo - 1 || at.getUTCDate() !== d) throw new Error(`date illisible : « ${raw.trim()} »`);
  return `${y}-${pad(mo)}-${pad(d)}`;
}

/** The order of a column of dates; `sure` is false when every day is 12 or less and both orders read. */
export function guessOrder(values: readonly string[]): { order: DateOrder; sure: boolean } {
  let first = 0;
  let second = 0;
  for (const v of values) {
    const m = /^(\d{1,4})[/.-](\d{1,2})[/.-]/.exec(v.trim());
    if (!m) continue;
    if ((m[1] ?? "").length === 4) return { order: "ymd", sure: true };
    first = Math.max(first, Number(m[1]));
    second = Math.max(second, Number(m[2]));
  }
  if (second > 12) return { order: "mdy", sure: true };
  return { order: "dmy", sure: first > 12 };
}
