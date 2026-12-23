"use client";

import { useEffect, useState } from "react";
import { Bone, Button, Card, CardHead, Chip, SelectBox } from "../kit/primitives";
import { Dialog, DialogFoot, DialogHead } from "../kit/Dialog";
import { FIELD, HINT, LABEL } from "../kit/formParts";
import { absoluteTime, relativeTime } from "../kit/meta";
import { useSession } from "@/lib/use-session";
import { refreshNames } from "@/lib/names";
import { freeNames, readNames, refusalText, type WorkloadName } from "@/lib/api/names";
import { Pagination, pageOf } from "../kit/Pagination";
import { ComeBackDialog } from "./come-back";

const PER_PAGE = 10;

const KIND: Record<string, string> = { agent: "Agent", application: "Chat application", declared: "Workload" };

/** The retired ones to list, in the order they were retired, narrowed by the page's search. Pure. */
export function retiredRows(names: readonly WorkloadName[], query: string): WorkloadName[] {
  const q = query.trim().toLowerCase();
  return names.filter((n) => (n.state === "retired" || n.state === "name_given_away") && (!q || [n.name, n.title, n.id, n.why, n.by].some((x) => x.toLowerCase().includes(q))));
}

/**
 * Apps and agents, filtered to Retired: each retired one with why and when, whether it still holds its name, and the way
 * back. Names still held can be ticked and given away together.
 */
export function RetiredNames({ query, onChanged, onNew }: { query: string; onChanged: () => void; onNew: (name: string) => void }) {
  const { can } = useSession();
  const may = can("configure");
  const [got, setGot] = useState<{ names: WorkloadName[] | null; error: string }>({ names: null, error: "" });
  const [tick, setTick] = useState(0);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState<WorkloadName | null>(null);
  const [freeing, setFreeing] = useState(false);
  const [page, setPage] = useState(1);
  useEffect(() => {
    let live = true;
    void readNames().then((r) => {
      if (live) setGot(r.state === "ok" ? { names: r.data, error: "" } : { names: null, error: refusalText(r) });
    });
    return () => {
      live = false;
    };
  }, [tick]);
  const rows = retiredRows(got.names ?? [], query);
  const paged = pageOf(rows, page, PER_PAGE);
  const chosen = rows.filter((n) => n.burned && picked.has(n.id));
  const again = () => {
    setTick((t) => t + 1);
    setPicked(new Set());
    onChanged();
  };
  const toggle = (id: string) =>
    setPicked((p) => {
      const next = new Set(p);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <Card>
      <CardHead
        title="Retired"
        sub="A retired one keeps its name until you bring it back or give the name to a new one."
        right={
          chosen.length > 0 ? (
            <Button variant="secondary" h={28} onClick={() => setFreeing(true)}>
              {`Give away ${chosen.length} name${chosen.length === 1 ? "" : "s"}`}
            </Button>
          ) : undefined
        }
      />
      {got.error && (
        <div role="alert" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12, padding: "12px 18px", fontSize: 12.5, color: "var(--ar-err)" }}>
          <span style={{ flex: "1 1 200px" }}>The retired ones could not be read. {got.error}</span>
          <Button variant="secondary" h={28} onClick={() => setTick((t) => t + 1)}>
            Try again
          </Button>
        </div>
      )}
      {!got.names && !got.error && (
        <div aria-label="Reading the retired ones" style={{ display: "flex", flexDirection: "column", gap: 12, padding: "14px 18px" }}>
          <Bone h={34} />
          <Bone h={34} delay={0.1} />
        </div>
      )}
      {got.names && rows.length === 0 && (
        <p style={{ margin: 0, padding: "14px 18px", fontSize: 12.5, color: "var(--ar-text3)" }}>{query.trim() ? "No retired one matches the search." : "Nothing has been retired. An app or agent shows here once you retire it."}</p>
      )}
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {paged.rows.map((n) => (
          <li key={n.id} data-retired={n.id} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px 12px", padding: "10px 18px", borderTop: "1px solid var(--ar-line)" }}>
            {may && <span style={{ width: 18, flexShrink: 0 }}>{n.burned && <SelectBox checked={picked.has(n.id)} onToggle={() => toggle(n.id)} label={`Pick ${n.label}`} />}</span>}
            <span style={{ flex: "1 1 220px", minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ fontSize: 13, fontWeight: 500, color: "var(--ar-text)", overflowWrap: "anywhere" }}>{n.label}</span>
              <span style={{ fontSize: 11.5, color: "var(--ar-text3)", overflowWrap: "anywhere" }}>{[KIND[n.kind] ?? n.kind, n.title !== n.name ? n.title : ""].filter(Boolean).join(" · ")}</span>
            </span>
            <span style={{ flex: "1 1 200px", minWidth: 0, fontSize: 12.5, color: "var(--ar-text2)", overflowWrap: "anywhere" }}>
              {n.why || "No reason given"}
              <span title={absoluteTime(n.at) || undefined} style={{ display: "block", fontSize: 11.5, color: "var(--ar-text3)" }}>
                {[relativeTime(n.at), n.by ? `by ${n.by}` : ""].filter(Boolean).join(" ")}
              </span>
            </span>
            <span style={{ flex: "0 0 auto" }}>{n.burned ? <Chip tone="warn">Holds its name</Chip> : n.heldBy ? <Chip>Name in use again</Chip> : <Chip>Name is free</Chip>}</span>
            <Button variant={may ? "secondary" : "disabled"} h={28} disabled={!may} title={may ? undefined : "Your role cannot bring it back."} aria-label={`Use the name ${n.label} again`} onClick={() => setOpen(n)}>
              Use again
            </Button>
          </li>
        ))}
      </ul>
      {paged.pages > 1 && <Pagination paged={paged} onPage={setPage} label="Pages of retired ones" style={{ padding: "10px 18px", borderTop: "1px solid var(--ar-line)" }} />}
      {open && (
        <ComeBackDialog
          n={open}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            again();
          }}
          onNew={(name) => {
            setOpen(null);
            again();
            onNew(name);
          }}
        />
      )}
      {freeing && (
        <FreeDialog
          names={chosen}
          onClose={() => setFreeing(false)}
          onDone={() => {
            setFreeing(false);
            again();
          }}
        />
      )}
    </Card>
  );
}

function FreeDialog({ names, onClose, onDone }: { names: WorkloadName[]; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const cards = names.flatMap((n) => n.cards.filter((c) => c.runs).map((c) => c.name));
  const go = async () => {
    setBusy(true);
    setProblem("");
    const r = await freeNames(
      names.map((n) => n.id),
      reason,
      "fresh",
    );
    setBusy(false);
    if (r.state !== "ok") return setProblem(`No name was given away. ${refusalText(r)}`);
    refreshNames(true);
    onDone();
  };
  return (
    <Dialog onClose={() => !busy && onClose()} labelledBy="free-title" width={480} scroll>
      <DialogHead id="free-title" title={`Give away ${names.length} name${names.length === 1 ? "" : "s"}?`} sub="Whoever takes a name next starts empty. The retired ones keep their records." />
      <div style={{ display: "flex", flexDirection: "column", gap: 14, padding: "16px 22px 0" }}>
        <span style={{ fontSize: 13, lineHeight: 1.6, overflowWrap: "anywhere" }}>{names.map((n) => n.name).join(", ")}</span>
        {cards.length > 0 && <span style={{ ...HINT, fontSize: 12.5 }}>{`${cards.join(", ")} ran under them and start${cards.length === 1 ? "s" : ""} again, empty.`}</span>}
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <label htmlFor="free-reason" style={LABEL}>
            Reason
          </label>
          <textarea id="free-reason" rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} style={{ ...FIELD, height: "auto", padding: "8px 12px", resize: "vertical", lineHeight: 1.5 }} />
        </div>
        {problem && (
          <p role="alert" style={{ margin: 0, fontSize: 12.5, color: "var(--ar-err)" }}>
            {problem}
          </p>
        )}
      </div>
      <DialogFoot>
        <Button variant="secondary" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button variant={busy || !reason.trim() ? "disabled" : "primary"} disabled={busy || !reason.trim()} onClick={() => void go()}>
          {busy ? "Working" : "Give away"}
        </Button>
      </DialogFoot>
    </Dialog>
  );
}
