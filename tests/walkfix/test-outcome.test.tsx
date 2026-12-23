import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { Outcome } from "@/components/connect/connect";

const got = { ok: true, checks: [], not_tested: "" };
const html = (more: object) => renderToStaticMarkup(createElement(Outcome, { got: { ...got, ...more } }));

test("ready is Saros's side, and connecting is said apart", () => {
  const out = html({ ready: true, connected: [{ what: "Connected with its current key", last_at: null, said: "Not yet. This changes at its first call." }] });
  expect(out).toContain("Saros is ready for this app.");
  expect(out).toContain("Connected with its current key: Not yet.");
});
test("an app that waits is never called ready", () => {
  const out = html({ ready: false, checks: [{ id: "approval", label: "", state: "warn", said: "", fix: null, who: null, waits: true }] });
  expect(out).toContain("it waits for approval");
  expect(out).not.toContain("is ready for");
});
