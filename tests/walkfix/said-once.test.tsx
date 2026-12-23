import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ruleLines } from "@/components/inbox/request-facts";
import { beforeLine, sentLine } from "@/components/access/people-logic";
import { OwnApps } from "@/components/connect/own-apps";

const of = (l: { k: string; lines: string[] }[], k: string) => l.find((x) => x.k === k)?.lines;

describe("an approval says each thing once", () => {
  it("leaves the spending limit to the field beneath it, and keeps every other limit", () => {
    expect(of(ruleLines("agent", { model: "m", limits: { requests_per_minute: 60 } }, null, true), "Limits")).toEqual(["60 requests a minute"]);
    expect(of(ruleLines("agent", { model: "m", limits: { cost_per_day_usd: 5 } }, null, true), "Limits")).toBeUndefined();
    expect(of(ruleLines("application", { models: [], rate_per_minute: 9 }, null, true), "Limits")).toEqual(["9 calls a minute"]);
    expect(of(ruleLines("agent", { model: "m" }), "Limits")).toEqual(["No daily spending limit"]);
  });
  it("ties what the checks stop to Enforce, the choice beside it", () => {
    expect(of(ruleLines("agent", { model: "m", injection: "block" }, null, false, "enforce"), "Screening")).toEqual(["Every check can stop a call"]);
  });
});

describe("who approves an access change", () => {
  it("says the asker may, where one person decides", () => {
    expect(beforeLine("self")).toBe("It waits in Approvals. You can approve it yourself, unless it gives you access.");
    expect(sentLine(true, "self")).toContain("approve it yourself");
    expect(sentLine(true, "self")).not.toContain("another platform admin");
    expect(beforeLine(["Ana"])).toBe("Another platform admin approves it before it applies: Ana.");
    expect(beforeLine([])).toContain("there is none yet");
  });
});

it("own apps' runs add to the line above instead of contradicting it", () => {
  const html = (also: boolean) => renderToStaticMarkup(createElement(OwnApps, { apps: [{ ref: "agent:a", name: "A" }] as never, also }));
  expect(html(true)).toContain("You can also open every run of your own apps");
  expect(html(false)).toContain("runs are on their pages");
});
