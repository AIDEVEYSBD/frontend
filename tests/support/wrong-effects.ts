import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

/** What React keeps of an effect is what the effect hands back, and it calls that when the component goes. Anything but a function
 * ends the page ("This page could not be drawn"). Newer browsers answer calls that used to answer nothing (Chrome 159: scrollIntoView
 * answers a promise), and TypeScript's own types still say `void` there. So `void` is not trusted here: an effect, or a store's
 * subscribe, may hand back only something typed as a function or undefined. */
const EFFECTS = new Set(["useEffect", "useLayoutEffect", "useInsertionEffect", "useSyncExternalStore"]);
const KEEPERS = new Set(["useCallback", "useEffectEvent"]);

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));

export const consoleFiles = (root: string) => ["app", "components", "lib"].flatMap((d) => files(join(root, d)));

/** Every effect in `roots` that could hand back something else, as "file:line  what it hands back". */
export function wrongEffects(root: string, roots: string[]): { looked: number; wrong: string[] } {
  const program = ts.createProgram(roots, {
    noEmit: true, strict: true, skipLibCheck: true, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2017, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, esModuleInterop: true, resolveJsonModule: true, lib: ["lib.dom.d.ts", "lib.dom.iterable.d.ts", "lib.esnext.d.ts"],
    types: [], baseUrl: root, paths: { "@/*": ["./*"] },
  });
  const checker = program.getTypeChecker();

  const cleanUpType = (t: ts.Type): boolean =>
    t.isUnion() ? t.types.every(cleanUpType) : (t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Never)) !== 0 || t.getCallSignatures().length > 0;

  const symbolOf = (e: ts.Expression) => {
    const s = checker.getSymbolAtLocation(e);
    return s && s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s;
  };

  /** The expressions a function hands back, or null when its body can't be seen. */
  function handedBack(e: ts.Node, depth = 0): ts.Expression[] | null {
    if (depth > 5) return null;
    if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e)) return handedBack(e.expression, depth);
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e) || ts.isFunctionDeclaration(e)) {
      if (e.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) || !e.body) return null;
      if (!ts.isBlock(e.body)) return [e.body];
      const out: ts.Expression[] = [];
      const walk = (n: ts.Node) => {
        if (ts.isReturnStatement(n)) { if (n.expression) out.push(n.expression); }
        else if (!ts.isFunctionLike(n)) ts.forEachChild(n, walk);
      };
      ts.forEachChild(e.body, walk);
      return out;
    }
    if (ts.isCallExpression(e) && KEEPERS.has(nameOf(e.expression)) && e.arguments[0]) return handedBack(e.arguments[0], depth + 1);
    if (ts.isIdentifier(e)) {
      const d = symbolOf(e)?.valueDeclaration;
      if (d && ts.isFunctionDeclaration(d)) return handedBack(d, depth + 1);
      if (d && ts.isVariableDeclaration(d) && d.initializer && ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const) return handedBack(d.initializer, depth + 1);
    }
    return null;
  }

  const wanted = new Set(roots);
  const wrong: string[] = [];
  let looked = 0;
  for (const source of program.getSourceFiles()) {
    if (!wanted.has(source.fileName)) continue;
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && EFFECTS.has(nameOf(n.expression)) && n.arguments[0]) {
        looked += 1;
        const what = n.arguments[0];
        const back = handedBack(what);
        const at = `${relative(root, source.fileName)}:${source.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
        if (back) for (const e of back) { if (!cleanUpType(checker.getTypeAtLocation(e))) wrong.push(`${at}  ${e.getText().replace(/\s+/g, " ").slice(0, 90)}`); }
        else {
          const calls = checker.getTypeAtLocation(what).getCallSignatures();
          if (!calls.length || !calls.every((s) => cleanUpType(s.getReturnType()))) wrong.push(`${at}  ${what.getText().replace(/\s+/g, " ").slice(0, 90)}`);
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(source);
  }
  return { looked, wrong };
}

function nameOf(e: ts.Expression): string {
  return ts.isPropertyAccessExpression(e) ? e.name.text : ts.isIdentifier(e) ? e.text : "";
}
