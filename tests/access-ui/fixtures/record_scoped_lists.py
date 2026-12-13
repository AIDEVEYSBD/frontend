"""Writes tests/access-ui/fixtures/scoped-lists.json: the list answers access-ui draws (W3-access-ui-05, 06), each asked by a
person whose only grant is at a scope value no record carries (so every list is empty and cut: `"scoped": true`), and by a
platform administrator (`"scoped": false`): `GET /api/datasets`, `GET /api/knowledge?namespaces=1`, `GET /api/retrieval/access`,
`GET /api/findings?run=`, `GET /api/evidence` (contracts/16 §6).

It is a pytest module that runs inside observability's own test folder, on the whole application (`create_app`) behind the
same stand-in for sign-in as tests/observability/test_routes.py; the scoped person is made with knowledge's own helper
(tests/knowledge/scoping.py `scoped_person`), as authz writes a scoped grant. Every answer is what the routes returned; the
scoped person's random address and the administrator's are replaced by role addresses.

Run from a copy of the I2 backend, after `. dev/env.sh && . <ws>/ws-env.sh`:
    cp <console>/tests/access-ui/fixtures/record_scoped_lists.py tests/observability/test_zz_console_scoped.py
    CONSOLE_FIXTURE_OUT=<console>/tests/access-ui/fixtures/scoped-lists.json \
        PYTHONPATH=$PWD $SAROS_PY -m pytest -q tests/observability/test_zz_console_scoped.py
"""
from __future__ import annotations

import json
import os
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi.testclient import TestClient

from tests.knowledge.scoping import scope_values, scoped_person
from tests.observability.grants import seed_w2_actions
from tests.observability.test_routes import ADMIN, SignedIn


def test_record_scoped_lists() -> None:
    from agentfactory.api.app import create_app

    seed_w2_actions()
    scoped = scoped_person("auditor", scope_values("nobody-here")["nobody-here"])

    class As(SignedIn):
        people = {**SignedIn.people, "scoped": scoped, "admin": ADMIN}

    app = create_app()
    app.user_middleware = [m for m in app.user_middleware if getattr(m.kwargs.get("dispatch"), "__name__", "") != "audit_changes"]
    app.add_middleware(As)
    client = TestClient(app, raise_server_exceptions=False)
    since = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
    until = (datetime.now(timezone.utc) + timedelta(minutes=1)).isoformat()
    asks = {"datasets": "/api/datasets", "stores": "/api/knowledge?namespaces=1", "retrieval": "/api/retrieval/access",
            "findings": "/api/findings?run=run-none&limit=200",
            "evidence": f"/api/evidence?control=AF-AC-01&from={since}&to={until}".replace("+", "%2B")}
    out: dict[str, Any] = {"about": "Recorded by record_scoped_lists.py (reports/w3-access-ui.md) from the whole application in "
                                    "observability's test harness. Times vary per run."}
    for who in ("scoped", "admin"):
        for name, path in asks.items():
            r = client.get(path, headers={"x-test-as": who})
            assert r.status_code == 200, (who, path, r.text)
            out[f"{name}_{who}"] = r.json()
        assert all(out[f"{n}_scoped"]["scoped"] is True for n in asks), {n: out[f"{n}_scoped"].get("scoped") for n in asks}
    text = json.dumps(out).replace(scoped.email, "scoped-auditor@example.com").replace(scoped.sub, "scoped-auditor-sub")
    text = text.replace(ADMIN.email, "admin@example.com").replace(f'"{ADMIN.name}"', '"Platform admin"')
    with open(os.environ["CONSOLE_FIXTURE_OUT"], "w") as f:
        f.write(json.dumps(json.loads(text), indent=1))
