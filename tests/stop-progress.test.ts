import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { everyRun, stopNotice } from "@/components/stop-form";
import { StopAnswerView, StopProgressView, stopAnswerOf, watchStop, type StopProgress } from "@/components/security/stop-outcomes";

const at = (ended: number, done = false, trying: StopProgress["trying"] = []): StopProgress => ({ id: 7, total: 260, ended, done, trying });
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const runHref = (id: string) => `/runs?id=${id}`;
const answered = (stop: unknown) =>
  text(renderToStaticMarkup(createElement(StopAnswerView, { answer: stopAnswerOf(503, { error: "x", outcomes: { r1: "killed", r2: "left" }, audit_id: 12, stop })!, onSendAgain: () => {}, runHref })));

describe("a stop of many runs, on the screen", () => {
  it("says how many have ended, and asks nobody to press again while it goes on or when all have", () => {
    expect(answered(at(40))).toContain("Stopping 40 of 260 ended audit event #12");
    expect(answered(at(40))).not.toContain("Send again");
    expect(answered(at(260, true))).toContain("All stopped 260 of 260 ended");
    expect(answered(at(260, true))).not.toContain("Send again");
  });

  it("names a run that is still being stopped, and offers nothing to press: it is tried until it is stopped", () => {
    const said = answered(at(259, false, [{ run: "r9", error: "another request holds the run" }]));
    expect(said).toContain("Still stopping 259 of 260 ended");
    expect(said).toContain("r9 another request holds the run");
    expect(said).not.toContain("Send again");
  });

  it("reads until nothing is left, and a read that fails is told and tried again", async () => {
    const answers: (() => unknown)[] = [
      () => at(100),
      () => {
        throw new Error("the service is busy");
      },
      () => at(260, true),
    ];
    const asked: string[] = [];
    const told: [number | undefined, string][] = [];
    await watchStop(7, (now, unread) => void told.push([now?.ended, unread]), () => false, async (path) => (asked.push(path), answers.shift()!()), 1);
    expect(told).toEqual([[100, ""], [undefined, "the service is busy"], [260, ""]]);
    expect(asked).toEqual(Array(3).fill("/api/fleet/stops/7"));
    expect(text(renderToStaticMarkup(createElement(StopProgressView, { now: at(100), unread: "the service is busy", auditId: null, runHref })))).toContain("Trying again");
  });

  it("tells how many runs the stop reaches, not how many had stopped by its first answer", () => {
    const answer = stopAnswerOf(503, { error: "x", outcomes: { r1: "killed" }, audit_id: 12, stop: at(1) });
    expect(stopNotice({ scope: "all", killed: ["r1"], already: [], by: "", at: "", reason: "", answer })).toContain("Stop sent to 260 runs");
  });

  it("counts every page of the runs in flight before the stop is sent", async () => {
    const asked: string[] = [];
    const rows = await everyRun<{ id: string }>("running", async (path) => (asked.push(path), asked.length === 1 ? { runs: [{ id: "a" }], next: "c/1" } : { runs: [{ id: "b" }], next: null }));
    expect(rows.map((r) => r.id)).toEqual(["a", "b"]);
    expect(asked).toEqual(["/api/runs?state=running&limit=500", "/api/runs?state=running&limit=500&cursor=c%2F1"]);
  });
});
