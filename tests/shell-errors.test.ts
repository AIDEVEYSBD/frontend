import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useResource, type Resource } from "@/components/shell/resource";
import { useMutation, type Mutation } from "@/components/shell/mutation";
import { asApiError, ApiError } from "@/lib/api/shell";

/** W-shell-27: one asApiError, so the same non-ApiError failure reads the same in a read and in an action. */
const g = globalThis as unknown as Record<string, unknown>;
class StubTarget {
  addEventListener() {}
  removeEventListener() {}
}
class StubDocument extends StubTarget {
  nodeType = 9;
  visibilityState = "visible";
}
class StubElement extends StubTarget {
  nodeType = 1;
  nodeName = "DIV";
  tagName = "DIV";
  constructor(public ownerDocument: StubDocument) {
    super();
  }
}
let root: Root;
beforeEach(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.document = new StubDocument();
  g.window = globalThis;
  g.HTMLIFrameElement = class {};
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  delete g.document;
  delete g.window;
  delete g.HTMLIFrameElement;
});

describe("asApiError, written once", () => {
  it("gives the same sentence for the same failure in a read and in an action", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
    const broken = new TypeError("rows is not iterable");
    let read!: Resource<unknown>;
    let action!: Mutation<void, unknown>;
    function Probe() {
      read = useResource("/api/zz/broken", () => {
        throw broken;
      });
      action = useMutation(async () => {
        throw broken;
      });
      return null;
    }
    root = createRoot(new StubElement(g.document as StubDocument) as unknown as HTMLElement);
    act(() => root.render(createElement(Probe)));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    await act(async () => {
      await action.run().catch(() => {});
    });
    expect(read.error?.text).toBe("The answer could not be read (rows is not iterable).");
    expect(action.error?.text).toBe(read.error?.text);
    expect(read.error?.path).toBe("/api/zz/broken");
    expect(asApiError(broken).text).toBe(read.error?.text);
    const own = new ApiError({ status: 409, method: "POST", path: "/x", text: "changed", unavailable: false });
    expect(asApiError(own)).toBe(own);
  });
});
