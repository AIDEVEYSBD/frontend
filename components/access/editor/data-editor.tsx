"use client";

import { useState } from "react";
import { readEditorTables, type EditorTable } from "@/lib/api/access-ui";
import { useSession } from "@/lib/use-session";
import { AccessPage, Answered, Notice, useRead } from "../parts";
import { Button } from "../../ui";
import { WorkbookDialog } from "./dialogs";
import { FieldsView } from "./fields";
import { TableView } from "./grid";
import { RoleMatrix } from "./matrix";
import { ReasonProvider } from "./reason";
import { groupTables } from "./logic";

/**
 * IAM › Access data: every record of the access model in one place. The left pane lists the service's tables in
 * groups; the main pane is the chosen table's grid (with the scope tree beside scope values), the role × action
 * matrix, or the custom fields. The page knows no table of its own: until the service describes its tables
 * (`GET /api/authz/tables`), it shows the plain not-available state from the service's answer.
 */

const MATRIX = "@matrix";
const FIELDS = "@fields";

export function AccessDataEditor() {
  const { read, reload } = useRead(() => readEditorTables());
  return (
    <ReasonProvider>
      <AccessPage title="Access data" line="Users, apps, roles, scopes and grants, as the authorization service holds them.">
        <Answered read={read} what="The access tables could not be read">
          {(tables) => <Editor tables={tables} onSchema={reload} />}
        </Answered>
      </AccessPage>
    </ReasonProvider>
  );
}

/** `onSchema` re-reads the table descriptions: a new scope type or custom field changes them. */
function Editor({ tables, onSchema }: { tables: EditorTable[]; onSchema: () => void }) {
  const groups = groupTables(tables);
  const [chosen, setChosen] = useState<string>(groups[0]?.tables[0]?.name ?? FIELDS);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [workbook, setWorkbook] = useState(false);
  const { can } = useSession();
  const table = tables.find((t) => t.name === chosen) ?? null;
  const entry = (id: string, label: string) => (
    <button
      key={id}
      type="button"
      aria-current={chosen === id ? "page" : undefined}
      onClick={() => setChosen(id)}
      className={`focusable w-full cursor-pointer rounded-sm px-2.5 py-1.5 text-left text-[12.5px] ${chosen === id ? "bg-ink font-medium text-on-ink" : "text-fg hover:bg-raise"}`}
    >
      {label}
    </button>
  );
  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
      <nav aria-label="Access tables" className="flex flex-col gap-3 self-start rounded-lg border border-line bg-surface p-2 elev-1">
        {groups.map((g) => (
          <div key={g.group} className="flex flex-col gap-0.5">
            <span className="px-2.5 pt-1 pb-0.5 text-[10.5px] font-semibold tracking-wide text-faint uppercase">{g.group}</span>
            {g.tables.map((t) => entry(t.name, t.label))}
            {g.group === "Apps, actions and roles" && entry(MATRIX, "Role × action matrix")}
          </div>
        ))}
        {!groups.some((g) => g.group === "Apps, actions and roles") && (
          <div className="flex flex-col gap-0.5">
            <span className="px-2.5 pt-1 pb-0.5 text-[10.5px] font-semibold tracking-wide text-faint uppercase">Apps, actions and roles</span>
            {entry(MATRIX, "Role × action matrix")}
          </div>
        )}
        <div className="flex flex-col gap-0.5">
          <span className="px-2.5 pt-1 pb-0.5 text-[10.5px] font-semibold tracking-wide text-faint uppercase">Custom fields</span>
          {entry(FIELDS, "Custom fields")}
        </div>
      </nav>
      <div className="flex min-w-0 flex-col gap-3">
        {can("iam") && (
          <span className="flex justify-end">
            <Button size="sm" variant="solid" tone="neutral" onClick={() => setWorkbook(true)}>
              Import workbook
            </Button>
          </span>
        )}
        {workbook && (
          <WorkbookDialog
            onClose={() => setWorkbook(false)}
            onDone={(text) => {
              setWorkbook(false);
              setNotice({ tone: "ok", text });
            }}
          />
        )}
        <Notice notice={notice} onDismiss={() => setNotice(null)} />
        {chosen === MATRIX && <RoleMatrix tables={tables} />}
        {chosen === FIELDS && (
          <FieldsView
            tables={tables}
            onNotice={(text) => {
              setNotice({ tone: "ok", text });
              onSchema();
            }}
          />
        )}
        {table && <TableView key={table.name} table={table} tables={tables} onSchema={onSchema} />}
      </div>
    </div>
  );
}
