"use client";

import { useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { readRoleSourceOf, type App, type Read } from "@/lib/api/access-ui";
import type { ListedApp, Registered } from "@/lib/api/access-apps";
import { useSession } from "@/lib/use-session";
import { Drawer, DrawerHead, DrawerPanel, DrawerTabs } from "../../kit/Drawer";
import { KebabMenu, type MenuEntry } from "../../kit/Menu";
import { MONO, Button, Callout, Card, Chip, CloseButton } from "../../kit/primitives";
import { AppSignIn } from "../../app-signin";
import { OwnConsoleAndRunner } from "../../apps/own-console-form";
import { Connect } from "../../connect/connect";
import { TeamEditor } from "../../connect/team";
import { HINT, ReadFailed, RowBones } from "../manage/parts";
import { useRead } from "../parts";
import { AccessTab } from "./access-tab";
import { BringBackDialog, DeleteAppDialog, EndAppDialog, LinkAppDialog, RenameAppDialog } from "./dialogs";
import { belongsText } from "./logic";
import { Sent } from "./sent";
import { RolesPanel } from "./roles";

/** What a tab is drawn from. */
export interface TabContext {
  app: ListedApp;
  apps: App[] | null;
  appsRead: Read<App[]> | null;
  /** How Connect and the app's team name it: its agent's or application's id, or `app:<name>`. */
  reference: string;
  onChanged: (text: string) => void;
  /** Read the apps and their roles again. */
  reload: () => void;
}
export interface AppTab {
  id: string;
  label: string;
  /** Not drawn for Saros itself. */
  notForSaros?: boolean;
  draw: (c: TabContext) => ReactNode;
}

/** Connect's longest action ("Register the app's sign-in client with its redirect address") wraps on a phone instead of pushing the panel sideways. */
const WRAPPED = "min-w-0 [&_a]:!shrink [&_a]:!h-auto [&_a]:!min-h-8 [&_a]:!whitespace-normal [&_a]:!py-1.5";

/** The tabs of an app, in order: a tab another part of Saros owns is one line here. */
export const TABS: AppTab[] = [
  { id: "access", label: "Who has access", draw: (c) => <AccessTab app={c.app} apps={c.apps} onChanged={c.onChanged} /> },
  { id: "roles", label: "Roles", draw: (c) => <RolesTab c={c} /> },
  { id: "console", label: "Console", notForSaros: true, draw: (c) => <ConsoleTab c={c} /> },
  { id: "team", label: "Team", notForSaros: true, draw: (c) => <TeamEditor reference={c.reference} name={c.app.label} /> },
  { id: "connect", label: "Connect", notForSaros: true, draw: (c) => <div className={WRAPPED}><Connect reference={c.reference} /></div> },
  { id: "sign-in", label: "Sign-in", notForSaros: true, draw: (c) => <AppSignIn app={c.app.name} /> },
];

function RolesTab({ c }: { c: TabContext }) {
  const saros = c.app.builtIn;
  const source = useRead(() => (saros ? readRoleSourceOf() : Promise.resolve({ state: "error" as const, status: null, message: "" })), [saros]);
  if (!c.appsRead) return <Card><RowBones template="minmax(0,2fr) minmax(0,1fr)" cells={2} rows={4} /></Card>;
  if (c.appsRead.state !== "ok") return <Card><ReadFailed what="The roles" read={c.appsRead} onRetry={c.reload} /></Card>;
  const app = c.appsRead.data.find((a) => a.name === c.app.name);
  if (!app) return <Callout>This app&apos;s roles were not listed. Reload the page.</Callout>;
  return <RolesPanel app={app} retired={Boolean(c.app.retiredAt)} roleSource={saros ? source.read : null} onChanged={c.onChanged} />;
}

/** The team's own console and the agent behind it, which only something registered has. */
function ConsoleTab({ c }: { c: TabContext }) {
  if (c.app.belongsTo === "hidden") return <Callout>This app belongs to an agent or app you cannot open.</Callout>;
  if (!c.app.belongsTo) return <Callout>This app is not a registered agent or application, so it has no console address or agent to set here.</Callout>;
  return <OwnConsoleAndRunner id={c.app.belongsTo.id} />;
}

type Act = "rename" | "link" | "retire" | "delete" | "back";

export function AppDrawer({ app, apps, appsRead, without, closing, onClose, onChanged, reload, notice, onNotice }: {
  app: ListedApp; apps: App[] | null; appsRead: Read<App[]> | null; without: Registered[]; closing: boolean; onClose: () => void; onChanged: (text: string) => void; reload: () => void; notice: string; onNotice: (text: string) => void;
}) {
  const { can } = useSession();
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const [act, setAct] = useState<Act | null>(null);
  const tabs = TABS.filter((t) => !(t.notForSaros && app.builtIn));
  const tab = tabs.find((t) => t.id === params?.get("tab")) ?? tabs[0];
  const open = (id: string) => {
    const q = new URLSearchParams(params?.toString() ?? "");
    if (id === tabs[0].id) q.delete("tab");
    else q.set("tab", id);
    router.replace(`${path}?${q}`, { scroll: false });
  };
  const linked = app.belongsTo && app.belongsTo !== "hidden" ? app.belongsTo : null;
  const menu: MenuEntry[] = app.builtIn || !can("iam") ? [] : app.retiredAt
    ? [{ label: "Bring back", onSelect: () => setAct("back") }]
    : [
        { label: "Rename", onSelect: () => setAct("rename") },
        ...(app.belongsTo === "hidden" ? [] : [{ label: linked ? "Change what it is" : "Say what it is", onSelect: () => setAct("link") }]),
        "divider",
        ...(!app.roles && !app.actions ? [{ label: "Delete", danger: true, onSelect: () => setAct("delete") }] : []),
        { label: "Retire", danger: true, onSelect: () => setAct("retire") },
      ];
  const done = (text: string) => (setAct(null), onChanged(text));
  const dialog = { app, onClose: () => setAct(null), onDone: done };
  const context: TabContext = { app, apps, appsRead, reference: linked?.id ?? `app:${app.name}`, onChanged, reload };
  return (
    <>
      <Drawer onClose={onClose} closing={closing} labelledBy="app-title" width={860}>
        <DrawerHead>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 10, paddingBottom: tabs.length > 1 ? 8 : 16 }} data-app-detail={app.name}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <h2 id="app-title" style={{ margin: 0, fontSize: 17, fontWeight: 600, lineHeight: 1.3, overflowWrap: "anywhere" }}>{app.label}</h2>
              <p style={{ ...HINT, marginTop: 4, overflowWrap: "anywhere" }}>
                {belongsText(app)}
                {!app.builtIn && (
                  <>
                    . Name in code: <span style={{ fontFamily: MONO }}>{app.name}</span>
                  </>
                )}
              </p>
              {(app.retiredAt || !!app.waiting) && (
                <span style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
                  {app.retiredAt && <Chip>retired</Chip>}
                  {!!app.waiting && <Chip tone="warn">{app.waiting === 1 ? "1 change waits for a second admin" : `${app.waiting} changes wait for a second admin`}</Chip>}
                </span>
              )}
            </div>
            {menu.length > 0 && <KebabMenu label={`Actions for ${app.label}`} items={menu} />}
            <CloseButton onClick={onClose} label={`Close ${app.label}`} />
          </div>
          {tabs.length > 1 && <DrawerTabs label={`Parts of ${app.label}`} tabs={tabs} value={tab.id} onChange={open} idBase="app" />}
        </DrawerHead>
        <DrawerPanel idBase="app" tab={tab.id}>
          {notice && <Sent text={notice} onClose={() => onNotice("")} />}
          {app.maybe && can("iam") && (
            <Callout>
              {app.maybe.name} is registered with the same name. If they are one app, say so, and Saros treats them as one.{" "}
              <Button variant="secondary" h={26} onClick={() => setAct("link")}>
                Say what it is
              </Button>
            </Callout>
          )}
          {tab.draw(context)}
        </DrawerPanel>
      </Drawer>
      {act === "rename" && <RenameAppDialog {...dialog} />}
      {act === "link" && <LinkAppDialog {...dialog} without={without} />}
      {act === "retire" && <EndAppDialog {...dialog} />}
      {act === "delete" && <DeleteAppDialog {...dialog} />}
      {act === "back" && <BringBackDialog {...dialog} />}
    </>
  );
}
