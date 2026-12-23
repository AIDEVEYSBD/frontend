import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

/** Chrome 159's scroll and focus calls may answer a promise. An effect that hands it back becomes its clean-up, and React then fails with
 * "destroy is not a function" when the component goes (the approval window's Close). Such an effect needs braces. */
const HANDS_BACK = /use(?:Layout)?Effect\(\s*\(\)\s*=>\s*[^{(\s][^;{]*\.(?:scroll\w*|focus|animate|play)\(/;

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));

it("no effect hands back what a scroll, focus or animation call answers", () => {
  expect(HANDS_BACK.test('useEffect(() => at.current?.scrollIntoView({ block: "nearest" }), [x]);')).toBe(true);
  expect(HANDS_BACK.test('useEffect(() => { at.current?.scrollIntoView({ block: "nearest" }); }, [x]);')).toBe(false);
  const found = ["app", "components", "lib"].flatMap((d) => files(join(process.cwd(), d))).filter((f) => HANDS_BACK.test(readFileSync(f, "utf8")));
  expect(found).toEqual([]);
});
