"""Writes tests/access-ui/fixtures/inventory-answers.json: workloads' own answers to the inventory doors of item 07 (api/workloads.md
§10.13): a registered workload's bill of materials as JSON and as CycloneDX, its connected sources, the register list, the dependency
map with a registered agent and application, and the refusals (404 for a declared workload, 400 for another format).

It is a pytest module that runs inside workloads' own test folder, with workloads' fixtures (`legacy`, `people`, `http`), the way
tests/workloads/test_bom.py and test_inventory.py build their workloads. Every answer is what workloads' routes returned.

Run from a copy of the workloads workspace, after `. dev/env.sh && . <ws>/ws-env.sh`:
    cp <console>/tests/access-ui/fixtures/record_inventory_answers.py tests/workloads/test_zz_console_record.py
    CONSOLE_FIXTURE_OUT=<console>/tests/access-ui/fixtures/inventory-answers.json \
        PYTHONPATH=$PWD $SAROS_PY -m pytest -q tests/workloads/test_zz_console_record.py
"""
from __future__ import annotations

import hashlib
import json
import os
import re
from typing import Any

from agentfactory import db

# The workloads harness names its people; the fixture keeps role addresses only (no person's name).
ROLES = {
    "ada@example.test": "admin@example.com", '"name": "Ada"': '"name": "Admin"', "sub-ada": "sub-admin",
    "bob@example.test": "second.admin@example.com", '"name": "Bob"': '"name": "Second admin"', "sub-bob": "sub-second-admin",
    "approver@example.test": "approver@example.com", "attacher@example.test": "attacher@example.com",
    "registrant@example.test": "registrant@example.com",
}
PIN = "sha256:" + hashlib.sha256(b"console inventory tool list").hexdigest()


def got(r: Any) -> dict[str, Any]:
    try:
        body = r.json()
    except ValueError:
        body = r.text
    return {"status": r.status_code, "content_type": r.headers.get("content-type", ""), "body": body}


def test_record_console_answers(legacy: dict[str, Any], people: dict[str, Any], http) -> None:
    db.execute("""INSERT INTO tool_servers (id, label, url, status, pin, risks, risks_digest, added_by, added_by_sub)
                  VALUES ('invcon', 'Inventory tools', 'https://inventory.example.org/mcp', 'approved', %s, %s, %s, 'Admin', 'sub:admin')
                  ON CONFLICT (id) DO NOTHING""",
               (db.J({"digest": PIN, "at": "2026-12-10T00:00:00Z", "tools": [
                   {"name": "scan", "title": "Scan", "description": "Scans a repository", "inputSchema": {"type": "object"},
                    "outputSchema": None, "annotations": {}}]}), db.J({"scan": "read"}), PIN))
    made = http("admin", "POST", "/api/attached", {"id": "con-agent", "name": "Console agent", "model": "chat-small", "grants": ["invcon.scan", "notify.send"]})
    assert made.status_code == 201, made.text
    digest = made.json()["agent"]["policy_digest"]
    db.execute("INSERT INTO knowledge_stores (id) VALUES ('con-store') ON CONFLICT DO NOTHING")
    db.execute("""INSERT INTO knowledge_sources (store_id, id, kind, name, url, data_class) VALUES
                  ('con-store', 'nist', 'address', 'NIST feed', 'https://feeds.example.org/nist.json', 'public'),
                  ('con-store', 'handbook', 'upload', 'Handbook', '', 'internal') ON CONFLICT DO NOTHING""")
    db.execute("INSERT INTO knowledge_grants (agent_id, store_id, rights) VALUES ('con-agent', 'con-store', '{read}') ON CONFLICT DO NOTHING")
    out: dict[str, Any] = {"agent": "con-agent"}
    out["bom_before_approval"] = got(http("auditor", "GET", "/api/workloads/register/con-agent/bom"))
    assert http("second", "POST", "/api/workloads/register/con-agent/approve", {"digest": digest}).status_code == 200
    out["bom"] = got(http("auditor", "GET", "/api/workloads/register/con-agent/bom"))
    out["bom_cyclonedx"] = got(http("auditor", "GET", "/api/workloads/register/con-agent/bom?format=cyclonedx"))
    out["bom_bad_format"] = got(http("auditor", "GET", "/api/workloads/register/con-agent/bom?format=spdx"))
    out["sources"] = got(http("auditor", "GET", "/api/workloads/register/con-agent/sources"))
    policy = {"models": ["chat-small"], "data_class": "internal", "system_prompt": "Answer briefly."}
    app = http("admin", "POST", "/api/applications", {"name": "Console bot", "class": "chatbot", "owner": "Search", "policy": policy}).json()["application"]
    assert http("second", "POST", f"/api/workloads/register/{app['id']}/approve", {"digest": app["policy_digest"]}).status_code == 200
    out["application"] = app["id"]
    out["bom_application"] = got(http("auditor", "GET", f"/api/workloads/register/{app['id']}/bom"))
    out["sources_application"] = got(http("auditor", "GET", f"/api/workloads/register/{app['id']}/sources"))
    declared = http("admin", "POST", "/api/workloads/register", {"id": "con_declared", "name": "Declared"})
    assert declared.status_code in (200, 201), declared.text
    out["bom_declared"] = got(http("auditor", "GET", "/api/workloads/register/con_declared/bom"))
    out["register"] = got(http("auditor", "GET", "/api/workloads/register"))
    out["dependencies"] = got(http("auditor", "GET", "/api/dependencies"))
    out["blast_agent"] = got(http("auditor", "GET", "/api/dependencies/agent:con-agent/blast-radius"))
    fixture = {"about": "Recorded by record_inventory_answers.py (W3-access-ui-21) from workloads' own routes in its own test harness "
                        "(api/workloads.md §10.13). Ids and times vary per run. The harness's people are written as role addresses.", **out}
    text = json.dumps(fixture, indent=1, default=str)
    for was, now in ROLES.items():
        text = text.replace(was, now)
    left = re.findall(r"[\w.+-]+@[\w.-]+", text)
    assert all(m.endswith("@example.com") for m in left), sorted(set(left))
    assert not re.search(r'"(Ada|Bob)"|sub-(ada|bob)', text)
    with open(os.environ["CONSOLE_FIXTURE_OUT"], "w") as f:
        f.write(text + "\n")
