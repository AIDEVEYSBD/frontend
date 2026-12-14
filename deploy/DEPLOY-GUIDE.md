# Deploying and setting up Saros

For ABB's DevOps team: what to deploy, what your infrastructure code must create first, what to put in your pipeline, how to
check it worked, and the first steps in the console. The same file is in both repositories. Read it top to bottom once; after
that, an upgrade is section 7 only.

Machine names still say `agentfactory` (image, namespace, settings, commands). Use them exactly as written.

---

## 1. What you are deploying

| Part | Repository and branch | Built from | Runs on |
|---|---|---|---|
| **Backend** (the service) | backend repository, branch `abb-rebuild` | `Dockerfile` at the root | GKE, namespace `agentfactory` |
| **Console** (the web pages) | console repository, branch `abb-platform-rebuild` | `Dockerfile` at the root | Cloud Run, behind IAP |

Use the commit that adds this file, or a later one, in both repositories.

Both images are built once and deployed by digest (`REF@sha256:...`) to every environment. The images contain no addresses or
secrets. Every environment's values are supplied when the image is deployed.

**How people and machines reach it:**

| Who | Path |
|---|---|
| People | browser → internal HTTPS load balancer with IAP → console (Cloud Run) → **console route** (internal load balancer) → backend |
| Applications and agents | **machine route** (regional internal load balancer, its own host name `API_HOST`) → backend |

**What the backend uses:** AlloyDB (Postgres 15+ with `vector`), Vertex AI, Model Armor, Cloud Storage, Secret Manager, Cloud
KMS, Pub/Sub, Cloud Logging and Trace. All of it goes over Private Google Access, and everything else goes out through your egress proxy.

**Pick your overlay** (a folder of settings, one per environment):

| Environment | Backend overlay | Console overlay |
|---|---|---|
| Staging, high-risk cluster | `abb-staging-high` | `abb-staging` |
| Staging, low-risk cluster | `abb-staging-low` (needs the high one's values too) | none (one console per stage) |
| Production, high-risk cluster | `abb-prod-high` | `abb-prod` |
| Production, low-risk cluster | `abb-prod-low` (needs the high one's values too) | none |
| Disaster recovery | `abb-dr` (everything at zero until you fail over) | none |

Start with `abb-staging-high` + `abb-staging`.

---

## 2. Once per environment: what your Terraform creates

Saros's pipeline creates no cloud resources: it only deploys into the cluster. Everything below is your infrastructure
code. Each item has an id (`INF-01` to `INF-18`). If one is missing, the backend's self-check (section 6) names the id.
`deploy/INFRA-REQUIREMENTS.md` has every item in detail.

To print the exact service accounts, roles, secrets and database command for your overlay, run this from the backend
repository. It only prints; it changes nothing.

```sh
deploy/k8s/first-run.sh --project PROJECT_ID --context KUBE_CONTEXT --overlay deploy/k8s/overlays/abb-staging-high > first-run.txt
```

| Group | Items | What to create | What it gives you for section 3 |
|---|---|---|---|
| APIs | INF-02 | Vertex AI, Model Armor, Storage, IAM Credentials, Secret Manager, GKE, AlloyDB, Artifact Registry, Cloud Build, IAP, Compute, DNS, Certificate Manager, Resource Manager, Billing | - |
| Network | INF-03, INF-04, INF-08 | Private Google Access on the node subnet, the route and firewall to its range, a private DNS zone for `googleapis.com` (optional), NetworkPolicy enforcement (Dataplane V2) | the Google range, and whether the DNS zone exists |
| Model Armor | INF-06 | the template in your region, and a Private Service Connect endpoint for `modelarmor.REGION.rep.googleapis.com` | the template name, the endpoint's private address |
| Database | INF-10 | AlloyDB on a private IP, database `agentfactory`, the `vector` extension (created as `postgres`), then the three roles from `deploy/sql/roles.sql` (the exact `psql` command is in `first-run.txt`) | the database's private IP, three passwords (into Secret Manager) |
| Cluster | INF-01, INF-14, INF-18 | GKE with Workload Identity, a GKE Sandbox (gVisor) node pool, KEDA (or use HPA instead: section 3.4) | the node pool name |
| Service accounts | INF-01, INF-05 | five Google service accounts (backend, operators, retrieval, worker, migrate) with the roles in `first-run.txt`, each bound to its Kubernetes account, plus one for the console (no roles) | the six account emails |
| Storage, keys, export | INF-07, INF-11 | the files bucket; a Cloud KMS key (EC_SIGN_P256_SHA256); a Pub/Sub topic for exported records | bucket name, key version name, topic name |
| Vertex AI | INF-09 | Vertex AI in your region; partner models enabled in Model Garden if you want them | - |
| Images and pipeline | INF-15, INF-17 | the Artifact Registry repository; the build account's roles; the Secret Manager secrets listed in `first-run.txt`, created empty | repository name |
| Load balancers | INF-12, INF-16 | the internal HTTPS load balancer with IAP for the console (serverless NEG, backend timeout 3600 s); a reserved internal IP for the console route; the machine route's certificate, regional SSL policy (MODERN, TLS 1.2+), Cloud Armor policy and DNS name; a proxy-only subnet | IAP's "Signed Header JWT Audience", the console route IP, the console and API host names |

**Sign-in.** For staging, use `AUTH_MODE=iap`: IAP signs people in (through Entra via workforce identity federation). For
production, use `AUTH_MODE=entra`: Saros is the Entra application itself (INF-13, `deploy/GCP.md` 10.6), and you also create
the secret `agentfactory-session-secret` (32+ random characters).

---

## 3. Fill in the values

Each overlay has two files of values. Take them from the repository, fill every `CHANGE_ME`, and store them in **Secret
Manager**, never in the repository. The pipeline reads them from there. Neither file holds a secret: passwords stay in their own
secrets.

- Backend: `deploy/k8s/overlays/OVERLAY/topology.env` and `site.env`
- Console: `deploy/cloudrun/overlays/abb-staging/topology.env`

### 3.1 Who gives each value

| Value | Comes from |
|---|---|
| `GCP_PROJECT`, `REGION` | you |
| `BACKEND_GSA`, `OPERATORS_GSA`, `RETRIEVAL_GSA`, `WORKER_GSA`, `MIGRATE_GSA` | your Terraform (service accounts) |
| `DATABASE_URL` | `postgresql://agentfactory@DB_PRIVATE_IP:5432/agentfactory?sslmode=require` (no password: it comes from the secret) |
| `FILES_BUCKET`, `MODEL_ARMOR_TEMPLATE`, `SIGNING_KMS_KEY`, `EXPORT_PUBSUB_TOPIC` | your Terraform |
| `HIGH_RISK_NODE_POOL`, `PROMETHEUS_QUERY_URL` | your Terraform (the sandbox node pool; Managed Prometheus's query address) |
| `CONSOLE_ROUTE_IP` | your Terraform (the reserved internal IP) |
| `API_HOST`, `MACHINE_CERT`, `MACHINE_SSL_POLICY`, `MACHINE_SECURITY_POLICY` | your Terraform (the machine route) |
| `CONSOLE_SOURCE_CIDR`, `LB_PROXY_CIDR`, `DATABASE_CIDR`, `CONTROL_PLANE_CIDR` | network team: the console's subnet, the proxy-only subnet, AlloyDB's range, the GKE control plane's range |
| `EGRESS_PROXY_URL`, `EGRESS_PROXY_CIDR`, `EGRESS_PROXY_PORT`, the last entry of `NO_PROXY` | network team (Zscaler) |
| `APIGEE_CIDR`, `SIEM_OTLP_ENDPOINT`, `SIEM_CIDR` | network team |
| `EGRESS_GOOGLE_RANGES` | network team: `199.36.153.8/30` (private.googleapis.com) or `199.36.153.4/30` (restricted.googleapis.com) |
| `EGRESS_GOOGLE_HOSTS` | `none` if the VPC has a private DNS zone for `googleapis.com`; otherwise the list in `deploy/AGENT-RUNBOOK.md` section 3 |
| `EGRESS_PSC_ENDPOINTS` | `modelarmor.REGION.rep.googleapis.com=PSC_ADDRESS` |
| `DENIED_ADDRESS_RANGES` | the cluster's pod and Service ranges (comma list) |
| `DB_CONNECTION_BUDGET` | database team: how many connections Saros may hold |
| `AUTH_MODE` | `iap` for staging, `entra` for production |
| `IAP_AUDIENCE`, `IAP_SIGNOUT_URL` | IAP's "Signed Header JWT Audience"; leave the sign-out address as it is. Empty with `entra` |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID` | with `entra` only: `https://login.microsoftonline.com/TENANT_ID/v2.0` and Saros's client id; empty with `iap` |
| `IAP_ROLE_MAP` | **the first two platform admins** (section 3.2) |
| `PUBLIC_ORIGIN` | the console's address, e.g. `https://saros.example.com` |
| `PUBLIC_API_URL` | `https://API_HOST` |
| `WORKLOAD_AUDIENCE` | any name for this deployment, e.g. `saros-staging` |
| `AGENT_NAMESPACES` | the namespaces of in-cluster agents that call Saros (e.g. `sast`), or `none` |
| `EGRESS_HOSTS` | hosts tools may reach (comma list), or empty |
| `OTEL_IMAGE` | the OpenTelemetry collector image, by digest |
| `IMAGE` | leave `CHANGE_ME`: the pipeline sets it |
| Console: `CONSOLE_GSA`, `CONSOLE_VPC`, `PUBLIC_ORIGIN`, `BACKEND_ORIGIN` | the console's service account; `[{"network":"NETWORK","subnetwork":"SUBNET"}]`; the same `PUBLIC_ORIGIN`; `http://CONSOLE_ROUTE_IP` |

### 3.2 The first admins

`IAP_ROLE_MAP` names the people who are platform admins on day one. **Name two people.** Every change to access (apps,
roles, scopes, grants, sign-in) must be approved by a second admin, so with one admin nothing can be set up.

```
IAP_ROLE_MAP={"first.admin@abb.com":"platform_admin","second.admin@abb.com":"platform_admin"}
```

With `AUTH_MODE=entra` (production and DR), use `"oid:ENTRA_OBJECT_ID"` instead of the email address: Saros matches
Entra users by object id only, so an email address there would give nobody a role, and `preflight.sh` refuses it.

A value is one of the role names
`platform_admin`, `governance_admin`, `operator` and `auditor`, or a list of them. Any other name is refused:
`preflight.sh` (3.3) stops the pipeline before anything is deployed and names the entry, and the service would not start with
it either. `preflight.sh` also stops when fewer than two people can approve (platform_admin or governance_admin), or when
nobody is a platform_admin.

This is only the start. Once the two admins have signed in, they add everyone else in the console (Identity and access →
Grants), with the four roles or their own custom roles. Each grant waits for the other admin to approve it. You do not need to
change `IAP_ROLE_MAP` again.

### 3.3 Check and store

```sh
deploy/k8s/preflight.sh deploy/k8s/overlays/abb-staging-high     # lists every value still missing; 0 = all set
gcloud secrets versions add agentfactory-topology-env --data-file=deploy/k8s/overlays/abb-staging-high/topology.env --project=PROJECT_ID
gcloud secrets versions add agentfactory-site-env     --data-file=deploy/k8s/overlays/abb-staging-high/site.env     --project=PROJECT_ID
gcloud secrets versions add agentfactory-console-topology-env --data-file=deploy/cloudrun/overlays/abb-staging/topology.env --project=PROJECT_ID
```

Write down the version number each `versions add` prints: the pipeline asks for them.

The passwords go into their own secrets, which your Terraform created empty: `agentfactory-db-password` (the runtime role),
`agentfactory-migrate-database-url` (the owner's full connection string) and `agentfactory-retrieval-database-url` (the
retrieval role's full connection string).

### 3.4 No KEDA in the cluster?

In `deploy/k8s/overlays/OVERLAY/kustomization.yaml`, replace `../../components/keda` with `../../components/hpa` and delete
the `keda-inflight` line.

---

## 4. Your pipeline

Two pipelines, run in this order on every release. Run them only from the protected release branch or tags, never on pull
requests. `deploy/cloudbuild/backend.yaml` and `deploy/cloudbuild/console.yaml` (backend repository) and
`deploy/console/cloudbuild.yaml` (console repository) are ready for Cloud Build. To use another CI, run the same steps in the
same order.

**Step A: build the console image** (console repository):

```sh
gcloud builds submit . --config deploy/console/cloudbuild.yaml --project=PROJECT_ID \
  --substitutions=_IMAGE=REGION-docker.pkg.dev/PROJECT_ID/REPOSITORY/agentfactory-console:RELEASE
```

It prints the image's digest (`...@sha256:...`): that is `CONSOLE_DIGEST` below.

**Step B: build and deploy the backend** (backend repository):

```sh
gcloud builds submit . --config deploy/cloudbuild/backend.yaml --project=PROJECT_ID \
  --substitutions=_OVERLAY=abb-staging-high,_REGION=REGION,_CLUSTER=CLUSTER,_REPOSITORY=REPOSITORY,_TOPOLOGY_VERSION=T,_SITE_VERSION=S,_CONSOLE_IMAGE=CONSOLE_DIGEST
```

What it does, in order:

| Step | What happens |
|---|---|
| `target` | checks the overlay name, the version numbers and the console digest |
| `build`, `push`, `sbom`, `scan`, `scan-gate` | builds the backend image, pushes it, makes its SBOM, scans it (stops on HIGH findings) |
| `egress` | reads the approved egress list from the running backend (on the first deploy, from `site.env`) |
| `render` | fills in the values and checks them; stops on any `CHANGE_ME` or a wrong sign-in setting |
| `running` | writes down what is running now, for rollback |
| `secrets` | creates the namespaces and copies the passwords from Secret Manager into the cluster |
| `deploy` | runs the database migration job, rolls out the backend, then runs the self-check |
| `inventory`, `record` | lists the models offered and writes the release record (it needs your test stage's junit files in `/workspace/junit`) |

**Step C: deploy the console** (from the backend repository, which holds the Cloud Run files):

```sh
gcloud builds submit --config deploy/cloudbuild/console.yaml --project=PROJECT_ID \
  --substitutions=_OVERLAY=abb-staging,_REGION=REGION,_CONSOLE_IMAGE=CONSOLE_DIGEST,_TOPOLOGY_VERSION=C
```

The build account needs:

- `roles/artifactregistry.writer` and `roles/container.developer`;
- `roles/run.developer`, and `roles/iam.serviceAccountUser` on the console's service account;
- `roles/secretmanager.secretAccessor` on the secrets. For a private cluster it also needs a Cloud Build private pool in the
cluster's network.

---

## 5. A low-risk cluster or the DR region

Run Step B again with `_OVERLAY=abb-staging-low` (or `abb-prod-low`, `abb-dr`) against that cluster, adding
`_PAIRED_TOPOLOGY_VERSION=P`, where P is the version of `agentfactory-high-topology-env` (the high overlay's filled `topology.env`).
These clusters start with nothing running, so the self-check in section 6 runs on the high cluster.

---

## 6. Check that it works

```sh
kubectl --context=KUBE_CONTEXT -n agentfactory exec deploy/agentfactory-operators -c agentfactory -- python -m agentfactory preflight
kubectl --context=KUBE_CONTEXT -n agentfactory exec deploy/agentfactory-operators -c agentfactory -- python -m agentfactory egress --probe
```

- **preflight**: it passes with no `FAIL` line and exit code 0. A failing `infra ...` line names the `INF-` item that is
  missing (section 2) and what exactly: the API, the permission and its role, or the address.
- **probe**: it passes with `ok` on Vertex AI, Cloud Storage and Model Armor, and `ok` on "not on the allowlist" (a call outside
  the allowlist must fail).
- **open the console** at `PUBLIC_ORIGIN` as one of the two admins: you see the Overview page with your name and "Platform
  admin" at the bottom left.

---

## 7. Upgrades and rollback

**Upgrade:** run Steps A, B and C with the new commits. You need no new values unless the release notes say so. The database
migration runs inside Step B. Old pods keep serving until the new ones are ready.

This release adds database migration `0244` (the four roles). Migrations only add, never remove, so an older image still runs
on the newer database.

**Rollback:** the release record names the digest that ran before. Deploy it:

```sh
python3 deploy/release/record.py rollback-target --rollback-list deploy/release/rollback-list.json PREVIOUS_REF@sha256:... \
  && deploy/k8s/set-vars.sh OVERLAY_DIR/topology.env IMAGE=PREVIOUS_REF@sha256:... \
  && deploy/k8s/check-rendered.sh OVERLAY_DIR out.yaml && kubectl --context=KUBE_CONTEXT apply -f out.yaml
```

To roll back the console, run Step C with the previous console digest.

---

## 8. First steps in the console

Do these as the two admins named in `IAP_ROLE_MAP`. A change one admin makes waits for the other, under **Approvals**.

1. **Models**: Models and cost → Models. Offer a model (its Google price fills in), choose the data classes it may receive,
   and make it the default. Then press **Check access** under Providers.
2. **People**: Identity and access → Grants. Give people roles: `governance_admin` (access and approvals), `operator` (runs and
   deploys), `auditor` (read-only, audit). The other admin approves each grant.
3. **Use-case apps**: Identity and access → Apps and roles → **Add an app**. The wizard sets up the app, its actions and roles
   and its sign-in in one request. Its last page gives the app team's values to send them, with the integration guide.
4. **Agents and applications**: Workloads → Applications (chatbots, retrieval apps), or Workloads → Attached agents (agents
   with their own loop). Each gets a key shown once: put it straight into that workload's secret store.
5. **Limits**: a daily cost cap per agent, and Models and cost → Run limits for a cap per run.

---

## 9. If something fails

| You see | Cause | Do |
|---|---|---|
| A pipeline step `render` stops with `CHANGE_ME` | a value is not filled | section 3; run `preflight.sh` to list them |
| `render` stops with exit 3 | `AUTH_MODE` is not chosen | section 3.1 |
| preflight `FAIL infra ... INF-xx` | an infrastructure item is missing | section 2, the item it names |
| Model calls answer 503 `screener.unavailable` | Model Armor cannot be reached | INF-06: the PSC endpoint, and `EGRESS_PSC_ENDPOINTS` |
| `kubectl` hangs | a private cluster without its DNS endpoint | create the cluster with `--enable-dns-access` (`deploy/GCP.md` 4.1) |
| The console shows Google's "Server Error" | the load balancer's health check asks `/` | set the health check path and port on the backend service |
| The assistant's answer stops after about 30 seconds | the load balancer's timeout | set the backend service timeout to 3600 s |
| `preflight.sh` lists `IAP_ROLE_MAP` | a role name is wrong, or fewer than two admins are named | section 3.2; the line says which entry |
| Signed in, but "no role" at the bottom left | the person is not in `IAP_ROLE_MAP` and has no grant | an admin grants a role (section 8, step 2) |
| Every change says "Sent for a second administrator's approval" | the rule since this release | the other admin approves it under Approvals |
| An agent's calls answer 403 `attachment_not_approved` | the second admin has not approved the agent | approve it under Approvals |
| A call answers 429 `upstream_rate_limited` | Google's quota | raise the Vertex AI quota |
| SAST's calls to Saros time out inside the cluster | its namespace is not in `AGENT_NAMESPACES` | add it and run Step B again |

---

## 10. What has and has not been proven

- **Proven on our test project** (the backend through the `sandbox` overlay, on an image from before this release): the
  self-check passes for IAP sign-in, the database and schema, Workload Identity, Vertex AI, Cloud Storage, the vault, the
  workers, the egress allowlist and NetworkPolicy enforcement (an address off the list does not connect).
- **Not proven yet:**
  - Model Armor screening on GCP: the test project has no reachable template (INF-06).
  - The Private Service Connect path: rendered and tested locally only.
  - The console on Cloud Run behind the internal load balancer with IAP.
  - The second-admin approvals on GCP.
  - KEDA, Zscaler egress, Apigee, the SIEM collector, ZPA.
  - Sign-in with `AUTH_MODE=entra`: only a real Entra sign-in can prove it.
  - The `abb-*` overlays: they have been rendered with stand-in values only, and nothing has been deployed to ABB.

  Expect the first staging run to turn up values to correct. Preflight names each one.

More detail: `deploy/INFRA-REQUIREMENTS.md` (each infrastructure item), `deploy/k8s/README.md` (the manifests),
`deploy/cloudrun/README.md` (the console's load balancer), and `deploy/GCP.md` (the full reference).
