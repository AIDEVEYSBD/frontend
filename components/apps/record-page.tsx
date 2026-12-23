"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { PageHeader } from "../section";
import { KIND_WORDS, rowNamed, type Tab } from "./rows";
import { RecordTabs } from "./record";
import { useAppRows } from "./use-rows";
import { withQuery } from "./page";
import { landingOf } from "@/lib/agent-link";
import { nameOf, useNames } from "@/lib/names";
import { RetiredRecord } from "./come-back";

const TABS: Tab[] = ["overview", "policy", "connect", "access", "keys", "approvals"];

/** `/workloads/[id]`: one onboarded thing's record as a page, the same tabs its modal on Apps and agents has. */
export function AppRecordPage({ id }: { id: string }) {
  return (
    <Suspense>
      <Body id={id} />
    </Suspense>
  );
}

function Body({ id }: { id: string }) {
  const { rows, error, reload } = useAppRows();
  useNames();
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname() || `/workloads/${encodeURIComponent(id)}`;
  const asked = params?.get("tab") ?? "";
  const tab = (TABS as string[]).includes(asked) ? (asked as Tab) : "overview";
  const row = rows ? rowNamed(rows, id) : null;
  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-4 px-5 py-7">
      <Link href="/workloads" className="focusable w-fit text-[12px] font-medium text-dim hover:text-fg">
        Apps and agents
      </Link>
      <PageHeader title={row?.name ?? nameOf(id)}>{row ? [KIND_WORDS[row.kind], row.owner ? `owner ${row.owner}` : ""].filter(Boolean).join(" · ") : undefined}</PageHeader>
      {error && <p className="m-0 text-[12.5px] text-err">The register could not be read: {error}</p>}
      {!rows && !error && <p className="m-0 text-[12.5px] text-faint">Reading its record…</p>}
      {landingOf({ answered: Boolean(rows), error, found: Boolean(row) }) === "missing" && <RetiredRecord id={id} onChanged={reload} missing={<p className="m-0 text-[12.5px] text-dim">Nothing onboarded has the id {id}.</p>} />}
      {row && (
        <section className="overflow-hidden rounded-lg border border-line bg-surface">
          <RecordTabs row={row} tab={tab} onTab={(t) => router.replace(withQuery(path, params?.toString() ?? "", { tab: t === "overview" ? null : t, attest: null }), { scroll: false })} onChanged={reload} attest={params?.get("attest") === "1"} />
        </section>
      )}
    </div>
  );
}
