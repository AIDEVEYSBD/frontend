"""Records the answers security-ui's console tests read, from this tree's service (checkpoint I2) on a scratch database.

Run in a backend clone of saros-checkpoints/i2/backend, under the shared contract lock and its port range:

    . dev/env.sh && . <workspace root>/ws-env.sh
    AGENTFACTORY_TEST_PORTS=8601-8609 SECURITY_UI_FIXTURES=<console>/tests/security-ui/fixtures/i2 \
      lockf -k <workspace root>/.contract-suite.lock $SAROS_PY -m pytest tests/security_ui_record -q

Each answer is written as {request, status, body} exactly as the service gave it; nothing is edited by hand. A step the service
refuses is written with its refusal, so a fixture never claims a state the service did not reach. This module is a helper of the
console team; it is not part of any backend suite and is never applied to the integration tree.
"""
from __future__ import annotations

import json
import os
import time
from pathlib import Path
from typing import Any

import httpx

from tests.support import platform
from tests.support.client import Api
from tests.support.env import ADMIN, SECOND
from tests.support.standins import CHAT, MODELS, OTHER, SPARE

REVIEWER = "rev.iewer@example.com"
OUT = Path(os.environ.get("SECURITY_UI_FIXTURES", "")).resolve()


def _save(name: str, method: str, path: str, r: httpx.Response, note: str = "") -> dict[str, Any]:
    try:
        body: Any = r.json()
    except ValueError:
        body = r.text
    record = {"recorded_from": "the I2 backend (saros-checkpoints/i2/backend) on a scratch database, tests/security_ui_record",
              "request": f"{method} {path}", "status": r.status_code, "body": body, **({"note": note} if note else {})}
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / f"{name}.json").write_text(json.dumps(record, indent=1, sort_keys=False) + "\n")
    return record


def _call(api: Api, name: str, method: str, path: str, who: str = ADMIN, note: str = "", **request: Any) -> dict[str, Any]:
    return _save(name, method, path, api.person(method, path, who=who, **request), note)


def _approve_app(api: Api, app_id: str) -> httpx.Response:
    """The second person approves the digest an application holds now, through the register (POST .../approve {digest})."""
    detail = api.person("GET", f"/api/workloads/register/{app_id}").json()
    approval = detail.get("approval") if isinstance(detail.get("approval"), dict) else {}
    digest = approval.get("digest") or detail.get("policy_digest") or detail.get("digest")
    return api.person("POST", f"/api/workloads/register/{app_id}/approve", who=SECOND, json={"digest": digest})


def test_out_is_set() -> None:
    assert os.environ.get("SECURITY_UI_FIXTURES"), "set SECURITY_UI_FIXTURES to the console's tests/security-ui/fixtures/i2"


def test_control_room_lists_the_register(api: Api) -> None:
    """W3-security-ui-02: an approved attached agent and an approved application, one call of the application on a model with no
    price, so its cost is null (unknown)."""
    models = [{"id": m, "label": m, "class": "small", "cleared_for": platform.ALL_CLASSES,
               **({} if m == OTHER else {"price_in": platform.PRICE_IN, "price_out": platform.PRICE_OUT}),
               **({"fallbacks": [SPARE]} if m == CHAT else {})} for m in MODELS]
    assert api.person("POST", "/api/config", json={"models": models, "default_model": CHAT, "class_defaults": {"small": CHAT}}).status_code in (200, 202)
    agent = platform.attach(api, "desk-agent")
    app = platform.register_app(api, "Claims desk", models=[OTHER])
    approved = _approve_app(api, app.id)
    called = api.app("POST", "chat/completions", app.key, json={"model": OTHER, "messages": [{"role": "user", "content": "hello"}]})
    note = f"application approve answered {approved.status_code}; its chat call on {OTHER} (no price set) answered {called.status_code}"
    platform.open_run(api, agent.key)
    _call(api, "control", "GET", "/api/control", note=note)
    platform.offer_models(api)


def test_limits(api: Api) -> None:
    """W3-security-ui-27: a disabled limit, a limit with its code, a tool limit, and a standing whose use is unknown."""
    made = []
    for body in (
        {"scope_kind": "deployment", "metric": "cost_usd", "window": "day", "amount": 50, "action": "refuse", "unpriced": "refuse"},
        {"scope_kind": "workload", "scope_ref": "desk-agent", "metric": "requests", "window": "day", "amount": 200, "code": "over_budget"},
        {"scope_kind": "workload", "scope_ref": "desk-agent", "metric": "tool_calls", "tool": "repo.scan", "window": "day", "amount": 40},
        {"scope_kind": "workload", "scope_ref": "desk-agent", "metric": "tokens", "window": "day", "amount": 100000},
    ):
        r = api.person("POST", "/api/limits", json=body)
        made.append(_save(f"limits-post-{len(made)}", "POST", "/api/limits", r))
    last = made[-1]["body"]
    if isinstance(last, dict) and last.get("id"):
        _call(api, "limits-disable", "PATCH", f"/api/limits/{last['id']}", json={"disabled": True})
    _call(api, "limits", "GET", "/api/limits")


def test_guardian_with_run_limits(api: Api) -> None:
    """W3-security-ui-36: per-run limits set and no guardian limit; the guardian's view as it stands at I2."""
    r = api.person("POST", "/api/limits", json={"scope_kind": "workload", "scope_ref": "desk-agent", "metric": "steps", "window": "run", "amount": 30,
                                                "action": "stop"})
    _save("guardian-run-limit", "POST", "/api/limits", r)
    _call(api, "guardian", "GET", "/api/guardian")


def test_planning(api: Api) -> None:
    """W3-security-ui-28: the Costs plan."""
    _call(api, "planning", "GET", "/api/finops/planning?window=30d")


def test_policy_targets_and_mode_change(api: Api) -> None:
    """W3-security-ui-35: the targets list, a screening-mode change of an approved attached agent and of an application, approved by the
    second person, and the register read back."""
    _call(api, "policy-targets", "GET", "/api/policy/targets")
    agent = platform.attach(api, "mode-agent")
    app = platform.register_app(api, "Mode desk")
    _save("application-approve", "POST", f"/api/workloads/register/{app.id}/approve", _approve_app(api, app.id))
    _call(api, "register-agent-before", "GET", f"/api/workloads/register/{agent.id}")
    _call(api, "register-application-before", "GET", f"/api/workloads/register/{app.id}")
    for kind, target, field, value in (("attached", agent.id, "screening_mode", "monitor"), ("application", app.id, "screening_mode", "monitor")):
        made = _call(api, f"mode-change-{kind}", "POST", "/api/policy/changes",
                     json={"target": {"kind": kind, "id": target}, "proposed": {field: value}, "reason": "screening review"})
        change = made["body"].get("id") if isinstance(made["body"], dict) else None
        if change:
            _call(api, f"mode-change-{kind}-approved", "POST", f"/api/policy/changes/{change}/approve", who=SECOND, json={})
        _call(api, f"policy-target-{kind}", "GET", f"/api/policy/targets/{kind}/{target}")
    _call(api, "register-agent-after", "GET", f"/api/workloads/register/{agent.id}")
    _call(api, "register-application-after", "GET", f"/api/workloads/register/{app.id}")


def test_catalogue(api: Api) -> None:
    """W3-security-ui-26 and -29: rules, a dry run, recommendations, a held model (admission pending, then failed), a change answered
    202 under second_person_admin, connections with and without an attestation, and /api/config with the held model's `unusable`."""
    cat = api.person("GET", "/api/catalogue").json()
    version = cat.get("version")
    added = api.person("POST", "/api/catalogue/rules", json={"version": version, "rule": {"conditions": {"data_class": "confidential"}, "model": CHAT,
                                                                                         "reason": "confidential data stays on the cleared model"}})
    _save("rule-added", "POST", "/api/catalogue/rules", added)
    rules = _call(api, "rules", "GET", "/api/catalogue/rules")
    _call(api, "rules-dry-run", "POST", "/api/catalogue/rules/dry-run",
          json={"rules": [{"conditions": {"data_class": "internal"}, "model": SPARE, "reason": "internal to spare"}], "days": 7})
    _call(api, "recommendations", "GET", "/api/catalogue/recommendations")
    api.person("POST", "/api/controls/settings", json={"model_admission_probe": "hold"})
    version = api.person("GET", "/api/catalogue").json().get("version")
    held = api.person("POST", "/api/catalogue/models", json={"version": version, "model": {"id": "held-model", "label": "Held model", "tier": "small", "connection": "default",
                                                                                           "price_in": 1.0, "price_out": 2.0,
                                                                                           "cleared_for": platform.ALL_CLASSES}})
    _save("model-held", "POST", "/api/catalogue/models", held)
    _call(api, "config-held", "GET", "/api/config")
    version = api.person("GET", "/api/catalogue").json().get("version")
    failed = api.person("POST", "/api/catalogue/models", json={"version": version, "model": {"id": "probe-failed", "label": "Probe failed", "tier": "small", "connection": "default",
                                                                                             "price_in": 1.0, "price_out": 2.0,
                                                                                             "cleared_for": platform.ALL_CLASSES}})
    version = failed.json().get("version") if failed.status_code in (200, 201) else version
    _call(api, "admission-failed", "POST", "/api/catalogue/admission",
          json={"version": version, "model": "probe-failed", "result": "failed", "evidence_ref": "probe-run-1"})
    version = api.person("GET", "/api/catalogue").json().get("version")
    _call(api, "model-expired", "PATCH", "/api/catalogue/models/scan", json={"version": version, "available_until": "2026-01-01T00:00:00Z"})
    _call(api, "catalogue", "GET", "/api/catalogue")
    _call(api, "config-held-failed", "GET", "/api/config")
    api.person("POST", "/api/controls/settings", json={"model_admission_probe": "off"})
    base = {"kind": "openai", "label": "Gateway", "auth": "none"}
    attested = {"data_terms_ref": "DPA-2026-114", "retention": "30 days, then deleted", "logging": "prompts not logged", "training_opt_out": True}
    _call(api, "connection-attested", "POST", "/api/models/connections", json={**base, "base_url": "https://203.0.113.30/v1", "attestation": attested})
    _call(api, "connection-partial", "POST", "/api/models/connections", json={**base, "base_url": "https://203.0.113.31/v1",
                                                                           "attestation": {"retention": "none kept"}})
    _call(api, "connection-bare", "POST", "/api/models/connections", json={**base, "base_url": "https://203.0.113.32/v1"})
    _call(api, "connections", "GET", "/api/models/connections")


def test_tool_spend(api: Api) -> None:
    """W3-security-ui-08: the two reads the Costs page's tool modal makes."""
    _call(api, "tool-budgets", "GET", "/api/tool-budgets")
    _call(api, "tool-budgets-usage", "GET", "/api/tool-budgets/usage?workload=desk-agent")


def test_inbox_override(api: Api) -> None:
    """W3-security-ui-03: two gates of one agent naming a workload role; with gate_admin_override refused the platform admin is refused
    and the role holder may answer. Both readings of GET /api/inbox?kind=run_gate are kept."""
    for path, body in (("/api/authz/apps", {"name": "sastx"}), ("/api/authz/apps/sastx/actions", {"name": "finding.triage"}),
                       ("/api/authz/apps/sastx/roles", {"name": "reviewer", "actions": ["finding.triage"]}),
                       ("/api/authz/apps/saros/roles", {"name": "gate_approver", "actions": ["view", "approve"]})):
        r = api.person("POST", path, json=body)
        _save(f"authz-setup-{path.strip('/').replace('/', '-')}", "POST", path, r)
        time.sleep(0.2)
    time.sleep(5.5)  # authz keeps its catalogue for 5 s
    # A person signs in once (IAP stand-in), which makes their platform user; the grants then go to that user.
    _save("reviewer-session", "GET", "/api/auth/session", api.person("GET", "/api/auth/session", who=REVIEWER))
    found = api.person("GET", "/api/authz/users?q=rev.iewer")
    _save("authz-users", "GET", "/api/authz/users?q=rev.iewer", found)
    listed = found.json().get("users") or []
    uid = next((u["id"] for u in listed if u.get("email") == REVIEWER), None)
    assert uid, found.text
    for app_name, role in (("sastx", "reviewer"), ("saros", "gate_approver")):
        r = api.person("POST", "/api/authz/grants", json={"principal": {"user": uid}, "app": app_name, "role": role, "granted_via": "RITM0042001"})
        _save(f"authz-grant-{app_name}-{role}", "POST", "/api/authz/grants", r)
    api.person("POST", "/api/controls/settings", json={"gate_admin_override": "refused"})
    time.sleep(5.5)
    agent = platform.attach(api, "gated-agent")
    for n in range(2):
        run = platform.open_run(api, agent.key)
        g = api.agent("POST", f"/api/sdk/runs/{run}/gate", agent.key, json={"prompt": f"Release report {n + 1}?", "node": "release",
                                                                            "approvers": ["sastx:reviewer"]})
        _save(f"gate-open-{n}", "POST", f"/api/sdk/runs/{run}/gate", g)
    _call(api, "approvals", "GET", "/api/approvals")
    _call(api, "inbox-run-gate-admin", "GET", "/api/inbox?kind=run_gate", who=SECOND,
          note="read by the second platform admin, who did not write the agent: refused by gate_admin_override=refused")
    _call(api, "inbox-run-gate-holder", "GET", "/api/inbox?kind=run_gate", who=REVIEWER)
    api.person("POST", "/api/controls/settings", json={"gate_admin_override": "allowed"})
    time.sleep(5.5)
    _call(api, "inbox-run-gate-admin-allowed", "GET", "/api/inbox?kind=run_gate", who=SECOND,
          note="the same reader with gate_admin_override=allowed: answers as a platform admin override")


def test_fleet_and_kill_switch(variant: Any) -> None:
    """W3-security-ui-22: two stops per request, so three runs give a partial 503 and a resend finishes; kill-all and the kill switch
    likewise, and the kill switch sent again over the standing lockdown."""
    copy = variant("security-ui stops", STOP_MOST_PER_REQUEST="2", WORKERS="0")
    platform.offer_models(copy)
    agent = platform.attach(copy, platform.unique("stop-agent"))
    for _ in range(3):
        platform.open_run(copy, agent.key)
    for n in range(4):
        r = _call(copy, f"fleet-pause-{n}", "POST", "/api/fleet", json={"action": "pause", "agents": [agent.id], "reason": "partial pause"})
        if r["status"] == 200:
            break
    copy.person("POST", "/api/fleet", json={"action": "resume", "agents": [agent.id], "reason": "resume"})
    for _ in range(3):
        platform.open_run(copy, agent.key)
    for n in range(4):
        r = _call(copy, f"kill-all-{n}", "POST", "/api/runs/kill-all", json={"reason": "stop everything"})
        if r["status"] == 200:
            break
    for _ in range(3):
        platform.open_run(copy, agent.key)
    for n in range(4):
        r = _call(copy, f"kill-switch-{n}", "POST", "/api/lockdown", json={"on": True, "reason": "kill switch drill", "kill": True})
        if r["status"] == 200:
            break
    _call(copy, "kill-switch-over-lockdown", "POST", "/api/lockdown", json={"on": True, "reason": "kill switch again", "kill": True})
    _call(copy, "lockdown-plain-over-lockdown", "POST", "/api/lockdown", json={"on": True, "reason": "plain again"})
    copy.person("POST", "/api/lockdown", json={"on": False, "reason": "drill over"})


def test_zz_rule_change_waits_for_a_second_person(api: Api) -> None:
    """W3-security-ui-26: under second_person_admin a rule change answers 202 {change}. Last in the module: switching the control off
    again is itself a loosening that waits for a second person."""
    api.person("POST", "/api/controls/settings", json={"second_person_admin": "on"})
    rules = api.person("GET", "/api/catalogue/rules").json()
    first = (rules.get("rules") or [{}])[0]
    assert first.get("id"), rules
    _call(api, "rule-patch-202", "PATCH", f"/api/catalogue/rules/{first['id']}", json={"version": rules.get("version"), "model": SPARE})
