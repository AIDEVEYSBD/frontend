"use client";

import { useCallback, useEffect, useState } from "react";
import { giveOwnerRole, readOwnersWaiting, saidWhy, type OwnerWaiting } from "@/lib/api/owner-access";
import { Failed, HINT, Line, Lines, PAD } from "../../connect/parts";
import { Button, Card, CardHead } from "../../kit/primitives";
import { Pick } from "../../select";

/** The open choice after an app's approval: which of its roles its owner gets. Not drawn while nothing waits. */
export function OwnersWaiting({ onSent }: { onSent: (text: string) => void }) {
  const [got, setGot] = useState<{ waiting: OwnerWaiting[]; may: boolean; error: string }>({ waiting: [], may: false, error: "" });
  const read = useCallback(() => {
    readOwnersWaiting().then(
      (b) => setGot({ ...b, error: "" }),
      (e: unknown) => setGot({ waiting: [], may: false, error: saidWhy(e) }),
    );
  }, []);
  useEffect(() => { read(); }, [read]);
  if (got.error)
    return (
      <Card as="section" style={{ padding: PAD, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        <Failed>The owners who still need access could not be read. {got.error}</Failed>
        <Button h={32} onClick={read}>Try again</Button>
      </Card>
    );
  if (!got.waiting.length) return null;
  return (
    <Card as="section" data-owners-waiting={got.waiting.length}>
      <CardHead title="Owners without access" sub="These apps are approved. Pick the role each owner gets in their app." />
      <Lines label="Owners without access">
        {got.waiting.map((w, i) => (
          <Owner key={w.app} w={w} may={got.may} first={i === 0} onSent={(t) => (onSent(t), read())} />
        ))}
      </Lines>
    </Card>
  );
}

export function Owner({ w, may, first, onSent }: { w: OwnerWaiting; may: boolean; first: boolean; onSent: (text: string) => void }) {
  const [role, setRole] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const give = () => {
    setBusy(true);
    setError("");
    giveOwnerRole(w.app, role).then(
      (r) => {
        setBusy(false);
        onSent(r.state === "pending" ? `Sent for approval: ${w.owner.name} in ${w.label}.` : `${w.owner.name} now has access to ${w.label}.`);
      },
      (e: unknown) => (setBusy(false), setError(saidWhy(e))),
    );
  };
  return (
    <Line
      first={first}
      title={`${w.owner.name} in ${w.label}`}
      right={
        !may ? undefined : !w.roles.length ? undefined : (
          <>
            <span style={{ width: 180 }}>
              <Pick value={role} onChange={setRole} aria-label={`Role for ${w.owner.name}`} disabled={busy} options={[{ value: "", label: "Choose a role" }, ...w.roles.map((r) => ({ value: r.name, label: r.label }))]} />
            </span>
            <Button h={32} disabled={!role || busy} onClick={give}>
              {busy ? "Giving" : "Give access"}
            </Button>
          </>
        )
      }
    >
      <p style={HINT}>{w.roles.length ? `${w.why.slice(0, 1).toUpperCase()}${w.why.slice(1)}.` : "The app has no role yet. Add one, then choose it here."}</p>
      {error && <Failed>{error}</Failed>}
    </Line>
  );
}
