import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * W3-approvals-ui-11: approvals-ui's files ask the service through the shell client (getJson / sendJson / request),
 * never a raw fetch, so shell's OTHER_TEAMS list in tests/shell-client-only.test.ts can drop its four approvals-ui rows.
 * The pattern is the one that test uses.
 */
const ROOT = join(__dirname, "..", "..");
const FILES = ["components/drift.tsx", "components/evals.tsx", "lib/api/pending.ts", "lib/api/approvals-ui.ts"];
const CALL = /(?<![\w`.])fetch\((?!\))|globalThis\s*\.\s*fetch\(/;

describe("approvals-ui files use the shell client (W3-approvals-ui-11)", () => {
  it.each(FILES)("%s calls no fetch of its own", (f) => {
    expect(CALL.test(readFileSync(join(ROOT, f), "utf8"))).toBe(false);
  });
});
