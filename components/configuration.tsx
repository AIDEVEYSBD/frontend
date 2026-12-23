"use client";
import { RUNS_HIDDEN } from "@/lib/runs-hidden";
import { GrantedTools } from "./granted-tools";
import { getJson, isAbort, type ApiError } from "@/lib/api/client";
import { Named } from "./named";
import { useResource } from "@/components/shell/resource";
import { DataState } from "@/components/shell/states";
import { Failure, NotBuiltValue } from "./pending";
import { notBuilt, notBuiltOf } from "@/lib/not-built";

import { VertexDetected, useVertex } from "./vertex-detected";
import { ModelConnections } from "./model-connections";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Mono, Status, TableScroll, Tag } from "./ui";
import { usePageFacts } from "./assistant";
import { GroupHeader } from "./page-tabs";
import { MCP_PATH, machineAddress, machineLine } from "@/lib/site";
import { hueFor } from "@/lib/hue";
import { CONNECTOR_DEFS } from "@/lib/connections";
import { AttachedAgents } from "./attached-agents";
import { ToolServers } from "./tool-servers";
import { useMcp } from "@/lib/use-mcp";
import { STATUS_META } from "@/lib/mcp-registry";
import { Pick } from "./select";
import { soon } from "@/lib/soon";
import type { AttachedAgent } from "@/lib/attached";
import { JOB_STATUS_META, queueTotals } from "@/lib/queue";
import { Providers, useConfigChanges } from "./providers";
import { Keys, OfferedModels } from "./settings";
import { ModelClearance } from "./model-clearance";
import { ListPrices } from "./list-prices";
import { ApiKeys } from "./api-keys";
import { IngressActivity } from "./ingress-activity";
import { VendorConnectors } from "./vendor-connectors";
import { PeerList, meOf, usePeers } from "./peers";
import { useMachineOrigin, useSession } from "@/lib/use-session";
import { DeploymentControls } from "./deployment-controls";
import { savedWords } from "@/lib/use-waits";
import { useTwoPeople } from "@/lib/use-two-people";
import { peerCounts } from "@/lib/peers";

/**
 * Configuration: everything this deployment is set up with, in one place.
 *
 * The page answers "what is wired, what does it reach, and who signs". It
 * shows only what exists on this deployment: the connections the saved
 * workflows configure (read from their documents by /api/configuration,
 * with usage counted from the run journals), the registered tool servers,
 * the attached agents, the peers, the providers and the models offered, the
 * vault's keys and the ingress keys. Nothing here comes from a catalogue: a
 * deployment with no workflow shows no connection, and a read that fails
 * shows an error and no rows.
 *
 * The panels sit on seven tabs (TABS below; the tab row is the
 * `configuration` group of lib/page-groups.ts, drawn by GroupHeader), and
 * the address carries the open one as `?tab=`. Only the open tab is mounted,
 * and each read belongs to the tab whose panels show it: a tab asks the
 * service only for what it draws (contracts/11 P8: six requests or fewer on
 * a first load, the frame's own included). An address with no `?tab=` mounts
 * no tab until the browser has read the panel after `#`, so /peers
 * (`/configuration#peers`) never reads the Models tab on its way to Peers.
 *
 * Most panels are read. Four are where their subject is managed, and each
 * reads and writes its own door: Providers and Models (components/
 * providers.tsx, components/settings.tsx), Credentials (the vault) and Peers
 * (components/peers.tsx). Appearance is the console's own setting. The old
 * Settings and Peers pages are these panels; their addresses redirect here.
 *
 * A panel is addressed by its id after `#`, which opens its tab, opens the
 * panel and brings it into view; `#peer-<id>` is one row of Peers.
 *
 * A panel whose read failed shows the failure with its reason; nothing is
 * drawn as an empty list in its place.
 *
 * A figure appears only when it was measured. A connection that is
 * configured and never called says "never called"; there is no health or
 * last-sync figure, because nothing measures one.
 */

interface Source {
  name: string;
  kind: string;
  tool: string;
  server: string;
  slot: string;
  agent: string;
  agentName: string;
  node: string;
  taints: boolean;
  sink: boolean;
  risk: string;
  calls: number;
  lastUsed: string | null;
  settings: string[];
  usesVault: boolean;
}

interface Data {
  deployment: {
    registry: string;
    gateway: string;
    endpoint: string;
    runs: number;
    workflows: number;
    deployed: number;
    egress: string[];
    /** Null when there is no billing feed (`billing` is then in `not_built`). */
    billing: boolean | null;
    /** Where this service is set to send requests: a description, not an allowlist that refuses other hosts. */
    outbound?: string[];
  };
  /** A price is null when none is set: "not priced", never $0. */
  models: { id: string; label: string; class?: string; price_in?: number | null; price_out?: number | null }[];
  defaultModel: string;
  classDefaults: Record<string, string>;
  sources: Source[];
  /** The tool registry as the platform answers it; read through `registeredToolOf`, so a missing field never throws. */
  tools: unknown[];
  /**
   * The gates of every deployed agent: an await step (`node`, `label`, `kind`; `atOrAbove` null), or a policy gate
   * (`atOrAbove` the risk it holds from, with the `nodes` it covers and its `condition` when the answer carries them).
   * No approver named means anyone holding the approve permission may answer.
   */
  gates: { agent: string; agentName: string; node?: string; label?: string; kind?: string | null; atOrAbove: string | null; approvers: string[]; nodes?: string[]; condition?: string | null; problem?: string }[];
  /** The holds the platform applies to every agent whatever its definition declares, one sentence each; absent from an answer that does not list them. */
  platform_holds?: string[];
  vaultKeys: string[];
  apiKeys: { name: string; agent: string | null; prefix: string; last_used: string | null; revoked_at: string | null }[];
  queue: Record<string, number>;
  /** The fields whose feature is not built (`tools`, `sources`, `vaultKeys`, `egress`, `billing`): their lists are empty because nothing could fill them. */
  not_built?: string[];
  basis: string;
}

/**
 * One row of the tool registry panel: a tool a deployed workflow names, beside
 * what the platform registered about it (agentfactory api/routes/modelsettings.py
 * `_tools`): the registered risk, the definition's declared risk and the
 * effective risk the policy gates on (the higher of the two), whether it acts
 * outside and whether what it returns is untrusted, its calls. `registered`
 * false: no tool of that name is registered, and a run is refused it. Fields
 * the answer does not carry (`repeatable`) read "not stated".
 */
interface RegisteredTool {
  name: string;
  /** "builtin", the id of the approved tool server it comes from, or "" when the answer does not say. */
  server: string;
  description: string;
  /** The risk it is registered at; "" when not registered or not said. */
  risk: string;
  declaredRisk: string;
  effectiveRisk: string;
  /** null when the answer does not say. */
  registered: boolean | null;
  sink: boolean;
  untrusted: boolean;
  /** null when the answer does not say. */
  repeatable: boolean | null;
  agent: string;
  agentName: string;
  calls: number | null;
  lastUsed: string | null;
}

/** A row of `tools[]`, read defensively: a missing field is empty or "not stated", never a crash. */
function registeredToolOf(v: unknown): RegisteredTool | null {
  const t = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  if (!t) return null;
  const s = (x: unknown) => (typeof x === "string" ? x : "");
  const name = s(t.tool) || s(t.name);
  if (!name) return null;
  return {
    name,
    server: s(t.server),
    description: s(t.summary) || s(t.description),
    risk: s(t.risk),
    declaredRisk: s(t.declared_risk),
    effectiveRisk: s(t.effective_risk) || s(t.risk),
    registered: typeof t.registered === "boolean" ? t.registered : null,
    sink: t.sink === true || t.is_sink === true,
    untrusted: t.taints === true || t.untrusted === true,
    repeatable: typeof t.repeatable === "boolean" ? t.repeatable : null,
    agent: s(t.agent),
    agentName: s(t.agentName) || s(t.agent),
    calls: typeof t.calls === "number" ? t.calls : null,
    lastUsed: s(t.lastUsed) || s(t.last_used) || null,
  };
}

type TabId = "providers" | "models" | "tools" | "connections" | "sources" | "access" | "deployment";

/** The seven tabs: the panels each holds, in order, and one short line on it. The row itself, with each tab's label and address, is in lib/page-groups.ts. */
const TABS: { id: TabId; panels: string[]; about: string }[] = [
  {
    id: "providers",
    panels: ["vertex", "model-connections", "providers"],
    about: "Where model calls go: connections, providers, and what Vertex AI shows this deployment.",
  },
  {
    id: "models",
    panels: ["models", "list-prices"],
    about: "The models teams may pick, with tier, price, data clearance and fallbacks.",
  },
  {
    id: "tools",
    panels: ["registry", "tools", "mcp"],
    about: "Tool servers, the tools workflows hold, and this deployment's MCP server.",
  },
  {
    // The attached-agent register on its own (Workloads › Attached agents); sources, peers and allowed hosts are the next tab.
    id: "connections",
    panels: ["agents"],
    about: "Agents built elsewhere and attached over the SDK or A2A.",
  },
  {
    id: "sources",
    panels: ["sources", "peers", "egress"],
    about: "Connected sources, peers and allowed hosts.",
  },
  {
    id: "access",
    panels: ["credentials", "ingress", "gates"],
    about: "Credentials, API keys, the queue and approval gates.",
  },
  {
    id: "deployment",
    panels: ["deployment", "two-admins", "controls"],
    about: "Where records are kept and how strictly the platform holds.",
  },
];

/** Each panel's heading, by its id (the id is also its address after `#`). */
const TITLES: Record<string, string> = {
  vertex: "Detected on Google Vertex AI",
  "model-connections": "Connections",
  providers: "Providers",
  models: "Models",
  "list-prices": "Google's models and prices",
  registry: "Tool servers",
  tools: "Tool registry",
  mcp: "Saros as an MCP server",
  sources: "Connected sources",
  peers: "Peers",
  agents: "Third-party agents",
  egress: "Egress allowlist",
  credentials: "Credentials",
  ingress: "Ingress",
  gates: "Where a person signs",
  deployment: "Deployment",
  "two-admins": "Changes that take two admins",
  controls: "Controls",
};

/** The tab that holds a panel. */
function tabOf(panel: string): TabId {
  return TABS.find((t) => t.panels.includes(panel))?.id ?? "models";
}

/** The tabs that draw the configuration record (`GET /api/configuration`); the others never ask for it. */
const RECORD_TABS = new Set<TabId>(["tools", "sources", "access", "deployment"]);

/** The platform's own MCP server, as `GET /api/mcp/server` describes it. */
type McpDescription = { endpoint: string; transport: string; auth: string; tools: { name: string; description: string; action: boolean }[]; client: Record<string, unknown> };

/** What a tab's own reads add to the assistant's page facts: lifted from the tab while it is open, "not read on this tab" otherwise. */
type TabFacts = { registry?: ReturnType<typeof useMcp>; peers?: ReturnType<typeof usePeers>; mcp?: McpDescription | null; vertexShown?: boolean };

/** What an address names after `#`: the element to bring into view, and the panel that holds it. A row of Peers is `peer-<id>`. */
function hashTarget(): { id: string; panel: string } | null {
  let id = window.location.hash.slice(1);
  try {
    id = decodeURIComponent(id);
  } catch {
    /* as written */
  }
  if (Object.hasOwn(TITLES, id)) return { id, panel: id };
  if (id.startsWith("peer-")) return { id, panel: "peers" };
  return null;
}


/**
 * The platform's own tools that reach outside an agent's reasoning, by the
 * name the platform gives them: what each is, and its mode. They are told
 * apart by tool name first, so the row reads right whatever kind the answer
 * gives them.
 */
const PLATFORM_SOURCES: Record<string, { label: string; blurb: string; mode: SourceMode }> = {
  "dataset.read": { label: "Dataset", blurb: "An uploaded dataset the run's input names", mode: "offline" },
  "retrieval.search": { label: "Knowledge store", blurb: "Admitted documents, searched when the run asks", mode: "platform" },
  "web.fetch": { label: "Web fetch", blurb: "Web pages from allowed hosts, read when the run asks", mode: "live" },
  "notify.send": { label: "Webhooks", blurb: "Messages to allowed hosts, sent when the run asks", mode: "live" },
};

/**
 * Whether a source is offline, live or the platform's own store, from its
 * tool when it is one of the platform's (above), else from its kind (7.4): a
 * file or a folder handed over is offline; a connection read when the run
 * asks is live (a tool on a tool server among them); the knowledge store is
 * neither. A kind this table does not know is read from what it configures
 * (a path or a root against a URL or a DSN), and is not stated otherwise.
 */
type SourceMode = "offline" | "live" | "platform";
const OFFLINE_KINDS = new Set(["file", "folder", "documents", "images", "dataset"]);
const LIVE_KINDS = new Set(["vector", "tavily", "tool", "mcp", "tool_server", "postgres", "rest", "sql", "db", "http", "web", "git", "a2a", "slack", "smtp", "webhook", "events"]);
const PLATFORM_KINDS = new Set(["knowledge"]);
function modeOf(s: { kind?: string; tool?: string; server?: string; settings?: string[] }): SourceMode | null {
  const builtin = s.tool ? PLATFORM_SOURCES[s.tool] : undefined;
  if (builtin) return builtin.mode;
  const kind = s.kind ?? "";
  if (OFFLINE_KINDS.has(kind)) return "offline";
  if (LIVE_KINDS.has(kind)) return "live";
  if (PLATFORM_KINDS.has(kind)) return "platform";
  // A tool on a tool server (a server no configured backend belongs to) is called when the run asks.
  if (s.server && !CONNECTOR_DEFS.some((c) => c.server === s.server)) return "live";
  const settings = Array.isArray(s.settings) ? s.settings : [];
  if (settings.some((k) => ["url", "dsn", "endpoint", "api_key"].includes(k))) return "live";
  if (settings.some((k) => ["path", "root"].includes(k))) return "offline";
  return null;
}
const MODE_MEANS: Record<SourceMode, string> = {
  offline: "A file or folder handed over, read from disk.",
  live: "A connection read when the run asks.",
  platform: "The platform's knowledge store.",
};
const MODE_LABEL: Record<SourceMode, string> = { offline: "Offline", live: "Live", platform: "Platform store" };

const RISK_TONE: Record<string, "ok" | "warn" | "err" | "neutral"> = {
  read: "ok",
  write: "warn",
  risky: "err",
  destructive: "err",
};

function ago(iso: string | null): string {
  if (!iso) return "never";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

export function Configuration() {
  // The open tab is in the address, which a prerendered page learns only in the browser.
  return (
    <Suspense>
      <ConfigurationTabs />
    </Suspense>
  );
}

function ConfigurationTabs() {
  const loosenTakesTwo = useTwoPeople("loosen");
  const params = useSearchParams();
  const asked = params.get("tab");
  const named = TABS.find((t) => t.id === asked)?.id ?? null;
  /** With no `?tab=`, the tab the panel after `#` names, read in the browser; null until then (no tab is mounted). */
  const [fromHash, setFromHash] = useState<TabId | null>(null);
  const tab: TabId | null = named ?? fromHash;
  // Attached agents are on Apps and agents now (each one's record holds its policy, approval, block and detach).
  const router = useRouter();
  useEffect(() => {
    if (tab === "connections") router.replace("/workloads?tab=agent");
  }, [tab, router]);
  const [data, setData] = useState<Data | null>(null);
  /** Why the configuration record was not read, when it was not: shown with its status and address. */
  const [failed, setFailed] = useState("");
  const [agent, setAgent] = useState<string>("");
  const [q, setQ] = useState("");
  /** What the open tab's own reads (tool servers, peers, the MCP description, Vertex AI) give the page facts. */
  const [facts, setFacts] = useState<TabFacts>({});
  /** The tabs' panels hand their reads up through these; stable, so a panel's effect runs only when its read changes. */
  const lift = useMemo(
    () => ({
      registry: (registry: ReturnType<typeof useMcp>) => setFacts((f) => ({ ...f, registry })),
      peers: (peers: ReturnType<typeof usePeers>) => setFacts((f) => ({ ...f, peers })),
      mcp: (mcp: McpDescription | null) => setFacts((f) => ({ ...f, mcp })),
      vertexShown: (vertexShown: boolean) => setFacts((f) => ({ ...f, vertexShown })),
    }),
    [],
  );
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  /** The attached agents as their panel read them; null until the Attached agents tab has been open. */
  const [attached, setAttached] = useState<AttachedAgent[] | null>(null);
  /** The element an address named after `#`, kept in view while the page above it fills in. */
  const [arrival, setArrival] = useState<{ id: string; panel: string } | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  // The address MCP clients connect to: beneath the machine origin the session answers, never the console's own.
  const machine = useMachineOrigin();
  const mcpEndpoint = machineAddress(machine, MCP_PATH);

  /** The address names a panel after `#`: open its tab and the panel, whatever fold is remembered for it, and bring it into view. Acts once per address. */
  const lastHash = useRef("");
  const arrive = useCallback(() => {
    const hash = window.location.hash;
    if (hash === lastHash.current) return;
    lastHash.current = hash;
    const to = hashTarget();
    if (!to) return;
    setFolded((f) => (f[to.panel] ? { ...f, [to.panel]: false } : f));
    setArrival(to);
    // The address then names the tab too, so the tab row and a reload agree with what is on screen.
    const query = new URLSearchParams(window.location.search);
    const home = tabOf(to.panel);
    if (query.get("tab") !== home) {
      query.set("tab", home);
      window.history.replaceState(null, "", `${window.location.pathname}?${query.toString()}${hash}`);
    }
  }, []);

  const foldsRead = useRef(false);
  useEffect(
    () =>
      // The remembered folds are read after the first paint, so the server and
      // the client render the same page and the folds settle a tick later. The
      // address is looked at again whenever it changes: a link that only
      // changes what follows `#` raises no event of its own.
      soon(() => {
        // No ?tab= in the address: the panel after # names the tab (Models when it names none).
        if (!named) setFromHash(tabOf(hashTarget()?.panel ?? ""));
        if (!foldsRead.current) {
          foldsRead.current = true;
          try {
            const saved = localStorage.getItem("af.config.folds");
            if (saved) setFolded(JSON.parse(saved));
          } catch {
            /* fresh */
          }
        }
        arrive();
      }),
    [params, arrive, named],
  );

  useEffect(() => {
    window.addEventListener("hashchange", arrive);
    return () => {
      window.removeEventListener("hashchange", arrive);
    };
  }, [arrive]);

  useEffect(() => {
    // Nothing to bring into view until the tab that holds it is the one shown.
    if (!arrival || !frame.current || tabOf(arrival.panel) !== tab) return;
    // The panels above the one asked for grow as their records arrive, so it is
    // brought back to the top each time the page changes height, for a few
    // seconds or until the person scrolls, types or clicks.
    let live = true;
    const bring = () => {
      if (live) (document.getElementById(arrival.id) ?? document.getElementById(arrival.panel))?.scrollIntoView({ block: "start" });
    };
    const stop = () => {
      live = false;
      watch.disconnect();
    };
    // Settled for good: coming back to this tab later does not scroll again.
    const settle = () => {
      stop();
      setArrival(null);
    };
    const watch = new ResizeObserver(bring);
    watch.observe(frame.current);
    bring();
    const timer = setTimeout(settle, 6000);
    const acts = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
    acts.forEach((a) => window.addEventListener(a, settle, { passive: true }));
    return () => {
      stop();
      clearTimeout(timer);
      acts.forEach((a) => window.removeEventListener(a, settle));
    };
  }, [arrival, tab]);
  const toggle = (id: string) => {
    setFolded((f) => {
      const next = { ...f, [id]: !f[id] };
      try {
        localStorage.setItem("af.config.folds", JSON.stringify(next));
      } catch {
        /* fine */
      }
      return next;
    });
  };
  /** Whether the record has been asked for on this visit: once it has, a change made on any tab reads it again. */
  const recordAsked = useRef(false);
  /** Read the record. Read again after a panel below wrote something, a failure leaves the record already shown as it is. */
  const read = useCallback((again: boolean) => {
    recordAsked.current = true;
    getJson<Data>("/api/configuration", {
      read: (d) => {
        // An answer without the record is no record: said with the address, and no rows are shown.
        if (!d || typeof d !== "object" || !Array.isArray((d as Data).sources)) throw new Error("GET /api/configuration answered without the configuration record");
        return d as Data;
      },
    })
      .then((d) => {
        setData(d);
        setFailed("");
      })
      // A refusal or a fault: its sentence, with the status and the address. A page change cancels the read; that is no failure.
      .catch((e: ApiError | Error) => !isAbort(e) && !again && setFailed("text" in e ? e.text : e.message));
  }, []);
  /** Only the tabs that draw the record ask for it, once per visit. */
  const wantsRecord = tab !== null && RECORD_TABS.has(tab);
  useEffect(() => {
    if (wantsRecord && !recordAsked.current) read(false);
  }, [wantsRecord, read]);
  // The Providers, Models and Credentials panels write through their own doors; the page facts and the
  // figures on the other panels are this record's, so it is read again shortly after the last change.
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Bumped when the Models panel's clearances and fallbacks are saved: the offered list is mounted again and reads the settings afresh. */
  const [modelsRead, setModelsRead] = useState(0);
  const changed = useCallback(() => {
    // A record never asked for is read fresh when a tab that draws it opens.
    if (!recordAsked.current) return;
    if (pending.current) clearTimeout(pending.current);
    pending.current = setTimeout(() => read(true), 700);
  }, [read]);
  useConfigChanges(changed);
  useEffect(
    () => () => {
      if (pending.current) clearTimeout(pending.current);
    },
    [],
  );

  // The workflow filter offers every workflow that holds a connection or names a tool.
  const agents = useMemo(
    () => [...new Set([...(data?.sources ?? []).map((s) => s.agent), ...(Array.isArray(data?.tools) ? data.tools : []).map((t) => registeredToolOf(t)?.agent ?? "")].filter(Boolean))].sort(),
    [data],
  );
  const sources = useMemo(() => (data?.sources ?? []).filter((s) => !agent || s.agent === agent), [data, agent]);
  const registered = useMemo(() => (Array.isArray(data?.tools) ? data.tools : []).map(registeredToolOf).filter((t): t is RegisteredTool => t !== null), [data]);
  const tools = useMemo(() => registered.filter((t) => !agent || t.agent === agent), [registered, agent]);
  const usage = tools.some((t) => t.calls !== null);
  /** Whether the answer says if a call may be made again after its worker stopped: a column only when it does. */
  const repeatShown = tools.some((t) => t.repeatable !== null);
  const used = sources.filter((s) => typeof s.calls === "number" && s.calls > 0).length;
  /** The fields the platform names as not built on this read: an empty list among them reads "not built", never "none". */
  const unbuilt = notBuiltOf(data);
  // Each tab's facts are its own: a closed tab's last reads are never told to the assistant.
  const registry = tab === "tools" ? facts.registry : undefined;
  const mcp = tab === "tools" ? facts.mcp : undefined;
  const peers = tab === "sources" ? facts.peers : undefined;
  const vertexShown = tab === "providers" ? facts.vertexShown : undefined;
  const peerCount = peerCounts(peers?.peers ?? []);
  const notRead = "not read on this tab";
  /** A panel's fold, as remembered in this browser. */
  const fold = (id: string) => ({ folded: Boolean(folded[id]), onToggle: () => toggle(id) });

  /* The connections the record lists: for each agent, each tool that reaches
     outside its own reasoning (a dataset, a tool on a tool server, web fetch,
     the knowledge store, a configured backend), with the calls the run
     journals hold for that tool. Nothing is added to this list; a member the
     answer leaves out is shown as not stated, never as a zero. */
  const rows = useMemo(
    () =>
      sources.map((s, i) => {
        const def = CONNECTOR_DEFS.find((c) => c.server === s.server && c.kind === s.kind);
        const builtin = s.tool ? PLATFORM_SOURCES[s.tool] : undefined;
        const kind = s.kind ?? "";
        const toolServer = !def && !builtin && s.server ? `a tool on the tool server ${s.server}` : "";
        return {
          key: `${s.agent}:${s.tool}:${s.server}:${s.slot}:${s.name}:${i}`,
          name: s.name || s.tool || "unnamed",
          // A platform tool's row is named by the answer ("Datasets handed over"); its blurb says what it is.
          kindLabel: builtin ? "" : (def?.label ?? (kind || "kind not stated")),
          what: builtin?.blurb ?? def?.blurb ?? toolServer,
          // `builtin` is the platform's own server: the tool name already says where it lives.
          wiring: [s.server === "builtin" ? "" : s.server && s.slot ? `${s.server}.${s.slot}` : s.server || "", kind, s.usesVault ? "vault credential" : ""].filter(Boolean).join(" · "),
          mode: modeOf(s),
          tool: s.tool ?? "",
          risk: s.risk ?? "",
          heldBy: s.agentName || s.agent || "",
          agent: s.agent ?? "",
          node: s.node ?? "",
          calls: typeof s.calls === "number" ? s.calls : null,
          lastUsed: s.lastUsed ?? null,
          // Whether it returns untrusted content or acts outside: null when the answer does not say.
          taints: typeof s.taints === "boolean" ? s.taints : null,
          sink: typeof s.sink === "boolean" ? s.sink : null,
        };
      }),
    [sources],
  );

  // What the in-console assistant is told about this page: the record as read, and nothing derived from a catalogue.
  usePageFacts(
    tab
      ? {
          // The page is seven tabs of folding panels; a panel's id after # in the address opens its tab and the panel.
          tabs: { open: tab, panels: Object.fromEntries(TABS.map((t) => [t.id, t.panels.filter((p) => p !== "vertex" || vertexShown !== false).map((p) => TITLES[p])])) },
          ...(data
            ? {
                deployment: data.deployment,
                egressAllowlist: data.deployment.egress,
                connections: { total: rows.length, calledAtLeastOnce: used, offline: rows.filter((r) => r.mode === "offline").length, live: rows.filter((r) => r.mode === "live").length },
                connectionList: rows.map((r) => ({ name: r.name, kind: r.kindLabel, mode: r.mode ?? "not stated", heldBy: r.heldBy, calls: r.calls })),
                tools: notBuilt(unbuilt, "tools") ? "not built" : registered.map((t) => ({ name: t.name, workflow: t.agentName, from: t.server, registered: t.registered, registeredRisk: t.risk, effectiveRisk: t.effectiveRisk, actsOutside: t.sink, untrustedOutput: t.untrusted, calls: t.calls })),
                gates: data.gates,
                models: data.models.map((m) => m.id),
                defaultModel: data.defaultModel,
              }
            : { record: wantsRecord ? "reading the configuration record" : "not read on this tab (the Tools, Sources, Access and Deployment tabs read it)" }),
          sarosMcp: { endpoint: machineLine(machine, MCP_PATH, MCP_UNREACHABLE), tools: mcp ? mcp.tools.map((t) => t.name) : mcp === undefined ? notRead : mcpEndpoint ? "described at the endpoint" : "not listed: the server answers no description while no machine address is set" },
          toolServers: !registry ? notRead : registry.servers
            ? {
                twoPersonApproval: registry.twoPerson,
                servers: registry.servers.map((s) => ({ id: s.id, label: s.label, status: STATUS_META[s.status].label, tools: s.pin?.tools.length ?? 0, pin: s.pin?.digest ?? null, lastScan: s.last_scan?.at ?? null, hits: s.last_scan?.hits.length ?? 0 })),
              }
            : "reading the registry",
          // As the peer registry answers: the other parties' agents this deployment may call, and may hear from.
          peers: !peers ? notRead : peers.peers && !peers.error ? { registered: peers.peers.length, ...peerCount, twoPersonApproval: peers.twoPerson, list: peers.peers.map((p) => ({ id: p.id, label: p.label, status: p.status })) } : "not read",
          // As the attached-agents door answers: the figures are the backend's, measured from the run record.
          thirdPartyAgents: !attached ? "not read on this tab (the Attached agents tab reads them)" : {
            total: attached.length,
            overSdk: attached.filter((a) => a.mode === "sdk").length,
            overA2a: attached.filter((a) => a.mode === "a2a").length,
            agents: attached.map((a) => ({ name: a.name, id: a.id, mode: a.mode, framework: a.framework, owner: a.owner, ...(a.runs_hidden ? { runs: RUNS_HIDDEN } : { runs30d: a.runs30d, cost30d: a.cost30d, denials30d: a.denials30d }) })),
          },
        }
      : null,
  );
  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return rows.filter((r) => !term || r.name.toLowerCase().includes(term) || r.kindLabel.toLowerCase().includes(term) || r.heldBy.toLowerCase().includes(term) || r.tool.toLowerCase().includes(term));
  }, [rows, q]);

  /** The workflow filter over Connected sources and the Tool registry: one choice, shown in both panels. */
  const workflowPick = agents.length > 1 && (
    <span className="flex items-center gap-1.5">
      <span className="text-[10.5px] text-ghost">workflow</span>
      <span className="block w-[200px]">
        <Pick value={agent} onChange={setAgent} options={[{ value: "", label: "all" }, ...agents.map((a) => ({ value: a, label: a }))]} aria-label="Workflow" />
      </span>
    </span>
  );

  /** One tab's panels. Only the open tab is mounted, so a closed tab's panels ask the service nothing (W-shell-06). */
  const pane = (id: TabId, panels: React.ReactNode) =>
    id === tab ? (
      <div data-tab={id} className="flex flex-col gap-5">
        {panels}
      </div>
    ) : null;

  return (
    <div className="min-h-full">
      {/* The same frame as the control pane: full width to the same cap, the same gutter, so the two pages line up at every size. */}
      <div ref={frame} className="mx-auto flex w-full max-w-[1520px] flex-col gap-5 px-5 py-7">
        <GroupHeader group="configuration" tab={tab ?? "models"}>
          {TABS.find((t) => t.id === tab)?.about}
        </GroupHeader>

        {failed && <Failure what="The configuration could not be read" message={failed} />}

        {/* ═══════════════════ providers ═══════════════════ */}
        {pane(
          "providers",
          <>
            {/* ── what the deployment's own Google identity can see on Vertex AI: the one place it is shown ── */}
            <VertexPanel fold={fold("vertex")} onShown={lift.vertexShown} />
            {/* ── connections: the deployment's own, and those added here ── */}
            <Panel id="model-connections" {...fold("model-connections")} title={TITLES["model-connections"]} caption="One admin adds a connection. A model offered on it takes two.">
              <ModelConnections onModelsChanged={() => { setModelsRead((n) => n + 1); changed(); }} />
            </Panel>
            {/* ── providers: where model calls can go ── */}
            <Panel
              id="providers"
              {...fold("providers")}
              title={TITLES.providers}
              caption="Every endpoint a model call can go to, with the models offered on it."
            >
              <Providers />
            </Panel>
          </>,
        )}

        {/* ═══════════════════ models ═══════════════════ */}
        {pane(
          "models",
          <>
            {/* ── models: the short list every model choice in the console shows ── */}
            <Panel
              id="models"
              {...fold("models")}
              title={TITLES.models}
              caption="Tick a model to offer it to teams; set its tier, price, clearance and fallbacks."
            >
              {/* Read again after a clearance or fallback is saved below, so its own copy of the list never posts the old ones back. */}
              <OfferedModels key={modelsRead} onChanged={changed} />
              <ModelClearance
                onSaved={() => {
                  setModelsRead((n) => n + 1);
                  changed();
                }}
              />
            </Panel>
            {/* ── every model this deployment's locations list, with every rate from Google's price list ── */}
            <Panel
              id="list-prices"
              {...fold("list-prices")}
              title={TITLES["list-prices"]}
              caption="Every model Vertex AI lists at this deployment's locations, with each price read from Google's price list on a schedule."
            >
              <ListPrices />
            </Panel>
          </>,
        )}

        {/* ═══════════════════ tools ═══════════════════ */}
        {pane(
          "tools",
          <>
            {/* ── the MCP registry: tool servers, admitted, pinned and approved ── */}
            <RegistryPanel fold={fold("registry")} onRead={lift.registry} />
            {/* ── tools: what the deployed workflows name, beside the registry ── */}
            <Panel
              id="tools"
              {...fold("tools")}
              title={TITLES.tools}
              caption={notBuilt(unbuilt, "tools") ? undefined : "Each tool an external agent is granted, Saros's own included, and each a deployed workflow names."}
              meta={data && notBuilt(unbuilt, "tools") ? <NotBuiltValue field="tools" /> : undefined}
            >
              <GrantedTools />
              {data && !notBuilt(unbuilt, "tools") && (
                <p className="border-b border-line px-4 py-2 text-[11.5px] text-dim">
                  Named by workflows built here <span className="tnum text-faint">{registered.length}</span>
                </p>
              )}
              {workflowPick && (
                <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2">
                  <span className="grow" />
                  {workflowPick}
                </div>
              )}
              <TableScroll stack stickyFirst className="max-h-[420px] overflow-y-auto">
                <table className="w-full min-w-[960px] border-collapse text-[11.5px]">
                  <thead className="sticky top-0 z-10 bg-surface">
                    <tr className="border-b border-line text-left text-[10.5px] text-faint">
                      <th className="px-4 py-2 font-medium">Tool</th>
                      <th className="px-3 py-2 font-medium">Workflow</th>
                      <th className="px-3 py-2 font-medium">Risk</th>
                      <th className="px-3 py-2 font-medium">Acts outside</th>
                      <th className="px-3 py-2 font-medium">Untrusted output</th>
                      {repeatShown && <th className="px-3 py-2 font-medium">Repeatable</th>}
                      {usage && <th className="px-3 py-2 font-medium">Calls</th>}
                      {usage && <th className="px-3 py-2 font-medium">Last used</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {tools
                      .slice()
                      .sort((a, b) => a.name.localeCompare(b.name) || a.agentName.localeCompare(b.agentName))
                      .map((t, i) => (
                        <tr key={`${t.agent}:${t.name}:${i}`} className="border-b border-line align-top last:border-0">
                          <td data-label="" className="px-4 py-2.5">
                            <span className="flex flex-col gap-0.5">
                              <span className="font-mono text-[11px] text-fg">{t.name}</span>
                              <span className="text-[10.5px] text-faint">{t.registered === false ? "not registered" : t.server === "builtin" ? "built in" : t.server ? `tool server ${t.server}` : ""}</span>
                              {t.description && <span className="line-clamp-2 max-w-[56ch] text-[10.5px] leading-[1.45] text-faint">{t.description}</span>}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">{t.agentName || <span className="text-faint">not stated</span>}</td>
                          <td className="px-3 py-2.5">
                            {t.registered === false ? (
                              <span className="text-[11px] text-err">no tool of this name is registered: a run is refused it</span>
                            ) : t.effectiveRisk ? (
                              <span className="flex flex-col gap-0.5">
                                <Status tone={RISK_TONE[t.effectiveRisk] ?? "neutral"}>{t.effectiveRisk}</Status>
                                {(t.risk || t.declaredRisk) && (
                                  <span className="text-[10px] text-faint">
                                    registered {t.risk || "not stated"}
                                    {t.declaredRisk ? `, declared ${t.declaredRisk}` : ""}
                                  </span>
                                )}
                                {t.effectiveRisk === "destructive" && <span className="text-[10px] text-faint">every call waits for a platform admin</span>}
                              </span>
                            ) : (
                              <span className="text-faint">not stated</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5">{t.sink ? <Tag tone="err">acts outside</Tag> : <span className="text-ghost">no</span>}</td>
                          <td className="px-3 py-2.5">{t.untrusted ? <Tag tone="warn">untrusted</Tag> : <span className="text-ghost">no</span>}</td>
                          {repeatShown && <td className="px-3 py-2.5 text-dim">{t.repeatable === null ? <span className="text-faint">not stated</span> : t.repeatable ? "yes" : "no"}</td>}
                          {usage && <td className="tnum px-3 py-2.5">{t.calls === null ? <span className="text-faint">not stated</span> : t.calls || <span className="text-ghost">0</span>}</td>}
                          {usage && <td className="px-3 py-2.5 whitespace-nowrap text-faint">{t.calls === null ? "" : ago(t.lastUsed)}</td>}
                        </tr>
                      ))}
                    {data && tools.length === 0 && (
                      <tr>
                        <td colSpan={5 + (repeatShown ? 1 : 0) + (usage ? 2 : 0)} className="px-4 py-3 text-faint">
                          {notBuilt(unbuilt, "tools") ? "Not built" : agent ? "This workflow names no tool." : "No deployed workflow names a tool."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </TableScroll>
            </Panel>
            {/* ── the platform as an MCP server ── */}
            <McpPanel fold={fold("mcp")} machine={machine} onRead={lift.mcp} />
          </>,
        )}

        {/* ═══════════════════ attached agents ═══════════════════ */}
        {pane(
          "connections",
          <>
            {/* ── third-party agents: attached over the SDK or A2A ── */}
            <Panel
              id="agents"
              {...fold("agents")}
              title={TITLES.agents}
              caption="Agents built elsewhere, run under this deployment's journal and guardrails."
              meta={
                <>
                  <Tag tone="run" solid>SDK</Tag>
                  <Tag tone="queue" solid>A2A</Tag>
                </>
              }
            >
              <AttachedAgents onLoaded={(agents) => setAttached(agents)} />
              <VendorConnectors />
            </Panel>
          </>,
        )}

        {/* ═══════════════════ sources, peers, allowed hosts ═══════════════════ */}
        {pane(
          "sources",
          <>
            {/* ── sources: the load-bearing table ── */}
            <Panel
              id="sources"
              {...fold("sources")}
              title={TITLES.sources}
              caption={
                data && notBuilt(unbuilt, "sources")
                  ? "Not built"
                  : data
                  ? `${rows.length === 1 ? "1 connection" : `${rows.length} connections`} · ${used} called · ${data.deployment.runs} runs on record`
                  : failed
                    ? "not read"
                    : "reading the workflows…"
              }
            >
              {data && rows.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2">
                  <input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Search by name, kind, tool or workflow"
                    aria-label="Search connections"
                    className="focusable h-7 w-64 max-w-full rounded-sm border border-line bg-canvas px-2 text-[11.5px] text-fg placeholder:text-ghost max-sm:h-8 max-sm:w-full"
                  />
                  <span className="grow" />
                  {workflowPick}
                  <span className="tnum text-[10.5px] text-faint">{shown.length === rows.length ? `${rows.length} listed` : `showing ${shown.length} of ${rows.length}`}</span>
                </div>
              )}

              {!data && !failed && <p className="px-4 py-3 text-[11.5px] text-faint">Reading the workflows&hellip;</p>}
              {failed && <p className="px-4 py-3 text-[11.5px] text-faint">Not read.</p>}
              {data && rows.length === 0 && (
                <p className="px-4 py-6 text-[12px] leading-[1.55] text-dim">
                  {notBuilt(unbuilt, "sources")
                    ? "Not built"
                    : "No workflow built here holds a tool that reaches outside it. The tools of attached agents are on the Tool registry."}
                </p>
              )}

              {data && rows.length > 0 && (
                <TableScroll stack stickyFirst className="max-h-[560px] overflow-y-auto">
                  <table className="w-full min-w-[980px] border-collapse text-left">
                    <thead className="sticky top-0 z-10 bg-surface">
                      <tr className="border-b border-line text-[10.5px] text-faint">
                        <th className="px-4 py-2.5 font-medium">Source</th>
                        <th className="px-3 py-2.5 font-medium">Mode</th>
                        <th className="px-3 py-2.5 font-medium">Tool</th>
                        <th className="px-3 py-2.5 font-medium">Held by</th>
                        <th className="px-3 py-2.5 text-right font-medium">Calls</th>
                        <th className="px-3 py-2.5 font-medium">Last used</th>
                        <th className="px-3 py-2.5 font-medium">Reaches</th>
                        <th className="px-3 py-2.5 font-medium">Use</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((r) => (
                        <tr key={r.key} className="border-b border-line align-top transition-colors last:border-0 hover:bg-raise/50">
                          <td data-label="" className="max-w-[420px] px-4 py-2.5">
                            <span className="flex min-w-0 flex-col">
                              <span className="flex flex-wrap items-baseline gap-2">
                                <span className="font-mono text-[12px] font-medium text-fg">{r.name}</span>
                                {r.kindLabel && <span className="text-[11px] text-dim">{r.kindLabel}</span>}
                              </span>
                              {r.what && <span className="break-words text-[11px] text-faint">{r.what}</span>}
                              {r.wiring && <span className="mt-0.5 break-words font-mono text-[10.5px] leading-[1.5] text-ghost">{r.wiring}</span>}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {r.mode ? (
                              <span title={MODE_MEANS[r.mode]}>
                                <Tag tone={r.mode === "live" ? "run" : "neutral"}>{MODE_LABEL[r.mode]}</Tag>
                              </span>
                            ) : (
                              <span className="text-[11px] text-ghost" title="The kind of this source does not say whether it is a file handed over or a connection.">
                                not stated
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span className="flex flex-col gap-0.5">
                              <span className="font-mono text-[11px] text-dim">{r.tool || "tool not stated"}</span>
                              {r.risk ? <Status tone={RISK_TONE[r.risk] ?? "neutral"}>{r.risk}</Status> : <span className="text-[10.5px] text-ghost">risk not stated</span>}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-[11.5px]">
                            <span className="flex flex-col">
                              <span className="text-dim whitespace-nowrap">{r.heldBy}</span>
                              <span className="font-mono text-[10px] text-ghost">{r.node ? <><span className="whitespace-nowrap"><Named id={r.agent} /></span> · <span className="whitespace-nowrap">{r.node}</span></> : <span className="whitespace-nowrap"><Named id={r.agent} /></span>}</span>
                            </span>
                          </td>
                          <td className="tnum px-3 py-2.5 text-right font-mono text-[11.5px] text-dim">{r.calls === null ? <span className="text-ghost">unknown</span> : r.calls.toLocaleString("en-GB")}</td>
                          <td className="tnum px-3 py-2.5 whitespace-nowrap text-[11.5px] text-dim">{r.calls === null && !r.lastUsed ? <span className="text-ghost">unknown</span> : ago(r.lastUsed)}</td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span className="flex gap-1">
                              {r.taints && <Tag tone="warn">untrusted content</Tag>}
                              {r.sink && <Tag tone="err">acts outside</Tag>}
                              {r.taints === false && r.sink === false && <span className="text-[11px] text-ghost">inside only</span>}
                              {(r.taints === null || r.sink === null) && !r.taints && !r.sink && <span className="text-[11px] text-ghost">not stated</span>}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {r.calls === null ? <span className="text-[11px] text-ghost">unknown</span> : <Status tone={r.calls > 0 ? "ok" : "neutral"}>{r.calls > 0 ? "Called" : "Never called"}</Status>}
                          </td>
                        </tr>
                      ))}
                      {shown.length === 0 && (
                        <tr>
                          <td colSpan={8} className="px-4 py-3 text-[11.5px] text-faint">
                            Nothing matches that search.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </TableScroll>
              )}
            </Panel>
            {/* ── the peer registry: other parties' agents, admitted the way a tool server is ── */}
            <PeersPanel fold={fold("peers")} onRead={lift.peers} />
            {/* ── egress: the hosts outbound requests may reach (9.6) ── */}
            <Panel
              id="egress"
              {...fold("egress")}
              title={TITLES.egress}
              caption={data && notBuilt(unbuilt, "egress") ? undefined : "Hosts a tool call may reach; any other host is refused."}
              meta={data ? notBuilt(unbuilt, "egress") ? <NotBuiltValue field="egress" /> : <span className="tnum text-[10.5px] font-normal text-faint">{data.deployment.egress.length === 1 ? "1 host" : `${data.deployment.egress.length} hosts`}</span> : undefined}
            >
              <div className="flex flex-col gap-2 px-4 py-3">
                {!data && !failed && <span className="text-[11.5px] text-faint">Reading the deployment&hellip;</span>}
                {failed && <span className="text-[11.5px] text-faint">The allowlist could not be read.</span>}
                {data && data.deployment.egress.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {data.deployment.egress.map((h) => (
                      <span key={h} className="rounded-sm border border-line bg-raise px-2 py-1 font-mono text-[11px] text-fg">
                        {h}
                      </span>
                    ))}
                  </div>
                )}
                {data && data.deployment.egress.length === 0 && !notBuilt(unbuilt, "egress") && (
                  <span className="text-[12px] text-dim">No host is on the allowlist.</span>
                )}
                {data && notBuilt(unbuilt, "egress") && (
                  <span className="text-[12px] text-dim">
                    Allowlist: <NotBuiltValue field="egress" />
                  </span>
                )}
                {data && (data.deployment.outbound ?? []).length > 0 && (
                  <>
                    <span className="mt-1 text-[11px] font-semibold text-dim">Outbound destinations</span>
                    <ul className="flex flex-col gap-1">
                      {(data.deployment.outbound ?? []).map((line) => (
                        <li key={line} className="font-mono text-[11px] text-fg">
                          {line}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            </Panel>
          </>,
        )}

        {/* ═══════════════════ access ═══════════════════ */}
        {pane(
          "access",
          <>
            {/* ── credentials: the vault ── */}
            <Panel
              id="credentials"
              {...fold("credentials")}
              title={TITLES.credentials}
              caption="Stored by name; a value is never shown again."
            >
              <Keys onChanged={changed} />
            </Panel>
            {/* ── ingress ── */}
            <Panel
              id="ingress"
              {...fold("ingress")}
              title={TITLES.ingress}
              caption="Keys that may post work here, and the queue."
            >
              <div className="grid gap-px bg-line xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                <div className="flex min-w-0 flex-col bg-surface">
                  <span className="border-b border-line px-4 py-2 text-[10.5px] text-ghost">API keys</span>
                  <ApiKeys />
                </div>
                <div className="flex flex-col bg-surface">
                  <span className="border-b border-line px-4 py-2 text-[10.5px] text-ghost">Queue</span>
                  {queueTotals({ all: data?.queue ?? {} }, Object.keys(data?.queue ?? {}).length > 0).map((q) => (
                    <span key={q.status} className="flex items-center justify-between border-b border-line px-4 py-2 last:border-0" title={JOB_STATUS_META[q.status as keyof typeof JOB_STATUS_META]?.means}>
                      <span className="text-[11.5px] text-faint">{q.label}</span>
                      <span className="tnum text-[12px]">{q.count}</span>
                    </span>
                  ))}
                  {data && Object.keys(data.queue).length === 0 && (
                    <span className="px-4 py-2 text-[11.5px] text-faint">The queue is empty.</span>
                  )}
                </div>
              </div>
              <IngressActivity />
            </Panel>
            {/* ── gates ── */}
            <Panel
              id="gates"
              {...fold("gates")}
              title={TITLES.gates}
              caption="Where each deployed workflow waits for a person, and who answers."
            >
              {(data?.gates ?? []).length === 0 && data && (
                <p className="px-4 py-3 text-[11.5px] text-faint">No deployed workflow declares a gate.</p>
              )}
              {(data?.gates ?? []).map((g, i) => (
                <div key={`${g.agent}-${i}`} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-line px-4 py-2.5 last:border-0">
                  <span className="min-w-0 grow text-[12px]">{g.agentName}</span>
                  <span className={`text-[11.5px] ${g.problem ? "text-err" : "text-faint"}`} title={g.problem || undefined}>
                    {g.problem ? (
                      g.label || "its gates could not be read"
                    ) : g.atOrAbove ? (
                      <>
                        a call at or above <Mono className="text-[11px]">{g.atOrAbove}</Mono>
                        {g.nodes?.length ? ` in ${g.nodes.join(", ")}` : ""}
                        {g.condition ? ` when ${g.condition}` : ""}
                      </>
                    ) : (
                      <>
                        {g.kind && g.kind !== "approval" ? `waits on a ${g.kind} at` : "approval step"} <Mono className="text-[11px]">{g.label || g.node || "unnamed"}</Mono>
                      </>
                    )}
                  </span>
                  <span className="shrink-0 text-[11px] text-faint">
                    {g.problem
                      ? ""
                      : g.approvers.length
                        ? g.approvers.join(", ")
                        : !g.atOrAbove && g.kind && g.kind !== "approval"
                          ? `no person: its ${g.kind} answers`
                          : "anyone holding the approve permission"}
                  </span>
                </div>
              ))}
              {data && (data.platform_holds?.length ? (
                <div className="px-4 py-2.5 text-[10.5px] leading-[1.5] text-faint">
                  Platform holds, on every agent:
                  <ul className="mt-1 list-disc pl-4">
                    {data.platform_holds.map((h) => (
                      <li key={h} title={h}>{h.replace(/\bplatform_admin\b/g, "the platform admin role").replace(/\s*policy\.mass_action\.max\s*/g, " limit ")}</li>
                    ))}
                  </ul>
                </div>
              ) : null)}
            </Panel>
          </>,
        )}

        {/* ═══════════════════ deployment ═══════════════════ */}
        {pane(
          "deployment",
          <>
            {/* ── deployment ── */}
            <Panel id="deployment" {...fold("deployment")} title={TITLES.deployment} caption="Where records are kept and where model calls go.">
              <div className="grid gap-px bg-line sm:grid-cols-2 lg:grid-cols-3">
                {[
                  { k: "Registry", v: !data ? "—" : data.deployment.registry === "postgres" ? "Postgres" : "Workspace files" },
                  { k: "Model gateway", v: !data ? "—" : data.deployment.gateway === "not configured" ? "Not configured" : data.deployment.gateway },
                  { k: "Gateway resource", v: !data ? "—" : data.deployment.endpoint?.replace(/^https:\/\//, "") || "None set", mono: Boolean(data?.deployment.endpoint) },
                  { k: "Billing feed", v: !data ? "—" : notBuilt(unbuilt, "billing") ? "Not built" : data.deployment.billing ? "Connected" : "Not connected" },
                  { k: "Workflows", v: !data ? "—" : `${data.deployment.workflows} saved · ${data.deployment.deployed} deployed` },
                  { k: "Runs on record", v: !data ? "—" : String(data.deployment.runs) },
                ].map((f) => (
                  <div key={f.k} className="flex flex-col gap-0.5 bg-surface px-4 py-2.5">
                    <span className="text-[10.5px] text-ghost">{f.k}</span>
                    <span title={f.v} className={`min-w-0 text-[12px] text-fg [overflow-wrap:anywhere] ${f.mono ? "font-mono text-[11px]" : ""}`}>{f.v}</span>
                  </div>
                ))}
              </div>
            </Panel>
            {/* ── which changes take two admins ── */}
            <Panel id="two-admins" {...fold("two-admins")} title={TITLES["two-admins"]} caption="Everything else takes one, and stopping something always does. Turning one of these to one admin takes two, and only a platform admin approves it.">
              <DeploymentControls rows="two" />
            </Panel>
            {/* ── controls: how strictly the platform holds, set by a platform admin ── */}
            <Panel id="controls" {...fold("controls")} title={TITLES.controls} caption={`How strictly the platform holds. ${savedWords(loosenTakesTwo)}`}>
              <DeploymentControls />
            </Panel>
          </>,
        )}

      </div>
    </div>
  );
}

/** A panel's fold, as the page remembers it. */
type Fold = { folded: boolean; onToggle: () => void };

/** What MCP clients are told when no machine address is set. */
const MCP_UNREACHABLE = "MCP clients cannot reach it";

/** `GET /api/mcp/server` read defensively: an answer without a tool list is no description. */
function mcpDescriptionOf(body: unknown): McpDescription {
  const d = body && typeof body === "object" ? (body as Partial<McpDescription>) : null;
  if (!d || !Array.isArray(d.tools)) throw new Error("GET /api/mcp/server answered without a tool list");
  return { endpoint: String(d.endpoint ?? ""), transport: String(d.transport ?? ""), auth: String(d.auth ?? ""), tools: d.tools, client: d.client && typeof d.client === "object" ? d.client : {} };
}

/** Vertex AI's view (Providers tab): drawn only when there is something to show; tells the page whether it is. */
function VertexPanel({ fold, onShown }: { fold: Fold; onShown: (shown: boolean) => void }) {
  const vertex = useVertex();
  const shown = Boolean(vertex.answer || vertex.error);
  useEffect(() => { onShown(shown); }, [shown, onShown]);
  if (!shown) return null;
  return (
    <Panel id="vertex" {...fold} title={TITLES.vertex} caption="Models this deployment's Google identity can see." className="has-[#vertex-body:empty]:hidden">
      <VertexDetected />
    </Panel>
  );
}

/** The MCP registry (Tools tab): tool servers, admitted, pinned and approved. Read only while the tab is open. */
function RegistryPanel({ fold, onRead }: { fold: Fold; onRead: (registry: ReturnType<typeof useMcp>) => void }) {
  const { servers, twoPerson, error, refresh } = useMcp();
  useEffect(() => { onRead({ servers, twoPerson, error, refresh }); }, [servers, twoPerson, error, refresh, onRead]);
  const alarming = (servers ?? []).filter((x) => STATUS_META[x.status].alarming).length;
  return (
    <Panel
      id="registry"
      {...fold}
      title={TITLES.registry}
      caption="A server's tools reach runs once an admin approves its tool list."
      meta={alarming ? <Tag tone="err" solid>{alarming} need attention</Tag> : <Tag tone="ok" solid>MCP</Tag>}
    >
      <ToolServers servers={servers} twoPerson={twoPerson} error={error} refresh={refresh} />
    </Panel>
  );
}

/** The platform as an MCP server (Tools tab): its description, read only while the tab is open. */
function McpPanel({ fold, machine, onRead }: { fold: Fold; machine: string | null | undefined; onRead: (mcp: McpDescription | null) => void }) {
  const res = useResource<McpDescription>("/api/mcp/server", mcpDescriptionOf);
  const mcp = res.status === "ready" && res.data ? res.data : null;
  const mcpEndpoint = machineAddress(machine, MCP_PATH);
  useEffect(() => { onRead(mcp); }, [mcp, onRead]);
  return (
    <Panel
      id="mcp"
      {...fold}
      title={TITLES.mcp}
      caption="Other agents and tools read this deployment over MCP."
      meta={mcp ? <Tag tone="neutral">MCP</Tag> : undefined}
    >
      {!mcp &&
        (machine === null ? (
          <p className="px-4 py-3 text-[11.5px] leading-[1.55] text-warn">
            {machineLine(machine, MCP_PATH, MCP_UNREACHABLE)}
          </p>
        ) : res.status === "unavailable" || res.status === "error" ? (
          <div className="p-4">
            <DataState resource={res} what="The MCP server description">
              {() => null}
            </DataState>
          </div>
        ) : (
          <span className="block px-4 py-3 text-[11.5px] text-faint">Reading the server description…</span>
        ))}
      {mcp && <div className="grid gap-px bg-line lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="flex flex-col bg-surface">
          <div className="grid gap-px border-b border-line bg-line sm:grid-cols-3">
            {[
              { k: "Endpoint", v: machineLine(machine, MCP_PATH, MCP_UNREACHABLE), mono: Boolean(mcpEndpoint) },
              { k: "Transport", v: mcp.transport || "—", faint: !mcp.transport },
              { k: "Authentication", v: mcp.auth || "—" },
            ].map((f) => (
              <div key={f.k} className="flex flex-col gap-0.5 bg-surface px-4 py-2.5">
                <span className="text-[10.5px] text-ghost">{f.k}</span>
                <span title={f.v} className={`min-w-0 text-[12px] [overflow-wrap:anywhere] ${f.faint ? "text-faint" : "text-fg"} ${f.mono ? "font-mono text-[11px]" : ""}`}>{f.v}</span>
              </div>
            ))}
          </div>
          <span className="border-b border-line px-4 py-2 text-[10.5px] text-ghost">Tools exposed</span>
          {(mcp?.tools ?? []).map((t) => (
            <span key={t.name} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 border-b border-line px-4 py-2 last:border-0 sm:grid-cols-[180px_minmax(0,1fr)_auto]">
              <Mono className="min-w-0 pt-px text-[11px] text-fg">{t.name}</Mono>
              <span className="col-span-2 row-start-2 min-w-0 text-[11px] leading-[1.5] text-faint sm:col-span-1 sm:col-start-2 sm:row-start-1">{t.description}</span>
              <span className="col-start-2 row-start-1 sm:col-start-3"><Tag tone={t.action ? "warn" : "neutral"}>{t.action ? "action" : "read"}</Tag></span>
            </span>
          ))}
        </div>
        <div className="flex flex-col bg-surface">
          <span className="border-b border-line px-4 py-2 text-[10.5px] text-ghost">Connect a client</span>
          <pre className="m-0 overflow-x-auto px-4 py-3 font-mono text-[10.5px] leading-[1.6] text-dim">
            {JSON.stringify((mcp.client as { claude?: unknown } | undefined)?.claude ?? mcp.client ?? {}, null, 2)}
          </pre>
        </div>
      </div>}
    </Panel>
  );
}

/** The peer registry (Sources tab): other parties' agents, admitted the way a tool server is. Read only while the tab is open. */
function PeersPanel({ fold, onRead }: { fold: Fold; onRead: (peers: ReturnType<typeof usePeers>) => void }) {
  const { peers, twoPerson, error, refresh } = usePeers();
  const { session } = useSession();
  useEffect(() => { onRead({ peers, twoPerson, error, refresh }); }, [peers, twoPerson, error, refresh, onRead]);
  const changed = peers && !error ? peerCounts(peers).changed : 0;
  return (
    <Panel
      id="peers"
      {...fold}
      title={TITLES.peers}
      caption="Other parties' agents spoken with over A2A, once approved."
      meta={changed > 0 ? <Tag tone="err" solid>{changed} changed</Tag> : undefined}
    >
      <PeerList peers={peers} twoPerson={twoPerson} me={meOf(session)} error={error} refresh={refresh} />
    </Panel>
  );
}

/**
 * A folding panel: its heading, at most one short line on what it is for,
 * and its body.
 */
function Panel({
  id,
  title,
  caption,
  children,
  folded = false,
  onToggle,
  meta,
  className = "",
}: {
  id: string;
  title: string;
  caption?: string;
  children: React.ReactNode;
  folded?: boolean;
  onToggle?: () => void;
  meta?: React.ReactNode;
  className?: string;
}) {
  return (
    <section id={id} className={`flex scroll-mt-4 flex-col overflow-hidden rounded-md border border-line bg-surface ${className}`}>
      <div data-hue={hueFor(title)} className={`flex flex-col bg-raise/55 transition-colors [&:where(:has(>button:hover))]:bg-raise ${folded ? "" : "border-b border-line"}`}>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={!folded}
          aria-controls={`${id}-body`}
          className="focusable flex w-full items-start gap-3 px-4 py-2.5 text-left"
        >
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={`mt-0.5 shrink-0 text-faint transition-transform ${folded ? "-rotate-90" : ""}`}>
            <path d="M6 9l6 6 6-6" />
          </svg>
          <span className="flex min-w-0 grow flex-col gap-0.5">
            <span className="flex items-center gap-2 text-[15px] font-semibold">
              {title}
              {meta}
            </span>
            {!folded && caption && <span className="max-w-[92ch] text-[11px] leading-[1.55] text-faint">{caption}</span>}
          </span>
          <span className="shrink-0 pt-0.5 text-[10.5px] text-ghost">{folded ? "show" : "hide"}</span>
        </button>
      </div>
      <div id={`${id}-body`} hidden={folded}>
        {children}
      </div>
    </section>
  );
}
