// Budget on its kit: its own routes (routes.ts, which need no kit), and the owner's word on what leaves the app. The kit keeps
// that answer with those of the other apps, and erases the file after a no.
import { linkedRoot, linksRoutes } from "@hub/web-kit/links/node";
import type { Hono } from "hono";
import { ECHANGE } from "./partage.ts";
import { createRoutes } from "./routes.ts";

/** Where the totals go: nowhere without a yes, nor for the trial file BUDGET_FILE names (tests/pages.test.ts). */
const commun = () => (process.env["BUDGET_FILE"] ? null : linkedRoot(ECHANGE));

/** The spreadsheet's page, which the kit (0.117.0) serves without an origin and with a policy of its own: SPEC.md §9. */
export const closedFrames = ["/tableur/index.html"];

export function createApp(): Hono {
  const app = createRoutes(undefined, undefined, commun);
  // An answer is a write like the others: after a yes, the totals are told at once.
  app.route("/", linksRoutes({
    app: "budget",
    links: [{ ...ECHANGE, fromName: "Budget", toName: "Patrimoine", what: "pour chaque mois, tes entrées, tes dépenses et la différence. Aucun libellé, aucun compte, aucune catégorie." }],
  }));
  return app;
}
