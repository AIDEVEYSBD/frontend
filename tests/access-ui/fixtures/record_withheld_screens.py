"""Writes tests/access-ui/fixtures/withheld-screens.json: platform health (`GET /api/observability/health`) and an evidence pack
(`GET /api/evidence`) as observability answers them to a view-only person, so with every content field replaced by
`{"withheld": "needs replay.read"}` (contracts/16 §8), for W3-access-ui-02.

It is a pytest module that runs inside observability's own test folder, on the fixtures of tests/observability/test_content_rule.py
(its app, its view-only person and its failed run with a gate note and a detection). Every answer is what the routes returned;
the content marker and the test's random tags are then replaced by fixed words.

Run from a copy of the I2 backend, after `. dev/env.sh && . <ws>/ws-env.sh`:
    cp <console>/tests/access-ui/fixtures/record_withheld_screens.py tests/observability/test_zz_console_withheld.py
    CONSOLE_FIXTURE_OUT=<console>/tests/access-ui/fixtures/withheld-screens.json \
        PYTHONPATH=$PWD $SAROS_PY -m pytest -q tests/observability/test_zz_console_withheld.py
"""
from __future__ import annotations

import json
import os
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi.testclient import TestClient

from agentfactory import db
from agentfactory.events import detections
from tests.observability.test_content_rule import AGENT, MARK, TAG, VIEWER, WITHHELD, _run, client, engine_withholding  # noqa: F401


def fixed(value: Any) -> Any:
    """The answer with the run's random tags replaced, so the fixture reads the same from run to run where it can."""
    return json.loads(json.dumps(value, default=str).replace(MARK, "mark").replace(TAG, "tag"))


def test_record_withheld_screens(client: TestClient) -> None:  # noqa: F811 (pytest fixture taken by name from the import above)
    run_id = _run(VIEWER, gate_note="approved because of the ticket text")
    with db.tx() as conn:
        detections.record(conn, workload_id=AGENT, run_id=None, completion_id=None, place="prompt", control="capability", action="refused",
                          mode="enforce", softened=False, detail={"reasons": ["quoted the ticket text"]})
    health = client.get("/api/observability/health", headers={"x-test-as": "viewer"})
    assert health.status_code == 200, health.text
    body = health.json()
    assert next(f for f in body["runs"]["latest_failures"] if f["run"] == run_id)["error"] == WITHHELD
    assert any(i.get("detail") == WITHHELD for i in body["alerts"]["items"])
    since = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
    until = (datetime.now(timezone.utc) + timedelta(minutes=1)).isoformat()
    pack = client.get(f"/api/evidence?control=AF-AC-01&agent={AGENT}&from={since}&to={until}".replace("+", "%2B"), headers={"x-test-as": "viewer"})
    assert pack.status_code == 200, pack.text
    assert pack.json()["firings"] and pack.json()["decisions"]
    out = {"about": "Recorded by record_withheld_screens.py (reports/w3-access-ui.md) from observability's routes in its own test harness, "
                    "as a view-only person (no replay.read). Ids and times vary per run.",
           "run": run_id, "health": body, "evidence": pack.json()}
    with open(os.environ["CONSOLE_FIXTURE_OUT"], "w") as f:
        json.dump(fixed(out), f, indent=1)
