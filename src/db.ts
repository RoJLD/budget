// Budget's own SQLite file, on Node's built-in module: the few calls the store makes, and the schema's steps.
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

export type Value = string | number | null;
export interface Statement {
  sql: string;
  params?: Value[];
}
export interface Db {
  all<T>(sql: string, params?: Value[]): Promise<T[]>;
  first<T>(sql: string, params?: Value[]): Promise<T | null>;
  run(sql: string, params?: Value[]): Promise<number>;
  /** Every statement or none; the rows each one changed. */
  batch(statements: readonly Statement[]): Promise<number[]>;
}

// One step per version of the schema, in order; a step already released is never edited, the next one is added.
// Amounts are integers in cents, signed. An account is a name the user gives: no IBAN, no login.
const STEPS = [
  `CREATE TABLE comptes (
    id INTEGER PRIMARY KEY,
    nom TEXT NOT NULL UNIQUE,
    devise TEXT NOT NULL DEFAULT 'EUR',
    compartiment TEXT NOT NULL DEFAULT 'perso',
    cree_le TEXT NOT NULL
  );
  CREATE TABLE imports (
    id TEXT PRIMARY KEY,
    compte INTEGER NOT NULL REFERENCES comptes (id),
    fichier TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    format TEXT NOT NULL,
    importe_le TEXT NOT NULL,
    nouvelles INTEGER NOT NULL,
    connues INTEGER NOT NULL,
    ecartees INTEGER NOT NULL
  );
  CREATE TABLE lignes (
    id INTEGER PRIMARY KEY,
    compte INTEGER NOT NULL REFERENCES comptes (id),
    import TEXT NOT NULL REFERENCES imports (id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    libelle TEXT NOT NULL,
    montant INTEGER NOT NULL,
    cle TEXT NOT NULL,
    compartiment TEXT NOT NULL,
    UNIQUE (compte, cle)
  );
  CREATE INDEX lignes_date ON lignes (date);
  CREATE INDEX lignes_import ON lignes (import);`,
  // The bank connections: `id` is the state sent with the request, `session` stays empty until the consent is given.
  `CREATE TABLE liaisons (
    id TEXT PRIMARY KEY,
    banque TEXT NOT NULL,
    pays TEXT NOT NULL,
    session TEXT,
    jusqu_au TEXT NOT NULL,
    cree_le TEXT NOT NULL
  );
  CREATE TABLE liaison_comptes (
    liaison TEXT NOT NULL REFERENCES liaisons (id) ON DELETE CASCADE,
    uid TEXT NOT NULL,
    empreinte TEXT NOT NULL UNIQUE,
    nom TEXT NOT NULL,
    compte INTEGER REFERENCES comptes (id) ON DELETE SET NULL,
    PRIMARY KEY (liaison, uid)
  );`,
  // The categories and the rules. A line's `origine` says what settled it: `regle`, `main` (by hand), or nothing yet.
  `CREATE TABLE categories (
    id INTEGER PRIMARY KEY,
    nom TEXT NOT NULL UNIQUE,
    sens TEXT NOT NULL CHECK (sens IN ('depense', 'revenu'))
  );
  INSERT INTO categories (nom, sens) VALUES
    ('Logement', 'depense'), ('Courses', 'depense'), ('Restaurants et cafés', 'depense'), ('Transports', 'depense'),
    ('Abonnements et télécoms', 'depense'), ('Assurances', 'depense'), ('Santé', 'depense'), ('Impôts et taxes', 'depense'),
    ('Loisirs', 'depense'), ('Achats divers', 'depense'), ('Frais bancaires', 'depense'), ('Autres dépenses', 'depense'),
    ('Salaire', 'revenu'), ('Aides et allocations', 'revenu'), ('Autres revenus', 'revenu');
  CREATE TABLE regles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    texte TEXT NOT NULL,
    sens TEXT CHECK (sens IN ('entree', 'sortie')),
    categorie INTEGER REFERENCES categories (id),
    virement INTEGER NOT NULL DEFAULT 0,
    cree_le TEXT NOT NULL,
    CHECK (virement = (categorie IS NULL))
  );
  ALTER TABLE lignes ADD COLUMN categorie INTEGER REFERENCES categories (id);
  ALTER TABLE lignes ADD COLUMN virement INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE lignes ADD COLUMN origine TEXT CHECK (origine IN ('regle', 'main'));`,
  // The forecast: one workbook, an .xlsx in base64, with the revision that keeps two windows from writing over each other.
  `CREATE TABLE prevision (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    classeur TEXT NOT NULL,
    revision INTEGER NOT NULL,
    modifie_le TEXT NOT NULL
  );`,
];

/** `data/budget.db` in the app's folder, found from the sources or from the built server, or, for the tests alone, the file
 *  BUDGET_FILE names: tests/pages.test.ts clicks everywhere, never on the owner's data. The copies do not know that file. */
export function dataFile(): string {
  const named = process.env["BUDGET_FILE"];
  if (named) return named;
  let dir = dirname(fileURLToPath(import.meta.url));
  while (!existsSync(join(dir, "kit.json")) && dirname(dir) !== dir) dir = dirname(dir);
  mkdirSync(join(dir, "data"), { recursive: true });
  return join(dir, "data", "budget.db");
}

export function openDb(path: string): Db {
  const raw = new DatabaseSync(path);
  raw.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000");
  const whole = <T>(work: () => T): T => {
    raw.exec("BEGIN IMMEDIATE");
    try {
      const out = work();
      raw.exec("COMMIT");
      return out;
    } catch (e) {
      raw.exec("ROLLBACK");
      throw e;
    }
  };
  const version = () => Number(raw.prepare("PRAGMA user_version").get()?.user_version);
  if (version() > STEPS.length) throw new Error("budget.db was written by a newer version of Budget");
  while (version() < STEPS.length) {
    whole(() => {
      const at = version();
      raw.exec(STEPS[at] ?? "");
      raw.exec(`PRAGMA user_version = ${at + 1}`);
    });
  }
  const run = ({ sql, params = [] }: Statement) => Number(raw.prepare(sql).run(...params).changes);
  return {
    all: async <T>(sql: string, params: Value[] = []) => raw.prepare(sql).all(...params) as T[],
    first: async <T>(sql: string, params: Value[] = []) => (raw.prepare(sql).get(...params) ?? null) as T | null,
    run: async (sql, params = []) => run({ sql, params }),
    batch: async (statements) => whole(() => statements.map(run)),
  };
}
