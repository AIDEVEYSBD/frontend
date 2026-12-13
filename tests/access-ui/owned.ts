import { readdirSync, statSync } from "node:fs";
import path from "node:path";

/**
 * access-ui's console sources, from its globs in the board's tools/ownership.json (team access-ui, wave 2 grants included,
 * `app/observability/controls/**` excepted, `app/sso/**` asked for in W3-access-ui-40). Source pins scan these, so a call
 * planted in any file the team owns is caught, not only in the files a test names.
 */
const OWNS = [
  "app/access/**", "app/iam/**", "app/sessions/**", "app/authorization/**", "app/roster/**", "app/runs/**", "app/explore/**", "app/observability/**",
  "app/dependencies/**", "app/bom/**", "app/evidence/**", "app/ledger/**", "app/attestations/**", "app/frameworks/**", "app/knowledge/**",
  "app/retrieval-access/**", "app/datasets/**", "app/sso/**", "components/access/**",
  "components/iam.tsx", "components/identity-page.tsx", "components/identity-roster.tsx", "components/identity-shared.tsx", "components/sessions.tsx",
  "components/sessions-parts.tsx", "components/authorization*.tsx", "components/access-log.tsx", "components/api-keys.tsx", "components/iap-access.tsx",
  "components/runs.tsx", "components/run-authority.tsx", "components/run-board.tsx", "components/run-boundary.tsx", "components/run-findings.tsx",
  "components/run-model.tsx", "components/run-retrieval.tsx", "components/run-source.tsx", "components/run-tree.tsx", "components/explore.tsx",
  "components/explore-parts.tsx", "components/observability-health.tsx", "components/observability-shared.tsx", "components/dependencies.tsx",
  "components/bom.tsx", "components/lineage.tsx", "components/provenance.tsx", "components/waterfall.tsx", "components/jobs.tsx",
  "components/ingress-activity.tsx", "components/evidence.tsx", "components/attestations.tsx", "components/frameworks.tsx", "components/chain.tsx",
  "components/knowledge.tsx", "components/retrieval-access.tsx", "components/retrieval-access-dialog.tsx", "components/retrieval-access-parts.tsx",
  "components/datasets.tsx", "components/dataset-parts.tsx", "components/dataset-picker.tsx", "components/dataset-upload.tsx", "components/fetch-modal.tsx",
  "lib/run-tree.ts", "lib/run-fold.ts", "lib/lineage.ts", "lib/provenance.ts", "lib/dependencies.ts", "lib/bom.ts", "lib/chain.ts", "lib/evidence.ts",
  "lib/attestations.ts", "lib/frameworks.ts", "lib/assurance-words.ts", "lib/knowledge.ts", "lib/knowledge-stale.ts", "lib/retrieval.ts", "lib/metrics.ts",
  "lib/queue.ts", "lib/api/access-ui.ts",
];
const EXCEPT = ["app/observability/controls/"];

const glob = (g: string) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*")}$`);
const RULES = OWNS.map(glob);

export const ROOT = path.join(__dirname, "..", "..");

/** Every .ts/.tsx source under app/, components/ and lib/ that access-ui owns, relative to the console root. */
export function ownedSources(): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(path.join(ROOT, d))) {
      const rel = `${d}/${n}`;
      if (statSync(path.join(ROOT, rel)).isDirectory()) walk(rel);
      else if (/\.(ts|tsx)$/.test(n) && !n.endsWith(".d.ts") && RULES.some((r) => r.test(rel)) && !EXCEPT.some((e) => rel.startsWith(e))) out.push(rel);
    }
  };
  for (const d of ["app", "components", "lib"]) walk(d);
  return out.sort();
}
