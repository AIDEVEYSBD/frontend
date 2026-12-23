"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { addToTeam, readNotices, readTeam, readTeamsOf, removeFromTeam, said, type Member, type MyApp, type Notice } from "@/lib/api/connect";
import { readUsers, sentenceOf } from "@/lib/api/access-ui";
import { useSession } from "@/lib/use-session";
import { Dialog, DialogFoot, DialogHead } from "../kit/Dialog";
import { RelTime } from "../kit/meta";
import { Bone, Button, ButtonLink, Card, CardHead, Chip, SelectBox } from "../kit/primitives";
import { SearchDialog, matches } from "../kit/SearchDialog";
import { useToast } from "../kit/Toast";
import { Failed, HINT, Line, Lines, PAD, SMALL, stopsText } from "./parts";
import { useAct } from "./secrets";
import { connectHref } from "./home";

/**
 * Who is on an app's team: pick people, take them off. Give it the app's reference (a workload's id, or `app:<name>`); it reads and
 * writes everything else. Being on a team opens that app's Connect page only; it is not a role, and it says so.
 */
export function TeamEditor({ reference, name }: { reference: string; name: string }) {
  const [got, setGot] = useState<{ team: Member[] | null; may: boolean; error: string }>({ team: null, may: false, error: "" });
  const [open, setOpen] = useState<"add" | Member | null>(null);
  const [tick, setTick] = useState(0);
  const again = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    let live = true;
    readTeam(reference).then(
      (b) => live && setGot({ team: b.team, may: b.may, error: "" }),
      (e: unknown) => live && setGot({ team: null, may: false, error: said(e) }),
    );
    return () => {
      live = false;
    };
  }, [reference, tick]);
  const team = got.team;
  return (
    <Card as="section" data-team={reference}>
      <CardHead
        title="Team"
        sub="They can open this app's Connect page, change its key, and see its runs, findings and cost. The owner can read all of this while they are its owner: change the owner to end that."
        right={
          got.may && (
            <Button h={32} onClick={() => setOpen("add")}>
              Add people
            </Button>
          )
        }
      />
      {got.error ? (
        <div style={{ padding: PAD, display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 10 }}>
          <Failed>The team could not be read. {got.error}</Failed>
          <Button h={32} onClick={again}>
            Try again
          </Button>
        </div>
      ) : !team ? (
        <div role="status" aria-label="Reading the team" style={{ padding: PAD, display: "flex", flexDirection: "column", gap: 10 }}>
          <Bone size={13} lineHeight={1.5} width="46%" />
          <Bone size={13} lineHeight={1.5} width="38%" delay={1} />
        </div>
      ) : team.length ? (
        <Lines label={`The team of ${name}`}>
          {team.map((m, i) => (
            <Line
              key={m.user_id}
              first={i === 0}
              title={m.name || m.email}
              chip={!m.active ? <Chip tone="err">access ended</Chip> : !m.signed_in ? <Chip>has not signed in yet</Chip> : undefined}
              right={
                got.may && (
                  <Button variant="ghost" h={28} aria-label={`Take ${m.name || m.email} off the team`} onClick={() => setOpen(m)}>
                    Take off
                  </Button>
                )
              }
            >
              <p style={{ ...HINT, overflowWrap: "anywhere" }}>
                {m.email}. Added <RelTime iso={m.added_at} />
                {m.added_by ? ` by ${m.added_by}` : ""}.
              </p>
            </Line>
          ))}
        </Lines>
      ) : (
        <p style={{ ...SMALL, padding: "16px 18px" }}>Nobody yet. Add the people who build this app, so they can get its values and key themselves.</p>
      )}
      {open === "add" && (
        <AddPeople
          reference={reference}
          on={new Set((team ?? []).map((m) => m.user_id))}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            again();
          }}
        />
      )}
      {open && open !== "add" && (
        <TakeOff
          reference={reference}
          name={name}
          member={open}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            again();
          }}
        />
      )}
    </Card>
  );
}

/** Pick people for an app's team. Also opened from "Name the app's team" on the Connect page. */
export function AddPeople({ reference, on, onClose, onDone }: { reference: string; on: Set<string>; onClose: () => void; onDone: () => void }) {
  const { session } = useSession();
  const [people, setPeople] = useState<{ id: string; name: string; email: string }[] | null>(null);
  const [failed, setFailed] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const act = useAct();
  const toast = useToast();
  const me = session?.userId ?? "";
  const mail = (session?.email ?? "").toLowerCase();
  useEffect(() => {
    let live = true;
    void readUsers().then((r) => {
      if (!live) return;
      if (r.state !== "ok") return setFailed(sentenceOf(r));
      setPeople(r.data.map((u) => ({ id: u.id, name: u.name || u.email || "", email: u.email ?? "" })).filter((u) => u.id !== me && u.email.toLowerCase() !== mail));
    });
    return () => {
      live = false;
    };
  }, [me, mail]);
  const all = (people ?? []).filter((p) => !on.has(p.id));
  const found = (q: string) => all.filter((p) => matches(q, p.name, p.email));
  const flip = (id: string) => setPicked((x) => (x.includes(id) ? x.filter((i) => i !== id) : [...x, id]));
  const note = failed ? `The people could not be read. ${failed}` : !people ? "Reading the people…" : !all.length ? "Everyone listed is on the team already. Add a new person under Users and access first." : null;
  return (
    <SearchDialog
      title="Add people to the team"
      label="Search people"
      placeholder="Name or email"
      note={note}
      count={(q) => ({ shown: found(q).length, total: all.length })}
      onClose={() => !act.busy && onClose()}
      foot={
        <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
          <Button
            variant={picked.length ? "primary" : "disabled"}
            disabled={act.busy || !picked.length}
            onClick={() =>
              act.run(async () => {
                await addToTeam(reference, picked);
                toast.show(picked.length === 1 ? "Added to the team" : `${picked.length} people added to the team`);
                onDone();
              })
            }
          >
            {act.busy ? "Adding…" : picked.length > 1 ? `Add ${picked.length} people` : "Add"}
          </Button>
          {act.error ? <Failed>Nobody was added. {act.error}</Failed> : <span style={HINT}>You cannot add yourself.</span>}
        </span>
      }
    >
      {(q) =>
        found(q).map((p) => (
          <div key={p.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 14px", borderBottom: "1px solid var(--ar-raised)", minWidth: 0 }}>
            <SelectBox checked={picked.includes(p.id)} onToggle={() => flip(p.id)} label={`${p.name} ${p.email}`} />
            <span style={{ minWidth: 0, overflowWrap: "anywhere", fontSize: 13 }}>
              {p.name}
              <span style={{ ...HINT, display: "block" }}>{p.email}</span>
            </span>
          </div>
        ))
      }
    </SearchDialog>
  );
}

function TakeOff({ reference, name, member, onClose, onDone }: { reference: string; name: string; member: Member; onClose: () => void; onDone: () => void }) {
  const id = useId();
  const act = useAct();
  const toast = useToast();
  const who = member.name || member.email;
  return (
    <Dialog onClose={() => !act.busy && onClose()} labelledBy={id} width={440} danger>
      <DialogHead id={id} title={`Take ${who} off the team?`} sub={`They can no longer open the Connect page of ${name}. A key they already copied keeps working: replace it if they must not have it.`} />
      {act.error && (
        <div style={{ padding: "14px 22px 0" }}>
          <Failed>They are still on the team. {act.error}</Failed>
        </div>
      )}
      <DialogFoot>
        <Button h={32} disabled={act.busy} onClick={onClose}>
          Cancel
        </Button>
        <Button
          h={32}
          variant="danger"
          disabled={act.busy}
          onClick={() =>
            act.run(async () => {
              await removeFromTeam(reference, member.user_id);
              toast.show(`${who} is off the team`);
              onDone();
            })
          }
        >
          {act.busy ? "Taking off…" : "Take off the team"}
        </Button>
      </DialogFoot>
    </Dialog>
  );
}

/** "On the team of": the apps whose team one person is on, for a person's detail. Nothing when there are none. */
export function TeamsOf({ userId }: { userId: string }) {
  const [apps, setApps] = useState<MyApp[]>([]);
  useEffect(() => {
    let live = true;
    readTeamsOf(userId).then(
      (a) => live && setApps(a),
      () => live && setApps([]),
    );
    return () => {
      live = false;
    };
  }, [userId]);
  if (!apps.length) return null;
  return (
    <p style={SMALL}>
      On the team of {apps.map((a) => a.name).join(", ")}. This opens those Connect pages only; it is not a role.
    </p>
  );
}

/** Changed keys and secrets and waiting approvals of every app, for the admins. */
export function ConnectNotices() {
  const [got, setGot] = useState<{ list: Notice[] | null; says: string; error: string }>({ list: null, says: "", error: "" });
  useEffect(() => {
    let live = true;
    readNotices().then(
      (b) => live && setGot({ list: b.notices, says: b.channels.says, error: "" }),
      (e: unknown) => live && setGot({ list: null, says: "", error: said(e) }),
    );
    return () => {
      live = false;
    };
  }, []);
  return (
    <Card as="section">
      <CardHead title="App keys and approvals" sub={got.says || undefined} />
      {got.error ? (
        <div style={{ padding: PAD }}>
          <Failed>This could not be read. {got.error}</Failed>
        </div>
      ) : !got.list ? (
        <div role="status" aria-label="Reading what changed" style={{ padding: PAD }}>
          <Bone size={13} lineHeight={1.5} width="60%" />
        </div>
      ) : got.list.length ? (
        <Lines label="App keys and approvals">
          {got.list.slice(0, 5).map((n, i) => (
            <Line
              key={`${n.at}-${i}`}
              first={i === 0}
              title={`${n.app?.name ?? "An app that is gone"}: ${n.what}`}
              right={
                n.app && (
                  <ButtonLink variant="ghost" href={connectHref(n.app.ref)}>
                    Open
                  </ButtonLink>
                )
              }
            >
              <p style={HINT}>
                <RelTime iso={n.at} />
                {n.by ? ` by ${n.by}` : ""}. {stopsText(n.at, n.old_stops_at)}
              </p>
            </Line>
          ))}
        </Lines>
      ) : (
        <p style={{ ...SMALL, padding: "16px 18px" }}>Nothing yet. A changed key or secret, or an app that waits for approval, shows here.</p>
      )}
    </Card>
  );
}
