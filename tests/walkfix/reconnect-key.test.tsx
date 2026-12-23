import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("@/components/kit/Dialog", async (orig) => ({ ...(await orig<object>()), Dialog: ({ children }: { children: ReactNode }) => h("div", null, children) }));

import { NewKey } from "@/components/apps/come-back";

it("the key after a reconnect is hidden until Show, and need not be passed on", () => {
  const html = renderToStaticMarkup(h(NewKey, { back: { key: "saros_THE-REAL-ONE", approved: true, note: "", warning: "" }, id: "desk", name: "Desk", onDone: () => {} }));
  expect(html).not.toContain("THE-REAL-ONE");
  expect(html).toContain('data-hidden-secret="hidden"');
  expect(html).toContain('href="/connect/desk"');
  expect(html).toContain("its team can make its own");
});
