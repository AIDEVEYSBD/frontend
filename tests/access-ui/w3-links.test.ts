import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { recordHref, type Identity } from "@/components/identity-shared";
import { ownedSources, ROOT } from "./owned";

/**
 * W3-access-ui-15 (I-05): agent links point at the register. The identities are the identity router's own answer
 * (fixtures/register-answers.json, recorded by record_register_answers.py): an attached agent with its own key and an
 * application carry the register's id, which `/workloads/[id]` opens.
 */
const fixture = JSON.parse(readFileSync(path.join(__dirname, "fixtures/register-answers.json"), "utf-8"));
const identities = fixture.register.body.identities as Identity[];
const find = (kind: string, id: string) => {
  const i = identities.find((x) => x.kind === kind && x.id === id);
  if (!i) throw new Error(`no ${kind} ${id} in the recorded register`);
  return i;
};

describe("W3-access-ui-15: agent links point at the register", () => {
  it("W3-access-ui-15: a register workload's link is /workloads/{id}, never the native agent page", () => {
    expect(recordHref(find("attached_agent", "reg-agent"))).toBe("/workloads/reg-agent");
    expect(recordHref(find("application", fixture.application))).toBe(`/workloads/${fixture.application}`);
    // A removed one still opens its register record: the record is the evidence.
    expect(recordHref({ ...find("application", fixture.application), status: "revoked", href: null })).toBe(`/workloads/${fixture.application}`);
    expect(recordHref({ ...find("attached_agent", "reg-agent"), id: "a b" })).toBe("/workloads/a%20b");
  });
  it("W3-access-ui-15: a token-signed service, which is not in the register, keeps no link", () => {
    const service = { ...find("attached_agent", "reg-agent"), facts: { via: "issuer" }, href: null };
    expect(recordHref(service)).toBeNull();
  });
  it("W3-access-ui-15: no access-ui file writes /agent?id= itself (the native page is reached only through agentHref, which I-05 retires)", () => {
    const hits = ownedSources().filter((f) => readFileSync(path.join(ROOT, f), "utf-8").includes("/agent?id="));
    expect(hits).toEqual([]);
  });
});
