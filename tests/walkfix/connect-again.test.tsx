import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const read = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/connect", async (orig) => ({ ...(await orig<object>()), readConnect: read }));

import { useConnectPage } from "@/components/connect/use-page";

/** Whether an app is connected is read again after each change of it, and the answer from before is gone while it is. A minimal DOM. */
const g = globalThis as unknown as Record<string, unknown>;
let root: Root;
beforeEach(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.document = { nodeType: 9, addEventListener() {}, removeEventListener() {} };
  g.window = globalThis;
  g.HTMLIFrameElement = class {};
});
afterEach(() => {
  act(() => root.unmount());
  for (const k of ["document", "window", "HTMLIFrameElement"]) delete g[k];
});

it("a disconnected app is never left reading as connected", async () => {
  let seen: unknown = null;
  const Probe = ({ version }: { version: unknown }) => {
    seen = useConnectPage("desk", version).page;
    return null;
  };
  const before = { connected: true };
  const after = { connected: false };
  let answer: (v: unknown) => void = () => {};
  read.mockImplementationOnce(() => Promise.resolve(before)).mockImplementationOnce(() => new Promise((r) => (answer = r)));
  root = createRoot({ nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: g.document, addEventListener() {}, removeEventListener() {} } as unknown as HTMLElement);
  const [v1, v2] = [{}, {}];
  await act(async () => root.render(createElement(Probe, { version: v1 })));
  expect(seen).toBe(before);
  await act(async () => root.render(createElement(Probe, { version: v1 })));
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () => root.render(createElement(Probe, { version: v2 })));
  expect(seen).toBeNull();
  await act(async () => answer(after));
  expect(seen).toBe(after);
});
