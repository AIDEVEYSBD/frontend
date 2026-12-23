import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as words from "@/lib/assurance-words";
import { controlLabel } from "@/lib/guardrails";

/** The other places that speak of the record or the lockdown say what the service does. */

const src = (f: string) => readFileSync(join(__dirname, "..", "..", f), "utf8");

describe("words outside the check's own page", () => {
  it("the assistant's page note does not claim an anchor, nor that a walk verifies every run", () => {
    const at = src("lib/assistant.ts");
    const note = at.slice(at.indexOf('"/ledger": {'), at.indexOf('"/bom": {'));
    expect(note).toContain("The chain is not signed with a key.");
    expect(note).not.toMatch(/anchored|verifies every run/);
  });

  it("the stop form and the control's label tell external calls from platform-built writes", () => {
    expect(src("components/stop-form.tsx")).not.toContain("go on with writes held");
    expect(src("components/stop-form.tsx")).toContain("external agents' calls are refused, platform-built writes wait");
    expect(controlLabel("lockdown")).toMatch(/external call is refused; a platform-built run's write or outside call waits/);
  });

  it("the old headline words are gone from the assurance words", () => {
    expect(Object.keys(words).filter((k) => /CHAIN|verifyLine|packChainLine|ledgerHeadline|ledgerNotes/.test(k))).toEqual([]);
    expect(src("lib/assurance-words.ts")).not.toMatch(/Chain holds|The record verifies|cited run holds/);
  });
});
