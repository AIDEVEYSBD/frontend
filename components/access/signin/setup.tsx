"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Mono, Tag, useGate } from "../../ui";
import { Field, Input } from "../../forms";
import { Pick } from "../../select";
import { DrillModal } from "../../drill";
import { CopyButton } from "../../code";
import {
  activateSignIn,
  checkSignIn,
  readSignIn,
  revertSignIn,
  saveSignInDraft,
  signInTestPath,
  SIGNIN_RECOVERY_PATH,
  type Read,
  type SignInActivated,
  type SignInConfig,
  type SignInForm,
  type SignInPaste,
  type SignInStatus,
} from "@/lib/api/access-ui";
import { AccessPage, Answered, Fact, Problem, useRead } from "../parts";
import { CheckLines } from "../directory/status";
import { ReadOnlyLine } from "../sso/clients";

/**
 * IAM -> Sign-in: Saros's own Entra sign-in in four guided steps (addenda/sso-broker.md §9, §10): connect the app registration,
 * add the values Saros computed in Entra, test the draft by signing in with it, activate. The secret is write-only; a field the
 * deployment sets is shown locked; the recovery sign-in for the administrators the deployment names is always one click away.
 */

/**
 * The message the test window sends back once the service has sent it to `/iam/sign-in?tested=ok` (a passed test only). It names
 * the draft the window was opened to test: `{ type: TESTED_MESSAGE, draft }`.
 */
export const TESTED_MESSAGE = "saros-signin-tested";
/** The same word on a same-origin channel, for when Entra's pages leave the test window without its opener. */
export const TESTED_CHANNEL = "saros-signin-test";

/** RW-94: Entra omits `auth_time` unless asked; without it freshness is measured from Saros's own session start. */
export const AUTH_TIME_LINE = "Recommended: add the optional claim auth_time to the ID token (Token configuration), so sign-in freshness is exact.";

export const CREDENTIALS: { value: SignInForm["credential"]; label: string }[] = [
  { value: "secret", label: "Client secret" },
  { value: "google-workload-identity", label: "Federated credential (Google workload identity, no secret)" },
];

export type TestState = "untested" | "waiting" | "passed";

/**
 * Whether a message is the test window's word that the test this page is waiting for passed (W3-access-ui-V1-01, V2-04): same
 * origin, our message, a test open, and either the message names that draft (the test window learnt it from the copy of this tab's
 * storage it was opened with), or it names none and comes from the very window this page opened. Any other tab that loads
 * `?tested=ok` holds no such copy and is not that window, so it passes nothing.
 */
export function testPassedBy(
  e: { origin: string; data: unknown; source?: unknown },
  origin: string,
  waitingFor: string | null,
  opened: unknown = null,
): boolean {
  if (!waitingFor || e.origin !== origin) return false;
  const d = e.data as { type?: unknown; draft?: unknown } | null;
  if (!d || typeof d !== "object" || d.type !== TESTED_MESSAGE) return false;
  if (d.draft === waitingFor) return true;
  return d.draft == null && opened != null && e.source === opened;
}

/**
 * What step 3 shows. When the service says whether this person's test of the draft passed (`tested_by_you`), that decides: a word
 * from a test window then only asks the page to read the service again, and while the service has no pass the step waits. When the
 * service does not say, the page goes by the test it started itself.
 */
export function shownTest(test: TestState, testedByYou: boolean | null | undefined): TestState {
  if (testedByYou === true) return "passed";
  if (testedByYou === false) return test === "untested" ? "untested" : "waiting";
  return test;
}

/** The one line under "Test sign-in". A closed window is never a pass: only the service's redirect to `?tested=ok` is. */
export function testLine(state: TestState, draft: SignInConfig | null): string {
  if (!draft) return "Save a draft first.";
  if (state === "passed") return "The test sign-in passed for this draft. Activate it.";
  if (state === "waiting") return "Finish signing in in the test window. If it shows an error, fix the step it names and test again.";
  return "Sign in with this draft as yourself; activating needs a passed test.";
}

/** What a finished activation says. */
export function activatedLine(a: SignInActivated): string {
  return a.kind === "pending" ? `Waiting for another platform admin (request ${a.request_id}).` : "Active. The next sign-in uses it.";
}

export function configText(c: SignInConfig): string {
  const how = c.credential === "secret" ? (c.secret_set ? "client secret stored" : "no secret stored") : "federated credential";
  return `tenant ${c.tenant_id}, client ${c.client_id}, ${how}`;
}

/**
 * Where the page keeps, for one tab, the draft a test was started for: `{"draft": id, "at": ms}`. Test sign-in writes it just before
 * the test window opens (the window starts with a copy of this tab's storage), then drops it from this tab; when the popup is blocked
 * the test leaves in this tab and the entry stays for the way back. Never a secret.
 */
export const TEST_IN_TAB_KEY = "saros-signin-test-in-tab";
/** How long a started test may take to come back; an older entry is stale (an Entra sign-in takes a minute or two). */
export const TEST_IN_TAB_TTL_MS = 15 * 60 * 1000;

type TestStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Test sign-in writes the draft it starts a test for, with the time. */
export function storeTestInTab(storage: TestStorage, draft: string, now: number): void {
  storage.setItem(TEST_IN_TAB_KEY, JSON.stringify({ draft, at: now }));
}

/**
 * The draft a test came back for: `?tested=ok` counts only when this tab (or the test window, through its copy) holds the entry
 * Test sign-in wrote, and it is not stale. An address typed or pasted with `?tested=ok` is no pass (W3-access-ui-V1-01).
 */
export function returnedDraftOf(search: string, stored: string | null, now: number): string | null {
  if (new URLSearchParams(search).get("tested") !== "ok" || !stored) return null;
  let entry: unknown;
  try {
    entry = JSON.parse(stored);
  } catch {
    return null;
  }
  const { draft, at } = (entry ?? {}) as { draft?: unknown; at?: unknown };
  if (typeof draft !== "string" || !draft || typeof at !== "number") return null;
  return at <= now && now - at <= TEST_IN_TAB_TTL_MS ? draft : null;
}

/**
 * What the sign-in page does with this tab's entry each time it is shown (W3-access-ui-V2-04): it reads the entry and removes it,
 * whatever the address says, so a test that came back without `?tested=ok`, or was left, leaves nothing for a later address to use.
 * `draft` is the draft whose test passed, or null.
 */
export function takeTestReturn(search: string, storage: TestStorage, now: number): { tested: boolean; draft: string | null } {
  const stored = storage.getItem(TEST_IN_TAB_KEY);
  storage.removeItem(TEST_IN_TAB_KEY);
  const tested = new URLSearchParams(search).get("tested") === "ok";
  return { tested, draft: tested ? returnedDraftOf(search, stored, now) : null };
}

export function SignInView() {
  const { read, reload } = useRead(() => readSignIn());
  const [returnedFor, setReturnedFor] = useState<string | null>(null);
  useEffect(() => {
    if (typeof window === "undefined") return;
    // Shown again from the back-forward cache (Back from Entra without finishing): no mount, so the entry is dropped here.
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) window.sessionStorage.removeItem(TEST_IN_TAB_KEY);
    };
    window.addEventListener("pageshow", onShow);
    const { tested, draft: back } = takeTestReturn(window.location.search, window.sessionStorage, Date.now());
    if (!tested) return () => window.removeEventListener("pageshow", onShow);
    // The address loses ?tested=ok at once, so a reload or a copied link never reads as a pass.
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.hash);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from this tab's own storage after it mounts
    setReturnedFor(back);
    let told = false;
    if (back && typeof BroadcastChannel !== "undefined") {
      const ch = new BroadcastChannel(TESTED_CHANNEL);
      ch.postMessage({ type: TESTED_MESSAGE, draft: back });
      ch.close();
      told = true;
    }
    // The opener accepts a message naming no draft only from the window it opened itself (testPassedBy).
    if (window.opener && window.opener !== window) {
      window.opener.postMessage({ type: TESTED_MESSAGE, draft: back }, window.location.origin);
      told = true;
    }
    // A window this page's opener opened closes; one the browser opened as a full page (popup blocked) stays and says it passed.
    if (told && (window.opener || window.name === "saros-signin-test")) window.close();
    return () => window.removeEventListener("pageshow", onShow);
  }, []);
  return (
    <AccessPage title="Sign-in" line="How people sign in to Saros with Microsoft Entra ID.">
      <ReadOnlyLine />
      <SignInBody read={read} reload={reload} returnedFor={returnedFor} />
    </AccessPage>
  );
}

export function SignInBody({ read, reload, returnedFor = null }: { read: Read<SignInStatus> | null; reload: () => void; returnedFor?: string | null }) {
  return (
    <Answered read={read} what="The sign-in settings could not be read">
      {(s) => <SignInSteps status={s} reload={reload} returnedFor={returnedFor} />}
    </Answered>
  );
}

export function SignInSteps({ status, reload, returnedFor = null }: { status: SignInStatus; reload: () => void; returnedFor?: string | null }) {
  const backFor = (id: string | null) => !!id && !!status.draft && id === status.draft.id;
  const [test, setTest] = useState<TestState>(backFor(returnedFor) ? "passed" : "untested");
  const [seenReturn, setSeenReturn] = useState(returnedFor);
  if (seenReturn !== returnedFor) {
    setSeenReturn(returnedFor);
    if (backFor(returnedFor)) setTest("passed");
  }
  const [checking, setChecking] = useState<"active" | "draft" | null>(null);
  const waiting = useRef<string | null>(null);
  const opened = useRef<Window | null>(null);
  const reloadRef = useRef(reload);
  useEffect(() => {
    reloadRef.current = reload;
  }, [reload]);
  const draft = status.draft;
  const shown = shownTest(test, draft?.tested_by_you);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (testPassedBy(e, window.location.origin, waiting.current, opened.current)) {
        waiting.current = null;
        opened.current = null;
        setTest("passed");
        // Read the service again: where it says tested_by_you, its record decides what step 3 shows.
        reloadRef.current();
      }
    };
    window.addEventListener("message", on);
    const ch = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(TESTED_CHANNEL) : null;
    // A channel carries only this origin's messages, and has no source window: only a message naming the draft can pass.
    if (ch) ch.onmessage = (e) => on(new MessageEvent("message", { data: e.data, origin: window.location.origin }));
    return () => {
      window.removeEventListener("message", on);
      ch?.close();
    };
  }, []);
  const startTest = () => {
    if (!draft) return;
    waiting.current = draft.id;
    setTest("waiting");
    // Written before the window opens, so the window's copy of this tab's storage names the draft it tests.
    storeTestInTab(window.sessionStorage, draft.id, Date.now());
    const w = window.open(signInTestPath(draft.id), "saros-signin-test", "popup,width=520,height=680");
    if (w) {
      opened.current = w;
      window.sessionStorage.removeItem(TEST_IN_TAB_KEY);
      return;
    }
    window.location.assign(signInTestPath(draft.id));
  };
  return (
    <div className="flex flex-col gap-4" data-signin>
      <CurrentCard status={status} onCheck={() => setChecking("active")} onReverted={reload} />
      <Step n={1} title="Connect your Entra app registration" done={!!draft || !!status.active}>
        <ConnectForm
          status={status}
          onSaved={() => {
            // A new draft: a word still on its way about the old one passes nothing.
            waiting.current = null;
            opened.current = null;
            setTest("untested");
            reload();
          }}
        />
      </Step>
      <Step n={2} title="Add these in Entra" done={false}>
        <PasteValues paste={status.paste} credential={draft?.credential ?? status.active?.credential ?? "secret"} />
      </Step>
      <Step n={3} title="Test sign-in" done={shown === "passed"}>
        <p className="text-[12.5px] text-dim" data-test-line>
          {testLine(shown, draft)}
        </p>
        <span className="flex flex-wrap gap-2">
          <Button size="sm" variant="solid" tone="ink" permission="iam" disabled={!draft} onClick={startTest}>
            Test sign-in
          </Button>
          <Button size="sm" variant="solid" tone="neutral" permission="iam" disabled={!draft} onClick={() => setChecking("draft")}>
            Check connection
          </Button>
        </span>
      </Step>
      <Step n={4} title="Activate" done={!!status.active && !draft}>
        <ActivateRow draft={draft} onDone={reload} />
      </Step>
      <RecoveryLine status={status} />
      {checking && <SignInCheckDialog config={checking} onClose={() => setChecking(null)} />}
    </div>
  );
}

function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4 elev-1" data-step={n} data-step-done={done ? "yes" : "no"}>
      <h2 className="flex items-center gap-2 text-[13px] font-semibold text-fg">
        <span className="text-faint">{n}.</span> {title}
        {done && <Tag tone="ok">Done</Tag>}
      </h2>
      {children}
    </section>
  );
}

export function CurrentCard({ status, onCheck, onReverted }: { status: SignInStatus; onCheck: () => void; onReverted: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const revert = async () => {
    setBusy(true);
    const r = await revertSignIn();
    setBusy(false);
    if (r.state === "ok") onReverted();
    else setProblem(r.state === "error" ? r.message : "Revert is not available on this service yet.");
  };
  return (
    <section className="flex flex-col gap-1 rounded-lg border border-line bg-surface p-4 elev-1" data-current>
      <Fact k="In use">
        <span data-in-use>{status.active ? configText(status.active) : status.environment.on ? "Your deployment's own settings." : "Not set up."}</span>
      </Fact>
      {status.draft && (
        <Fact k="Draft">
          <span data-draft>{configText(status.draft)}</span>
        </Fact>
      )}
      {status.previous && (
        <Fact k="Previous">
          <span data-previous>{configText(status.previous)}</span>
        </Fact>
      )}
      <p className="text-[11.5px] text-faint" data-proven>
        {status.proven}
      </p>
      {problem && <Problem message={problem} />}
      <span className="flex flex-wrap gap-2 pt-1">
        <Button size="sm" variant="solid" tone="neutral" permission="iam" onClick={onCheck}>
          Check connection
        </Button>
        {status.previous && (
          <Button size="sm" variant="solid" tone="err" permission="iam" loading={busy} onClick={revert}>
            Revert to previous
          </Button>
        )}
      </span>
    </section>
  );
}

/** Step 1. The secret field starts empty every time and is never filled from an answer (none carries it). */
export function ConnectForm({ status, onSaved }: { status: SignInStatus; onSaved: (p: SignInPaste) => void }) {
  const base = status.draft ?? status.active;
  const [f, setF] = useState<SignInForm>({
    tenant_id: base?.tenant_id ?? "",
    client_id: status.locked.client_id?.value ?? base?.client_id ?? "",
    credential: base?.credential === "google-workload-identity" ? "google-workload-identity" : "secret",
    client_secret: "",
  });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ field: string | null; message: string } | null>(null);
  /** Without `iam` step 1 is the stored values as text: no field to fill, no secret input (W3-access-ui-V3-01). */
  const gate = useGate("iam");
  const set = (p: Partial<SignInForm>) => setF((x) => ({ ...x, ...p }));
  const save = async () => {
    setBusy(true);
    const r = await saveSignInDraft(f, status.locked);
    setBusy(false);
    if (r.state === "ok") {
      set({ client_secret: "" });
      setProblem(null);
      onSaved(r.data.paste);
      return;
    }
    if (r.state === "unavailable") return setProblem({ field: null, message: "Saving a draft is not available on this service yet." });
    const field = r.body && typeof (r.body as { field?: unknown }).field === "string" ? ((r.body as { field: string }).field) : null;
    setProblem({ field, message: r.message });
  };
  const at = (name: string) => (problem && problem.field === name ? problem.message : undefined);
  if (gate.off) return <ConnectFacts status={status} />;
  return (
    <div className="flex flex-col gap-3" data-connect>
      <Field label="Directory (tenant) ID" error={at("tenant_id")}>
        <Input value={f.tenant_id} onChange={(v) => set({ tenant_id: v })} mono aria-label="Directory (tenant) ID" />
      </Field>
      <Locked status={status} name="client_id" label="Application (client) ID">
        <Field label="Application (client) ID" error={at("client_id")}>
          <Input value={f.client_id} onChange={(v) => set({ client_id: v })} mono aria-label="Application (client) ID" />
        </Field>
      </Locked>
      {status.locked.issuer && <Locked status={status} name="issuer" label="Issuer" />}
      <Field label="Credential" error={at("credential")}>
        <Pick value={f.credential} onChange={(v) => set({ credential: v as SignInForm["credential"] })} options={CREDENTIALS} aria-label="Credential" />
      </Field>
      {f.credential === "secret" && (
        <Field label="Client secret" error={at("client_secret")}>
          <Input
            type="password"
            value={f.client_secret}
            onChange={(v) => set({ client_secret: v })}
            placeholder={status.draft?.secret_set || status.active?.secret_set ? "A secret is stored; type a new one to replace it" : "Stored in the vault, never shown again"}
            aria-label="Client secret"
          />
        </Field>
      )}
      {problem && !["tenant_id", "client_id", "credential", "client_secret"].includes(problem.field ?? "") && <Problem message={problem.message} />}
      <span className="flex justify-end">
        <Button size="sm" variant="solid" tone="ink" permission="iam" loading={busy} onClick={save}>
          Save draft
        </Button>
      </span>
    </div>
  );
}

/**
 * Step 1 for a reader without `iam`: the draft's values (or the active ones) as text, a locked field as the deployment sets it, and
 * Save draft off with its reason. The secret is never an input here; only whether one is stored is said.
 */
export function ConnectFacts({ status }: { status: SignInStatus }) {
  const base = status.draft ?? status.active;
  const credential = CREDENTIALS.find((c) => c.value === base?.credential)?.label ?? base?.credential ?? "";
  const save = (
    <span className="flex justify-end pt-2">
      <Button size="sm" variant="solid" tone="ink" permission="iam">
        Save draft
      </Button>
    </span>
  );
  // Nothing saved in Saros: only what the deployment sets is known, so no field is drawn as "not set" (the card above says what is in use).
  if (!base)
    return (
      <div className="flex flex-col gap-1" data-connect data-connect-read-only>
        {status.locked.client_id && <Locked status={status} name="client_id" label="Application (client) ID" />}
        {status.locked.issuer && <Locked status={status} name="issuer" label="Issuer" />}
        <p className="text-[12px] text-dim" data-connect-none>
          No app registration is saved in Saros yet.
        </p>
        {save}
      </div>
    );
  return (
    <div className="flex flex-col gap-1" data-connect data-connect-read-only>
      <Fact k="Directory (tenant) ID">
        <Mono className="text-[12px] break-all">{base.tenant_id}</Mono>
      </Fact>
      <Locked status={status} name="client_id" label="Application (client) ID">
        <Fact k="Application (client) ID">
          <Mono className="text-[12px] break-all">{base.client_id}</Mono>
        </Fact>
      </Locked>
      {status.locked.issuer && <Locked status={status} name="issuer" label="Issuer" />}
      <Fact k="Credential">
        <span className="text-[12px]">{credential}</span>
      </Fact>
      {base.credential === "secret" && (
        <Fact k="Client secret">
          <span className="text-[12px] text-dim">{base.secret_set ? "Stored; never shown." : "None stored."}</span>
        </Fact>
      )}
      {save}
    </div>
  );
}

/** A field the deployment sets: its value, read-only, and the setting that sets it. Children render only when it is not locked. */
export function Locked({ status, name, label, children }: { status: SignInStatus; name: string; label: string; children?: React.ReactNode }) {
  const l = status.locked[name];
  if (!l) return <>{children}</>;
  return (
    <Fact k={label}>
      <span className="flex flex-wrap items-center gap-2" data-locked={name}>
        <Mono className="text-[12px] break-all">{l.value}</Mono>
        <span className="cursor-help text-[11.5px] text-faint underline decoration-dotted underline-offset-2" title={`Setting: ${l.setting}`}>
          {l.source[0]?.toUpperCase()}
          {l.source.slice(1)}
        </span>
      </span>
    </Fact>
  );
}

/** Step 2: every value with a Copy button, as the service computed it. */
export function PasteValues({ paste, credential }: { paste: SignInPaste; credential: string }) {
  return (
    <div className="flex flex-col gap-1" data-paste>
      <CopyFact k="Redirect URI (Web)" v={paste.redirect_uri} />
      <CopyFact k="Front-channel logout URL" v={paste.logout_url} />
      {paste.permissions.map((p) => (
        <Fact key={p.permission} k={`${p.api} (${p.type})`}>
          <span className="flex flex-wrap items-center gap-2" data-permission={p.permission}>
            <Mono className="text-[12px]">{p.permission}</Mono>
            <CopyButton text={p.permission} />
            <span className="text-[11.5px] text-faint">
              {p.why}
              {p.consent === "admin" ? "; needs admin consent" : ""}
            </span>
          </span>
        </Fact>
      ))}
      {credential === "google-workload-identity" && paste.federated_credential && (
        <>
          <CopyFact k="Federated issuer" v={paste.federated_credential.issuer} />
          <CopyFact k="Federated audience" v={paste.federated_credential.audience} />
          <Fact k="Federated subject">
            <span className="text-[12px] text-dim" data-fed-subject>
              {paste.federated_credential.subject}
            </span>
          </Fact>
        </>
      )}
      <p className="pt-1 text-[11.5px] text-faint" data-auth-time>
        {AUTH_TIME_LINE}
      </p>
    </div>
  );
}

function CopyFact({ k, v }: { k: string; v: string }) {
  return (
    <Fact k={k}>
      <span className="flex flex-wrap items-center gap-2" data-copy-value={k}>
        <Mono className="text-[12px] break-all">{v || "—"}</Mono>
        {v && <CopyButton text={v} />}
      </span>
    </Fact>
  );
}

/** Step 4. A refusal (not tested, nothing to activate, no recovery path) is shown in the service's words. */
export function ActivateRow({ draft, onDone }: { draft: SignInConfig | null; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const activate = async () => {
    if (!draft) return;
    setBusy(true);
    const r = await activateSignIn(draft.id);
    setBusy(false);
    if (r.state === "ok") {
      setLine({ tone: "ok", text: activatedLine(r.data) });
      if (r.data.kind === "active") onDone();
    } else setLine({ tone: "err", text: r.state === "error" ? r.message : "Activating is not available on this service yet." });
  };
  return (
    <div className="flex flex-col gap-2" data-activate>
      {line && (line.tone === "err" ? <Problem message={line.text} /> : <p className="text-[12.5px] text-fg" data-activated>{line.text}</p>)}
      <span className="flex">
        <Button size="sm" variant="solid" tone="ink" permission="iam" disabled={!draft} loading={busy} onClick={activate}>
          Activate
        </Button>
      </span>
    </div>
  );
}

export function RecoveryLine({ status }: { status: SignInStatus }) {
  return (
    <p className="flex flex-wrap items-center gap-2 text-[11.5px] text-faint" data-recovery>
      <span>{status.recovery_available ? status.recovery : "No recovery sign-in: the deployment names no platform administrator by Entra object id."}</span>
      {status.recovery_available && (
        <a className="focusable rounded-md bg-ink px-2 py-1 font-medium text-on-ink" href={SIGNIN_RECOVERY_PATH} data-recovery-link>
          Recovery sign-in
        </a>
      )}
    </p>
  );
}

export function SignInCheckDialog({ config, onClose }: { config: "active" | "draft"; onClose: () => void }) {
  const { read } = useRead(() => checkSignIn(config), [config]);
  return (
    <DrillModal title={config === "draft" ? "Check the draft" : "Check the sign-in in use"} subtitle="Discovery, credential, Graph permission, clock, redirect URI." size="md" onClose={onClose}>
      <div className="flex flex-col gap-2 p-4">
        <Answered read={read} what="The check could not be run" compact>
          {(c) => <CheckLines lines={c.lines} />}
        </Answered>
      </div>
    </DrillModal>
  );
}
