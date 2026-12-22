"use client";
import { Failure } from "./pending";

import { Fragment, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, Mono, Status, Tag } from "./ui";
import { Banner } from "./overlays";
import { Field } from "./forms";
import { Pick } from "./select";
import { DigestChip } from "./digest-chip";
import { Figures, JsonDetails, Section } from "./section";
import { AgentHeader } from "./agent-header";
import { soon } from "@/lib/soon";
import type { AgentSummary } from "@/lib/api/l2";
import { bomOf, type AiBom, type BomServer } from "@/lib/api/l9";
import { DATA_CLASS_TONE, chosenLine, classLines, impactLine, modelLine } from "@/lib/bom";
// The console's one date format: "23 Nov 2026, 11:02 UTC".
import { stamp as whenText } from "@/lib/when";
import type { VersionView } from "@/lib/versions";
import {
  downloadWorkloadCycloneDx,
  readAgents,
  readRegister,
  readSavedAgentBom,
  readVersions,
  readWorkloadBom,
  readWorkloadSources,
  unavailableText,
  type Read,
  type RegisteredWorkload,
  type WorkloadBom,
  type WorkloadSources,
} from "@/lib/api/access-ui";
import { ReadNote } from "./access/parts";
import { saveDownload } from "./access/sso/sheet";
import { DependencyNodeModal } from "./dependencies";

/**
 * The AI bill of materials: what one version of an agent is made of and
 * reaches. Its models with the rule that chose each and the endpoint that
 * serves it; its tools with their risk, data classes and the servers that
 * serve them (name, version, the MCP `serverInfo` from discovery, the pinned
 * tool-list digest); the knowledge stores it is granted; the datasets its
 * runs were handed; the agents its runs started; the A2A peers its runs
 * handed tasks to (read from the runs, since which peer a call reaches is an
 * argument decided at run time), with each one's registration and pinned
 * card; the template it was cut from and the templates made from it; and the
 * digests. What the answer names in `not_built` (a sub-agent a definition
 * declares, the CycloneDX export) is said in its words. The answer is read as
 * the backend writes it: the typed part through lib/api/l9.ts, the rest here.
 */

interface BomExtra {
  knowledge: { store: string; rights: string[]; revoked: string[]; retrieval: string; data_classes: string[]; named_by: string[]; not_granted?: boolean }[];
  datasets: { id: string; name: string; data_class: string; runs: number; last_used: string | null }[];
  sub_agents: { agent: string; runs: number; last_at: string | null }[];
  /** How often its runs called each peer, and when last, by peer id. */
  peerCalls: Record<string, { calls: number; last_at: string | null }>;
  not_built: string[];
}

const list = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** A saved agent's answer read into the typed BOM and the parts lib/api/l9.ts does not type. */
function savedBomOf(body: unknown): { bom: AiBom; extra: BomExtra } {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("no bill of materials");
  const d = body as Record<string, unknown>;
  const peerCalls = Object.fromEntries(
    list<Record<string, unknown>>(d.peers).map((p) => [String(p.id ?? ""), { calls: typeof p.calls === "number" ? p.calls : 0, last_at: typeof p.last_at === "string" ? p.last_at : null }]),
  );
  return { bom: bomOf(d), extra: { knowledge: list(d.knowledge), datasets: list(d.datasets), sub_agents: list(d.sub_agents), peerCalls, not_built: list<string>(d.not_built) } };
}

function ClassTag({ value, none }: { value: string; none: string }) {
  return value ? <Tag tone={DATA_CLASS_TONE[value] ?? "neutral"}>{value}</Tag> : <span className="text-[11px] text-ghost">{none}</span>;
}

function ServerRow({ s }: { s: BomServer }) {
  return (
    <tr className="border-b border-line align-top last:border-0">
      <td data-label="" className="px-3 py-1.5">
        <span className="block text-fg">{s.label || s.id}</span>
        <Mono className="text-[10px] whitespace-nowrap text-ghost">{s.id}</Mono>
      </td>
      <td data-label="serverInfo" className="px-3 py-1.5 text-dim">{s.server_info ? `${s.server_info.name} ${s.server_info.version}` : s.version || "not discovered"}</td>
      <td data-label="Status" className="px-3 py-1.5">
        <Status tone={s.status === "approved" || s.builtin ? "ok" : "warn"}>{s.status || "unknown"}</Status>
      </td>
      <td data-label="Transport" className="px-3 py-1.5 text-dim">{s.transport}</td>
      <td data-label="Tool list" className="px-3 py-1.5">{s.tool_list_digest ? <DigestChip digest={s.tool_list_digest} label="Pinned tool-list digest" /> : <span className="text-[11px] text-ghost">{s.builtin ? "built in" : "none"}</span>}</td>
      <td data-label="Tools" className="px-3 py-1.5 font-mono text-[10.5px] text-faint">{s.tools.join(", ")}</td>
    </tr>
  );
}

/** The BOM. Presentational. */
export function BomView({ bom, extra }: { bom: AiBom; extra?: BomExtra }) {
  const b = bom;
  const unclassed = b.tools.filter((t) => !t.data_class && !t.sources.length && !t.sink).length;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-dim">
        <span className="text-[13px] font-semibold text-fg">{b.name}</span>
        {b.autonomy && <Tag>{b.autonomy}</Tag>}
        <span>version {b.version ?? "?"}</span>
        <DigestChip digest={b.digest} label="Spec digest" />
        {b.deployed ? <Status tone="ok">production runs it</Status> : <Status tone={b.production ? "queue" : "neutral"}>{b.production ? `production runs version ${String(b.production.version ?? "?")}` : "not deployed"}</Status>}
        <span>owner {b.owner || "none on record"}</span>
        <span className="text-faint">
          {b.runtime.package} {b.runtime.version} · saved by {b.saved_by || "unknown"} {whenText(b.saved_at)}
        </span>
      </div>
      <Figures
        items={[
          { k: "models", v: b.count.models },
          { k: "tools", v: b.count.tools },
          { k: "servers", v: b.count.servers },
          ...(extra ? [{ k: "knowledge stores", v: extra.knowledge.length }, { k: "datasets handed", v: extra.datasets.length }, { k: "agents its runs started", v: extra.sub_agents.length }] : []),
        ]}
      />

      <Section title="Models" hue="model" meta="deployment and route">
        {b.models.length === 0 && <p className="text-[12px] text-faint">No models.</p>}
        <ul className="flex flex-col gap-1 empty:hidden">
          {b.models.map((m, i) => (
            <li key={`${m.model}-${i}`} className="flex flex-wrap items-center gap-2 text-[11.5px]">
              <Mono className="text-[11px] text-fg">{m.model || "the deployment's default"}</Mono>
              <span className="text-dim">{modelLine(m)}</span>
              <span className="text-faint">
                chosen by {chosenLine(m)} · {m.nodes.join(", ")}
              </span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Tools and data classes" hue="tool" meta={unclassed ? `${unclassed} declare no class` : "what each returns, and what each sink takes"}>
        {b.tools.length ? (
          <div className="overflow-x-auto rounded-md border border-line">
            <table className="af-stack w-full min-w-[680px] border-collapse text-[11.5px]">
              <thead>
                <tr className="border-b border-line bg-raise/40 text-left text-[10.5px] text-faint">
                  <th className="px-3 py-1.5 font-medium">Tool</th>
                  <th className="px-3 py-1.5 font-medium">Risk</th>
                  <th className="px-3 py-1.5 font-medium">Returns</th>
                  <th className="px-3 py-1.5 font-medium">Takes up to</th>
                  <th className="px-3 py-1.5 font-medium">Knowledge stores it names</th>
                </tr>
              </thead>
              <tbody>
                {b.tools.map((t) => {
                  const c = classLines(t);
                  return (
                    <tr key={t.name} className="border-b border-line align-top last:border-0">
                      <td data-label="" className="px-3 py-1.5">
                        <Mono className="text-[11px] text-mist">{t.name}</Mono>
                        <span className="block text-[10.5px] text-faint">
                          {t.server}
                          {t.sink ? " · sink" : ""}
                          {t.taints ? " · external input" : ""}
                          {t.impact.length ? ` · ${impactLine(t)}` : ""}
                        </span>
                      </td>
                      <td data-label="Risk" className="px-3 py-1.5 text-dim">{t.risk}</td>
                      <td data-label="Returns" className="px-3 py-1.5">
                        <ClassTag value={t.data_class} none="undeclared" />
                      </td>
                      <td data-label="Takes up to" className="px-3 py-1.5">{t.sink ? <ClassTag value={t.max_data_class} none={c.takes} /> : <span className="text-[11px] text-ghost">not a sink</span>}</td>
                      <td data-label="Knowledge stores it names" className="px-3 py-1.5">
                        <span className="flex flex-col gap-0.5">
                          {t.sources.length === 0 && <span className="text-[11px] text-ghost">none</span>}
                          {t.sources.map((s) => (
                            <span key={s.name} className="flex items-center gap-1.5 text-[11px] text-dim">
                              {s.name} <ClassTag value={s.data_class} none="undeclared" />
                            </span>
                          ))}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-[12px] text-faint">It holds no tools.</p>
        )}
      </Section>

      <Section title="Servers" hue="mcp" meta="names, versions and pinned tool lists">
        {b.servers.length ? (
          <div className="overflow-x-auto rounded-md border border-line">
            <table className="af-stack w-full min-w-[680px] border-collapse text-[11.5px]">
              <thead>
                <tr className="border-b border-line bg-raise/40 text-left text-[10.5px] text-faint">
                  <th className="px-3 py-1.5 font-medium">Server</th>
                  <th className="px-3 py-1.5 font-medium">serverInfo</th>
                  <th className="px-3 py-1.5 font-medium">Status</th>
                  <th className="px-3 py-1.5 font-medium">Transport</th>
                  <th className="px-3 py-1.5 font-medium">Tool list</th>
                  <th className="px-3 py-1.5 font-medium">Tools</th>
                </tr>
              </thead>
              <tbody>
                {b.servers.map((s) => (
                  <ServerRow key={s.id} s={s} />
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-[12px] text-faint">No servers.</p>
        )}
      </Section>

      <Section title="Peers" hue="mcp" meta="the A2A peers its runs handed tasks to">
        {b.peers.length ? (
          <div className="overflow-x-auto rounded-md border border-line">
            <table className="af-stack w-full min-w-[640px] border-collapse text-[11.5px]">
              <thead>
                <tr className="border-b border-line bg-raise/40 text-left text-[10.5px] text-faint">
                  <th className="px-3 py-1.5 font-medium">Peer</th>
                  <th className="px-3 py-1.5 font-medium">Registration</th>
                  <th className="px-3 py-1.5 font-medium">Pinned card</th>
                  <th className="px-3 py-1.5 font-medium">Most sensitive data it may be sent</th>
                  <th className="px-3 py-1.5 font-medium">Calls</th>
                </tr>
              </thead>
              <tbody>
                {b.peers.map((p) => {
                  const used = extra?.peerCalls[p.id];
                  return (
                    <tr key={p.id} className="border-b border-line align-top last:border-0">
                      <td data-label="" className="min-w-[140px] px-3 py-1.5">
                        <span className="block text-fg">{p.name || p.id}</span>
                        <Mono className="text-[10px] whitespace-nowrap text-ghost">{p.id}</Mono>
                      </td>
                      <td data-label="Registration" className="px-3 py-1.5">
                        <Status tone={p.status === "approved" ? "ok" : p.registered ? "warn" : "err"}>{p.registered ? p.status || "unknown" : "not registered: every call is refused"}</Status>
                        {p.url && (
                          <span title={p.url} className="block">
                            <Mono className="text-[10px] break-words text-faint">
                              {p.url.split("/").map((part, i) => (
                                <Fragment key={i}>
                                  {i > 0 && (
                                    <>
                                      /<wbr />
                                    </>
                                  )}
                                  {part}
                                </Fragment>
                              ))}
                            </Mono>
                          </span>
                        )}
                      </td>
                      <td data-label="Pinned card" className="px-3 py-1.5">
                        {p.card ? <span className="text-dim">{[p.card.name, p.card.version].filter(Boolean).join(" ") || "unnamed"}</span> : <span className="text-[11px] text-ghost">none pinned</span>}
                        {p.card_digest && <DigestChip digest={p.card_digest} label="Pinned card digest" />}
                      </td>
                      <td data-label="Most sensitive data it may be sent" className="px-3 py-1.5"><ClassTag value={p.effective_max_data_class} none="not set" /></td>
                      {/* One span around the cell's words: a stacked cell (display: table) drops the spaces between sibling elements. */}
                      <td data-label="Calls" className="tnum px-3 py-1.5 text-dim">
                        {used ? (
                          <span>
                            {used.calls}, last <span className="whitespace-nowrap">{whenText(used.last_at) || "time not recorded"}</span>
                          </span>
                        ) : (
                          "not counted"
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-[11.5px] text-faint">Its runs handed no task to a peer.</p>
        )}
      </Section>

      <Section title="Templates" hue="ledger" meta="where it was cut from, and what was made from it">
        {(() => {
          const t = b.templates;
          const cut = t.cut_from;
          const text = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
          return (
            <div className="flex flex-col gap-1.5 text-[11.5px]">
              {cut ? (
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-faint">Cut from</span>
                  <span className="text-fg">{text(cut.name) || text(cut.template)}</span>
                  <Mono className="text-[10.5px] text-faint">{text(cut.template)}</Mono>
                  {cut.certified === true ? <Status tone="ok">certified</Status> : <Status tone="warn">not certified</Status>}
                  {text(cut.template_digest) && <DigestChip digest={text(cut.template_digest)} label="Template digest" />}
                  <span className="text-faint">as version {text(cut.version) || "not recorded"}, {whenText(text(cut.at) || null)}</span>
                </span>
              ) : (
                <span className="text-faint">Made by hand: it was not cut from a template.</span>
              )}
              {t.made.length ? (
                t.made.map((m, i) => (
                  <span key={`${text(m.template)}-${i}`} className="flex flex-wrap items-center gap-2">
                    <span className="text-faint">Made into the template</span>
                    <span className="text-fg">{text(m.name) || text(m.template)}</span>
                    <Mono className="text-[10.5px] text-faint">{text(m.template)}</Mono>
                    {m.certified === true ? <Status tone="ok">certified</Status> : <Status tone="warn">not certified</Status>}
                    <span className="text-faint">from version {text(m.version) || "not recorded"}, {whenText(text(m.at) || null)}</span>
                  </span>
                ))
              ) : (
                <span className="text-faint">No template was made from its versions.</span>
              )}
            </div>
          );
        })()}
      </Section>

      {extra && (
        <Section title="Knowledge, datasets and agents its runs started" hue="ledger">
          {extra.knowledge.length ? (
            <ul className="flex flex-col gap-1 text-[11.5px]">
              {extra.knowledge.map((k) => (
                <li key={k.store} className="flex flex-wrap items-center gap-2">
                  <Mono className="text-[11px] text-fg">{k.store}</Mono>
                  {k.not_granted ? <Status tone="warn">named by a tool, not granted</Status> : <span className="text-dim">may {k.rights.join(", ") || "do nothing"}{k.revoked.length ? `; revoked: ${k.revoked.join(", ")}` : ""}</span>}
                  {k.retrieval && <span className="text-faint">retrieval {k.retrieval}</span>}
                  {k.data_classes.map((c) => (
                    <ClassTag key={c} value={c} none="" />
                  ))}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[11.5px] text-faint">It is granted no knowledge store, and no tool names one.</p>
          )}
          {extra.datasets.length ? (
            <ul className="flex flex-col gap-1 text-[11.5px]">
              {extra.datasets.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-2">
                  <span className="text-fg">{d.name}</span> <ClassTag value={d.data_class} none="" />
                  <span className="text-faint">
                    handed to {d.runs} run{d.runs === 1 ? "" : "s"}, last {whenText(d.last_used)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[11.5px] text-faint">No dataset was handed to its runs.</p>
          )}
          {extra.sub_agents.length ? (
            <ul className="flex flex-col gap-1 text-[11.5px]">
              {extra.sub_agents.map((a) => (
                <li key={a.agent}>
                  <Mono className="text-[11px] text-fg">{a.agent}</Mono> <span className="text-faint">{a.runs} run{a.runs === 1 ? "" : "s"} started under its runs, last {whenText(a.last_at)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[11.5px] text-faint">Its runs started no run of another agent.</p>
          )}
          {extra.not_built.map((n) => (
            <p key={n} className="text-[11px] text-faint">
              {({ "sub_agents.declared": "Declared sub-agents", cyclonedx: "CycloneDX export" } as Record<string, string>)[n] ?? n}: Not built
            </p>
          ))}
        </Section>
      )}

      <Section title="Digests" hue="ledger">
        <JsonDetails label="Every digest" value={b.digests} />
      </Section>
    </div>
  );
}


/* ═══════════════════ a registered workload's bill of materials (W3-access-ui-21) ═══════════════════ */

/** The map node a BOM row stands for, so its drill-down opens that node with Go to page. */
export const bomNode = {
  model: (m: string) => `model:${m}`,
  tool: (t: string) => `tool:${t}`,
  server: (s: string) => `server:${s}`,
  store: (k: string) => `store:${k}`,
};

/** A live source is read as it stands when used; a file is a copy taken once. */
export const SOURCE_MODE: Record<string, { tone: "ok" | "neutral" | "warn"; label: string }> = {
  live: { tone: "ok", label: "live" },
  file: { tone: "neutral", label: "file" },
};

function RowButton({ onOpen, label, children }: { onOpen: () => void; label: string; children: ReactNode }) {
  return (
    <button type="button" onClick={onOpen} aria-label={label} className="focusable rounded-sm text-left hover:underline">
      {children}
    </button>
  );
}

/** One approved version of a registered agent or application: models, tools, servers with their pins, stores, sources, digests. Presentational. */
export function WorkloadBomView({ bom: b, sources, onNode }: { bom: WorkloadBom; sources: Read<WorkloadSources> | null; onNode: (node: string) => void }) {
  const src = sources?.state === "ok" ? sources.data : null;
  return (
    <div className="flex flex-col gap-4" data-workload-bom={b.workload}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-dim">
        <span className="text-[13px] font-semibold text-fg">{b.name}</span>
        <Tag>{b.kind}</Tag>
        <span>approved version {b.version ?? "not stated"}</span>
        <DigestChip digest={b.digest} label="Policy digest" />
        <span>
          approved by {b.approved_by ?? "not recorded"} {b.approved_at ? whenText(b.approved_at) : ""}
        </span>
        <span>owner {b.owner ?? "none on record"}{b.team ? ` · ${b.team}` : ""}</span>
        {b.data_class && <ClassTag value={b.data_class} none="" />}
      </div>
      <Figures
        items={[
          { k: "models", v: b.models.length },
          { k: "tools", v: b.tools.length },
          { k: "servers", v: b.servers.length },
          { k: "knowledge stores", v: b.knowledge.length },
          { k: "live sources", v: src ? src.counts.live : "unknown" },
          { k: "file sources", v: src ? src.counts.file : "unknown" },
        ]}
      />

      <Section title="Models" hue="model" meta="what the deployment offers and the classes each is cleared for">
        {b.models.length === 0 ? (
          <p className="text-[12px] text-faint">No models.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {b.models.map((m) => (
              <li key={m.model} className="flex flex-wrap items-center gap-2 text-[11.5px]">
                <RowButton onOpen={() => onNode(bomNode.model(m.model))} label={`Model ${m.model}`}>
                  <Mono className="text-[11px] text-fg">{m.model}</Mono>
                </RowButton>
                <span className="text-dim">endpoint {m.endpoint || "not stated"}</span>
                {m.offered === false && <Status tone="warn">not offered by this deployment</Status>}
                <span className="text-faint">cleared for {m.cleared_for.join(", ") || "no class"}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Tools" hue="tool" meta="each with its server and risk">
        {b.tools.length === 0 ? (
          <p className="text-[12px] text-faint">It holds no tools.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {b.tools.map((t) => (
              <li key={t.name} className="flex flex-wrap items-center gap-2 text-[11.5px]">
                <RowButton onOpen={() => onNode(bomNode.tool(t.name))} label={`Tool ${t.name}`}>
                  <Mono className="text-[11px] text-fg">{t.name}</Mono>
                </RowButton>
                <span className="text-dim">{t.risk || "risk not stated"}</span>
                <span className="text-faint">on {t.server || "no server"}</span>
                {t.registered === false && <Status tone="err">not registered: every call is refused</Status>}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Servers" hue="mcp" meta="addresses and pinned tool lists">
        {b.servers.length === 0 ? (
          <p className="text-[12px] text-faint">No servers.</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {b.servers.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-2 text-[11.5px]" data-bom-server={s.id}>
                <RowButton onOpen={() => onNode(bomNode.server(s.id))} label={`Server ${s.label}`}>
                  <span className="text-fg">{s.label}</span>
                </RowButton>
                <Mono className="text-[10px] text-ghost">{s.id}</Mono>
                <Status tone={s.status === "approved" || s.builtin ? "ok" : "warn"}>{s.status}</Status>
                {s.url && <Mono className="text-[10.5px] break-all text-faint">{s.url}</Mono>}
                {s.tool_list_digest ? (
                  <span className="flex items-center gap-1">
                    <DigestChip digest={s.tool_list_digest} label="Pinned tool-list digest" />
                    {s.pinned_at && <span className="text-faint">pinned {whenText(s.pinned_at)}</span>}
                  </span>
                ) : (
                  <span className="text-[11px] text-ghost">{s.builtin ? "built in: no list to pin" : "no pinned tool list"}</span>
                )}
                <span className="font-mono text-[10.5px] text-faint">{s.tools.join(", ")}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Knowledge stores" hue="ledger">
        {b.knowledge.length === 0 ? (
          <p className="text-[12px] text-faint">It is granted no knowledge store.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {b.knowledge.map((k) => (
              <li key={k}>
                <RowButton onOpen={() => onNode(bomNode.store(k))} label={`Knowledge store ${k}`}>
                  <Mono className="text-[11px] text-fg">{k}</Mono>
                </RowButton>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Connected sources" hue="ledger" meta="live is read as it stands when used; file is a copy taken once">
        {sources === null ? (
          <p className="text-[12px] text-faint">Reading the sources.</p>
        ) : sources.state !== "ok" ? (
          sources.state === "unavailable" ? (
            <ReadNote read={sources} />
          ) : (
            <Failure what="The connected sources could not be read" message={sources.message} />
          )
        ) : sources.data.sources.length === 0 ? (
          <p className="text-[12px] text-faint">It has no connected sources.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {sources.data.sources.map((x) => {
              const mode = SOURCE_MODE[x.mode] ?? { tone: "warn" as const, label: x.mode };
              return (
                <li key={`${x.kind}:${x.store ?? ""}:${x.id}`} className="flex flex-wrap items-center gap-2 text-[11.5px]" data-source-mode={x.mode}>
                  <Status tone={mode.tone}>{mode.label}</Status>
                  <span className="text-fg">{x.name}</span>
                  {x.store && <span className="text-faint">in {x.store}</span>}
                  {x.where && <Mono className="text-[10.5px] break-all text-faint">{x.where}</Mono>}
                  <span className="text-dim">{x.why}</span>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <Section title="Digests" hue="ledger">
        <JsonDetails label="Every digest" value={b.digests} />
        {b.not_built.map((n) => (
          <p key={n} className="text-[11px] text-faint">
            {n}: Not built
          </p>
        ))}
      </Section>
    </div>
  );
}

/** A registered agent's or application's bill, read on its own: the page's body, and what its record opens in a modal. */
export function WorkloadBomBody({ id, version }: { id: string; version?: number }) {
  const [bom, setBom] = useState<Read<WorkloadBom> | null>(null);
  const [sources, setSources] = useState<Read<WorkloadSources> | null>(null);
  const [node, setNode] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportFailed, setExportFailed] = useState("");
  useEffect(() => {
    let stop = false;
    readWorkloadBom(id, version).then((r) => !stop && setBom(r));
    readWorkloadSources(id).then((r) => !stop && setSources(r));
    return () => {
      stop = true;
    };
  }, [id, version]);
  const exportCycloneDx = async () => {
    setExporting(true);
    const r = await downloadWorkloadCycloneDx(id, version);
    setExporting(false);
    if (r.state === "ok") {
      setExportFailed("");
      saveDownload(r.data, `${id}-bom.cdx.json`);
    } else setExportFailed(r.state === "unavailable" ? unavailableText(r) : r.message);
  };
  if (bom === null) return <p className="text-[12px] text-faint">Reading the bill of materials.</p>;
  if (bom.state === "unavailable") return <ReadNote read={bom} />;
  if (bom.state === "error")
    return (
      <Banner tone="err" title="Could not read the bill of materials">
        {bom.message}
      </Banner>
    );
  return (
    <>
      <span className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="solid" tone="neutral" loading={exporting} onClick={exportCycloneDx}>
          Download CycloneDX
        </Button>
        {exportFailed && <span className="text-[11.5px] text-err">{exportFailed}</span>}
      </span>
      <WorkloadBomView bom={bom.data} sources={sources} onNode={setNode} />
      {node && <DependencyNodeModal node={node} onClose={() => setNode(null)} />}
    </>
  );
}

/** The register's agents and applications to choose from; a failure is said, never that nothing is registered. */
export function WorkloadPick({ read, value, onChange }: { read: Read<RegisteredWorkload[]> | null; value: string; onChange: (id: string) => void }) {
  if (read?.state === "error") return <Failure what="The register could not be read" message={read.message} />;
  if (read?.state === "unavailable") return <ReadNote read={read} />;
  const rows = read?.state === "ok" ? read.data : null;
  return (
    <div className="max-w-[360px]">
      <Field label="Workload">
        <Pick
          value={value}
          onChange={(id) => id && onChange(id)}
          options={[{ value: "", label: "Choose a registered agent or application" }, ...(rows ?? []).map((w) => ({ value: w.id, label: `${w.name} (${w.kind})` }))]}
          disabled={!rows?.length}
          loading={rows === null}
        />
      </Field>
      {rows?.length === 0 && <p className="pt-1 text-[12px] text-faint">No workload is registered yet.</p>}
    </div>
  );
}

function RegisterBomPage({ workload, version }: { workload: string; version?: number }) {
  const router = useRouter();
  const [register, setRegister] = useState<Read<RegisteredWorkload[]> | null>(null);
  useEffect(() => {
    let stop = false;
    readRegister().then((r) => !stop && setRegister(r));
    return () => {
      stop = true;
    };
  }, []);
  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-4 px-5 py-7">
      <div className="flex flex-col gap-1">
        <h1 className="text-[20px] font-semibold text-fg">Bill of materials</h1>
        <p className="text-[12.5px] text-dim">What a registered agent or application is made of, from its approved version.</p>
      </div>
      <WorkloadPick read={register} value={workload} onChange={(id) => router.push(`/bom?workload=${encodeURIComponent(id)}`, { scroll: false })} />
      {workload && <WorkloadBomBody key={`${workload}@${version ?? ""}`} id={workload} version={version} />}
    </div>
  );
}

/* ═══════════════════ a saved agent's bill of materials (its own BOM tab, /bom?agent=) ═══════════════════ */

function SavedAgentBom({ agent, version }: { agent: string; version: string | null }) {
  const router = useRouter();
  /** The saved agents, for the header's name; the router's 404 (I-05) says not available. */
  const [agentsRead, setAgentsRead] = useState<Read<AgentSummary[]> | null>(null);
  const agents = agentsRead?.state === "ok" ? agentsRead.data : null;
  /** The agent's versions for the pick; the router's 404 (I-05 unmounts `agents.py`) reads as not available under it. */
  const [versionsRead, setVersionsRead] = useState<Read<VersionView[]> | null>(null);
  const versions = useMemo(() => (versionsRead?.state === "ok" ? versionsRead.data : []), [versionsRead]);
  const [bom, setBom] = useState<Read<{ bom: AiBom; extra: BomExtra }> | null>(null);
  const versionNumber = version ? Number(version) : undefined;
  const load = useCallback(() => {
    readSavedAgentBom(agent, versionNumber, savedBomOf).then(setBom);
  }, [agent, versionNumber]);
  useEffect(() => soon(load), [load]);
  useEffect(() => {
    let stop = false;
    readAgents().then((r) => !stop && setAgentsRead(r));
    return () => {
      stop = true;
    };
  }, []);
  useEffect(() => {
    let stop = false;
    readVersions(agent).then((r) => !stop && setVersionsRead(r));
    return () => {
      stop = true;
    };
  }, [agent]);
  const go = (v?: string) => router.push(`/bom?agent=${encodeURIComponent(agent)}${v ? `&version=${encodeURIComponent(v)}` : ""}`, { scroll: false });
  const versionOptions = useMemo(() => [{ value: "", label: "Latest, or what production runs" }, ...[...versions].reverse().map((v) => ({ value: String(v.version), label: `Version ${v.version}${v.deployed ? " (production)" : ""}` }))], [versions]);
  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-4 px-5 py-7">
      <AgentHeader tab="bom" id={agent} agent={agents?.find((a) => a.id === agent) ?? null}>
        Models, tools, servers, knowledge and digests.
      </AgentHeader>
      <div className="max-w-[320px]">
        <Field label="Version">
          <Pick value={version ?? ""} onChange={(v) => go(v)} options={versionOptions} disabled={!versions.length} />
        </Field>
        <ReadNote read={versionsRead} />
      </div>
      {bom?.state === "unavailable" && <ReadNote read={bom} />}
      {bom?.state === "error" && (
        <Banner tone="err" title="Could not read the bill of materials">
          {bom.message}
        </Banner>
      )}
      {bom?.state === "ok" && <BomView bom={bom.data.bom} extra={bom.data.extra} />}
    </div>
  );
}

/** `/bom?workload=<id>` (the register; the pick when none), or `/bom?agent=<id>` from a saved agent's own BOM tab. */
function BomPage() {
  const params = useSearchParams();
  const agent = params.get("agent") ?? "";
  const version = params.get("version");
  if (agent) return <SavedAgentBom agent={agent} version={version} />;
  return <RegisterBomPage workload={params.get("workload") ?? ""} version={version && /^\d+$/.test(version) ? Number(version) : undefined} />;
}

export function BomPageView() {
  return (
    <Suspense>
      <BomPage />
    </Suspense>
  );
}
