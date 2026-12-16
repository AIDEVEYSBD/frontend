# Upgrading an existing deployment

The same file is in both repositories (the backend and the console). It tells a team that already deploys Saros
from its own pipeline what to change. Each section is one upgrade, newest first. `deploy/GCP.md` stays the full
reference.

To see every changed file yourself, run in each repository:

```sh
git fetch origin
git diff --name-status FROM_COMMIT origin/BRANCH    # A added, M modified, D deleted, R renamed
git diff FROM_COMMIT origin/BRANCH > changes.patch  # the full diff
```

---

## 16 December 2026, third release: platform roles read live from Google Cloud IAM (optional)

**No migration. Nothing changes until you set `ROLE_SOURCE=iam`.** Without it the backend reads roles from
`IAP_ROLE_MAP` exactly as before. With it, people's roles come from the project's IAM policy, read live (cached 60
seconds), so adding or changing a person no longer needs a redeploy. `IAP_ROLE_MAP` keeps counting beside IAM for
break-glass admins.

| What | Where |
|---|---|
| `ROLE_SOURCE=iam` (default `map`), `IAM_ROLES_PROJECT` (default `GCP_PROJECT`), optional `IAM_ROLE_IDS`. Each platform role is one project custom role: `agentFactoryPlatformAdmin`, `agentFactoryAuditor`. `user:`, `group:` (Cloud Identity, transitive) and `domain:` (matched on IAP's `hd` claim) members count; bindings with an IAM condition are ignored | backend settings |
| A person holds every role IAM or the map gives them, never more. If IAM cannot be read, the last policy is used for up to 10 minutes, then the map alone decides. Holds, "nobody holds themselves out" and "the last admin named one by one cannot be held out" (now counting IAM `user:` admins too) are unchanged | backend |
| People page: each person's roles and where each comes from (IAM, an IAM group or domain, or the role map), whether IAM was read, and a link to Google Cloud's IAM page to change a role. The console never writes IAM | backend + console |
| Preflight: new `roles from IAM` line (a warning, not a failure); `roles` counts IAM admins | backend |
| The backend calls `cloudresourcemanager.googleapis.com` and, for `group:` bindings, `cloudidentity.googleapis.com` | egress (GCP.md 2.4) |

To turn it on (GCP.md 10.6, one time): create the two custom roles and the reader role
(`resourcemanager.projects.getIamPolicy`), bind the reader to the backend's Google service account, grant every
person who holds a role today the matching IAM role, then set `ROLE_SOURCE=iam` and restart the backend. Check
preflight's `roles from IAM` line, then trim `IAP_ROLE_MAP` to one or two break-glass admins. To go back, remove
`ROLE_SOURCE` (or set `map`) and restart. The old console keeps working against the new backend; it just does not
show where roles come from.

---

## 4 December 2026: backend `abb` at `8e3bae4`, console `abb-platform` at `ff23cdc`

**Five database migrations (`0036` to `0040`), nothing else in your pipeline.** Run your migrate step before rolling
out the backend, as for every migration: the new backend reads columns the migrations add (`runs.for_email` among
them) and fails on a database without them. No new setting, build argument or manifest. Every new control starts at
how Saros behaved before, so nothing changes until a platform admin changes it. This section covers 2 to 4 December.

| What | Where |
|---|---|
| **Configuration → Deployment → Controls**, new: runs with no data class (allow or refuse), **Model locations allowed** (a list of Vertex AI locations; empty allows any), alerts on repeated injection hits and refused retrievals, screening of knowledge documents when they are staged, and raising a run's data class when a secret or personal data enters it | backend + console |
| **Knowledge**: removing a document deletes what its copies made and says what was deleted; a document can be rolled back to its previous admitted copy | backend + console, migration `0037` |
| **Retrieval access**: a store names the use cases whose runs may read it | backend + console, migration `0038` |
| **Knowledge row-level security**: the database enforces a run's scope on sources, copies and passages when the control is on (off by default). With the tables under forced row security, PostgreSQL does not use the text-search index for these queries, switch on or off; on a large store keyword search is slower | backend + console, migration `0039` |
| **A run names the person it is for**: an attached agent may send `run.user` (`{"email", "name"?}`) when it opens a run. The run list shows "person · via agent" and Costs counts the run under that person. It is the agent's statement: it grants nothing, and such a run is not listed under that person's own runs | backend + console, migration `0040`, `sdk/WIRE.md`, SDK `open_run(user=…)` |
| **Prices and locations on the agent's doors**: `GET /api/a2a/gateway/v1/models` lists each model's price; `GET …/policy` also gives, for each model, its connection's kind and the location its calls are processed in, and the cost guardian's per-run limit when it watches the agent | backend |
| xAI is a named publisher for a Vertex AI connection (Grok models, served from `global` and `us` only) | backend |
| The control **Second admin approves** now also covers a use case's approval. On (the default), the person who registered or last edited a use case still cannot approve it. Off, one platform admin registers and approves, as already held for attached agents, policy changes and model connections | backend |

What a model's provider keeps of what it is sent is not held by Saros; the agent's settings door says so (`not_kept`).

---

## 1 December 2026, second release: controls a platform admin can change

**Nothing to change in your pipeline.** No migration, no setting. Backend and console. Every control starts at how
Saros behaved before, so nothing changes until a platform admin changes it.

| What | Where |
|---|---|
| **Configuration → Deployment → Controls**: second admin approval (attached agents, policy changes, model connections), models with no price (refuse or count as $0), what destructive tools wait for, a refused tool result (refuse the call or withhold it and carry on), tool description hits at admission, a reply that repeats an application's system prompt, record redaction, model call tries, time per model try, Model Armor retries. Applied at once, written to the audit trail. `GET`/`POST /api/controls/settings` | backend, console |
| An attached agent's policy, **Screening**: a secret in a reply or a proposed tool call can now be flagged instead of refused, and so can every check of the tool broker. Only child safety always blocks | backend, console |
| An attached agent's policy, **Screening off**: no screener is asked for that agent at all (no Model Armor, no latency); each call is recorded as `screening.off`. Reviewed like the rest of the policy, unless second admin approval is off | backend, console |
| The agent's own settings (`GET /api/a2a/gateway/v1/policy`) say whether screening is off, and how a refused tool result and an unpriced model are handled | backend |

To switch screening off for SAST on your deployment: Configuration → Connections → Attached agents → `sast` →
**Policy** → **Screening** → **Screening off** → **Propose screening for review**; a second platform admin approves it
under **Approvals** (or turn **Second admin approves** off under Controls first, and it applies at once).

---

## 1 December 2026: an attached agent reads its own settings; where a call's time went

**Nothing to change in your pipeline.** No migration, no setting, backend only. The console is unchanged.

| What | Where |
|---|---|
| `GET /api/a2a/gateway/v1/policy` (the agent's own key, read-only): the models the agent may call with their labels, tiers and prices; its limits with what is used and left now; the period budgets that apply; what it has spent (last 24 hours, last 30 days, the UTC day and month); how its calls are screened and whether blocked calls are diagnosed. `?run=<id>` adds one of its own runs with that run's spend. For an agent's own settings page, such as SAST's: it shows what people set in the Saros console and changes nothing | backend |
| Every chat answer and every refusal on the attached agents' gateway carries `X-Agentfactory-Timing: total_ms=…, model_ms=…, model_tries=…, model_last_try_ms=…, screen_ms=…`, and the same figures as `timing` in the answer (`error.timing` in a refusal). `model_ms` is the whole wait for the model, every try and the pauses between tries | backend |
| SDK 0.3.0 (Python and TypeScript): `af.policy()` and `reply.timing`. 0.2.0 keeps working | `sdk/` |

What the settings door does not carry, because Saros keeps no value for it: a model's context window, a price for
cached input, a long-context price, and a cost cap per run. Saros counts cost as tokens in and tokens out at one
price each, so its figure can differ from Google's bill where cached input is discounted.

---

## 30 November 2026, fifth release: model prices filled from Google

**Nothing to change in your pipeline.** No migration and no setting. One API to enable in the project, once:

```sh
gcloud services enable cloudbilling.googleapis.com --project=$PROJECT_ID
```

No role is needed: Google's list prices are public. Without the API the Models panel says the price list could not
be read, and prices are typed by hand as before.

| What | Where |
|---|---|
| **Prices fill themselves.** Configuration → Models shows Google's list price beside each Gemini and Claude model on Vertex AI. Ticking a model to offer it fills in its price, and **Fill N missing prices from Google** prices the offered models that have none. A price someone entered is never replaced, so a rate agreed with Google stays | backend + console |
| A model the list does not price plainly gets no price, with the reason on its "not priced" mark: a preview without a standard price, Claude on a single region, or a model whose thinking Google prices apart from its other output (Gemini 2.5 Flash) | backend |
| `GET /api/models/prices` (view): the list price of each model a Vertex AI endpoint serves or the deployment offers, read from the Cloud Billing catalogue and held for six hours; `?fresh=1` reads it again | backend |

---

## 30 November 2026, fourth release: why Gemini blocked a call

**Nothing to change in your pipeline.** No migration and no setting: one new field in an attached agent's policy,
`diagnose_blocks` (off by default).

| What | Where |
|---|---|
| **Diagnose blocked calls (Gemini)** in the attached agent's policy editor: a call Gemini refuses (400 `model_blocked`) is asked again of Gemini's native API on the same Vertex AI host and project, and the refusal carries the reason and the safety ratings as `error.blocked.diagnosis`. It costs a second call, counted in the run's cost; after approval the switch is a reviewed change | backend + console |
| The run's journal shows the reason under the refusal, in one line ("Gemini: SAFETY (harassment HIGH)") | console |
| **Gemini's thinking is now counted in the cost.** Vertex AI's OpenAI-compatible endpoint reports thinking tokens apart from `completion_tokens`; they were not counted, so Gemini calls cost more than the console showed and spend caps let more through. From this release they are counted as output, as Google bills them | backend |

---

## 30 November 2026, third release: model connections in the console

**One database migration (`0035_model_connections.sql`), nothing else in your pipeline.** Run your migrate step as for
every release. No settings change; the endpoints in your settings stay as they are and show as "from deployment
settings".

| What | Where |
|---|---|
| Configuration → Models → **Connections**: add a Vertex AI connection (project and location only; it uses the service's own Google identity, so the service account needs Vertex AI User on that project), an OpenAI-compatible endpoint (https address; its key goes into the vault) or Anthropic's API (set up and checked; calls through it are not built yet and answer 501). One platform admin proposes, a second approves; removal the same way | backend + console |
| **Add a model by name**: models no list names (Claude models enabled through Anthropic's Cyber Verification Program, private or allowlisted models) can be offered by their id, and **Check access** makes one real call of one output token to confirm the project can call it | backend + console |
| What stays in Google: granting the service account its roles, and enabling models in Model Garden | — |

A connection that needs a key needs a working vault. The example settings in `GCP.md` §8 use `SECRETS=secret-manager`,
which has not yet been run against Google; `SECRETS=local` with `VAULT_KEY` is the proven store.

---

## 30 November 2026, second release: rate limits, gateway capacity, a screening profile for security tools

**Nothing to change in your pipeline.** No migration and no required setting. One optional setting:
`GATEWAY_MODEL_CALLS` (default 64) caps the model calls naming a run that the attached agents' gateway makes at once.

| What | Where |
|---|---|
| A model provider's 429 is retried as its `Retry-After` says (capped at 20 s); one that persists reaches the agent as **429 `upstream_rate_limited`** with `Retry-After`, not 502; the policy's fallback models are tried first | backend |
| When the gateway is full, a call waits at most 2 s, then gets **429 `gateway_busy`** with `Retry-After: 5` (it used to queue silently behind slow calls) | backend |
| An attached agent's policy has a **screening profile**: named controls (prompt injection on prompts and tool results, malicious URIs, each RAI filter, the platform's patterns) turned from block into flag, each flag recorded on the run. A **`security_testing`** preset for SAST and DAST. Secrets and child safety can never be softened. `GET /api/attached/screening-controls` lists them | backend |
| After approval, `screening` and `injection` are reviewed policy changes like grants and limits (a PATCH naming them is 409 `policy_change`); before approval they save directly | backend |

---

## 30 November 2026: agents inside a workload, and a stop reaches the runs that depend on it

**One database migration, nothing else in your pipeline.** No new settings, build arguments or manifests. Rebuild
both images from the new commits and roll them out as usual; the backend applies `0034_subagent.sql` when it starts
(or run your migration job first, as for every migration). It adds one nullable column, `subagent`, to
`attached_completions` and an index; no existing row is changed.

| What | Where |
|---|---|
| An attached agent names the agent inside it that makes each model or tool call in the header `X-Agentfactory-Subagent: <name>` (`^[a-z0-9][a-z0-9-]{0,62}$`; any other value is 400). The name is recorded on every entry and gateway row the call writes | backend |
| `GET /api/subagents?workload=<id>` (or `?agent=<id>`, permission `view`): the agents inside, with calls, models, tokens, cost, tools, refusals, findings and last seen; the calls nobody labelled as one row | backend |
| SDK **0.2.0** (Python and TypeScript): `chat(..., subagent=)` and `call_tool(..., subagent=)`; `sdk/WIRE.md` and both READMEs show the header for OpenAI and LangChain clients (`default_headers`) | backend `sdk/` |
| Stopping a run also stops the runs waiting on it, up to the top of that chain, and everything below that top; the kill answer marks those runs `dependent` and counts them in `dependents` | backend |
| Workloads: "Agents inside" opens the list; a kill says that the runs waiting on it are stopped too | console |
| A model that refuses the content (Gemini's safety or recitation stop, or a blocked prompt) is answered **400 `model_blocked`** with `error.blocked` = `{stage: prompt\|reply, finish_reason or block_reason, safety_ratings when given, model}`, not 502 `upstream_error`; a blocked reply's tokens are still counted. Vertex AI's OpenAI-compatible endpoint reports every reply stop as `content_filter` and drops Gemini's ratings, and a blocked prompt as no choices (`inferred: true`) | backend |

The SAST agent needs no change to keep working: a call without the header is recorded as unlabelled. To label its
agents, send the header (or update the vendored SDK to 0.2.0 and pass `subagent=`).
## 28 November 2026: Claude and the project's own models are listed

**Nothing changes in your pipeline.** No new build arguments, settings, files or database migrations: rebuild the
backend image from `abb` and roll it out. The console is unchanged by this release.

| What you saw | Why | Now |
|---|---|---|
| Claude enabled in Model Garden but not on Configuration → Models | the guide's `VERTEX_PUBLISHERS=google` left Anthropic out, and on a single-region `REGION` Google lists no partner model | Google, Anthropic, Mistral AI and Meta are always listed; partners are read from Google's global list |
| "Deployed in this project / Registered in this project did not list its models: answered 400 INVALID_ARGUMENT" | Saros asked for 200 rows a page; these lists take at most 100 | 100 a page |
| `REGION=eu` or `us` could not reach Vertex AI | the address was built as `eu-aiplatform.googleapis.com`, which Google refuses | `aiplatform.eu.rep.googleapis.com` (and `.us.`) |

`VERTEX_PUBLISHERS` can stay as it is; it now only adds publishers. Claude models are served on `global`, `us` and `eu`,
not on a single region: if `REGION` is a single region, Claude is listed but calls answer 404 (`GCP.md` §6). Google has
no API that says which Claude models a project has enabled, so all are listed; offer only the ones you enabled, each with
its price and clearance.

---

## 27 November 2026, second release: chatbot and model-call fixes

**Nothing changes in your pipeline.** There are no new build arguments, settings, files to apply or database
migrations. Rebuild both images from the new commits and roll them out as usual.

| What | Where |
|---|---|
| The chatbot has a full page (`/ask`, "Assistant" in the menu); the drawer can dock on the right; a click in an answer opens a card in the chat | console |
| Broken model replies are asked again, the chatbot leaves room for the model's reasoning and asks Gemini for low reasoning effort (answers are several times faster) | backend |
| Claude and other Model Garden partner models can be called once enabled in the project | backend |

**One setting to check if the console runs on GKE behind an Ingress:** the load balancer's default response
timeout is 30 seconds, which cuts off chatbot answers. `deploy/console/console.yaml` now sets `timeoutSec: 3600` in
its BackendConfig; apply that file again, or add the line to yours. On Cloud Run, set the request timeout to 3600
seconds (`--timeout=3600`).

---

## 27 November 2026: backend `abb` at `10ff27b`, console `abb-platform` at `144f8e3`

**From:** the code pushed on 24 November (backend `3a92d18`, console `e36228b`). If your pipeline builds the console
from branch `abb-brand`, read the next section as well.

**The changed files and full diffs** are in each repository under `deploy/changes/2026-11-27/`.

### What changed for your pipeline

| Item | Change | What your pipeline does |
|---|---|---|
| Deleted or renamed files | none, in either repository | nothing |
| Build arguments, Dockerfiles, base images | unchanged (comments only) | nothing |
| Environment variables and settings the images need | none new | nothing |
| Database | two new migrations: `0032_gateway_tool_calls.sql`, `0033_gateway_reasoning_effort.sql` | run the migrate Job **before** rolling out the backend, as `GCP.md` §4.6 and §14 say. If your backend runs with `AUTO_MIGRATE=1`, it migrates on start and you need do nothing |
| Kubernetes manifests (`deploy/k8s/`, `deploy/console/`) | unchanged | nothing |

**Your upgrade, in order:**
1. Build and push both images from the new commits.
2. Run the backend's migrate Job with the new image, and wait for it to complete.
3. Roll out the backend.
4. Roll out the console.
5. Run `preflight` in the backend pod (`GCP.md` §13.2). Every required check must pass.

### What is new in the product (no pipeline change)
- The model gateway takes tool calls, streaming and `reasoning_effort`. Each tool result is screened once.
- Empty text is no longer sent to Model Armor. That was refusing calls as "screener unavailable".
- A use case can be run by an **attached agent** (an agent outside the platform using the SDK). This is how the SAST tool joins.
- Guardian rules may name attached agents.
- The product is called **Saros** wherever a person reads it. Machine names (the `agentfactory` package, image, namespace and settings names, the `X-Agentfactory-Run` header) are unchanged.
- The chatbot answers questions about Saros with tiles, tables and links, and the console has no long explanatory paragraphs.
- Model Garden partner models (Claude and others) can be called. This needs Claude enabled in your project's Model Garden first (`GCP.md` §6).

### Settings you may want (in the backend's settings Secret; re-create it and restart, `GCP.md` §4.5)

| Setting | When |
|---|---|
| `WORKLOAD_URLS={"sast":"https://SAST_HOST"}` | once the SAST tool is joined: the Workloads page lists it and links to its screens |

### What a real deployment taught (added to `GCP.md`)
| If you see | Do |
|---|---|
| GKE cluster ends in ERROR | the org requires Shielded VMs: add `--shielded-secure-boot --shielded-integrity-monitoring` to the cluster and every node pool (§4.1) |
| `kubectl` hangs against a private cluster | `gcloud container clusters update CLUSTER --enable-dns-access`, then `get-credentials --dns-endpoint` (§4.1) |
| Every model call refused "screener unavailable" and nodes have no NAT | Model Armor needs a Private Service Connect endpoint (§2.4) |
| Google "Server Error" on an Ingress address | set the BackendConfig health check to the app's health path and port |

### Joining the SAST tool
Follow `deploy/SAST.md`, which has both halves: what the Saros side sets up, and what the SAST team deploys.

---

## Console from `abb-brand` (the console-only build of 17 November) to `abb-platform`

If your console pipeline still builds branch `abb-brand`, the console became a front end for the backend. Change
the console pipeline:

| Item | Before (`abb-brand`) | Now (`abb-platform`) |
|---|---|---|
| Branch | `abb-brand` | `abb-platform` |
| Cloud Build substitutions (`deploy/console/cloudbuild.yaml`) | `_IMAGE`, `_ORIGIN`, `_QUIET` | `_IMAGE`, `_ORIGIN` only. Remove `_QUIET` from your trigger, or the build fails on an unknown substitution |
| Build arguments | `NEXT_PUBLIC_ORIGIN`, `NEXT_PUBLIC_CONSOLE_QUIET` | `NEXT_PUBLIC_ORIGIN` only |
| Run-time settings on the console | `IAP_AUDIENCE`, `IAP_ROLE_MAP` (in `env.cloudrun.yaml`) | `BACKEND_ORIGIN` only. `IAP_AUDIENCE` and `IAP_ROLE_MAP` move to the **backend's** settings |
| Console service account | read Vertex AI and IAP | needs no role (the console calls no Google API) |
| Network (Cloud Run) | none | Direct VPC egress to the backend's internal load balancer: `--network NETWORK --subnet SUBNET --vpc-egress=private-ranges-only`, with `BACKEND_ORIGIN=http://BACKEND_ILB_IP` (`GCP.md` §10.2–10.3) |
| Files | 92 files deleted, mostly the console's own `app/api/*` routes, now served by the backend. A build from the branch handles this; a pipeline that copies files must delete them too | — |

You also need the **backend** deployed (`GCP.md` §2–§9 once; then its pipeline as above). The console answers 503
until `BACKEND_ORIGIN` reaches it.
