"use client";

import { useState } from "react";
import { Button, Tag, TableScroll } from "../ui";
import { DigestChip } from "../digest-chip";
import { sizeText, whenFull } from "../dataset-parts";
import { useSession } from "@/lib/use-session";
import { approveDatasetVersion, unavailableText, type DatasetHistory, type DatasetVersion, type Read } from "@/lib/api/access-ui";

/** Who may read the dataset: `*` is any workload (api/knowledge.md §9.8). */
export function grantsText(grants: string[]): string {
  if (grants.includes("*")) return "Any workload";
  if (grants.length === 0) return "No workload";
  return grants.join(", ");
}

/**
 * Why Approve is off for this person on this version, or null when they may press it. Only a draft is approved. A draft
 * exists only while `second_person_admin` is on (off, a version is approved at once by its uploader), and then its uploader
 * may not approve it: the service refuses with 403 `second_person`, so the button says so first.
 */
export function approveBlock(v: DatasetVersion, me: string | null): string | null {
  if (me && v.uploadedBy && v.uploadedBy.email.toLowerCase() === me.toLowerCase())
    return "You uploaded this version, so another person must approve it (second_person_admin is on).";
  return null;
}

/** What the dialog says after Approve: done, not available (a 501 or the router's 404, with the status), or the service's refusal. */
export function approveOutcome(a: Read<DatasetVersion>, version: number): { version: number; ok: boolean; text: string } {
  if (a.state === "ok") return { version, ok: true, text: `Version ${version} approved.` };
  return { version, ok: false, text: a.state === "unavailable" ? unavailableText(a) : a.message };
}

const STATE_TONE: Record<string, "ok" | "warn" | "neutral"> = { approved: "ok", draft: "warn", retired: "neutral" };

/**
 * A dataset's versions (version, sha256, owner, state, uploaded by, approved by and when), its grants, and a solid Approve on
 * drafts for holders of `approve`. `history` null means the dataset's answer carried no versions: the service is from before
 * versions were kept, which the section says rather than showing none.
 */
export function DatasetVersions({ id, history, onApproved }: { id: string; history: DatasetHistory | null; onApproved: () => void }) {
  const { session } = useSession();
  const me = session?.email ?? null;
  const [busy, setBusy] = useState<number | null>(null);
  const [said, setSaid] = useState<{ version: number; text: string; ok: boolean } | null>(null);

  if (!history)
    return (
      <p className="border-b border-line px-4 py-2.5 text-[11.5px] text-faint" data-versions="unavailable">
        Versions are not available on this service yet: GET /api/datasets/{"{id}"} answered without them.
      </p>
    );

  const approve = async (v: DatasetVersion) => {
    setBusy(v.version);
    setSaid(null);
    const a = await approveDatasetVersion(id, v.version);
    setBusy(null);
    setSaid(approveOutcome(a, v.version));
    if (a.state === "ok") onApproved();
  };

  return (
    <div className="flex flex-col border-b border-line" data-versions={history.versions.length}>
      <div className="flex flex-wrap items-center gap-2 bg-raise/55 px-4 py-2">
        <span className="text-[12px] font-semibold">Versions</span>
        <span className="tnum text-[11px] text-faint">{history.versions.length.toLocaleString("en-GB")}</span>
        <span className="grow" />
        <span className="text-[11px] text-faint">
          Readable by: <span className="text-fg" data-grants>{grantsText(history.grants)}</span>
        </span>
      </div>
      {said && (
        <p className={`px-4 py-2 text-[11.5px] ${said.ok ? "text-ok" : "text-err"}`} role={said.ok ? "status" : "alert"}>
          {said.text}
        </p>
      )}
      {history.versions.length === 0 ? (
        <p className="px-4 py-3 text-[12px] text-faint">No version is on record.</p>
      ) : (
        <TableScroll stack>
          <table className="w-full border-collapse text-[11.5px]">
            <thead>
              <tr className="border-b border-line text-left text-[10.5px] text-faint">
                <th className="px-4 py-2 font-medium">Version</th>
                <th className="px-3 py-2 font-medium">State</th>
                <th className="px-3 py-2 font-medium">sha256</th>
                <th className="px-3 py-2 font-medium">Owner</th>
                <th className="px-3 py-2 font-medium">Uploaded by</th>
                <th className="px-3 py-2 font-medium">Approved by</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {history.versions.map((v) => {
                const blocked = approveBlock(v, me);
                return (
                  <tr key={v.version} className="border-b border-line align-top last:border-0" data-version={v.version} data-state={v.state}>
                    <td data-label="Version" className="tnum px-4 py-2 text-fg">
                      {v.version}
                      {history.latestApproved === v.version && <span className="ml-1.5 text-[10.5px] text-faint">latest approved</span>}
                      {v.sizeBytes !== null && <span className="block text-[10.5px] text-faint">{sizeText(v.sizeBytes)}</span>}
                    </td>
                    <td data-label="State" className="px-3 py-2">
                      <Tag tone={STATE_TONE[v.state] ?? "neutral"}>{v.state || "not recorded"}</Tag>
                    </td>
                    <td data-label="sha256" className="px-3 py-2">{v.sha256 ? <DigestChip digest={`sha256:${v.sha256}`} label={`Version ${v.version} sha256`} /> : <span className="text-ghost">not recorded</span>}</td>
                    <td data-label="Owner" className="px-3 py-2 text-dim">{v.accountable || <span className="text-ghost">not recorded</span>}</td>
                    <td data-label="Uploaded by" className="px-3 py-2 text-dim">
                      {v.uploadedBy ? v.uploadedBy.name || v.uploadedBy.email : <span className="text-ghost">not recorded</span>}
                      <span className="tnum block text-[10.5px] text-faint">{whenFull(v.uploadedAt)}</span>
                    </td>
                    <td data-label="Approved by" className="px-3 py-2 text-dim">
                      {v.approvedBy ? (
                        <>
                          {v.approvedBy.name || v.approvedBy.email}
                          <span className="tnum block text-[10.5px] text-faint">{whenFull(v.approvedAt)}</span>
                          {v.note && <span className="block text-[10.5px] text-faint">{v.note}</span>}
                        </>
                      ) : (
                        <span className="text-ghost">{v.state === "draft" ? "waiting" : "not recorded"}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {v.state === "draft" && (
                        <Button size="sm" variant="solid" tone="ink" permission="approve" disabled={blocked !== null} title={blocked ?? `Approve version ${v.version}`} loading={busy === v.version} onClick={() => approve(v)}>
                          Approve
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableScroll>
      )}
    </div>
  );
}
