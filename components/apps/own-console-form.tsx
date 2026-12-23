"use client";

import { useState } from "react";
import { readDoor, sendDoor, sentenceOf, type Read } from "@/lib/api/access-ui";
import { isAbort } from "@/lib/api/http";
import { listPolicyChanges, proposePolicyChange } from "@/lib/api/l9";
import { addressProblem, choicesOf, consoleStops, standingOf, type Standing, type Worker } from "@/lib/own-console";
import { useSession } from "@/lib/use-session";
import { forgetConsoleLinks } from "@/lib/use-links";
import { BODY, Choose, HINT, Labelled, Problems, ReadFailed, TaskDialog, Text } from "../access/manage/parts";
import { useRead } from "../access/parts";
import { KeyValue } from "../kit/meta";
import { Bone, Button, ButtonLink, Callout, Card, CardHead, Chip } from "../kit/primitives";
import { OwnConsole } from "./own-console";

/**
 * Where a team's own console is and which agent runs its use case, for one registered agent, application or use case: both are on the
 * register, so a change needs no redeploy. The address is only ever a link. A change of the agent waits for a second person, as it
 * decides which use case that agent's runs belong to.
 */

const REGISTER = "/api/workloads/register";

async function readAll(id: string): Promise<Read<Standing>> {
  const [register, links, waits] = await Promise.all([
    readDoor(REGISTER, REGISTER, (b) => (b as { workloads: unknown[] }).workloads),
    readDoor("/api/links", "/api/links", (b) => (b as { from_deployment?: string[] }).from_deployment ?? []),
    listPolicyChanges({ target: `workload_runner:${id}`, state: "pending" }).then((l) => l.changes.length ? { by: l.changes[0].proposed_by, runner: String(l.changes[0].proposed.runner ?? "") } : null, (e: unknown) => { if (isAbort(e)) throw e; return "unread" as const; }),
  ]);
  if (register.state !== "ok") return register;
  const found = standingOf(id, register.data, links.state === "ok" ? links.data : [], waits);
  return found ? { state: "ok", data: found } : { state: "error", status: 404, message: "It is not on the register, or you may not see it." };
}

export function OwnConsoleAndRunner({ id, onChanged }: { id: string; onChanged?: () => void }) {
  const got = useRead(() => readAll(id), [id]);
  const { can } = useSession();
  const [open, setOpen] = useState<"address" | "runner" | null>(null);
  const [notice, setNotice] = useState("");
  const done = (text: string) => {
    setOpen(null);
    setNotice(text);
    forgetConsoleLinks();
    got.reload();
    onChanged?.();
  };
  const s = got.read?.state === "ok" ? got.read.data : null;
  const may = can("configure") && s !== null && !s.me.retired;
  const change = (what: "address" | "runner", label: string) => may && (
    <Button variant="secondary" h={26} aria-label={label} onClick={() => setOpen(what)}>
      Change
    </Button>
  );
  const row = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 10px", minWidth: 0, overflowWrap: "anywhere" } as const;
  return (
    <Card as="section" data-own-console={id}>
      <CardHead title="Console and agent" sub="Where this team's own screens are, and which agent does the work." />
      {!got.read && <div style={{ padding: "14px 18px" }} aria-busy="true"><Bone size={13} lineHeight={1.8} width="55%" /><Bone size={13} lineHeight={1.8} width="40%" delay={1} /></div>}
      {got.read && got.read.state !== "ok" && <ReadFailed what="The console and agent" read={got.read} onRetry={got.reload} />}
      {s && (
        <div style={{ padding: "14px 18px", display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
          {notice && <p role="status" style={{ ...BODY, color: "var(--ar-text)" }} data-console-notice="">{notice}</p>}
          <KeyValue
            layout="rows"
            items={[
              {
                label: "Its own console",
                value: (
                  <span style={row}>
                    {s.me.consoleUrl ? <span style={{ minWidth: 0 }}>{s.me.consoleUrl}</span> : <span style={{ color: "var(--ar-text3)" }}>Not set</span>}
                    {s.fromDeployment && <Chip>set in the deployment</Chip>}
                    <OwnConsole url={s.me.consoleUrl} />
                    {change("address", "Change the console address")}
                  </span>
                ),
              },
              {
                label: "Agent that runs it",
                value: (
                  <span style={row}>
                    <span>{s.runnerText}</span>
                    {s.waits && s.waits !== "unread" && <Chip tone="warn">a change waits for a second person</Chip>}
                    {s.waits === "unread" && <span style={HINT}>Whether a change waits could not be read.</span>}
                    {s.waits && s.waits !== "unread" ? <ButtonLink variant="secondary" href="/approvals">Open approvals</ButtonLink> : change("runner", "Change the agent that runs it")}
                  </span>
                ),
              },
            ]}
          />
        </div>
      )}
      {open === "address" && s && <AddressDialog me={s.me} fromDeployment={s.fromDeployment} onClose={() => setOpen(null)} onDone={done} />}
      {open === "runner" && s && <RunnerDialog s={s} onClose={() => setOpen(null)} onDone={done} />}
    </Card>
  );
}

function AddressDialog({ me, fromDeployment, onClose, onDone }: { me: Worker; fromDeployment: boolean; onClose: () => void; onDone: (text: string) => void }) {
  const [address, setAddress] = useState(me.consoleUrl);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const typed = address.trim();
  const stops = consoleStops(me, typed);
  const save = async () => {
    const bad = addressProblem(typed, me.consoleUrl);
    setProblems(bad ? [bad] : []);
    if (bad) return;
    setBusy(true);
    const r = await sendDoor("PATCH", `${REGISTER}/{id}`, `${REGISTER}/${encodeURIComponent(me.id)}`, { console_url: typed }, (b) => b);
    setBusy(false);
    if (r.state === "ok") onDone(typed ? "The console address is saved. It is in use now." : "The console address is removed.");
    else setProblems([sentenceOf(r)]);
  };
  return (
    <TaskDialog title="Console address" sub={`Where the team of ${me.name} has its own screens.`} go="Save" off={typed === me.consoleUrl || Boolean(stops)} onGo={() => void save()} onClose={onClose} busy={busy} problems={problems} width={520}>
      <Text label="Address" hint="Starts with https://. People open it from Saros as a link; Saros never calls it. Empty means none." value={address} onChange={(v) => (setAddress(v), setProblems([]))} type="url" autoFocus />
      {stops && <Callout>{stops}</Callout>}
      {fromDeployment && <p style={HINT}>The deployment set this one. What you save here is used instead, until the deployment&apos;s setting is changed.</p>}
    </TaskDialog>
  );
}

const NOBODY = "none:";

function RunnerDialog({ s, onClose, onDone }: { s: Standing; onClose: () => void; onDone: (text: string) => void }) {
  const now = s.me.runner || NOBODY;
  const [picked, setPicked] = useState(now);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const send = async () => {
    if (!reason.trim()) return setProblems(["Say why, for the person who approves it."]);
    setBusy(true);
    try {
      const made = await proposePolicyChange({ target: { kind: "workload_runner", id: s.me.id }, proposed: { runner: picked === NOBODY ? "" : picked }, reason: reason.trim() });
      onDone(made.state === "applied" ? "Saved: its runs count there from now." : "The change was sent. Nothing changes until a second admin approves it.");
    } catch (e) {
      setProblems([(e as Error).message || "The change could not be sent. Try again."]);
    } finally {
      setBusy(false);
    }
  };
  return (
    <TaskDialog title="Agent that runs it" sub={`Runs of the agent you choose count under ${s.me.name} and its use case.`} go="Send for approval" off={picked === now} onGo={() => void send()} onClose={onClose} busy={busy} problems={problems}>
      <Labelled label="Agent">
        <Choose label="Agent" noun="agents" picked={[picked]} onPick={([k]) => (setPicked(k), setProblems([]))}
          options={[{ key: NOBODY, title: s.me.kind === "declared" ? "No agent yet" : "It runs itself" }, ...choicesOf(s.me, s.all)]} />
      </Labelled>
      {picked !== now && s.me.runner && <Callout>New runs of {s.runnerText} no longer count under {s.me.name}.</Callout>}
      <Text label="Reason" hint="The person who approves it reads this." value={reason} onChange={setReason} />
      {!s.all.length && <Problems list={["No agent is registered yet."]} />}
    </TaskDialog>
  );
}
