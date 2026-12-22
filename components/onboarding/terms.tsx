"use client";

import { useEffect, useState } from "react";
import { DrillModal } from "../drill";
import { Chip } from "../kit/primitives";
import { Button } from "../ui";
import { sentenceOf, type Read } from "@/lib/api/access-ui";
import { readTerms, type Terms } from "@/lib/api/terms";

/**
 * An approved workload against what its use case asks: its tier's controls and its gates, as they stand now. A gap is a
 * warning: the workload keeps running, and a new approval is what is refused.
 */
export function TermsPanel({ id, name, tick }: { id: string; name: string; tick: number }) {
  const [read, setRead] = useState<{ for: string; read: Read<Terms | null | "absent"> } | null>(null);
  const [open, setOpen] = useState(false);
  const key = `${id}:${tick}`;
  useEffect(() => {
    let live = true;
    void readTerms(id).then((r) => live && setRead({ for: key, read: r }));
    return () => {
      live = false;
    };
  }, [id, key]);
  const now = read?.for === key ? read.read : null;
  if (now?.state === "ok" && (now.data === null || now.data === "absent")) return null;
  const terms = now?.state === "ok" ? (now.data as Terms) : null;
  return (
    <section className="flex flex-col gap-2" data-section="terms">
      <span className="flex flex-wrap items-center gap-2">
        <h3 className="m-0 grow text-[13px] font-semibold">Against its use case</h3>
        {terms?.useCase && (
          <Button size="sm" variant="solid" tone="neutral" onClick={() => setOpen(true)}>
            Show each control
          </Button>
        )}
      </span>
      {!now && <p className="m-0 text-[12.5px] text-faint">Reading what its use case asks…</p>}
      {now && now.state !== "ok" && <p className="m-0 text-[12.5px] text-err">What its use case asks could not be read: {sentenceOf(now)}</p>}
      {terms && <TermsSummary terms={terms} />}
      {open && terms && (
        <DrillModal title={`${name} against its use case`} subtitle={terms.useCase ?? undefined} size="lg" onClose={() => setOpen(false)}>
          <TermsFacts terms={terms} />
        </DrillModal>
      )}
    </section>
  );
}

/** A granted tool that reaches a safety system or writes to OT, and which servers are said to: one line, "Not set" never read as "none". */
export function BoundaryLine({ boundary: b }: { boundary: NonNullable<Terms["boundary"]> }) {
  if (b.refused) return <p className="m-0 text-[12.5px] text-warn">Its calls of this tool are refused: {b.refused}.</p>;
  const unset = b.safety === "Not set" || b.ot === "Not set";
  return (
    <p className="m-0 text-[12.5px] text-dim">
      Tool servers reaching safety systems: {b.safety}; OT: {b.ot}.{unset && " Until set, only the servers' own tags are checked."}
    </p>
  );
}

export function TermsSummary({ terms: t }: { terms: Terms }) {
  return (
    <div className="flex flex-col gap-1.5">
      <CaseSummary terms={t} />
      {t.boundary && <BoundaryLine boundary={t.boundary} />}
    </div>
  );
}

function CaseSummary({ terms: t }: { terms: Terms }) {
  if (!t.useCase) return <p className="m-0 text-[12.5px] text-dim">No use case is bound to it, so no tier or gate is asked of it.</p>;
  return (
    <div className="flex flex-col gap-1.5 text-[12.5px]">
      <span className="flex flex-wrap items-center gap-2 text-dim">
        Autonomy tier <Chip>{t.tier.name}</Chip>
        {t.lacks.length > 0 && <Chip tone="warn">Would not be approved now</Chip>}
      </span>
      {t.lacks.length > 0 ? (
        <>
          <p className="m-0 text-warn">It keeps running. A new workload would be refused for:</p>
          <ul className="m-0 flex list-disc flex-col gap-0.5 pl-4 text-dim">
            {t.lacks.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </>
      ) : (
        <p className="m-0 text-dim">{[t.tier.set ? "Nothing its tier asks for is missing" : "No tier is set, so no control is asked of it", t.gates.length ? "its gates are held as shown" : "no gate is registered"].join("; ")}.</p>
      )}
    </div>
  );
}

/** Met, missing, or neither: a control that cannot apply is never shown as met. */
export const metWord = (met: boolean | null): { word: string; tone: "ok" | "err" | "neutral" } => (met === true ? { word: "Met", tone: "ok" } : met === false ? { word: "Missing", tone: "err" } : { word: "Not applicable yet", tone: "neutral" });

export function TermsFacts({ terms: t }: { terms: Terms }) {
  return (
    <div className="flex flex-col gap-5 p-4 text-[12.5px]">
      <section className="flex flex-col gap-2">
        <h4 className="m-0 text-[13px] font-semibold">Autonomy tier: {t.tier.name}</h4>
        {!t.tier.set && <p className="m-0 text-dim">{t.tier.why}</p>}
        {t.tier.controls.map((c) => (
          <div key={c.title} className="flex flex-wrap items-baseline gap-x-3 border-b border-line pb-1.5">
            <span className="min-w-0 grow basis-[60%]">
              <span className="font-medium text-fg">{c.title}</span> <span className="text-dim">{c.detail}</span>
            </span>
            <Chip tone={metWord(c.met).tone}>{metWord(c.met).word}</Chip>
          </div>
        ))}
      </section>
      <section className="flex flex-col gap-2">
        <h4 className="m-0 text-[13px] font-semibold">Gates</h4>
        {t.gates.length === 0 && <p className="m-0 text-dim">Its use case registers none.</p>}
        {t.gates.map((g) => (
          <div key={g.gate} className="flex flex-wrap items-baseline gap-x-3 border-b border-line pb-1.5">
            <span className="min-w-0 grow basis-[60%]">
              <span className="font-medium text-fg">{g.gate}</span> <span className="text-dim">{g.detail}</span>
              {g.record.length > 0 && <span className="block text-[11.5px] text-faint">Recorded, not enforced: {g.record.map((r) => `${r.label.toLowerCase()} ${r.value}`).join("; ")}</span>}
            </span>
            <Chip tone={g.held ? "ok" : "err"}>{g.held ? "Held" : "Missing"}</Chip>
          </div>
        ))}
      </section>
    </div>
  );
}
