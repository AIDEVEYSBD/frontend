"use client";

import { useEffect, useState } from "react";
import { Button, Mono, Tag, useGate } from "../ui";
import { Field, Input } from "../forms";
import { Pick } from "../select";
import { ReasonField, useReason } from "./editor/reason";
import { ConfirmModal, DrillModal } from "../drill";
import { SearchBox } from "../filters";
import {
  entraText,
  changeUser,
  createUser,
  readSignInCutoff,
  readUserById,
  readUsers,
  type Grant,
  type User,
  unavailableText,
} from "@/lib/api/access-ui";
import { useSession } from "@/lib/use-session";
import {
  AccessPage,
  Answered,
  Fact,
  GrantTable,
  Notice,
  Problem,
  RowOpen,
  useRead,
  writeOutcome,
} from "./parts";
import { GrantDetail, GrantDialog } from "./grants";
import { day, signInLine } from "./logic";

/**
 * The person `?user=<id>` names, or the plain reason they cannot be opened. An unknown or unreadable person is said, never
 * dropped onto the list in silence (W3-access-ui-V1-03).
 */
export async function openFromAddress(id: string): Promise<{ user: User } | { error: string }> {
  try {
    const r = await readUserById(id);
    if (r.state === "ok") return { user: r.data.user };
    const why = r.state === "unavailable" ? unavailableText(r) : r.message;
    return { error: `The person in the address (${id}) could not be opened: ${why}` };
  } catch (e) {
    return { error: `The person in the address (${id}) could not be opened: ${(e as Error)?.message || String(e)}` };
  }
}

/**
 * Users: the people Saros knows, each keyed by a platform id and matched at sign-in by their Entra object id or
 * their IAP subject. The service searches (`q`) and filters by state. A row opens the person in a modal: who they
 * are, their grants, and the changes an administrator may make. "Add person" records someone before their first
 * sign-in, so a ticket's grant can be made at once.
 */
export function UsersView() {
  const [cutoff, setCutoff] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    readSignInCutoff().then((t) => live && setCutoff(t), () => undefined);
    return () => {
      live = false;
    };
  }, []);
  const [now] = useState(() => Date.now());
  const [q, setQ] = useState("");
  const [state, setState] = useState("");
  const [asked, setAsked] = useState({ q: "", state: "" });
  const { read, reload } = useRead(
    () => readUsers(asked),
    [asked.q, asked.state],
  );
  const [open, setOpen] = useState<User | null>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<{
    tone: "ok" | "err";
    text: string;
  } | null>(null);
  useEffect(() => {
    // `/access/users?user=<id>` opens that person's modal: the Go to page of a directory move (W3-access-ui-39).
    const id = new URLSearchParams(window.location.search).get("user");
    let live = true;
    if (id)
      openFromAddress(id).then((o) => {
        if (!live) return;
        if ("user" in o) setOpen(o.user);
        else setNotice({ tone: "err", text: o.error });
      });
    return () => {
      live = false;
    };
  }, []);
  const changed = (text: string) => {
    setNotice({ tone: "ok", text });
    reload();
  };

  return (
    <AccessPage
      title="Users"
      line="People known to Saros, matched to their Entra identity at sign-in."
      actions={
        <Button
          size="sm"
          variant="solid"
          tone="ink"
          permission="iam"
          disabled={read?.state !== "ok"}
          title={read?.state === "unavailable" ? unavailableText(read) : undefined}
          onClick={() => setAdding(true)}
        >
          Add person
        </Button>
      }
    >
      <Notice notice={notice} onDismiss={() => setNotice(null)} />
      <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1">
        <form
          className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2"
          onSubmit={(e) => {
            e.preventDefault();
            setAsked({ q: q.trim(), state });
          }}
        >
          <SearchBox
            value={q}
            onChange={setQ}
            placeholder="Email, name, Entra object id or subject"
          />
          <span className="w-[150px]">
            <Pick
              value={state}
              onChange={(v) => {
                setState(v);
                setAsked({ q: q.trim(), state: v });
              }}
              options={[
                { value: "", label: "Any state" },
                { value: "active", label: "Active" },
                { value: "disabled", label: "Disabled" },
              ]}
            />
          </span>
          <Button size="sm" variant="solid" tone="neutral" type="submit">
            Search
          </Button>
        </form>
        <div className={read?.state === "ok" ? "" : "p-3"}>
          <Answered read={read} what="The users could not be read" compact>
            {(users) => (
              <UserTable
                users={users}
                searched={Boolean(asked.q || asked.state)}
                onOpen={setOpen}
              />
            )}
          </Answered>
        </div>
      </section>
      <CutoffLine text={cutoff} />
      {open && (
        <UserModal
          user={open}
          now={now}
          onClose={() => setOpen(null)}
          onChanged={changed}
        />
      )}
      {adding && (
        <AddPerson
          onClose={() => setAdding(false)}
          onDone={(text) => {
            setAdding(false);
            changed(text);
          }}
        />
      )}
    </AccessPage>
  );
}

/** The deployment's sign-in cut-off sentence, once, under the users table. */
export function CutoffLine({ text }: { text: string | null }) {
  return text ? <p className="text-[11.5px] text-dim" data-cutoff>{text}</p> : null;
}

export function UserTable({
  users,
  searched,
  onOpen,
}: {
  users: User[];
  searched: boolean;
  onOpen: (u: User) => void;
}) {
  if (!users.length)
    return (
      <p className="px-4 py-3 text-[12px] text-dim">
        {searched ? "No user matches." : "No user is known yet."}
      </p>
    );
  return (
    <div className="af-scroll-x">
      <table className="w-full border-collapse text-[12px]">
        <thead>
          <tr className="border-b border-line text-left text-[10.5px] text-faint">
            <th className="px-4 py-2 font-medium">Name</th>
            <th className="px-4 py-2 font-medium">Email</th>
            <th className="px-4 py-2 font-medium">Entra object id</th>
            <th className="px-4 py-2 font-medium">Last seen</th>
            <th className="px-4 py-2 font-medium">Sign-in</th>
            <th className="px-4 py-2 font-medium">State</th>
          </tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <tr
              key={u.id}
              className="cursor-pointer border-b border-line last:border-0 hover:bg-raise/50"
              onClick={() => onOpen(u)}
            >
              <td className="px-4 py-2">
                <RowOpen label={`Open ${u.name}`} onOpen={() => onOpen(u)}>
                  {u.name}
                </RowOpen>
              </td>
              <td className="px-4 py-2 text-dim">{u.email ?? "—"}</td>
              <td className="px-4 py-2">
                {u.entraOid ? (
                  <Mono className="text-[11px]">{u.entraOid}</Mono>
                ) : (
                  <span className="text-[11px] text-faint">not linked</span>
                )}
              </td>
              <td className="tnum px-4 py-2 whitespace-nowrap text-dim">
                {u.lastSeenAt ? day(u.lastSeenAt) : "never"}
              </td>
              <td className="px-4 py-2 whitespace-nowrap text-dim" data-sign-in>
                {signInLine(u.signIn)}
              </td>
              <td className="px-4 py-2">
                <UserFlags user={u} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function UserFlags({ user: u }: { user: User }) {
  return (
    <span className="flex flex-wrap gap-1">
      {u.state === "disabled" ? (
        <Tag tone="err">disabled</Tag>
      ) : u.state ? (
        <Tag tone="ok">{u.state}</Tag>
      ) : (
        <Tag>state unknown</Tag>
      )}
      {u.held && <Tag tone="err">held out</Tag>}
      {u.reviewFlag && <Tag tone="warn">moved in Entra</Tag>}
    </span>
  );
}

export function UserModal({
  user,
  now,
  onClose,
  onChanged,
}: {
  user: User;
  now: number;
  onClose: () => void;
  onChanged: (text: string) => void;
}) {
  const { reason, used } = useReason();
  /** Without `iam` the modal is the person's record: no field to fill, the actions off with their reason, one read-only line (W3-access-ui-27). */
  const gate = useGate("iam");
  const { read, reload } = useRead(() => readUserById(user.id), [user.id]);
  const { session } = useSession();
  const [grant, setGrant] = useState<Grant | null>(null);
  const [adding, setAdding] = useState(false);
  const [linking, setLinking] = useState(false);
  const [disabling, setDisabling] = useState(false);
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const u = read?.state === "ok" ? read.data.user : user;
  // The session names the platform user once the authz service lands (`userId`; contracts/03 writes `user_id`); the service refuses self-disable regardless.
  const own = session as unknown as {
    userId?: unknown;
    user_id?: unknown;
  } | null;
  const myId =
    typeof own?.userId === "string"
      ? own.userId
      : typeof own?.user_id === "string"
        ? own.user_id
        : "";
  const isMe = Boolean(myId) && myId === u.id;
  const changed = (text: string) => {
    setGrant(null);
    setAdding(false);
    setLinking(false);
    setDisabling(false);
    reload();
    onChanged(text);
  };
  const patch = async (
    label: string,
    body: Parameters<typeof changeUser>[1],
    ok: string,
  ) => {
    setBusy(label);
    setProblem("");
    const out = writeOutcome(await changeUser(u.id, body, reason), ok);
    setBusy("");
    if (out.tone === "ok") {
      used();
      changed(out.text);
    }
    else {
      setDisabling(false);
      setProblem(out.text);
    }
  };
  return (
    <DrillModal
      title={u.name}
      subtitle={u.email ?? u.id}
      size="lg"
      onClose={onClose}
      actions={
        <>
          <Button
            size="sm"
            variant="solid"
            tone="ink"
            permission="iam"
            onClick={() => setAdding(true)}
          >
            Grant access
          </Button>
          {!u.entraOid && (
            <Button
              size="sm"
              variant="solid"
              tone="neutral"
              permission="iam"
              onClick={() => setLinking(true)}
            >
              Link Entra id
            </Button>
          )}
          {u.reviewFlag && (
            <Button
              size="sm"
              variant="solid"
              tone="neutral"
              permission="iam"
              loading={busy === "flag"}
              onClick={() =>
                patch(
                  "flag",
                  { review_flag: false },
                  `Review flag cleared for ${u.name}.`,
                )
              }
            >
              Clear review flag
            </Button>
          )}
          {u.state === "disabled" ? (
            <Button
              size="sm"
              variant="solid"
              tone="ok"
              permission="iam"
              loading={busy === "state"}
              onClick={() =>
                patch(
                  "state",
                  { state: "active" },
                  `${u.name} is active again.`,
                )
              }
            >
              Enable
            </Button>
          ) : (
            <Button
              size="sm"
              variant="solid"
              tone="err"
              permission="iam"
              disabled={isMe}
              title={isMe ? "You cannot disable your own account." : undefined}
              onClick={() => setDisabling(true)}
            >
              Disable
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4 p-4">
        {gate.off ? (
          <span className="text-[11.5px] text-faint" data-read-only>
            {gate.why}
          </span>
        ) : (
          <ReasonField />
        )}
        {problem && <Problem message={problem} />}
        <div>
          <Fact k="State">
            <UserFlags user={u} />
          </Fact>
          <Fact k="Entra object id">
            {u.entraOid ? (
              <Mono className="text-[11px]">{u.entraOid}</Mono>
            ) : (
              "not linked"
            )}
          </Fact>
          {u.entraTid && (
            <Fact k="Entra tenant">
              <Mono className="text-[11px]">{u.entraTid}</Mono>
            </Fact>
          )}
          <Fact k="IAP subject">
            {u.googleSub ? (
              <Mono className="text-[11px]">{u.googleSub}</Mono>
            ) : (
              "none"
            )}
          </Fact>
          <Fact k="Saros user id">
            <Mono className="text-[11px]">{u.id}</Mono>
          </Fact>
          <Fact k="Known since">{day(u.createdAt)}</Fact>
          <Fact k="Sign-in">{signInLine(u.signIn)}</Fact>
          <Fact k="Last seen">
            {u.lastSeenAt ? day(u.lastSeenAt) : "never"}
          </Fact>
          {u.entra && (
            <Fact k="From Entra">
              <span data-entra>{entraText(u.entra)}</span>
            </Fact>
          )}
          {read?.state === "ok" && read.data.groupsSeen && (
            <Fact k="Entra groups seen">
              {read.data.groupsSeen.length
                ? read.data.groupsSeen.join(", ")
                : "none"}
            </Fact>
          )}
        </div>
        <section className="overflow-hidden rounded-md border border-line">
          <span className="block border-b border-line bg-raise/40 px-4 py-1.5 text-[11px] font-medium text-faint">
            Grants
          </span>
          <div className={read?.state === "ok" ? "" : "p-3"}>
            <Answered read={read} what="Their grants could not be read" compact>
              {(d) =>
                d.grants === null ? (
                  <p className="px-4 py-3 text-[12px] text-faint">
                    The answer does not list their grants.
                  </p>
                ) : (
                  <GrantTable
                    grants={d.grants}
                    now={now}
                    showPrincipal={false}
                    onOpen={setGrant}
                    empty="This person holds no grant."
                  />
                )
              }
            </Answered>
          </div>
        </section>
      </div>
      {grant && (
        <GrantDetail
          grant={grant}
          now={now}
          onClose={() => setGrant(null)}
          onChanged={changed}
        />
      )}
      {adding && (
        <GrantDialog
          principal={{ kind: "user", id: u.id, label: u.name }}
          onClose={() => setAdding(false)}
          onDone={changed}
        />
      )}
      {linking && (
        <LinkEntra
          user={u}
          onClose={() => setLinking(false)}
          onDone={changed}
        />
      )}
      {disabling && (
        <ConfirmModal
          title={`Disable ${u.name}?`}
          go="Disable now"
          loading={busy === "state"}
          permission="iam"
          onGo={() =>
            patch("state", { state: "disabled" }, `${u.name} is disabled.`)
          }
          onClose={() => setDisabling(false)}
        >
          <p className="text-[12.5px] text-dim">
            Every request they make is refused until they are enabled; their
            grants stay.
          </p>
        </ConfirmModal>
      )}
    </DrillModal>
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function LinkEntra({
  user: u,
  onClose,
  onDone,
}: {
  user: User;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const { reason, used } = useReason();
  const [oid, setOid] = useState("");
  const [tid, setTid] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const bad =
    (oid && !UUID.test(oid.trim())) || (tid && !UUID.test(tid.trim()));
  const go = async () => {
    setBusy(true);
    setProblem("");
    const out = writeOutcome(
      await changeUser(
        u.id,
        tid.trim()
          ? { entra_oid: oid.trim(), entra_tid: tid.trim() }
          : { entra_oid: oid.trim() },
        reason,
      ),
      `${u.name} is linked to their Entra identity.`,
    );
    setBusy(false);
    if (out.tone === "ok") {
      used();
      onDone(out.text);
    }
    else setProblem(out.text);
  };
  return (
    <DrillModal
      title={`Link ${u.name} to Entra`}
      subtitle="Their subject and history stay as they are."
      size="md"
      onClose={() => !busy && onClose()}
    >
      <div className="flex flex-col gap-3 p-4">
        <Field
          label="Entra object id"
          error={
            oid && !UUID.test(oid.trim())
              ? "An object id is a GUID."
              : undefined
          }
        >
          <Input value={oid} onChange={setOid} mono />
        </Field>
        <Field
          label="Tenant id"
          hint="Optional."
          error={
            tid && !UUID.test(tid.trim()) ? "A tenant id is a GUID." : undefined
          }
        >
          <Input value={tid} onChange={setTid} mono />
        </Field>
        <ReasonField />
        {problem && <Problem message={problem} />}
        <span className="flex flex-wrap justify-end gap-2">
          <Button
            size="sm"
            variant="solid"
            tone="neutral"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            variant="solid"
            tone="ink"
            permission="iam"
            loading={busy}
            disabled={!oid.trim() || Boolean(bad)}
            onClick={go}
          >
            Link
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}

function AddPerson({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const { reason, used } = useReason();
  const [oid, setOid] = useState("");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const bad = oid !== "" && !UUID.test(oid.trim());
  const go = async () => {
    setBusy(true);
    setProblem("");
    const body: { entra_oid: string; email?: string; name?: string } = {
      entra_oid: oid.trim(),
    };
    if (email.trim()) body.email = email.trim();
    if (name.trim()) body.name = name.trim();
    const out = writeOutcome(
      await createUser(body, reason),
      `${name.trim() || email.trim() || oid.trim()} is recorded; grants can be made now.`,
    );
    setBusy(false);
    if (out.tone === "ok") {
      used();
      onDone(out.text);
    }
    else setProblem(out.text);
  };
  return (
    <DrillModal
      title="Add person"
      subtitle="Before their first sign-in, so a ticket's grant can be made now."
      size="md"
      onClose={() => !busy && onClose()}
    >
      <div className="flex flex-col gap-3 p-4">
        <Field
          label="Entra object id"
          error={bad ? "An object id is a GUID." : undefined}
        >
          <Input value={oid} onChange={setOid} mono />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name">
            <Input value={name} onChange={setName} />
          </Field>
          <Field label="Email" hint="Shown only; never used to sign in.">
            <Input value={email} onChange={setEmail} type="email" />
          </Field>
        </div>
        <ReasonField />
        {problem && <Problem message={problem} />}
        <span className="flex flex-wrap justify-end gap-2">
          <Button
            size="sm"
            variant="solid"
            tone="neutral"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            variant="solid"
            tone="ink"
            permission="iam"
            loading={busy}
            disabled={!oid.trim() || bad}
            onClick={go}
          >
            Add person
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}
