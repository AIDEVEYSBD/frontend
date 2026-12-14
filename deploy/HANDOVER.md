# Deploying this release, and joining the SAST tool

> **This page describes an earlier build.** For the current release (branches `abb-rebuild` and `abb-platform-rebuild`), follow
> [`DEPLOY-GUIDE.md`](DEPLOY-GUIDE.md).

For the team deploying Saros on its own Google Cloud. One page: what to deploy, in what order, what to click
afterwards, and how the SAST tool joins. The same file is in both repositories. The detail behind every step is in
`deploy/GCP.md`; the links below point to its sections.

## 1. What you are deploying

| Part | Repository branch | Commit | Runs on |
|---|---|---|---|
| Backend (the service) | `abb` | `7961aed` or later | GKE |
| Console (the pages) | `abb-platform` | `f302a9c` or later | Cloud Run, or GKE behind an Ingress |

The product is called **Saros** on screen. Its machine names still say `agentfactory` (image, namespace, settings,
commands): use them exactly as written.

## 2. If Saros is already deployed: upgrade

Your pipeline needs **no change**: no new build arguments, required settings or files. Coming from the build of
27 November morning (backend `3b1853f`, console `644552e`)? Every changed file and the full diff are in
`deploy/changes/2026-11-30/` in each repository; nothing was deleted or renamed.

1. Build and push both images from the commits above.
2. Database: the releases since 27 November add migrations `0034` and `0035`. The backend applies them itself when it
   starts (`AUTO_MIGRATE`, on by default; a lock keeps two pods from applying them at once). If your pipeline runs the
   migrate Job (`GCP.md` §4.6), keep it: it does the same.
3. Roll out the backend, then the console.
4. Check: `kubectl exec -n agentfactory deploy/agentfactory -- python -m agentfactory preflight`. Every required
   check must pass.
5. **Set the response timeout to one hour** where the console is served, or chatbot answers are cut off at 30 seconds:
   - **Cloud Run:** `gcloud run services update CONSOLE_SERVICE --timeout=3600`.
   - **GKE Ingress:** apply `deploy/console/console.yaml` again (its BackendConfig carries `timeoutSec: 3600`).
6. Optional setting: `GATEWAY_MODEL_CALLS` (default 64), how many model calls the agents' gateway makes at once.

Then, in the console (a platform admin; a second one approves):
- **SAST's policy** (Configuration → Connections → Third-party agents → SAST → Policy): apply **Security testing
  (SAST/DAST)** under Screening, and switch on **Diagnose blocked calls (Gemini)** if SAST should get Gemini's exact
  reason when it refuses content. Both go to review.
- **Models enabled through Anthropic's Cyber Verification Program, or any model no list shows** (Configuration →
  Models → Connections): **Add a model by name**, then **Check access**, then set its price and the data it may receive.
- **Prices** (Configuration → Models): click **Fill N missing prices from Google**. It needs the Cloud Billing API once:
  `gcloud services enable cloudbilling.googleapis.com`. If ABB pays Google a different rate, type that price instead.
- **Other model endpoints** are added under Connections, not in the backend settings.

`deploy/UPGRADE.md` lists what each release changed.

## 3. If this is the first deployment

Follow `deploy/GCP.md` from the top. The order, with what a real deployment ran into:

| Step | `GCP.md` | Watch for |
|---|---|---|
| Project, APIs, network, Cloud NAT | §2 | A router quota of zero free: ask Google for more first. |
| AlloyDB, database, `vector` extension | §3 | Create the extension as `postgres` before the first migrate. |
| GKE cluster and sandbox node pool | §4.1–4.2 | An organization that requires Shielded VMs needs `--shielded-secure-boot --shielded-integrity-monitoring`. A private cluster needs `--enable-dns-access` to be reachable. |
| Images | §4.3 | — |
| Service account and roles | §4.4, §5 | Retry a role binding that fails just after the account is made. |
| Settings Secret, migrate, backend | §4.5–4.6 | `IAP_ROLE_MAP` must name **two** platform admins: approvals need a second person. |
| Vertex AI, Model Armor, storage | §6–§9 | Without NAT, Model Armor needs the private endpoint in §2.4. |
| Console behind IAP | §10 | Set `IAP_AUDIENCE` on the backend after the console exists. Set the one-hour timeout (step 5 above). |
| Preflight | §13.2 | Every required check passes. |

## 4. After it is up: in the console

Each step is done by a signed-in platform admin. Where it says "second admin", the person who made the change
cannot approve it.

1. **Models:** Configuration → Models. Offer a model (its Google list price fills in; change it if your rate differs), clear it for the data classes it may receive,
   and make it the default. For agents that call tools, use Gemini 2.5 Pro or a Gemini 4 model.
2. **Use case:** Workloads → Use cases → register (for SAST: workload `sast`), send for approval; the second admin
   approves.
3. **Agent:** Configuration → Connections → Third-party agents → attach (id `sast`, grant `finding.record`); the
   second admin approves. Put the key it shows straight into the cluster (§5 below).
4. **Spend caps:** on the agent (a daily cap) and Security and Policy → Policy → guardian (a cap per run); the
   second admin approves.

## 5. Joining the SAST tool

`deploy/SAST.md` is the full guide, in two halves. In short:

**Your side (Saros):**
1. Steps 2–4 above for `sast`.
2. Create the Secret with the agent's key, typed from your shell, never pasted into a chat or a ticket:
   `kubectl -n sast create secret generic agentfactory-agent --from-file=AGENTFACTORY_KEY=/dev/stdin`
3. A database `sast` on the same AlloyDB, with an owner user and an application user (`SAST.md` S8 has the exact
   statements).
4. A sign-in address for the SAST screens: an Ingress with IAP whose BackendConfig health check is `/healthz` on
   the web container's port (`SAST.md` S9), and send the SAST team its IAP audience.
5. Add `WORKLOAD_URLS={"sast":"https://SAST_HOST"}` to the backend's settings and restart.

**The SAST team's side:** build its two images, fill its values file, install with Helm, and run its
`platform-check` (`SAST.md` Part 2).

**It works when:**
- the Workloads page shows SAST as available;
- a scan started from the SAST screens appears under Runs;
- the scan's findings appear on Findings under SAST.

## 6. If something fails

| You see | Cause | Do |
|---|---|---|
| The agent's calls answer 403 `attachment_not_approved` | the second admin has not approved the attachment | approve it (§4 step 3) |
| Model calls answer 503 `screener.unavailable` | Model Armor cannot be reached | the private endpoint or NAT (`GCP.md` §2.4) |
| Google's "Server Error" on an Ingress address | the load balancer's health check asks `/` | set the health path and port in the BackendConfig |
| The chatbot shows "Load failed" after about 30 seconds | the response timeout | §2 step 5 |
| A finding is refused with `modelarmor.response.sdp` | the model quoted a secret's value | the agent masks secrets in findings (the SAST tool does) |
| `kubectl` hangs | a private cluster without the DNS endpoint | `GCP.md` §4.1 |
| A kill seems slow | the agent was inside a model call | from this release the call is cut off within about 2 seconds, and the run reads "Stopping" |
| SAST shows "AI Unavailable… the model stages did not run"; the run's journal says the gateway refused a model call (502) with `malformed_response`, `no token usage` or `no choices` | a build before 27 November midday: Gemini's occasional broken replies were not asked again, and a refusal looked like an outage | upgrade (§2): broken replies are asked again, and a refusal is 400 `model_blocked` |
| A call answers 400 `model_blocked` | Gemini refused the content | `error.blocked` says where; with **Diagnose blocked calls** on, `error.blocked.diagnosis` gives Gemini's reason and ratings |
| A call answers 429 `upstream_rate_limited` or `gateway_busy` | Google's quota, or the gateway is full | wait for `Retry-After`; raise the quota in Google, or `GATEWAY_MODEL_CALLS` |
| A model you enabled in Google is not listed | Google does not list models enabled through programmes such as CVP | **Add a model by name** and **Check access** (§2) |
