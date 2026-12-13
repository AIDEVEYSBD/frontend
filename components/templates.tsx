"use client";

import { useEffect, useState } from "react";
import { Mono, Status, Tag } from "./ui";
import { SpecDiffView } from "./versions";
import { DrillLink } from "./drill";
import { getTemplate, type Lineage, type TemplateDocument, type TemplateList } from "@/lib/api/l8b";
import { diffSections } from "@/lib/versions";
import { shortDigest } from "@/lib/lifecycle";
import { certifiedLine, driftLine, lineageLine, paramFields, paramsLine, templateLine, templateStateMeta } from "@/lib/templates";

/**
 * Templates and lineage (phase 8): the presentational views only. The /templates page and its make, certify and cut
 * forms left the console in Wave 3 (W3-shell-04: the address redirects to /workloads); the native contract tests still
 * render these views from captured records. The words are lib/templates.ts's.
 */

const TONE: Record<string, "warn" | "ok" | "neutral"> = { warn: "warn", ok: "ok", neutral: "neutral" };

/* ═══════════════════ lineage, on the agent ═══════════════════ */

/** An agent's lineage: the template, the cut, and the drift since in the spec's vocabulary. Presentational, so tests render it from a captured lineage. */
export function LineageView({ lineage }: { lineage: Lineage }) {
  const t = lineage.template;
  const meta = templateStateMeta(t.state);
  const sections = lineage.drift ? diffSections(lineage.drift) : [];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12px] text-faint">Cut from</span>
        <DrillLink
          href={`/templates?id=${encodeURIComponent(t.id)}`}
          title={t.name}
          subtitle={<span className="font-mono">{t.id}</span>}
          size="lg"
          modal={() => <TemplatePeek id={t.id} />}
          className="focusable rounded-sm text-[12.5px] font-semibold text-fg underline"
        >
          {t.name}
        </DrillLink>
        <Status tone={TONE[meta.tone]}>{meta.label}</Status>
        <Mono className="text-[10.5px] text-dim">
          {t.id} · {shortDigest(lineage.template_digest)}
        </Mono>
        <span className="grow" />
        {lineage.drifted ? <Tag tone="warn">drifted</Tag> : <Tag tone="ok">as cut</Tag>}
      </div>
      <p className="text-[12px] leading-[1.55] text-dim">{lineageLine(lineage)}</p>
      {certifiedLine(t) && <p className="text-[11.5px] text-faint">{certifiedLine(t)}</p>}
      <p className={`text-[11.5px] ${lineage.drifted ? "text-warn" : "text-faint"}`}>{driftLine(lineage)}</p>
      <div className="overflow-hidden rounded-md border border-line">
        <SpecDiffView
          fromLabel={`template ${t.name}`}
          toLabel={`v${lineage.current.version ?? "?"}`}
          fromDigestLabel={`Template ${t.id} digest`}
          toDigestLabel={`Version ${lineage.current.version ?? "?"} digest`}
          shown={{ diff: lineage.drift, error: lineage.drift ? "" : "the backend sent no drift" }}
          sections={sections}
          quietNote="Nothing moved from the template except the agent's id."
        />
      </div>
    </div>
  );
}

/** One template, read by its id, as a modal's body: its params and document. */
function TemplatePeek({ id }: { id: string }) {
  const [doc, setDoc] = useState<TemplateDocument | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let stop = false;
    getTemplate(id)
      .then((d) => {
        if (stop) return;
        setDoc(d);
        setError("");
      })
      .catch((e) => {
        if (!stop) setError((e as Error).message);
      });
    return () => {
      stop = true;
    };
  }, [id]);
  return (
    <div className="p-4">
      {error ? <span className="text-[11.5px] text-err">The template could not be read: {error}</span> : doc ? <TemplateDetailView template={doc} /> : <p className="text-[12px] text-faint">Reading the template…</p>}
    </div>
  );
}

/* ═══════════════════ the list and one template ═══════════════════ */

/** The templates, newest first. Presentational. */
export function TemplatesListView({ list, selected, onSelect }: { list: TemplateList; selected?: string | null; onSelect?: (id: string) => void }) {
  if (!list.templates.length)
    return <p className="text-[12px] text-faint">No template on record.</p>;
  return (
    <ul className="flex flex-col overflow-hidden rounded-md border border-line">
      {list.templates.map((t) => {
        const meta = templateStateMeta(t.state);
        return (
          <li key={t.id} className={`border-b border-line last:border-b-0 ${selected === t.id ? "bg-raise/50" : ""}`}>
            <button type="button" onClick={() => onSelect?.(t.id)} className="focusable flex w-full cursor-pointer flex-col gap-0.5 px-3 py-2 text-left hover:bg-raise/40">
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-[12.5px] font-semibold text-fg">{t.name}</span>
                <Status tone={TONE[meta.tone]}>{meta.label}</Status>
                <Mono className="text-[10.5px] text-faint">{t.id}</Mono>
              </span>
              <span className="text-[11px] text-dim">{templateLine(t)}</span>
              <span className="text-[10.5px] text-faint">params: {paramsLine(t.params)}</span>
              {t.certified && <span className="text-[10.5px] text-faint">{certifiedLine(t)}</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** One template with its params and its document. Presentational. */
export function TemplateDetailView({ template }: { template: TemplateDocument }) {
  const meta = templateStateMeta(template.state);
  const fields = paramFields(template.params);
  const nodes = Array.isArray((template.spec.spec as { nodes?: unknown[] } | undefined)?.nodes) ? ((template.spec.spec as { nodes: { id?: string; label?: string }[] }).nodes ?? []) : [];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[14px] font-semibold text-fg">{template.name}</span>
        <Status tone={TONE[meta.tone]}>{meta.label}</Status>
        <Mono className="text-[10.5px] text-faint">{template.id}</Mono>
      </div>
      <p className="text-[12px] leading-[1.55] text-dim">{templateLine(template)}</p>
      <p className="text-[11.5px] text-faint">{template.certified ? certifiedLine(template) : meta.means}.</p>
      <p className="text-[11px] text-faint">Authors (none of them may certify it): {template.authors.join(", ") || "none recorded"}</p>
      <div className="flex flex-col gap-1.5">
        <span className="text-[11px] font-semibold text-dim">Params</span>
        {fields.length === 0 ? (
          <p className="text-[11.5px] text-faint">No params.</p>
        ) : (
          <table className="w-full border-collapse overflow-hidden rounded-md border border-line text-[11.5px]">
            <thead>
              <tr className="border-b border-line text-left text-[10.5px] text-faint">
                <th className="px-3 py-1.5 font-medium">Param</th>
                <th className="px-3 py-1.5 font-medium">A cut</th>
              </tr>
            </thead>
            <tbody>
              {fields.map((f) => (
                <tr key={f.name} className="border-b border-line last:border-b-0">
                  <td className="px-3 py-1.5 font-mono break-all text-fg">{`\${param:${f.name}}`}</td>
                  <td className="px-3 py-1.5 text-dim">{f.required ? <span className="text-warn">must give a value</span> : `may leave it: "${f.default}"`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {nodes.length > 0 && (
        <p className="text-[11px] text-faint">
          Its document: {nodes.length} node{nodes.length === 1 ? "" : "s"} ({nodes.map((n) => n.label || n.id).join(", ")}).
        </p>
      )}
      <details>
        <summary className="focusable cursor-pointer text-[11px] text-faint max-sm:-my-2.5 max-sm:py-2.5">The document, as saved</summary>
        <pre className="mt-1 max-h-72 overflow-auto rounded-sm border border-line bg-canvas px-2 py-1.5 font-mono text-[10px] leading-[1.5] whitespace-pre-wrap text-faint">{JSON.stringify(template.spec, null, 2)}</pre>
      </details>
    </div>
  );
}
