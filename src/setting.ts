// The bank connection's setting: `enable-banking.json` in the data folder (never in git) names the application, its
// return address and the file that holds the private key. No file: no connection, and nothing is said.
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { createEnableBanking, type EnableBanking } from "./enablebanking.ts";

export function loadBanque(folder: string): EnableBanking | null {
  const file = join(folder, "enable-banking.json");
  if (!existsSync(file)) return null;
  try {
    const { application, retour, cle } = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    if (typeof application !== "string" || typeof retour !== "string" || typeof cle !== "string" || !isAbsolute(cle)) {
      throw new TypeError("application, retour and cle (an absolute path) are expected");
    }
    return createEnableBanking({ application, retour, cle: readFileSync(cle, "utf8") });
  } catch (e) {
    // The kind of the error alone: a parser may quote what it read.
    console.error(`budget: bank connection off, its setting or its key is unreadable (${(e as Error).name})`);
    return null;
  }
}
