// setup.mjs before it reaches the kit: its plan writes nothing, and what it refuses.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

let dir: string;
const repo = join(import.meta.dirname, "..");
const setup = (...args: string[]) => spawnSync(process.execPath, [join(dir, "setup.mjs"), ...args], { encoding: "utf8" });
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "setup-"));
  for (const f of ["setup.mjs", "kit.json"]) cpSync(join(repo, f), join(dir, f));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("plans without writing anything", () => {
  const r = setup("--kit", "https://example.test/kit.git");
  expect(r.status).toBe(0);
  expect(r.stdout).toContain("--apply does it");
  expect(existsSync(join(dir, "data"))).toBe(false);
});

it("plans to take the kit from its public repo when no address is given", () => {
  const r = setup();
  expect(r.status).toBe(0);
  expect(r.stdout).toContain("from https://github.com/RoJLD/app-kit,");
});

it("refuses an unknown word, an option in the address's place and a password in it", () => {
  for (const args of [["--fast", "--kit", "x"], ["--kit", "--apply"], ["--kit", `https://${["me", "secret"].join(":")}@example.test/kit.git`, "--apply"]]) {
    const r = setup(...args);
    expect(r.status).toBe(2);
    expect(r.stderr).not.toContain("secret");
  }
  expect(existsSync(join(dir, "data"))).toBe(false);
});

it("says when the kit cannot be taken", () => {
  const r = setup("--kit", join(dir, "nowhere"), "--apply");
  expect(r.status).toBe(1);
  expect(r.stderr).toContain("could not be taken");
});
