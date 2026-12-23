import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

let mine: { ref: string; name: string; kind: string }[] = [];
const SAST = { ref: "sast-agent", name: "SAST/DAST", kind: "Agent" };
vi.mock("react", async (real) => ({ ...(await real<object>()), useEffect: (f: () => void) => void f() }));
vi.mock("@/lib/api/connect", async (real) => ({ ...(await real<object>()), readMine: () => Promise.resolve(mine) }));

import { keepWhere, whereOf } from "@/components/connect/connect";
import { YourApps, useArrival } from "@/components/connect/own-apps";

const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
const at = (pathname: string) => vi.stubGlobal("window", { sessionStorage: store(), localStorage: store(), location: { pathname, search: "" } });

describe("arriving with one app", () => {
  beforeEach(() => void (mine = [SAST]));
  const arrive = async (configures = false, path = window.location.pathname) => {
    const open = vi.fn();
    useArrival(true, configures, path, open);
    await Promise.resolve().then(() => {});
    return open.mock.calls.map((c) => c[0]);
  };
  it("opens it once; Overview then stays Overview", async () => {
    at("/overview");
    expect(await arrive()).toEqual(["/connect/sast-agent"]);
    expect(await arrive()).toEqual([]);
  });
  it("leaves alone: two apps, none, another page asked for, and who onboards apps", async () => {
    for (const list of [[], [SAST, { ...SAST, ref: "b" }]]) {
      mine = list;
      at("/overview");
      expect(await arrive()).toEqual([]);
    }
    mine = [SAST];
    at("/runs");
    expect(await arrive()).toEqual([]);
    expect(await arrive(false, "/overview")).toEqual([]);
    at("/overview");
    expect(await arrive(true)).toEqual([]);
  });
});

it("Overview names your apps, and nothing for nobody's", () => {
  expect(renderToStaticMarkup(h(YourApps, { apps: [SAST], error: "" }))).toContain('href="/connect/sast-agent"');
  expect(renderToStaticMarkup(h(YourApps, { apps: [], error: "" }))).toBe("");
});

it("where an app runs is kept for each app in this browser", () => {
  at("/connect/one");
  const both = { cluster: { address: "http://in", note: "" }, outside: { address: "https://out", note: "" } };
  expect(whereOf("one", both)).toBe("cluster");
  keepWhere("one", "outside");
  expect(whereOf("one", both)).toBe("outside");
  expect(whereOf("two", both)).toBe("cluster");
});
