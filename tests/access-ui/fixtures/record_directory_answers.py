"""Records the directory doors' answers for access-ui's console tests (W3-access-ui-36), in four states, against dev/standins/graph.py.

Copy this file to tests/directory/ in a scratch copy of the directory workspace (never into directory's own tree), then:
    DIRECTORY_RECORD_OUT=<console>/tests/access-ui/fixtures/directory-answers.json $SAROS_PY -m pytest tests/directory/test_zz_record_for_console.py
Each answer is kept as {status, body}; request ids and the stand-in's tenant are replaced by fixed stand-ins.
"""
from __future__ import annotations

import json
import os
import re
from typing import Any

import psycopg

import dirsupport
from agentfactory.directory import config, sync

OUT: dict[str, Any] = {}


def keep(name: str, r: Any) -> dict[str, Any]:
    OUT[name] = {"status": r.status_code, "body": r.json()}
    return OUT[name]


def test_record(graph: Any, client: Any, admin: dict[str, str], auditor: dict[str, str], monkeypatch: Any) -> None:
    # A good run (Run now, then the round the chore would start).
    for n in range(3):
        graph.user(dirsupport.unique_email(f"rec{n}"))
    keep("status_configured_never_run", client.get("/api/directory/status", headers=admin))
    keep("run_now_accepted", client.post("/api/directory/run", headers=admin, json={"reason": "RITM0042700"}))
    keep("status_run_requested", client.get("/api/directory/status", headers=admin))
    dirsupport.run(trigger="run_now")
    keep("status_good", client.get("/api/directory/status", headers=admin))
    keep("status_good_auditor", client.get("/api/directory/status", headers=auditor))
    keep("run_now_auditor_refused", client.post("/api/directory/run", headers=auditor, json={}))
    # Another round holds the lock: Run now is refused with the service's sentence.
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as conn:
        conn.execute("SELECT pg_advisory_lock(%s)", (sync.ROUND_LOCK,))
        try:
            keep("run_now_busy", client.post("/api/directory/run", headers=admin, json={}))
            keep("status_running", client.get("/api/directory/status", headers=admin))
        finally:
            conn.execute("SELECT pg_advisory_unlock(%s)", (sync.ROUND_LOCK,))
    # A run with a 429 wait.
    graph.user(dirsupport.unique_email("rec429"))
    graph.fail_next(429, retry_after=1)
    dirsupport.run()
    keep("status_throttled", client.get("/api/directory/status", headers=admin))
    # A failed run (Graph refuses: no User.Read.All).
    graph.deny_graph()
    dirsupport.run()
    keep("status_failed", client.get("/api/directory/status", headers=admin))
    keep("runs", client.get("/api/directory/runs?limit=10", headers=admin))
    graph.deny_graph(False)
    # Never configured.
    for name in config.SWITCHES:
        monkeypatch.delenv(name, raising=False)
    config.directory_settings.cache_clear()
    keep("status_not_configured", client.get("/api/directory/status", headers=admin))
    keep("run_now_not_configured", client.post("/api/directory/run", headers=admin, json={}))
    text = json.dumps(OUT, indent=1, sort_keys=True)
    text = re.sub(r'"request_id": "[^"]+"', '"request_id": "req-recorded"', text)
    if graph.tenant:
        text = text.replace(graph.tenant, "00000000-0000-4000-8000-00000000c0de")
    with open(os.environ["DIRECTORY_RECORD_OUT"], "w") as f:
        f.write(text + "\n")
