"use client";

import { HiddenSecret } from "./kit/HiddenSecret";
import { BindDialog } from "./access/bind-and-tag";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Mono, Status, Tag, TableScroll } from "./ui";
import { Checkbox, Field, Input } from "./forms";
import { Pick } from "./select";
import { Dialog } from "./overlays";
import { Failure } from "./pending";
import { ago } from "./identity-shared";
import { DrillModal } from "./drill";
import { readsIdentity, useSession } from "@/lib/use-session";
import { listKeys, mintKey, revokeKey, type KeyList, type KeyRow, type MintedKey } from "@/lib/api/l2";
import { readAgents, readDoor, unavailableText, type Read } from "@/lib/api/access-ui";

/**
 * API keys: how an agent or a script calls the platform without a person at
 * a browser (`GET /api/keys`, `POST /api/keys`, `DELETE /api/keys/{id}`).
 *
 * A key is shown once, in the answer that mints it, and never again: the
 * platform keeps its SHA-256 and a prefix to recognise it by. A key may be
 * bound to one saved agent, and then acts only as that agent. What a key may
 * hold is the platform's rule, not this page's: every permission is offered,
 * and one the platform refuses (approve, iam, configure) comes back with its
 * reason, shown as it was said. Minting and revoking need `iam`.
 *
 * A key expires. It is minted for the number of days asked, or, with none
 * asked, for the deployment's longest lifetime (API_KEY_MAX_LIFETIME_DAYS);
 * the platform refuses a number above that with the range it allows. The
 * list answers that longest lifetime (`max_lifetime_days`), and the form
 * names it. Each key shows when it stops working, as the list answers
 * it: its own expiry, or its minting plus the longest lifetime allowed now,
 * whichever is first. An expired key is refused from that moment.
 *
 * Minting is a dialog over the list ("Mint a key"); the key it answers is
 * shown in the dialog, and stays above the list until it is dismissed, so
 * closing the dialog cannot lose it.
 */

type Permission = { permission: string; means: string };
const DEFAULT_PERMISSIONS = ["view", "run"];

/** `GET /api/iam/users` (permission identity): only the permissions a key may be minted with are read here. */
const readKeyPermissions = (): Promise<Read<Permission[]>> =>
  readDoor("/api/iam/users", "/api/iam/users", (b) => {
    const v = (b ?? {}) as { permissions?: unknown };
    if (!Array.isArray(v.permissions)) throw new Error("no permissions list");
    return v.permissions as Permission[];
  });

/**
 * The mint dialog's two pickers ("Acts as" and the permissions), read when the dialog first opens and never on mount, so
 * the list alone costs one request and a view-only person meets no refusal before asking to mint (W3-access-ui-16). A read
 * that failed is asked again at the next opening; a not-available one (the agents door after I-05) is kept.
 */
export function useMintPickers(open: boolean): { agents: Read<{ id: string; name: string }[]> | null; permissions: Read<Permission[]> | null } {
  const [agents, setAgents] = useState<Read<{ id: string; name: string }[]> | null>(null);
  const [permissions, setPermissions] = useState<Read<Permission[]> | null>(null);
  const asked = useRef({ agents: false, permissions: false });
  useEffect(() => {
    if (!open) return;
    if (!asked.current.agents) {
      asked.current.agents = true;
      void readAgents().then((r) => {
        if (r.state === "error") asked.current.agents = false;
        setAgents(r.state === "ok" ? { state: "ok", data: r.data.map((a) => ({ id: a.id, name: a.name || a.id })) } : r);
      });
    }
    if (!asked.current.permissions) {
      asked.current.permissions = true;
      void readKeyPermissions().then((r) => {
        if (r.state === "error") asked.current.permissions = false;
        setPermissions(r);
      });
    }
  }, [open]);
  return { agents, permissions };
}

/** The "Acts as" hint: why the pick is off (not available, or the read failed), that none is saved, or what binding does. */
export function actsAsHint(read: Read<{ id: string; name: string }[]> | null): string {
  if (read?.state === "unavailable") return `${unavailableText(read)} A key can still be made for any agent its permissions allow.`;
  if (read?.state === "error") return `The saved agents could not be read: ${read.message}`;
  if (read?.state === "ok" && read.data.length === 0) return "No agent is saved yet.";
  return "A bound key starts only that agent's runs.";
}

/** The keys, asked for only by who may read them: a refused read goes on the audit trail. */
export function ApiKeys() {
  const { session, loaded } = useSession();
  if (!loaded) return <p className="px-4 py-3 text-[12.5px] text-faint">Reading the keys…</p>;
  if (session && !readsIdentity(session)) return <p className="px-4 py-3 text-[12.5px] text-dim">Only an access admin or an auditor can see the API keys.</p>;
  return <KeysHeld />;
}

function KeysHeld() {
  /** The key being bound to an app, so it may ask that app's access checks (the doors answer 403 "not_bound" until then). */
  const [binding, setBinding] = useState<{ id: string; name: string } | null>(null);
  const [list, setList] = useState<KeyList | null>(null);
  const [listError, setListError] = useState("");
  const [name, setName] = useState("");
  const [agent, setAgent] = useState("");
  const [picked, setPicked] = useState<string[]>(DEFAULT_PERMISSIONS);
  /** Days the key is to live; blank asks for the deployment's longest lifetime. */
  const [days, setDays] = useState("");
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState("");
  const [minted, setMinted] = useState<(MintedKey & { expires_at?: string | null }) | null>(null);
  /** The mint dialog is open; `justMinted` once it has minted, when it shows the key instead of the form. */
  const [minting, setMinting] = useState(false);
  const [justMinted, setJustMinted] = useState(false);
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState<KeyRow | null>(null);
  const pickers = useMintPickers(minting);
  const agents = pickers.agents?.state === "ok" ? pickers.agents.data : null;
  const permissions = pickers.permissions?.state === "ok" ? pickers.permissions.data : null;
  const permissionsError = pickers.permissions?.state === "error" ? pickers.permissions.message : pickers.permissions?.state === "unavailable" ? unavailableText(pickers.permissions) : "";
  const [revokeBusy, setRevokeBusy] = useState(false);
  const [revokeNote, setRevokeNote] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  // One clock reading per mount: "3m ago" must not move while the panel is open.
  const [now] = useState(() => Date.now());

  const load = useCallback(() => {
    listKeys()
      .then((k) => {
        setList(k);
        setListError("");
      })
      .catch((e) => setListError((e as Error).message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  /** The longest lifetime this deployment allows now, as the key list answers it; unknown until the list is read. */
  const maxDays = (list as { max_lifetime_days?: unknown } | null)?.max_lifetime_days;
  const lifetime = days.trim() ? Number(days.trim()) : undefined;
  const lifetimeProblem = lifetime === undefined ? "" : !Number.isInteger(lifetime) || lifetime < 1 ? "A whole number of days, 1 or more." : "";

  const mint = async () => {
    if (!name.trim() || busy || lifetimeProblem) return;
    setBusy(true);
    setRefused("");
    try {
      // With the permission list unread, nothing is sent and the platform mints its default.
      const m = await mintKey(name.trim(), agent || null, permissions ? picked : undefined, lifetime);
      setMinted(m);
      setJustMinted(true);
      setCopied(false);
      setName("");
      setAgent("");
      setDays("");
      setPicked(DEFAULT_PERMISSIONS);
      load();
    } catch (e) {
      setRefused((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    if (!revoking || revokeBusy) return;
    setRevokeBusy(true);
    const k = revoking;
    try {
      await revokeKey(k.id);
      setRevokeNote({ tone: "ok", text: `${k.name} (${k.prefix}…) is revoked.` });
      load();
    } catch (e) {
      setRevokeNote({ tone: "err", text: `${k.name} was not revoked: ${(e as Error).message}` });
    } finally {
      setRevokeBusy(false);
      setRevoking(null);
    }
  };

  const keys: KeyRow[] = list?.keys ?? [];
  /** A key past its expiry is refused already, revoked or not. */
  const expired = (k: KeyRow) => Boolean(k.expires_at) && Date.parse(k.expires_at!) <= now;
  const until = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "");
  const toggle = (p: string, on: boolean) => setPicked((cur) => (on ? [...new Set([...cur, p])] : cur.filter((x) => x !== p)));
  const agentName = (id: string | null | undefined) => (id ? (agents?.find((a) => a.id === id)?.name ?? id) : "");

  /** The key just minted, shown this once. Dismissing it also closes the dialog. */
  const keptIt = () => {
    setMinted(null);
    setMinting(false);
  };
  const shownOnce = minted && (
    <div className="flex flex-col gap-2 border-b border-line bg-warn/5 px-4 py-3" role="status">
      <span className="flex flex-wrap items-center gap-2">
        <Status tone="warn">Copy it now</Status>
        <span className="text-[12.5px] font-medium text-fg">{minted.name} is ready. This is the only time its key can be seen.</span>
      </span>
      <span className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 grow rounded-sm border border-line bg-surface px-2 py-1.5 font-mono text-[12px] break-all text-fg" data-minted-key>
          <HiddenSecret value={minted.key} label="the key" />
        </span>
        <Button
          size="sm"
          variant="solid"
          tone="ink"
          onClick={() =>
            void navigator.clipboard
              ?.writeText(minted.key)
              .then(() => setCopied(true))
              .catch(() => setCopied(false))
          }
        >
          {copied ? "Copied" : "Copy"}
        </Button>
        <Button size="sm" variant="solid" tone="neutral" onClick={keptIt}>
          {copied ? "Done" : "I have kept it"}
        </Button>
      </span>
      <span className="text-[11.5px] leading-[1.5] text-dim">
        Send it as Authorization: Bearer &lt;key&gt; · prefix <Mono className="text-[11px]">{minted.prefix}</Mono>
        {minted.agent ? ` · acts as ${agentName(minted.agent)}` : ""} · expires {minted.expires_at ? until(minted.expires_at) : "—"}
      </span>
    </div>
  );

  const mintForm = (
  <form
    className="flex flex-col gap-3 p-4"
    onSubmit={(e) => {
      e.preventDefault();
      void mint();
    }}
  >
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_220px]">
      <Field label="Name" hint="What it is for.">
        <Input value={name} onChange={setName} autoComplete="off" />
      </Field>
      <Field label="Acts as" hint={actsAsHint(pickers.agents)}>
        <Pick
          aria-label="Acts as"
          value={agent}
          onChange={setAgent}
          disabled={pickers.agents?.state === "unavailable"}
          loading={pickers.agents === null}
          options={[{ value: "", label: "Any agent its permissions allow" }, ...(agents ?? []).map((a) => ({ value: a.id, label: a.name === a.id ? a.id : `${a.name} (${a.id})` }))]}
        />
      </Field>
      <Field
        label="Lifetime in days (optional)"
        hint={
          lifetimeProblem ||
          (typeof maxDays === "number"
            ? `Blank for the longest allowed: ${maxDays} day${maxDays === 1 ? "" : "s"}.`
            : "Blank for the longest this deployment allows.")
        }
      >
        <Input value={days} onChange={setDays} type="number" invalid={Boolean(lifetimeProblem)} aria-label="Lifetime in days" autoComplete="off" />
      </Field>
    </div>
    <div className="flex flex-col gap-1.5">
      <span className="text-[12.5px] font-medium text-mist">Permissions</span>
      {permissions ? (
        <span className="flex flex-col gap-1.5">
          {permissions.map((p) => (
            // What the permission lets the key do, in its own words; the permission's name is on hover.
            <span key={p.permission} title={p.permission}>
              <Checkbox label={p.means ? p.means.trim().replace(/\.$/, "") : p.permission} checked={picked.includes(p.permission)} onChange={(on) => toggle(p.permission, on)} />
            </span>
          ))}
        </span>
      ) : permissionsError ? (
        <span className="text-[11.5px] leading-[1.5] text-err">The permissions could not be read ({permissionsError}); the key gets view and run.</span>
      ) : (
        <span className="text-[11.5px] text-faint">Reading the permissions…</span>
      )}
    </div>
    <span className="flex flex-wrap items-center justify-end gap-2">
      {permissions !== null && picked.length === 0 && <span className="grow text-[11.5px] text-faint">Pick at least one permission.</span>}
      <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={() => setMinting(false)}>
        Cancel
      </Button>
      <Button
        type="submit"
        size="sm"
        variant="solid"
        tone="ink"
        permission="iam"
        loading={busy}
        disabled={!name.trim() || (permissions !== null && picked.length === 0) || Boolean(lifetimeProblem)}
        title={!name.trim() ? "Give the key a name first." : permissions !== null && picked.length === 0 ? "Pick at least one permission." : lifetimeProblem || undefined}
      >
        Mint key
      </Button>
    </span>
    {refused && <Failure what="The key was not made" message={refused} />}
  </form>
  );

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <span className="tnum min-w-0 grow text-[11.5px] text-faint">{list ? `${keys.filter((k) => !k.revoked_at && !expired(k)).length.toLocaleString("en-GB")} active` : ""}</span>
        <Button
          size="sm"
          variant="solid"
          tone="ink"
          permission="iam"
          onClick={() => {
            setJustMinted(false);
            setRefused("");
            setMinting(true);
          }}
        >
          New key
        </Button>
      </div>

      {/* ── shown in one place: in the dialog, and above the list only once the dialog is closed, so closing cannot lose it ── */}
      {minted && !(minting && justMinted) && shownOnce}

      {minting && (
        <DrillModal title={justMinted && minted ? `${minted.name} is ready` : "New key"} size="lg" onClose={() => !busy && setMinting(false)}>
          {justMinted && minted ? shownOnce : mintForm}
        </DrillModal>
      )}

      {revokeNote && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2">
          <Status tone={revokeNote.tone}>{revokeNote.tone === "err" ? "Refused" : "Done"}</Status>
          <span className="min-w-0 grow text-[12px] leading-[1.5] text-fg">{revokeNote.text}</span>
          <Button size="sm" variant="solid" tone="neutral" onClick={() => setRevokeNote(null)}>
            Dismiss
          </Button>
        </div>
      )}

      {/* ── every key ── */}
      {listError && (
        <div className="px-4 py-3">
          <Failure what="The keys could not be read" message={listError} />
        </div>
      )}
      {!list && !listError && <p className="px-4 py-3 text-[11.5px] text-faint">Reading the keys…</p>}
      {list && keys.length === 0 && <p className="px-4 py-3 text-[11.5px] text-faint">No key has been made.</p>}
      {keys.length > 0 && (
        <TableScroll stack="md" stickyFirst>
          <table className="w-full min-w-[620px] border-collapse text-left text-[12px]">
            <thead>
              <tr className="border-b border-line text-[10.5px] text-faint">
                <th className="py-2 pr-3 pl-4 font-medium">Name</th>
                <th className="px-3 py-2 font-medium">Acts as</th>
                <th className="px-3 py-2 font-medium">Made</th>
                <th className="px-3 py-2 font-medium">Last used</th>
                <th className="px-3 py-2 font-medium">Expires</th>
                <th className="px-3 py-2 font-medium">State</th>
                <th className="py-2 pr-4 pl-3" />
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => (
                <tr key={k.id} className="border-b border-line align-middle last:border-0">
                  <td data-label="" className="py-2 pr-3 pl-4">
                    <span className="flex flex-col">
                      <span className={`break-words ${k.revoked_at ? "text-dim" : "text-fg"}`}>{k.name}</span>
                      <Mono className="text-[10.5px] whitespace-nowrap text-faint">
                        {k.prefix}… · {k.id}
                      </Mono>
                    </span>
                  </td>
                  <td className="px-3 py-2 text-dim">{k.agent ? <Tag>{agentName(k.agent)}</Tag> : "any agent"}</td>
                  <td className="tnum px-3 py-2 whitespace-nowrap text-dim" title={new Date(k.created_at).toLocaleString("en-GB")}>
                    {ago(k.created_at, now)}
                  </td>
                  <td className="tnum px-3 py-2 whitespace-nowrap text-dim" title={k.last_used ? new Date(k.last_used).toLocaleString("en-GB") : undefined}>
                    {k.last_used ? ago(k.last_used, now) : <span className="text-faint">never</span>}
                  </td>
                  <td className="tnum px-3 py-2 whitespace-nowrap text-dim" title={k.expires_at ? "Its own expiry, or its minting plus the longest lifetime this deployment allows now, whichever is first" : undefined}>
                    {k.expires_at ? until(k.expires_at) : <span className="text-faint">not said</span>}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {k.revoked_at ? (
                      <Status tone="neutral">revoked {ago(k.revoked_at, now)}</Status>
                    ) : expired(k) ? (
                      <span title="Past its expiry: every request presenting it is refused.">
                        <Status tone="warn">expired</Status>
                      </span>
                    ) : (
                      <Status tone="ok">active</Status>
                    )}
                  </td>
                  <td data-label="" className="py-2 pr-4 pl-3 text-right">
                    {!k.revoked_at && !expired(k) && (
                      <span className="inline-flex flex-wrap justify-end gap-1.5">
                        <Button size="sm" variant="solid" tone="neutral" permission="iam" onClick={() => setBinding(k)}>
                          Let it ask about access
                        </Button>
                        <Button size="sm" variant="solid" tone="err" permission="iam" onClick={() => setRevoking(k)}>
                          Revoke
                        </Button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}

      {binding && (
        <BindDialog
          keyRef={`api_key:${binding.id}`}
          keyName={binding.name}
          onClose={() => setBinding(null)}
          onDone={(text) => {
            setBinding(null);
            setRevokeNote({ tone: "ok", text });
          }}
        />
      )}
      {revoking && (
        <Dialog modal tone="err" cancel="Cancel" confirm="Revoke key" title={`Revoke ${revoking.name}?`} loading={revokeBusy} onConfirm={revoke} onClose={() => !revokeBusy && setRevoking(null)}>
          <span>
            Anything using <Mono className="text-[11.5px]">{revoking.prefix}…</Mono> is refused; it cannot be restored.
          </span>
        </Dialog>
      )}
    </div>
  );
}
