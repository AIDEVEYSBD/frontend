import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// W3-onboarding-14: onboarding's readers over answers captured from the merged backend (I2) with seeded registries, not
// fixtures written by hand. Capture: abb-tools/rebuild/reports/w3-onboarding-shots/fix1/v1probe.py, walks `gateway` and
// `mcp`, 12-11 16:52-16:53 (see `_captured` in the file). The same walks drove both approvals through a 409 re-ask to
// approved in the browser (shots g1-g3, m1-m4 beside the probe).
import ANSWERS from "./onboarding/answers/w3-tools-merged.json";
import { approveGateway, egressHostsOf, GatewayChanged, gatewaysOf, Refused, saveEgressHosts } from "@/lib/api/onboarding";
import { GatewayApproval } from "@/components/onboarding/tool-gateways";
import { registryErrorOf } from "@/lib/api/l6";
import { reviewedOf, sameReview } from "@/lib/mcp-registry";

type Answer = { status: number; body: unknown };
const A = ANSWERS as unknown as Record<string, Answer>;

function serve(answer: Answer) {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "content-type": "application/json" } }));
}
afterEach(() => vi.unstubAllGlobals());

describe("tool gateways, as the merged backend answers them (W3-onboarding-14)", () => {
  it("the listed gateway before and after approval: its digest, status and approval are read as served", () => {
    const [pending] = gatewaysOf(A["tool-gateways-get-pending"].body);
    const [approved] = gatewaysOf(A["tool-gateways-get-approved"].body);
    expect(pending).toMatchObject({ id: "walk-gw", status: "pending", base_url: "https://gateway.example.test/v1" });
    expect(approved).toMatchObject({ id: "walk-gw", status: "approved", base_url: "https://gateway.example.test/v2" });
    expect(pending.digest).not.toBe(approved.digest);
    expect(approved.approval?.digest).toBe(approved.digest);
  });

  it("an approval at the digest reviewed, after the gateway was saved again, is the 409 changed carrying the gateway as it is now", async () => {
    serve(A["tool-gateways-approve-409"]);
    const [pending] = gatewaysOf(A["tool-gateways-get-pending"].body);
    const e = await approveGateway("walk-gw", pending.digest).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(GatewayChanged);
    const [approved] = gatewaysOf(A["tool-gateways-get-approved"].body);
    expect((e as GatewayChanged).gateway.digest).toBe(approved.digest);
  });

  it("the dialog reads the service's sentence, then its own as a new sentence", () => {
    const moved = String((A["tool-gateways-approve-409"].body as { error: string }).error);
    const [g] = gatewaysOf(A["tool-gateways-get-approved"].body);
    const html = renderToStaticMarkup(createElement(GatewayApproval, { g, busy: false, error: "", moved, mayApprove: true, onApprove: () => {} }));
    expect(html).toMatch(/approve what it is now\. Shown below as it is now/);
  });
});

describe("allowed egress hosts, as the merged backend answers them (W3-onboarding-14)", () => {
  it("the stored list with who set it", () => {
    expect(egressHostsOf(A["egress-hosts-get"].body)).toMatchObject({ hosts: ["gateway.example.test"], source: "stored", seed: [] });
    expect(egressHostsOf(A["egress-hosts-get"].body).set_by).toContain("admin@example.com");
    expect(egressHostsOf(A["egress-hosts-put-200"].body).hosts).toEqual(["gateway.example.test"]);
  });

  it("a refused host is a refusal naming the field the service named", async () => {
    serve(A["egress-hosts-put-400"]);
    const e = await saveEgressHosts(["not a host!"]).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Refused);
    expect((e as Refused).field).toBe("hosts");
    expect((e as Error).message).toContain("is not a host name");
  });
});

describe("tool servers, as the merged backend answers them (W3-onboarding-14)", () => {
  const server = (k: string) => (A[k].body as { servers: { id: string; status: string; registration_digest?: string; pin: { digest: string } | null }[] }).servers[0];

  it("the approval binds the registration and pin digests the list served; a changed tool list moves the pin", () => {
    const pinned = server("mcp-get-pinned");
    const approved = server("mcp-get-approved");
    expect(pinned.status).toBe("pending");
    expect(approved.status).toBe("approved");
    expect(reviewedOf(pinned).pin).toMatch(/^sha256:/);
    expect(reviewedOf(pinned).registration).toBe(reviewedOf(approved).registration);
    expect(sameReview(reviewedOf(pinned), reviewedOf(approved))).toBe(false);
  });

  it("the approval at the old pin is a 409 changed naming the pin it is at now, which the console reads again and asks over", () => {
    const answer = A["mcp-approve-409"];
    const e = registryErrorOf(answer.status, answer.body);
    expect(e.status).toBe(409);
    expect(e.control).toBe("changed");
    expect(String((answer.body as { digest: string }).digest)).toBe(reviewedOf(server("mcp-get-approved")).pin);
  });
});
