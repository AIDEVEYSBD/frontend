"""Records the per-workload alert-rule answers security-ui's screening card reads (W3-security-ui-A-02), from screening's wave 3 service
(its workspace, which serves GET/PUT /api/alerts/rules/workload/{id}, api/screening.md section 8.1) and from the I2 service, which does
not serve them yet.

Run in a scratch copy of a backend tree, copied as tests/security_ui_record/test_record_overrides.py, on a scratch database and a
port range of its own (the shared contract lock is for the frozen suites; the recordings in this folder were made without it, on
ports 8751-8759 that no other lane uses):

    . dev/env.sh && . <workspace root>/ws-env.sh
    AGENTFACTORY_TEST_PORTS=8751-8759 SECURITY_UI_FIXTURES=<console>/tests/security-ui/fixtures/screening-w3 SECURITY_UI_TREE=screening \
      $SAROS_PY -m pytest tests/security_ui_record -q

SECURITY_UI_TREE is `screening` (the served doors) or `i2` (the unserved answers only). Each answer is written as {request, sent, status,
body} exactly as the service gave it, with the JSON sent (`sent`) and, for a write while review is on, the family rows as they applied
just before it (`before`, read through the same door), so the console's tests can derive "loosens" from what the service did rather
than from hand-picked numbers. Each record names the sha-256 of the service's `agentfactory/alerts/workload_rules.py` it came from
(fix round 2: the 17:07 recordings preceded screening's window-direction fix). Nothing is edited by hand. This module is a helper of the console team; it is not part of any backend
suite and is never applied to the integration tree.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
from typing import Any

import httpx
import pytest

from tests.support import platform
from tests.support.client import Api
from tests.support.env import ADMIN, AUDITOR

OUT = Path(os.environ.get("SECURITY_UI_FIXTURES", "")).resolve()
TREE = os.environ.get("SECURITY_UI_TREE", "")
SOURCE = {"screening": "screening's wave 3 workspace (saros-ws/screening) on a scratch database, tests/security_ui_record",
          "i2": "the I2 backend (saros-checkpoints/i2/backend) on a scratch database, tests/security_ui_record"}


def _module_sha() -> str:
    """The sha-256 of the service module that decides loosening, read from the tree under test (relative path; null when absent)."""
    module = Path("agentfactory/alerts/workload_rules.py")
    return hashlib.sha256(module.read_bytes()).hexdigest() if module.exists() else ""


def _save(name: str, method: str, path: str, r: httpx.Response, note: str = "", sent: Any = None, before: Any = None) -> dict[str, Any]:
    try:
        body: Any = r.json()
    except ValueError:
        body = r.text
    record = {"recorded_from": SOURCE[TREE], "workload_rules_sha256": _module_sha() or None, "request": f"{method} {path}",
              **({"sent": sent} if sent is not None else {}), **({"before": before} if before is not None else {}),
              "status": r.status_code, "body": body, **({"note": note} if note else {})}
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / f"{name}.json").write_text(json.dumps(record, indent=1) + "\n")
    return record


def _call(api: Api, name: str, method: str, path: str, who: str = ADMIN, note: str = "", **request: Any) -> dict[str, Any]:
    return _save(name, method, path, api.person(method, path, who=who, **request), note, sent=request.get("json"))


def _reviewed_put(api: Api, name: str, path: str, body: dict[str, Any], note: str = "") -> dict[str, Any]:
    """A write while review is on, with the asked families' rows (`applies`, `override`) read through the GET door just before it."""
    rows = {r["family"]: r for r in api.person("GET", path, who=ADMIN).json()["rules"]}
    before = {family: {"applies": rows[family]["applies"], "override": rows[family]["override"]} for family in body}
    return _save(name, "PUT", path, api.person("PUT", path, who=ADMIN, json=body), note, sent=body, before=before)


def test_settings_are_given() -> None:
    assert os.environ.get("SECURITY_UI_FIXTURES"), "set SECURITY_UI_FIXTURES to the console's tests/security-ui/fixtures/screening-w3"
    assert TREE in SOURCE, "set SECURITY_UI_TREE to screening or i2"


@pytest.mark.skipif(TREE != "i2", reason="the unserved answer is recorded from the I2 tree")
def test_i2_does_not_serve_the_overrides(api: Api) -> None:
    agent = platform.attach(api, platform.unique("rule-agent"))
    _call(api, "i2-unserved", "GET", f"/api/alerts/rules/workload/{agent.id}")
    _call(api, "controls-i2", "GET", "/api/controls", note="I2's controls answer: no covers_kinds yet (W-security-ui-01's fallback)")


@pytest.mark.skipif(TREE != "screening", reason="the overrides are served by screening's wave 3 tree")
def test_overrides_round_trip(api: Api) -> None:
    """The card's states: no override; a tightening; a loosening with review off; removing an override; the refusals (child safety,
    a value out of range, a viewer); then review on, where a loosening is refused 409 needs_target and a tightening applies."""
    agent = platform.attach(api, platform.unique("rule-agent"))
    at = f"/api/alerts/rules/workload/{agent.id}"
    _call(api, "rules-none", "GET", at)
    _call(api, "rules-tighten", "PUT", at, json={"injection": {"threshold": 1}})
    _call(api, "rules-loosen-open", "PUT", at, json={"sensitive_data": {"enabled": False, "window_s": 1800}})
    _call(api, "rules-read-back", "GET", at)
    _call(api, "rules-remove", "PUT", at, json={"sensitive_data": None})
    _call(api, "rules-child-safety", "PUT", at, json={"child_safety": {"enabled": False}})
    _call(api, "rules-out-of-range", "PUT", at, json={"injection": {"threshold": 0}})
    _call(api, "rules-auditor", "GET", at, who=AUDITOR)
    _call(api, "rules-loosening-override", "PUT", at, json={"responsible_ai": {"threshold": 9}},
          note="review off: an override looser than the family's rule, so removing it later is a tightening")
    _call(api, "family-rules", "GET", "/api/alerts/rules", note="each family's deployment rule: what applies once an override is removed")
    platform.set_controls(api, second_person_admin="on", second_person="on")
    _call(api, "rules-reviewed", "GET", at)
    _reviewed_put(api, "rules-loosen-reviewed", at, {"injection": {"threshold": 9}})
    _reviewed_put(api, "rules-tighten-reviewed", at, {"hidden_text": {"threshold": 2}})
    # Fix round 2 (verify-2 M1, L1): the window alone, both ways, on a family with no override (10 min), then removals both ways.
    _reviewed_put(api, "rules-window-shorter-reviewed", at, {"sensitive_data": {"window_s": 300}}, note="5 min against 10 min: fewer alerts")
    _reviewed_put(api, "rules-window-longer-reviewed", at, {"sensitive_data": {"window_s": 1800}}, note="30 min against 10 min: more alerts")
    _reviewed_put(api, "rules-remove-tightening-reviewed", at, {"injection": None},
                  note="removing a tightening override (1 in 10 min) puts back the family's 3 in 10 min: a loosening")
    _reviewed_put(api, "rules-remove-loosening-reviewed", at, {"responsible_ai": None},
                  note="removing a loosening override (9 in 10 min) puts back the family's 3 in 10 min: a tightening")
    # Fix round 3 (verify-3 L1): switching a family's alerts off, on a family with no override, is a loosening.
    _reviewed_put(api, "rules-disable-reviewed", at, {"malicious_uri": {"enabled": False}}, note="alerts switched off: none open at all")
    app = platform.register_app(api, platform.unique("rule-app"))
    _call(api, "rules-application", "GET", f"/api/alerts/rules/workload/{app.id}", note="an application's rules: the door takes any workload")
    _call(api, "controls-screening-w3", "GET", "/api/controls", note="screening's controls answer, with covers_kinds (W3-screening-35)")
