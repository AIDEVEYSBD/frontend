import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * Users and access: the blank access workbook can be downloaded next to "Import from Excel" and inside the import dialog
 * (`GET /api/authz/workbook/template`, iam). A refusal is said in words, never saved as the file.
 */

vi.mock("@/lib/use-session", () => ({ useSession: () => ({ loaded: true, session: { permissions: ["view", "identity", "iam"], appRoles: ["platform_admin"] } }) }));
vi.mock("@/components/drill", () => ({
  DrillModal: ({ title, subtitle, children }: { title: string; subtitle?: string; children: unknown }) =>
    createElement("div", { role: "dialog", "aria-label": title }, createElement("p", null, subtitle ?? ""), children as never),
}));

import { downloadWorkbookTemplate } from "@/lib/api/access-ui";
import { TEMPLATE_FILE, TemplateDownload, WorkbookDialog } from "@/components/access/editor/dialogs";
import { ReasonProvider } from "@/components/access/editor/reason";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const urlOf = (f: ReturnType<typeof vi.fn>) => String(f.mock.calls[0][0]);

afterEach(() => vi.unstubAllGlobals());

describe("the access workbook template", () => {
  it("downloads from the service under the name it gives", async () => {
    const f = vi.fn(async () =>
      new Response(new Uint8Array([0x50, 0x4b, 3, 4]), {
        status: 200,
        headers: { "content-type": XLSX, "content-disposition": `attachment; filename="${TEMPLATE_FILE}"` },
      }),
    );
    vi.stubGlobal("fetch", f);
    const r = await downloadWorkbookTemplate();
    expect(r.state).toBe("ok");
    expect(urlOf(f)).toMatch(/\/api\/authz\/workbook\/template$/);
    const d = (r as { data: { blob: Blob; filename: string } }).data;
    expect(d.filename).toBe(TEMPLATE_FILE);
    expect(new Uint8Array(await d.blob.arrayBuffer()).slice(0, 2)).toEqual(new Uint8Array([0x50, 0x4b]));
  });

  it("a refusal comes back as a refusal, not a file", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "you may not change access" }), { status: 403, headers: { "content-type": "application/json" } })));
    const r = await downloadWorkbookTemplate();
    expect(r.state).not.toBe("ok");
  });

  it("is offered as a button, and inside the import dialog", () => {
    expect(text(renderToStaticMarkup(createElement(TemplateDownload)))).toContain("Download template");
    const dialog = text(renderToStaticMarkup(createElement(ReasonProvider, null, createElement(WorkbookDialog, { onClose: () => {}, onDone: () => {} }))));
    expect(dialog).toContain("Choose the workbook");
    expect(dialog).toContain("Download the blank template");
  });
});
