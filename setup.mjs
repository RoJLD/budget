// Installs this app on a computer without the hub. Node 24, git and access to the private web kit are needed.
//
//   node setup.mjs --kit <the kit's folder or git address>            the plan
//   node setup.mjs --kit <the kit's folder or git address> --apply    does it
//
// The kit is not in this repo: this file brings the commit kit.json names (kit_commit) into data/kit, out of git, and
// hands over to the kit's own code there. Then tools/app.mjs opens, updates and links the app.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const clone = join(root, "data", "kit");
const known = join(root, "data", "kit.json");
const refuse = (why) => {
  console.error(`refused: ${why}`);
  process.exit(2);
};

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const at = args.indexOf("--kit");
const given = at >= 0 ? args[at + 1] : existsSync(known) ? JSON.parse(readFileSync(known, "utf8")).source : undefined;
const rest = args.filter((a, i) => a !== "--apply" && a !== "--kit" && (at < 0 || i !== at + 1));
if (rest.length || !given || given.startsWith("-")) refuse("node setup.mjs --kit <the kit's folder or git address> [--apply]");
if (/:\/\/[^/@]*:[^/@]*@/.test(given)) refuse("no password in the address: git asks for it, or its credential helper gives it");
if (Number(process.versions.node.split(".")[0]) < 24) refuse(`Node 24 or later is needed, this one is ${process.versions.node}`);
const source = existsSync(given) ? resolve(given) : given;
const { app, kit_commit: commit } = JSON.parse(readFileSync(join(root, "kit.json"), "utf8"));
if (!/^[0-9a-f]{40}$/.test(commit ?? "")) refuse("kit.json names no kit_commit");

if (!apply) {
  console.log(`${app}: would take the kit at ${commit.slice(0, 7)} from ${source}, out of git, then install its dependencies`);
  console.log("and, under Windows, make its icons. The data stays where it is. --apply does it");
  process.exit(0);
}
const git = (...a) => spawnSync("git", a, { cwd: clone, stdio: ["inherit", "inherit", "inherit"] }).status === 0;
mkdirSync(clone, { recursive: true });
if (!existsSync(join(clone, ".git")) && !(git("init", "--quiet") && git("config", "core.autocrlf", "false"))) refuse("git is needed");
if (!git("fetch", "--quiet", "--depth", "1", "--", source, commit) || !git("checkout", "--quiet", "--force", "--detach", commit)) {
  console.error(`error: the kit at ${commit} could not be taken from ${source}`);
  process.exit(1);
}
const { runSetup } = await import(pathToFileURL(join(clone, "kit", "web", "src", "alone", "setup.ts")).href);
process.exitCode = await runSetup(root, source);
