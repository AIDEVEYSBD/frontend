"use client";

import { useRef, useState } from "react";
import { Button, Card, Chip, TableHead, TableRow } from "../../kit/primitives";
import { KeyValue } from "../../kit/meta";
import { sendWorkbook, sentenceOf, workbookOf, type WorkbookResult } from "@/lib/api/access-ui";
import { downloadTemplate } from "../editor/dialogs";
import { outcomeLine } from "../people-logic";
import { useApprovers } from "../use-approvers";
import { BODY, EffectBlock, HINT, Labelled, Problems, TaskDialog, Ticket } from "./parts";

/**
 * Import the access workbook: choose the file, see what it would make and who gains or loses by it, then import it all in one
 * go. A sign-in client it makes shows its secret here, once.
 */

const COLUMNS = [["made", "New"], ["moved", "Moved"], ["retired", "Retired"], ["unchanged", "There already"], ["not applied", "Not applied"]] as const;
const T = "minmax(0,1.4fr) repeat(5, minmax(0,.8fr))";

export function ImportWorkbook({ onClose, onDone }: { onClose: () => void; onDone: (text: string) => void }) {
  const approvers = useApprovers();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [ticket, setTicket] = useState("");
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [seen, setSeen] = useState<WorkbookResult | null>(null);
  const [sent, setSent] = useState<WorkbookResult | null>(null);
  const saidOf = (r: WorkbookResult) => outcomeLine("The workbook was sent.", r.pending !== null, approvers);
  const run = async (dryRun: boolean, chosen: File) => {
    setBusy(true);
    setProblems([]);
    const r = await sendWorkbook(chosen, { dryRun, reason: ticket });
    setBusy(false);
    if (r.state !== "ok") {
      const refused = workbookOf(r);
      if (refused) setSeen(refused);
      return setProblems([refused ? "Nothing was sent: fix the rows below first." : sentenceOf(r)]);
    }
    if (dryRun) return setSeen(r.data);
    if (r.data.nothing) return onDone("Nothing to import: everything in the workbook is in Saros already.");
    if (r.data.clients.some((c) => c.clientSecret)) return setSent(r.data);
    onDone(saidOf(r.data));
  };
  if (sent)
    return (
      <TaskDialog title={sent.pending !== null ? "Sent for approval" : "Imported"} sub={saidOf(sent)} onClose={() => onDone(saidOf(sent))} width={600}>
        <p style={BODY}>Copy each secret now and give it to its app&rsquo;s team. It is not shown again.</p>
        {sent.clients.map((c) => <Secret key={c.clientId} app={c.app} id={c.clientId} secret={c.clientSecret} />)}
      </TaskDialog>
    );
  const ready = seen !== null && !seen.problems.length;
  return (
    <TaskDialog title="Import from Excel" sub="You see what it changes before it is imported." go={seen ? "Import" : undefined} off={!ready} busy={busy} problems={problems} onGo={() => file && void run(false, file)} onClose={onClose} width={680}>
      <Labelled label="Workbook">
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
          <input ref={input} type="file" accept=".xlsx" aria-label="Access workbook" style={{ position: "absolute", width: 1, height: 1, opacity: 0, pointerEvents: "none" }} tabIndex={-1}
            onChange={(e) => { const f = e.target.files?.[0] ?? null; setFile(f); setSeen(null); if (f) void run(true, f); }} />
          <Button variant="secondary" h={32} disabled={busy} onClick={() => input.current?.click()}>{file ? "Choose another" : "Choose the workbook"}</Button>
          <span style={{ ...BODY, minWidth: 0, overflowWrap: "anywhere" }}>{file ? file.name : "No file chosen"}</span>
          <span style={{ flex: 1 }} />
          <Button variant="ghost" h={28} onClick={() => void downloadTemplate().then((bad) => bad && setProblems([bad]))}>Download the blank template</Button>
        </div>
      </Labelled>
      {busy && !seen && <p role="status" style={HINT}>Reading the workbook. Nothing is kept yet.</p>}
      {seen && (
        <>
          <KeyValue layout="across" items={[{ label: "Access given", value: seen.grants.rows }, { label: "Of it, everywhere", value: seen.grants.everywhere }, { label: "Saros roles", value: seen.grants.sarosRoles }, { label: "Rows to fix", value: seen.problems.length }]} />
          {Object.keys(seen.summary).length > 0 && (
            <div style={{ overflowX: "auto" }}>
              <Card style={{ minWidth: 520 }}>
                <TableHead template={T} cols={[{ label: "Sheet" }, ...COLUMNS.map(([, l]) => ({ label: l, align: "right" as const }))]} />
                {Object.entries(seen.summary).map(([sheet, n]) => (
                  <TableRow key={sheet} template={T}><span style={{ fontSize: 12.5 }}>{sheet}</span>{COLUMNS.map(([k]) => <span key={k} style={{ ...BODY, textAlign: "right" }}>{n[k] ?? 0}</span>)}</TableRow>
                ))}
              </Card>
            </div>
          )}
          {seen.problems.length > 0 && <Problems list={seen.problems.slice(0, 20).map((p) => `${p.sheet}${p.line ? `, row ${p.line}` : ""}: ${p.problem}`)} />}
          {seen.problems.length > 20 && <p style={HINT}>And {seen.problems.length - 20} more.</p>}
          {ready && seen.effect && <EffectBlock of={{ read: { state: "ok", data: seen.effect }, retry: () => undefined }} />}
          {[...seen.notes.map((n) => `${n}.`), ...seen.notApplied.map((n) => `Not applied: ${n.ref} (${n.why}).`)].map((n) => <p key={n} style={HINT}>{n}</p>)}
        </>
      )}
      <Ticket value={ticket} onChange={setTicket} />
    </TaskDialog>
  );
}

function Secret({ app, id, secret }: { app: string; id: string; secret: string | null }) {
  const [copied, setCopied] = useState("");
  const copy = (what: string, text: string) => void navigator.clipboard.writeText(text).then(() => setCopied(what), () => setCopied("Copying was not allowed"));
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, border: "1px solid var(--ar-line)", borderRadius: 8, padding: "10px 12px" }}>
      <span style={{ fontSize: 13, fontWeight: 600, flex: "1 1 160px", minWidth: 0, overflowWrap: "anywhere" }}>{app}</span>
      <Button variant="secondary" h={28} onClick={() => copy("Client id copied", id)}>Copy client id</Button>
      {secret && <Button variant="secondary" h={28} onClick={() => copy("Secret copied", secret)}>Copy secret</Button>}
      {copied && <span role="status"><Chip tone={copied.startsWith("Copying") ? "err" : "ok"}>{copied}</Chip></span>}
    </div>
  );
}
