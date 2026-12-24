// Text as a bank file holds it: its encoding, a comparison key, the account numbers taken out of a label.

/** UTF-8 when the bytes are valid UTF-8 (a BOM dropped), else Windows-1252, what older bank exports write. */
export function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** Without case, accents, punctuation or repeated spaces: two spellings of one label or heading compare equal. */
export function key(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Whether a compact string is an IBAN: its shape, then its ISO 7064 check (the remainder by 97 is 1). */
export function isIban(compact: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(compact)) return false;
  let rest = 0;
  for (const c of compact.slice(4) + compact.slice(0, 4)) {
    for (const d of String(parseInt(c, 36))) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}

/** A label with its spaces tidied and every IBAN reduced to its last four characters: no account number is stored. */
export function cleanLabel(raw: string): string {
  const text = raw.replace(/\s+/g, " ").trim();
  // Longest first from each country code: the words after an IBAN may look like more of it.
  return text.replace(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}/g, (found) => {
    for (let end = found.length; end >= 15; end--) {
      const compact = found.slice(0, end).replaceAll(" ", "");
      if (found[end - 1] !== " " && isIban(compact)) return `IBAN …${compact.slice(-4)}${found.slice(end)}`;
    }
    return found;
  });
}
