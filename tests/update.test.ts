// A version that is out, said in the page and taken on a click: this app's page asks for the kit's band, and the kit it names has
// the route and the files. What the band does is tested in the kit. Bound to the kit: it runs where the kit is laid.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const REPO = join(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(join(REPO, rel), "utf8");

it("mounts the band in the page, with the route and the files of the kit it names", () => {
  expect(read("web/app.js")).toContain(`import("/kit/update.js").then(({ mountUpdate }) => mountUpdate({ app: "Budget" }))`);
  expect(read("web/index.html")).toContain('<script type="module" src="/app.js"></script>');
  expect(read("src/node/server.ts")).toContain("update.start();");
  for (const file of ["update.js", "panel.js"]) {
    expect(existsSync(join(REPO, "vendor", "hub-web-kit", "src", "client", file))).toBe(true);
    expect(read("web/sw.js")).toContain(`"/kit/${file}"`);
  }
});
