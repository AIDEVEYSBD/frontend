import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { PersonLimit } from "@/components/access/apps/machine-limit";
import type { App } from "@/lib/api/access-ui";

const app = {
  name: "saros",
  label: "Saros",
  actions: [
    { name: "view", means: "See runs" },
    { name: "stage", means: "Stage documents for knowledge ingestion (keys and services only; a person admits them).", machineOnly: true },
  ],
} as unknown as App;
const role = (actions: string[]) => ({ name: "r", label: "R", builtIn: false, actions });

it("says what a person never gets from a role, and that they get the rest", () => {
  const html = renderToStaticMarkup(h(PersonLimit, { app, role: role(["view", "stage"]) }));
  expect(html).toContain("Only a key or a service can do this part of the role: Stage documents for knowledge ingestion. A person gets the rest.");
  expect(renderToStaticMarkup(h(PersonLimit, { app, role: role(["stage"]) }))).toContain("This role gives a person nothing.");
  expect(renderToStaticMarkup(h(PersonLimit, { app, role: role(["view"]) }))).toBe("");
});
