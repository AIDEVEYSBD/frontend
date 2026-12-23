import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";

/* A sign-off role is bound to a person picked from the people search and sent as `user_id`: the service refuses an address
   (usecases/acceptance.py `_signers`), so a form that sent one could never open or change a record. */

vi.mock("@/lib/workloads", async (real) => ({ ...(await real<Record<string, unknown>>()), useWorkloadOffers: () => ({ status: "ready", data: [], error: null, refreshing: false, reload() {} }) }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ replace() {}, push() {} }), usePathname: () => "/workloads" }));

import { CriteriaDialog, signerDrafts, signoffsOf } from "@/components/acceptance-dialogs";
import type { Acceptance } from "@/lib/api/pending";
import { button, html, textOf } from "./support";

const BOUND = { role: "Security lead", person: { email: "asha@example.test", name: "Asha Rao", user_id: "0b6f6a1e-0000-4000-8000-000000000001" } };
const BY_ADDRESS = { role: "QA", person: { email: "old@example.test" } };
let n = 0;
const fresh = () => ++n;
const record = (signoffs: Acceptance["signoffs"]): Acceptance => ({ use_case: "demo", agent: "demo", status: "in_test", digest: "sha256:a", criteria: [], issues: [], signoffs });
const drawn = (signoffs: Acceptance["signoffs"]) => html(createElement(CriteriaDialog, { record: record(signoffs), choices: [], onDone() {}, onClose() {} }));

describe("who signs each role", () => {
  it("is sent as the platform user's id, never as an address", () => {
    const sent = signoffsOf(signerDrafts([BOUND], fresh));
    expect(sent).toEqual([{ role: "Security lead", user_id: BOUND.person.user_id }]);
    expect(JSON.stringify(sent)).not.toContain("@");
  });

  it("a signer on record shows by name, and can be changed", () => {
    const markup = drawn([BOUND]);
    expect(textOf(markup)).toContain("Asha Rao");
    expect(button(markup, "Change")).toBeTruthy();
    expect(markup).not.toContain('type="email"');
  });

  it("a signer the record names by address only is picked again from the search", () => {
    expect(signoffsOf(signerDrafts([BY_ADDRESS], fresh))).toEqual([]);
    const markup = drawn([BY_ADDRESS]);
    expect(markup).toContain("Search for the person who signs");
    expect(textOf(markup)).toContain("names old@example.test by address only: choose the person");
  });
});
