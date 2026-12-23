/**
 * Each page of the console, as the assistant drawer names it.
 *
 * The drawer (components/assistant.tsx) shows a page's title and offers its
 * suggested questions, and sends the service the page's path and title so the
 * assistant knows where the person stands. `shows` describes the page for
 * people reading this file: it is not sent to the service, whose assistant
 * answers from the service's own records, which it reads itself
 * (agentfactory/assistant in the backend). This module holds data only.
 *
 * Each page's suggestions start with one or two that a read of the service
 * answers, so they come back as blocks (a table, tiles, bars); "What can I do
 * on this page?" and "What is Saros?" are answered from the service's
 * description of the product and its console (its `describe_platform` read,
 * whose list of areas is copied from this console's navigation).
 */

export interface PageInfo {
  title: string;
  shows: string;
  suggested: string[];
}

export const PAGES: Record<string, PageInfo> = {
  "/ask": {
    title: "Assistant",
    shows: "The assistant on a full page: ask about this deployment and open its records as cards in the conversation.",
    suggested: ["What is Saros?", "What requires attention?", "Which findings are open?"],
  },
  "/overview": {
    title: "Overview",
    shows: "Runs, spend and what waits for a person, at a glance.",
    suggested: ["What is Saros?", "How many runs failed this week and why?", "What requires attention?"],
  },
  "/workloads": {
    title: "Apps and agents",
    shows: "Everything onboarded, once each: chatbots, chatbots with documents, agents, workloads and apps that sign people in through Saros, each with its record (activity, policy and prompts, sign-in and access, keys, approvals and acceptance), and the use cases under the list.",
    suggested: ["Which use cases are registered, and in what state?", "Which findings are open?", "How is a use case approved?"],
  },
  "/use-cases": {
    title: "Workloads",
    shows: "The use cases on the workload register as cards: what each does, its owner, how far it has got (registered, approved, set up, live), its last run, its record, and a link to its own console when one is registered.",
    suggested: ["Which use cases are registered, and in what state?", "How is a use case approved?", "Which findings are open?"],
  },
  "/approvals": {
    title: "Approvals",
    shows: "Gates waiting for a person to approve or refuse, and those answered.",
    suggested: ["Which gates are waiting for a person?", "Which gates were answered most recently?", "Why can't I answer a gate on my own run?"],
  },
  "/outcomes": {
    title: "Results",
    shows: "Findings and deliverables the runs produced.",
    suggested: ["Which findings are open?", "How many findings does each use case have?", "What does a confirmed finding mean?"],
  },
  "/findings": {
    title: "Findings",
    shows: "What the runs found, with severity, status and the run behind each.",
    suggested: ["Which findings are open?", "Which findings are critical or high?", "What does accepted mean for a finding?"],
  },
  "/chat": {
    title: "Chat",
    shows: "Conversations with the registered chatbots.",
    suggested: ["Which chatbots are registered?", "What can I do on this page?", "How are a chatbot's answers screened?"],
  },
  "/access": {
    title: "Access log",
    shows: "Who opened which record.",
    suggested: ["Who changed what recently?", "Which changes were refused recently?", "What is written to the access log?"],
  },
  "/control": {
    title: "Control",
    shows:
      "The operational view of deployed workflows, active runs, pending approvals, model spend, latency and control events. Each measure links to supporting run and trace records, and authorized operators can stop an active run.",
    suggested: ["What requires attention?", "Which runs failed in the last 7 days, and why?", "How is spend calculated?"],
  },
  "/finops": {
    title: "Costs",
    shows:
      "What model calls cost, from the cost recorded with each call, by model, person, team, agent, application and step, over a selectable window; a call with no price set is counted as unpriced, never as free. Cost planning prices each step's recorded tokens on every other offered, priced model (a price comparison, not a measurement; whether a smaller model could do the step is not built). It also checks each run's recorded calls against the cost the run records, holds the budgets per rolling period, and shows where each step's calls are routed and by which rule.",
    suggested: ["Which models are offered, and at what price?", "What would this step cost on another offered model?", "Why is a cost shown as unpriced?"],
  },
  "/agents": {
    title: "Agents",
    shows:
      "The one list of the agents saved on this deployment: what each does, its kind and owner, whether production runs it (deployed, not deployed, paused, blocked or retired), its version and last run. Opening a row shows the steps inside the agent with their purpose, permitted tools, execution pattern, derived autonomy and recent activity. Each agent opens to its Configuration, Versions and Bill of materials tabs.",
    suggested: ["Which agents are saved, and which are deployed?", "How does an agent get deployed?", "What is the difference between deleting and retiring an agent?"],
  },
  "/lifecycle": {
    title: "Lifecycle",
    shows:
      "Each agent from design to retirement: designed, reviewed, approved, canary, deployed, retired, every stage lit only by its own record, with where the version stands now. It holds the policy reviews (signed by someone who did not author the version), the promotion gate's deploys with an administrator's override, deployments per environment, rollback with the runs it flags, canary and shadow beside production (a share of queued starts on the candidate, or a mirror of production runs in shadow mode, where nothing above read executes, with the disagreement rate between the pairs), the lineage of an agent cut from a template with the drift since, each agent's autonomy tier with the controls it lacks, and retirement.",
    suggested: ["Which agents have a deployed version?", "What does the promotion gate need for this version?", "How does a shadow run differ from a canary?"],
  },
  "/templates": {
    title: "Templates",
    shows:
      "Templates of saved versions: made from an agent's version, pending until a certifier who holds the certifier role and did not author it signs it, then cut into new agents with their params filled. Each agent cut from one keeps its lineage: the template, the digest it was cut from and the drift since.",
    suggested: ["What can I do on this page?", "Who may certify a template?", "How is drift from a template measured?"],
  },
  "/deliverables": {
    title: "Deliverables",
    shows:
      "What runs write, as records: each document (report, contract, register export) with its state (draft, reviewed at the report gate, published through the sink the gate held, or withdrawn), its history and its file, served only from the outbox with the digest it was written with; and the registers a records backend wrote to, each item with its state and the runs that wrote it.",
    suggested: ["Which findings are open?", "How does the report gate review a deliverable?", "What does a withdrawn deliverable mean?"],
  },
  "/policy": {
    title: "Policy",
    shows:
      "Policy as reviewed change. The rules that decide what runs may do (an attached agent's grants and gate risk, the guardian's limits, the estate breakers, rate limits, the screener, retention, redaction, the controls each autonomy tier requires, an attestation period) are proposed with a diff in their own vocabulary, approved by someone other than the proposer, and applied at their effective time. An applied change can be rolled back at once as a recorded emergency. A simulation rules every recorded tool call in a window again under a proposal with the runtime's own enforcer; nothing executes. A spec's own policy changes through its versions, reviews and the promotion gate.",
    suggested: ["Who changed policy recently?", "Why can't I approve my own change?", "What does an emergency rollback skip?"],
  },
  "/evidence": {
    title: "Evidence",
    shows:
      "An assessor's evidence pack for a control or a framework over a period: the control's firings, the signed decisions on its gates, the policy versions and changes in force, the identities that acted, and the chain verification of every run cited. It reads as JSON and downloads as a zip with a manifest and a SHA-256 per file.",
    suggested: ["What did the audit trail record most recently?", "What is in an evidence pack?", "How do I verify a pack offline?"],
  },
  "/attestations": {
    title: "Attestations",
    shows:
      "Owner attestations: each deployed agent's owner says, on a schedule, that it still does what was approved. The page shows every deployed agent's standing with the overdue list, and each attestation with what changed in the spec since the last one. An overdue attestation is raised as attention.",
    suggested: ["What can I do on this page?", "Who can attest an agent?", "When does an attestation fall due?"],
  },
  "/frameworks": {
    title: "Frameworks",
    shows:
      "Regulatory views: the estate through one framework or regulation, each agent mapped to its obligations with the evidence that meets each (evidenced, configured, not evidenced or not applicable). Frameworks with no clause mapped to a control, DPDP, SEBI and RBI today, say so plainly.",
    suggested: ["What can I do on this page?", "What does evidenced mean here?", "How is an obligation read for an agent?"],
  },
  "/ledger": {
    title: "Ledger",
    shows:
      "The hash chain across the estate: every run's journal is chained, and its last hash is anchored here in order, each run's first entry naming the anchor before it. Walking the ledger verifies every run, and names where a chain breaks, a gap in the ledger, or a genesis no earlier row holds. Retention rules and the tombstones a deletion leaves are here too.",
    suggested: ["Which runs finished in the last 7 days?", "What does a broken chain mean?", "Why is a run tombstoned?"],
  },
  "/bom": {
    title: "AI-BOM",
    shows:
      "An agent's AI bill of materials: its models with deployment and route, its tools with their data classes and sinks' limits, the servers behind them with their names, versions and pinned tool-list digests, its peers with their card digests, the template it was cut from and its digests. It downloads as CycloneDX.",
    suggested: ["Which models does this deployment offer?", "What does a data class do?", "How do I export this for a vendor review?"],
  },
  "/runs": {
    title: "Runs",
    shows:
      "The workspace for launching workflows and reviewing execution. The journal records model and tool calls, control decisions, untrusted-content marks, human approvals, interventions and outputs as they occur.",
    suggested: ["How many runs failed this week and why?", "Which runs are waiting for a person?", "What happens when an action is denied?"],
  },
  "/dependencies": {
    title: "Dependencies",
    shows:
      "The dependency map: every agent and the tools it calls, the servers and connectors that serve them, the sub-agents it invokes, the peers it hands work to, the models it uses and the applications built on them. Each edge is declared by the specs, seen in the journals of the window, or both, with its count, cost, failures and refusals. Picking a node shows its blast radius: the agents that fail if it does (directly or through another agent, with the path), the runs in flight and the applications.",
    suggested: ["What can I do on this page?", "What fails if this tool server goes down?", "Which edges are declared but never used?"],
  },
  "/drift": {
    title: "Drift",
    shows:
      "Per agent, the last day of finished runs against the thirty days before it, on how runs ended, model mix and finding severities (Jensen–Shannon distance, past 0.2), cost per run and working time (Welch's z, past ±2) and refusal rate (two-proportion z). An agent with too few runs in either window is not compared. A shift past a threshold is raised in the attention queue.",
    suggested: ["Which runs failed in the last 7 days?", "Which agents drifted, and on what?", "Why does an agent say not enough runs?"],
  },
  "/guardian": {
    title: "Guardian",
    shows:
      "The guardian: a watcher, not a model, that checks every run in flight about every ten seconds against three per-run limits a person sets through a reviewed policy change: tool calls per run, cost per run in US dollars and refused calls per run, for every agent or the ones listed. Past a limit it does what that limit says: hold the run (its next call at or above write waits for a person), stop it, or raise it for a person. A run whose cost is unknown because a model it called has no price set is raised, never compared as if it cost nothing. The page lists every action it took or raised.",
    suggested: ["Which runs were stopped in the last 7 days?", "What does the guardian do when a run passes a limit?", "Why was a run raised and not stopped?"],
  },
  "/breakers": {
    title: "Breakers",
    shows:
      "The estate's circuit breakers, per sink tool and per peer: past the calls threshold within the window, or after the failures threshold in a row, counted across every run, a breaker opens for its cooldown; every worker is served it and every run is refused the call, then one call is let through. The page shows what is open now and when each closes on its own, the thresholds, and the recent openings with the run that tripped each; a person with configure may close one by hand.",
    suggested: ["What is in the attention queue?", "Why did this breaker open?", "When does a breaker close on its own?"],
  },
  "/evals": {
    title: "Evals",
    shows: "Evaluation suites that execute labelled cases through the production runtime, score outcomes deterministically and compare candidate models using quality, cost and execution time.",
    suggested: ["What is the acceptance status of each use case?", "How does Compare models choose a recommendation?", "What does the threshold on an eval set decide?"],
  },
  "/knowledge": {
    title: "Knowledge base",
    shows:
      "The pipeline and curated register for content available to workflows. It shows source licensing, ingestion and indexing stages, content awaiting human admission, the bucket connectors that ingest a body of documents under a rule an admin admits (with each connector's health and the objects that failed and why), and an Ask panel: Search runs the retrieval stages (hybrid search over meaning and words, re-ranking by the chat model the deployment offers when it offers one, guardrails in the query) and shows the passages; Answer runs the agentic loop (judge the evidence, rewrite and retry the query up to three times, answer from the passages only with every claim cited, check each cited sentence against its passage) and shows the answer with hoverable, clickable citations that open the document at the passage, plus the attempts and the grounding verdicts.",
    suggested: ["Which knowledge sources are registered?", "Which connector objects failed, and why?", "Why is human approval required before indexing?"],
  },
  "/guardrails": {
    title: "Controls",
    shows:
      "The register of controls applied across workflows. Each control identifies its implementation, resulting evidence, related standards, observed events and whether responsibility sits with the platform, the deploying organization or both.",
    suggested: ["What can I do on this page?", "Which controls address prompt injection?", "Which controls remain the deploying organization’s responsibility?"],
  },
  "/configuration": {
    title: "Configuration",
    shows:
      "Everything this deployment is set up with, in folding panels on five tabs: Models (models detected on Google Vertex AI when the deployment can reach it, Providers, Models), Tools (Tool servers, Tool registry, Saros as an MCP server), Connections (Connected sources, Peers, Third-party agents, Egress allowlist), Access (Credentials, Ingress, Where a person signs) and Deployment (Deployment, Controls, Appearance). The open tab is in the address as ?tab=, and each panel is addressed by its id after # in the address, which opens its tab and the panel. Each panel says what it is for in a sentence or two; the longer account of how it works is behind a small disclosure in the panel, and the Third-party agents panel keeps its install lines and snippets behind Show the code. Read from the saved workflows, the run records and the registries: the deployment and its egress allowlist, third-party agents, the platform's own MCP server, the registered tool servers, the connections and tools the workflows hold with their declared risk, scope and observed use, where a person signs, and ingress keys with the queue. Managed here: the providers model calls can go to, the models offered with their tier, prices, the run default and each tier's default, the vault's credentials (referenced from specs by name, values shown masked), the deployment controls (how strictly the platform holds: the second admin, unpriced models, destructive tools, refused tool results, tool descriptions, system-prompt leaks, record masking, model tries and timeouts, screener retries; a platform admin saves them, audited; loosening one waits for a second admin while the deployment asks for two), and the console's appearance. The Peers panel is the A2A peer registry: other parties' agents this deployment hands tasks to and hears tasks from. Registering fetches the peer's agent card signed under a secret the two sides share and pins it by digest; the peer stays pending, neither spoken to nor heard, until a person approves the card (a second person when two-person approval is on). A rescan that finds another card marks the peer changed and refuses it both ways until someone approves again, showing the approved digest against the new one and the skills that moved. A card that could not be fetched is kept with the fetch's error. The secret is shown by its vault name only.",
    suggested: ["Which models are offered, and which is the default?", "Which connectors can act outside the platform?", "Why is this peer refused?"],
  },
  "/explore": {
    title: "Explore",
    shows: "Everything the platform recorded, in three views: tool calls, agent activity and security events. A timeline narrows the window, a filter rail narrows by agent, tool, status, kind of event and person, and each row opens the run entry it came from.",
    suggested: ["Which runs failed in the last 7 days?", "Which tools fail most often?", "Which calls were refused, and by what?"],
  },
  "/dashboards": {
    title: "Dashboards",
    shows: "Three fixed boards drawn from the same records as the pages they link to: security posture (approvals waiting, refusals, kills, lockdown, controls that fired), cost (spend over time, by agent and by model, budget use) and workload results (findings by severity and workload).",
    suggested: ["Which findings are open?", "What needs a security lead's attention?", "Where is spend concentrated?"],
  },
  "/sessions": {
    title: "Sessions",
    shows: "Every live connection and who is behind it: people signed in to the console, agents holding a key or a workload sign-in, and connections held open to tool servers. An administrator can end a session or a client's registration.",
    suggested: ["What can I do on this page?", "Who is connected right now?", "When does a session have to be renewed?"],
  },
  "/authorization": {
    title: "Authorization servers",
    shows: "The outside issuers this deployment trusts: how people sign in to the console, the services trusted to issue a per-person token for a tool, and the issuers whose tokens an agent or worker may exchange for a short session without a stored key.",
    suggested: ["What can I do on this page?", "How do people sign in here?", "What happens when trust in an issuer is withdrawn?"],
  },
  "/access/users": {
    title: "Users and access",
    shows: "Everyone who can sign in or holds access, what each may do and where, when it ends, and what waits for a second admin; Give access, Add people and Import from Excel.",
    suggested: ["Who has access to which app?", "What is waiting for approval?", "Whose access is due for review?"],
  },
  "/access/machines": {
    title: "Agents and API keys",
    shows: "Everything that acts here without being a person: agents, keys, services and tool servers with their owners and findings, API keys, stored credentials and trusted issuers.",
    suggested: ["Which keys have no owner?", "Which credentials need review?", "How do I rotate a key?"],
  },
  "/access/roles": {
    title: "Roles and permissions",
    shows: "Each app's roles and actions, what each role may do, and how many hold it.",
    suggested: ["What may each role do?", "How do I add a role?", "Who holds this role?"],
  },
  "/access/apps": {
    title: "Apps",
    shows: "Each app people are given access to, the agent or application it is, who has access, its roles, its team, and how it connects and signs people in.",
    suggested: ["Who has access to this app?", "Which agents have no access set up?", "How do I add an app?"],
  },
  "/access/sign-in": {
    title: "Single sign-on",
    shows: "How people sign in to Saros and, through Saros, to each app, and the directory Saros reads people from.",
    suggested: ["Which apps sign in through Saros?", "Is the directory connected?", "How do people sign in here?"],
  },
  "/audit-log": {
    title: "Audit log",
    shows: "Every change and approval, every record opened, and every access check, newest first.",
    suggested: ["Who changed what recently?", "Which access checks were refused?", "Who opened this record?"],
  },
};

export function pageFor(path: string): { path: string; info: PageInfo } {
  const key = Object.keys(PAGES).find((k) => path === k || path.startsWith(`${k}/`)) ?? "";
  return key
    ? { path: key, info: PAGES[key] }
    : { path, info: { title: "Saros", shows: "The Saros console.", suggested: ["What is Saros?", "What can I do here?", "How many runs failed this week and why?"] } };
}
