// Makes web/ironcalc/ again: node scripts/ironcalc/build.mjs. The versions are exact, and the packages' scripts never run.
// The app needs none of this: what it makes is committed, so that installing Budget downloads nothing more.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const PACKAGES = { "@ironcalc/workbook": "0.10.0", "@ironcalc/wasm-xlsx": "0.10.0", react: "19.3.1", "react-dom": "19.3.1",
  i18next: "26.7.2", "react-i18next": "17.1.13", "lucide-react": "1.98.0", esbuild: "0.28.2" };
const here = dirname(fileURLToPath(import.meta.url)), out = join(here, "..", "..", "web", "ironcalc");
const work = mkdtempSync(join(tmpdir(), "ironcalc-"));
const at = (...p) => join(work, "node_modules", ...p);
try {
  writeFileSync(join(work, "package.json"), JSON.stringify({ private: true, type: "module", dependencies: PACKAGES }));
  execFileSync(process.platform === "win32" ? "npm.cmd" : "npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--silent"], { cwd: work, stdio: "inherit", shell: process.platform === "win32" });
  copyFileSync(join(here, "entry.js"), join(work, "entry.js"));
  execFileSync(process.execPath, [at("esbuild", "bin", "esbuild"), "entry.js", "--bundle", "--format=iife", "--global-name=IronCalcGrid", "--minify", "--legal-comments=none", "--footer:js=globalThis.IronCalcGrid=IronCalcGrid;",
    `--outfile=${join(out, "ironcalc.js")}`, "--alias:@ironcalc/wasm=@ironcalc/wasm-xlsx", '--define:process.env.NODE_ENV="production"',
    "--banner:js=/* eslint-disable -- made by scripts/ironcalc/build.mjs, licences in LICENCES.txt */"], { cwd: work, stdio: "inherit" });
  copyFileSync(at("@ironcalc", "wasm-xlsx", "wasm_bg.wasm"), join(out, "engine.wasm"));
  const texts = [];
  for (const name of readdirSync(at(), { recursive: true }).map(String).filter((f) => /(^|[\\/])package\.json$/.test(f)).sort()) {
    const dir = dirname(at(name)), { name: id, version, license } = JSON.parse(readFileSync(at(name), "utf8"));
    if (!id || !version || /esbuild/.test(id)) continue;
    const files = readdirSync(dir).filter((f) => /^(licen[cs]e|third-party-notices)/i.test(f));
    if (files.length) texts.push(`==== ${id} ${version} (${license}) ====\n\n${files.map((f) => readFileSync(join(dir, f), "utf8").trim()).join("\n\n")}\n`);
  }
  writeFileSync(join(out, "LICENCES.txt"), texts.join("\n").replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, ""));
} finally {
  rmSync(work, { recursive: true, force: true });
}
