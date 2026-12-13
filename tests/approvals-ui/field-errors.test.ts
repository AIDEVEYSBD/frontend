import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/* W3-approvals-ui-06 (P-AUI-1): a 400 that names a field marks it with the service's own sentence. The gate dialog
   (components/approve.tsx) and the outside approver's page (components/answer.tsx) mark fields through
   `refusalFieldErrors`, which reads `error` from the 400's body, never the client's message with its
   " (400 from POST ...)" tail. The DoorError here is built as lib/api/l5.ts builds it: `errorText` of the body and the
   answer, so its message carries the tail exactly as a real refusal does. */

import { GateFields } from "@/components/gate-form";
import { DoorError, gateOf } from "@/lib/api/l5";
import { errorText } from "@/lib/api/client";
import { emptyForm, refusalFieldErrors } from "@/lib/gates";
import { html, textOf } from "./support";

const gate = gateOf({ run: "r-1", agent: "risk-desk", node: "accept", asks: "Accept the residual risk?", shape: "form", fields: [{ name: "residual_risk", kind: "choice", choices: ["low", "medium", "high"], required: true }], approvers: ["platform_admin"] });
const said = "'extreme' is not one of ['low', 'medium', 'high']";

/** A 400 from the gate's door, as the client throws it. */
function refused(path: string): DoorError {
  const body = { error: said, field: "residual_risk" };
  return new DoorError(errorText(body, { status: 400 }, "POST", path), 400, body);
}

describe("a 400 naming a field", () => {
  for (const path of ["/api/runs/r-1/approval", "/api/answer/tok-1"]) {
    it(`shows the service's sentence under the field, without the status tail (${path})`, () => {
      const e = refused(path);
      expect(e.message).toContain("(400 from POST");
      const errors = refusalFieldErrors(gate, e);
      expect(errors).toEqual({ residual_risk: said });
      const text = textOf(html(createElement(GateFields, { fields: gate.fields, state: emptyForm(gate.fields), errors, onChange() {} })));
      expect(text).toContain(said);
      expect(text).not.toContain("(400 from");
    });
  }

  it("is how both dialogs mark fields (the gate dialog and the outside approver's page)", () => {
    for (const file of ["components/approve.tsx", "components/answer.tsx"]) {
      const src = readFileSync(fileURLToPath(new URL(`../../${file}`, import.meta.url)), "utf8");
      expect(src, file).toMatch(/refusalFieldErrors\((gate|g), e\)/);
      expect(src, file).not.toMatch(/refusalErrors\([^)]*e\.message\)/);
    }
  });
});
