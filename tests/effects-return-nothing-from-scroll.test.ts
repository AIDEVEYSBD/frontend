import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { consoleFiles, wrongEffects } from "./support/wrong-effects";

const root = process.cwd();

it("no effect in the console can hand React anything but a clean-up", () => {
  const { looked, wrong } = wrongEffects(root, consoleFiles(root));
  expect(looked).toBeGreaterThan(400);
  // Put braces round it: useEffect(() => { theCall(); }, [...]).
  expect(wrong).toEqual([]);
}, 60_000);

it("finds each way of handing something else back, and leaves real clean-ups alone", () => {
  const dir = mkdtempSync(join(tmpdir(), "effects-"));
  const file = join(dir, "sample.ts");
  const bad = [
    "useEffect(() => el.scrollIntoView(), []);",
    "useEffect(\n  () =>\n    el.scrollTo({ top: 0 }),\n  [],\n);",
    "useLayoutEffect(() => el.focus(), []);",
    "useEffect(() => { if (el) return el.scrollBy(0, 1); }, []);",
    "useEffect(() => { return el.animate([], 1); }, []);",
    "useEffect(() => el && el.scroll(0, 0), []);",
    "useEffect(() => (on ? el.scrollIntoView() : undefined), []);",
    "useEffect(() => toTop(), []);",
    "useEffect(toTop, []);",
    "useEffect(kept, []);",
    "useEffect(props.onShown, []);",
    "useEffect(() => props.onShown(), []);",
    "useEffect(async () => {}, []);",
    "React.useEffect(() => fetch('/x'), []);",
    "useSyncExternalStore(() => el.scrollIntoView(), get);",
  ];
  const good = [
    "useEffect(() => { el.scrollIntoView(); }, []);",
    "useEffect(() => void el.scrollIntoView(), []);",
    "useEffect(() => () => el.scrollIntoView(), []);",
    "useEffect(() => { const t = setTimeout(() => { return el.focus(); }); return () => clearTimeout(t); }, []);",
    "useEffect(() => { if (on) return; return watch(); }, []);",
    "useEffect(() => (on ? watch() : undefined), []);",
    "useEffect(braced, []);",
    "useSyncExternalStore(watch, get);",
  ];
  const head = `
declare const useEffect: any, useLayoutEffect: any, useSyncExternalStore: any, React: any, on: boolean, get: () => number;
declare function useCallback<T>(f: T, d: unknown[]): T;
declare const el: HTMLElement, props: { onShown: () => void };
const toTop = () => el.scrollIntoView();
const kept = useCallback(() => el.scrollIntoView(), []);
const braced = () => { el.scrollIntoView(); };
const watch = () => () => {};
export {};
`;
  try {
    for (const [lines, isWrong] of [[bad, true], [good, false]] as const)
      for (const line of lines) {
        writeFileSync(file, head + line);
        expect([line, wrongEffects(dir, [file]).wrong.length]).toEqual([line, isWrong ? 1 : 0]);
      }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);
