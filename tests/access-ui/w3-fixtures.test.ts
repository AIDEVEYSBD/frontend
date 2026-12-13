import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * W3-access-ui-24 (N-3): the taint fixture is byte-reproducible. Every journal entry make_taint_fixture.py writes takes
 * its instant from the pinned clock (the hash chain follows from `at`), so two runs write the same bytes; the file holds
 * exactly the pinned instants. (Two runs of the generator were compared by SHA-1 in reports/w3-access-ui.md.)
 */
const dir = path.join(__dirname, "fixtures");
const gen = readFileSync(path.join(dir, "make_taint_fixture.py"), "utf-8");
const fixture = readFileSync(path.join(dir, "taint-run.json"), "utf-8");

describe("W3-access-ui-24: the taint fixture is byte-reproducible", () => {
  it("W3-access-ui-24: every w.append in the generator passes at=tick(...) from the pinned clock", () => {
    const appends = gen.match(/w\.append\([\s\S]*?\)\n/g) ?? [];
    expect(appends.length).toBe(3);
    for (const a of appends) expect(a).toMatch(/at=tick\(/);
    expect(gen).toMatch(/CLOCK = datetime\(2026, 12, 10, 12, 13, 0, 584000, tzinfo=timezone\.utc\)/);
  });
  it("W3-access-ui-24: the recorded file holds only the pinned instants, one millisecond apart", () => {
    const ats = [...new Set([...fixture.matchAll(/"at": "([^"]+)"/g)].map((m) => m[1]))].sort();
    expect(ats).toEqual(["2026-12-10T12:13:00.584Z", "2026-12-10T12:13:00.585Z", "2026-12-10T12:13:00.586Z", "2026-12-10T12:13:00.587Z"]);
  });
});
