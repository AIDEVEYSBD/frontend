"use client";

import type { ReactNode } from "react";
import { Bone, Button, Card, Chip, SevChip, SevDot, isSev } from "@/components/kit/primitives";
import { num, severities } from "./words";

/** A severity as the tool sent it: in the scale's colour when it is a word of the scale, plain when it isn't. */
export function Severity({ value }: { value: unknown }) {
  if (value === undefined || value === null || value === "") return null;
  const word = String(value);
  return isSev(word.toLowerCase()) ? <SevChip sev={word.toLowerCase()} /> : <Chip>{word}</Chip>;
}

export function BySeverity({ by }: { by: Record<string, number> | null | undefined }) {
  const list = severities(by);
  if (!list.length) return null;
  return (
    <span style={{ display: "flex", flexWrap: "wrap", gap: "2px 10px", marginTop: 3, fontSize: 11.5, color: "var(--ar-text3)" }}>
      {list.map(({ sev, n }) => (
        <span key={sev} style={{ display: "inline-flex", alignItems: "center", gap: 5, whiteSpace: "nowrap" }}>
          <SevDot sev={sev.toLowerCase()} size={7} />
          {num(n)} {sev}
        </span>
      ))}
    </span>
  );
}

export function Line({ children, tone }: { children: ReactNode; tone?: "err" }) {
  return (
    <p role={tone ? "alert" : undefined} style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: tone ? "var(--ar-err)" : "var(--ar-text3)" }}>
      {children}
    </p>
  );
}

/** Nothing to list: what is so, and what would change it. */
export function Empty({ title, line, onRetry, bare = false }: { title: string; line?: string; onRetry?: () => void; bare?: boolean }) {
  const body = (
    <div role={onRetry ? "alert" : undefined} data-history-empty="" style={{ padding: "32px 18px", display: "flex", flexDirection: "column", alignItems: "center", gap: 8, textAlign: "center" }}>
      <div style={{ fontSize: 14, fontWeight: 600 }}>{title}</div>
      {line && <Line>{line}</Line>}
      {onRetry && <Button h={32} onClick={onRetry}>Try again</Button>}
    </div>
  );
  return bare ? body : <Card>{body}</Card>;
}

export function RowBones({ rows = 8, label }: { rows?: number; label: string }) {
  return (
    <div role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} style={{ display: "grid", gridTemplateColumns: "minmax(0,2fr) minmax(0,1fr) minmax(0,3fr)", gap: 18, padding: "14px 16px", borderBottom: "1px solid var(--ar-raised)" }}>
          <Bone size={13} width="80%" delay={i} />
          <Bone size={13} width="60%" delay={i} />
          <Bone size={13} width="70%" delay={i} />
        </div>
      ))}
    </div>
  );
}
