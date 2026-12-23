import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { UseCase } from "@/lib/api/pending";
import { UseCaseBody } from "@/components/use-cases";

vi.mock("next/navigation", () => ({ usePathname: () => "/use-cases", useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ prefetch: () => {}, push: () => {}, replace: () => {} }) }));

describe("a use case's window", () => {
  it("names the level it was registered at, and says nothing about which calls wait that its app's policy may contradict", () => {
    const u = { id: "uc-1", name: "Firewall rule review", state: "approved", owner: null, data_classes: [], autonomy: "L1", workload: "", gates: [] } as unknown as UseCase;
    const said = renderToStaticMarkup(createElement(UseCaseBody, { useCase: u, workloadName: (id: string) => id })).replace(/<[^>]+>/g, " ");
    expect(said).toContain("L1 Supervised");
    expect(said).not.toMatch(/every destructive call waits|no run waits/);
    expect(said).toMatch(/The app(&#x27;|')s policy decides which calls wait for a person/);
  });
});
