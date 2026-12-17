"use client";

import { Suspense, useState } from "react";
import { PageHeader } from "../section";
import { Button } from "../kit/primitives";
import { Embedded, ViewSwitch, useView } from "../shell/views";
import { SignInView } from "./signin/setup";
import { AppSignInView } from "./sso/apps";
import { ClientDialog, SecretOnceModal } from "./sso/clients";
import { DirectoryView } from "./directory/status";
import { PickOne } from "../pick/pick";
import { Part, WizardModal } from "../pick/wizard";
import { OnboardWizard } from "../onboard/wizard";
import { useSession } from "@/lib/use-session";
import { readApps, type App, type SsoClient } from "@/lib/api/access-ui";
import { Notice, useRead } from "./parts";
import { SAROS_APP, appName } from "./people-logic";

/**
 * Single sign-on: how people sign in to Saros (what DevOps set, and its checks), the apps that sign people in through
 * Saros (each app's OpenID Connect or SAML set-up), and the directory Saros reads people and their attributes from.
 */
const VIEWS = [
  { value: "apps", label: "Apps" },
  { value: "saros", label: "Saros sign-in" },
  { value: "directory", label: "Directory" },
] as const;
type View = (typeof VIEWS)[number]["value"];
const IDS = VIEWS.map((v) => v.value) as View[];

export function SsoPage() {
  return (
    <Suspense>
      <Body />
    </Suspense>
  );
}

function Body() {
  const [view, setView] = useView<View>(IDS);
  const { can } = useSession();
  const may = can("iam");
  const [adding, setAdding] = useState(false);
  const [tick, setTick] = useState(0);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  return (
    <div className="flex w-full flex-col">
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-3 px-5 pt-7">
        <PageHeader
          title="Single sign-on"
          action={
            view === "apps" ? (
              <Button variant={may ? "primary" : "disabled"} h={32} disabled={!may} title={may ? undefined : "Needs the access admin permission."} onClick={() => setAdding(true)}>
                Add an app&rsquo;s sign-in
              </Button>
            ) : undefined
          }
        >
          How people sign in to Saros and, through Saros, to your apps.
        </PageHeader>
        <ViewSwitch label="Single sign-on" views={[...VIEWS]} value={view} onChange={setView} />
        <Notice notice={notice} onDismiss={() => setNotice(null)} />
      </div>
      <Embedded.Provider value>
        {view === "apps" && <AppSignInView key={tick} />}
        {view === "saros" && <SignInView />}
        {view === "directory" && <DirectoryView />}
      </Embedded.Provider>
      {adding && (
        <AddSignIn
          onClose={() => setAdding(false)}
          onDone={(text) => {
            setAdding(false);
            setNotice({ tone: "ok", text });
            setTick((t) => t + 1);
          }}
        />
      )}
    </div>
  );
}

/** Add an app's sign-in: pick the app (a new one goes through Onboard), then register its OpenID Connect client. */
function AddSignIn({ onClose, onDone }: { onClose: () => void; onDone: (text: string) => void }) {
  const { read } = useRead(() => readApps());
  const [app, setApp] = useState("");
  const [stage, setStage] = useState<"pick" | "client" | "new">("pick");
  const [secret, setSecret] = useState<{ client: SsoClient; secret: string } | null>(null);
  const apps: App[] | null = read?.state === "ok" ? read.data.filter((a) => a.name !== SAROS_APP) : null;
  if (secret) return <SecretOnceModal client={secret.client} secret={secret.secret} onClose={() => onDone(`${secret.client.name} can now sign people in.`)} />;
  if (stage === "new") return <OnboardWizard start="signin" onClose={onClose} onDone={onDone} />;
  if (stage === "client")
    return (
      <ClientDialog
        app={app}
        client={null}
        onClose={onClose}
        onDone={(w) => {
          if (w.secret) setSecret({ client: w.client, secret: w.secret });
          else onDone(`Sign-in for ${appName(app, apps)} was sent.`);
        }}
      />
    );
  return (
    <WizardModal title="Add an app's sign-in" steps={["App", "Sign-in"]} at={0} onClose={onClose} primary={{ label: "Next", onClick: () => app && setStage("client"), disabled: !app }}>
      <Part label="Which app" hint="An app not in the list is onboarded with its sign-in in one go.">
        <PickOne
          label="App"
          options={apps ? apps.map((a) => ({ key: a.name, title: appName(a.name, apps) })) : null}
          failed={read && read.state !== "ok" ? "The apps could not be read." : null}
          value={app}
          onChange={setApp}
          newLabel="New app…"
          onNew={() => setStage("new")}
          moreTitle="Choose an app"
        />
      </Part>
    </WizardModal>
  );
}
