import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

const me = vi.hoisted(() => ({ permissions: ["view"] as string[], loaded: true }));
vi.mock("@/lib/use-session", () => ({ useSession: () => ({ session: { permissions: me.permissions, appRoles: [] }, loaded: me.loaded }) }));
import { Allowed } from "@/components/allowed";

const draw = (permission?: "run") => renderToStaticMarkup(createElement(Allowed, { permission, children: "Kill" }));

it("an action is drawn only for someone who may do it", () => {
  expect(draw("run")).toBe("");
  expect(draw(undefined)).toBe("Kill");
  me.permissions = ["view", "run"];
  expect(draw("run")).toBe("Kill");
});
