import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * W3-shell-33 (onboarding patch request 16): the document never scrolls under the shell, at any height; only <main> does.
 * The browser measurement (1440x420 and 390x844: document scrollHeight equal to the viewport, the window never scrolls) is
 * in reports/w3-shell.md; this pins the two classes it rests on.
 */
const shell = readFileSync(join(__dirname, "..", "components/shell/app-shell.tsx"), "utf8");

describe("only main scrolls (W3-shell-33)", () => {
  it("the frame is exactly the viewport's height and clips what would overflow it", () => {
    const root = shell.match(/<div className="(flex h-dvh[^"]*)">/)?.[1] ?? "";
    expect(root.split(" ")).toEqual(expect.arrayContaining(["h-dvh", "overflow-hidden"]));
  });

  it("main is the one scroller, and may shrink below its content", () => {
    const main = shell.match(/<main id="main"[^>]*className="([^"]*)"/)?.[1] ?? "";
    expect(main.split(" ")).toEqual(expect.arrayContaining(["min-h-0", "grow", "overflow-y-auto"]));
  });
});
