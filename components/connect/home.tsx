"use client";

import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { readMine, said, type MyApp } from "@/lib/api/connect";
import { mayAdd } from "@/lib/may-add";
import { useSession } from "@/lib/use-session";
import { Button, Card, CardHead, ChoiceRow, Chevron, onChoiceKeys } from "../kit/primitives";
import { MoreButton, SearchDialog, matches } from "../kit/SearchDialog";
import { Page, TopBar, UserChipFace } from "../kit/TopBar";
import { AppPage } from "./app-page";
import { Loading } from "./connect";
import { Failed, SMALL } from "./parts";
import { refOf } from "./words";

/* Loaded when it is opened: it links back to these pages. */
const AddStart = dynamic(() => import("../onboarding/add-tool").then((m) => m.AddStart), { ssr: false });
const AddToolButton = dynamic(() => import("../onboarding/add-tool").then((m) => m.AddToolButton), { ssr: false });
const AskedFor = dynamic(() => import("../add/asked-for").then((m) => m.AskedFor), { ssr: false });

export const connectHref = (reference: string) => `/connect/${encodeURIComponent(reference)}`;

/**
 * What a person who holds no role sees when they are on an app's team: that app's own page and nothing of the console. The
 * shell shows it in place of its own frame (`fallback` is the no-access screen, for someone on no team who may not add an app either).
 * Who may open what is the service's decision on every request; this only chooses the screen.
 */
export function TeamHome({ name, signOut, canSignOut, fallback }: { name: string; signOut: () => void; canSignOut: boolean; fallback: ReactNode }) {
  const pathname = usePathname() || "/";
  const { session } = useSession();
  const adds = mayAdd(session);
  const [mine, setMine] = useState<{ apps: MyApp[] | null; error: string }>({ apps: null, error: "" });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    readMine().then(
      (apps) => live && setMine({ apps, error: "" }),
      (e: unknown) => live && setMine({ apps: null, error: said(e) }),
    );
    return () => {
      live = false;
    };
  }, [tick]);
  if (mine.apps && !mine.apps.length && !adds) return <>{fallback}</>;
  const asked = pathname.startsWith("/connect/") ? refOf(pathname.slice("/connect/".length)) : "";
  const apps = mine.apps ?? [];
  const at = asked || (apps.length === 1 ? apps[0].ref : "");
  // Links use the listed use case's id; the list holds the id of the agent that runs it.
  const app = apps.find((a) => a.ref === at) ?? apps.find((a) => a.use_case === at);
  return (
    <main style={{ height: "100dvh", overflowY: "auto", background: "var(--ar-page)" }}>
      <div style={{ maxWidth: 920, margin: "0 auto", padding: "0 20px 40px", display: "flex", flexDirection: "column" }}>
        <Page
          label="Connect"
          gap={16}
          bar={
            <TopBar
              homeHref="/connect"
              // An app people only sign in to runs nothing, so its team has no runs to open.
              sections={apps.some((a) => !a.no_agent && !a.ref.startsWith("app:")) ? [{ label: "Your apps", href: "/connect", current: true }, { label: "Runs", href: "/runs", current: false }] : undefined}
              user={<UserChipFace name={name} />}
              action={
                canSignOut ? (
                  <Button h={32} onClick={signOut}>
                    Sign out
                  </Button>
                ) : undefined
              }
            />
          }
        >
          {!mine.apps && !mine.error && <Loading />}
          {mine.error && (
            <Card style={{ padding: "14px 18px", display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 10 }}>
              <Failed>Your apps could not be read. {mine.error}</Failed>
              <Button h={32} onClick={() => setTick((t) => t + 1)}>
                Try again
              </Button>
            </Card>
          )}
          {mine.apps && (
            <>
              <Title title={app ? app.name : at ? "Connect" : "Your apps"} sub={app?.no_agent ? "Not added to Saros yet. Add it, then copy its values and test it." : app ? `${app.kind}. Everything it needs to work with Saros.` : at ? "" : apps.length ? "Pick an app to connect it, or to see what it did." : "You have no app yet."} />
              {adds && <AddAnother first={!apps.length || app?.no_agent === true} onAdded={() => setTick((t) => t + 1)} />}
              {/* The owner of a listed use case may add its tool without any role in Saros; it draws nothing for anyone else. */}
              {!adds && <AddToolButton primary={!app || app.no_agent === true} onAdded={() => setTick((t) => t + 1)} />}
              {adds && <AskedFor tick={tick} shown={apps.map((a) => a.ref)} onChanged={() => setTick((t) => t + 1)} />}
              {apps.length > 1 && <Pick apps={apps} at={app?.ref ?? at} />}
              {at && !app?.no_agent && <AppPage key={at} reference={at} name={app?.name ?? "this app"} />}
            </>
          )}
        </Page>
      </div>
    </main>
  );
}

/** For whoever may add an app or ask to: the first one is the next step here, one more is a quiet button. */
function AddAnother({ first, onAdded }: { first: boolean; onAdded: () => void }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState("");
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
      <Button variant={first ? "primary" : "ghost"} h={32} onClick={() => setOpen(true)}>
        {first ? "Add your app" : "Add another app"}
      </Button>
      {done && (
        <span role="status" style={SMALL}>
          {done}
        </span>
      )}
      {open && (
        <AddStart
          onClose={() => setOpen(false)}
          onDone={(text) => {
            setOpen(false);
            setDone(text);
            onAdded();
          }}
        />
      )}
    </div>
  );
}

export function Title({ title, sub }: { title: string; sub: string }) {
  return (
    <div>
      <h1 style={{ margin: 0, fontSize: 26, fontWeight: 600, letterSpacing: "-0.02em", lineHeight: 1.25, overflowWrap: "anywhere" }}>{title}</h1>
      {sub && <p style={{ ...SMALL, marginTop: 4 }}>{sub}</p>}
    </div>
  );
}

/** The apps a person is on the team of: up to five in place, the rest behind More. */
function Pick({ apps, at }: { apps: MyApp[]; at: string }) {
  const router = useRouter();
  const [more, setMore] = useState(false);
  const go = (reference: string) => {
    setMore(false);
    router.push(connectHref(reference));
  };
  const first = [...apps.filter((a) => a.ref === at), ...apps.filter((a) => a.ref !== at)].slice(0, 5);
  const found = (q: string) => apps.filter((a) => matches(q, a.name, a.kind));
  const rows = (list: MyApp[]) => (
    <div role="radiogroup" aria-label="Your apps" onKeyDown={(e) => onChoiceKeys(e, list.map((a) => ({ key: a.ref, available: true })), at || null, go)}>
      {list.map((a, i) => (
        <ChoiceRow key={a.ref} dataKey={a.ref} on={a.ref === at} tabbable={a.ref === at || (!list.some((x) => x.ref === at) && i === 0)} onPick={() => go(a.ref)} title={<span style={{ whiteSpace: "normal", overflowWrap: "anywhere" }}>{a.name}</span>} sub={a.kind} value={<Chevron />} />
      ))}
    </div>
  );
  return (
    <Card as="section">
      <CardHead title="Your apps" />
      {rows(first)}
      {apps.length > 5 && <MoreButton onClick={() => setMore(true)}>More apps ({apps.length - 5})</MoreButton>}
      {more && (
        <SearchDialog title="Your apps" label="Search your apps" placeholder="Search by name" count={(q) => ({ shown: found(q).length, total: apps.length })} onClose={() => setMore(false)} onEnter={(q) => found(q)[0] && go(found(q)[0].ref)}>
          {(q) => rows(found(q))}
        </SearchDialog>
      )}
    </Card>
  );
}
