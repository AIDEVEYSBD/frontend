"""Writes tests/access-ui/fixtures/knowledge-answers.json: knowledge's own answers to the console doors of items 03, 04 and 08
(api/knowledge.md §9.2 domains, §9.6 the passages each search returned, §9.8 dataset versions, grants and approval).

It is a pytest module that runs inside knowledge's own test folder, so it uses knowledge's scratch database, stand-in embedder and
people exactly as knowledge's tests do (tests/knowledge/test_datasets.py, test_domains.py, test_retriever.py). Nothing is invented:
every answer is what knowledge's routes returned. Ids and times vary from run to run.

Run from a copy of the knowledge workspace, after `. dev/env.sh && . <ws>/ws-env.sh`:
    cp <console>/tests/access-ui/fixtures/record_knowledge_answers.py tests/knowledge/test_zz_console_record.py
    CONSOLE_FIXTURE_OUT=<console>/tests/access-ui/fixtures/knowledge-answers.json \
        PYTHONPATH=$PWD $SAROS_PY -m pytest -q tests/knowledge/test_zz_console_record.py
"""
from __future__ import annotations

import json
import os
import secrets
from typing import Any

import psycopg
import pytest
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient

from agentfactory import controls, db, storage
from agentfactory.api.routes import datasets as dataset_routes
from agentfactory.api.routes import knowledge as knowledge_routes
from agentfactory.identity.person import Person
from agentfactory.knowledge import models, service

from .conftest import _BASE, ADMIN, admitted_document, application, unique

SECOND = Person(sub="second-admin-sub", email="second@example.com", name="Second Admin", roles=("platform_admin",),
                permissions=("view", "configure", "run", "approve"))
VIEWER = Person(sub="viewer-sub", email="viewer@example.com", name="Viewer", roles=("auditor",), permissions=("view",))
FIRST = b"host,port\nfw-1,443\n"
LATER = b"host,port\nfw-1,443\nfw-2,22\n"
POLICY = "Access control policy. Every account is reviewed each quarter by its owner, and a dormant account is disabled after ninety days."
INCIDENT = "Incident response. A security incident is reported within one hour to the security operations centre on call."


def console_app(router: Any, caller: dict[str, Person]) -> TestClient:
    app = FastAPI()

    @app.middleware("http")
    async def as_caller(request: Request, call_next: Any) -> Any:
        request.state.person = caller["who"]
        return await call_next(request)

    @app.exception_handler(HTTPException)
    async def refused(request: Request, e: HTTPException) -> JSONResponse:
        return JSONResponse(e.detail if isinstance(e.detail, dict) else {"error": str(e.detail)}, status_code=e.status_code)

    app.include_router(router)
    return TestClient(app)


def got(r: Any) -> dict[str, Any]:
    return {"status": r.status_code, "body": r.json()}


def record_datasets(monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    caller = {"who": ADMIN}
    out: dict[str, Any] = {}
    with console_app(dataset_routes.router, caller) as c:
        made = c.post("/api/datasets", files={"file": ("rules.csv", FIRST, "text/csv")},
                      data={"name": "firewall rules", "kind": "firewall_export", "data_class": "internal", "owner": "network team",
                            "manifest": json.dumps({"rows": 1, "source": "fw-1 export"})})
        assert made.status_code == 201, made.text
        ds = made.json()["id"]
        out["uploaded"] = got(made)
        out["detail_approved"] = got(c.get(f"/api/datasets/{ds}"))
        tampered = c.post("/api/datasets", files={"file": ("rules.csv", FIRST, "text/csv")},
                          data={"name": "tampered rules", "kind": "firewall_export", "data_class": "internal"}).json()
        key = db.row("SELECT storage_key FROM dataset_versions WHERE dataset_id = %s AND version = 1", (tampered["id"],))["storage_key"]
        storage.put(key, b"host,port\nfw-1,0\n", "text/csv")
        out["file_checksum_mismatch"] = got(c.get(f"/api/datasets/{tampered['id']}/file"))
        real = controls.value
        monkeypatch.setattr(controls, "value", lambda key: "on" if key in ("second_person_admin", "second_person") else real(key))
        out["version_draft"] = got(c.post(f"/api/datasets/{ds}/versions", files={"file": ("rules.csv", LATER, "text/csv")}, data={"owner": "network team"}))
        out["detail_with_draft"] = got(c.get(f"/api/datasets/{ds}"))
        out["approve_by_uploader"] = got(c.post(f"/api/datasets/{ds}/versions/2/approve", json={}))
        caller["who"] = VIEWER
        out["approve_by_viewer"] = got(c.post(f"/api/datasets/{ds}/versions/2/approve", json={}))
        caller["who"] = SECOND
        out["approve_by_second"] = got(c.post(f"/api/datasets/{ds}/versions/2/approve", json={"note": "checked the export"}))
        out["approve_again"] = got(c.post(f"/api/datasets/{ds}/versions/2/approve", json={}))
        caller["who"] = ADMIN
        out["grants_put"] = got(c.put(f"/api/datasets/{ds}/grants", json={"workloads": ["wl-firewall"]}))
        out["detail_after"] = got(c.get(f"/api/datasets/{ds}"))
        monkeypatch.setattr(controls, "value", real)  # the domains and searches below run with the harness's own controls
    out["detail_before_0203"] = record_before_0203()
    return out


def record_before_0203() -> dict[str, Any]:
    """A dataset on record before 0203, migrated, then read through the route (as test_datasets_on_record_before_0203_... builds it)."""
    name = f"test_knowledge_up_{secrets.token_hex(4)}"
    current = os.environ["DATABASE_URL"]
    with psycopg.connect(f"{_BASE}/postgres", autocommit=True) as admin:
        admin.execute(f'CREATE DATABASE "{name}"')
    try:
        with psycopg.connect(f"{_BASE}/{name}") as conn:
            files = {n: db._migration_files()[n] for n in db.migration_names()}
            names = sorted(files)
            for n in [n for n in names if n < "0203"]:
                conn.execute(files[n].read_text())
            conn.execute("""INSERT INTO datasets (id, name, kind, data_class, file_name, content_type, size_bytes, sha256, storage_key, owner_sub, owner_email)
                            VALUES ('ds-old', 'old export', 'other', 'internal', 'a.csv', 'text/csv', 3, %s, 'datasets/ds-old/a.csv',
                                    'user:1', 'old@example.com')""",
                         ("a" * 64,))
            for n in [n for n in names if n >= "0203"]:  # 0203 moves the row to version 1; the rest as applied after it
                conn.execute(files[n].read_text())
            conn.commit()
        db.close_pool()
        db.open_pool(f"{_BASE}/{name}", size=2)
        with console_app(dataset_routes.router, {"who": ADMIN}) as c:
            return got(c.get("/api/datasets/ds-old"))
    finally:
        db.close_pool()
        db.open_pool(current, size=4)
        with psycopg.connect(f"{_BASE}/postgres", autocommit=True) as admin:
            admin.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')


def record_domains(monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    monkeypatch.setattr(models, "offered", lambda tier="": None)
    caller = {"who": ADMIN}
    out: dict[str, Any] = {}
    network, finance, loose = unique("network"), unique("finance"), unique("loose")
    admitted_document(network, "firewall-review", POLICY)
    admitted_document(finance, "firewall-costs", INCIDENT)
    admitted_document(loose, "loose-notes", POLICY + " Loose.")
    dom = unique("dom-net")
    with console_app(knowledge_routes.router, caller) as c:
        out["stores"] = {"network": network, "finance": finance, "loose": loose, "domain": dom}
        out["domains_none"] = got(c.get("/api/knowledge/domains"))
        out["domain_put"] = got(c.put(f"/api/knowledge/domains/{dom}", json={"name": "Network", "owner": "network team", "use_cases": ["firewall-review"]}))
        out["store_domain_put"] = got(c.put(f"/api/knowledge/stores/{network}/domain", json={"domain": dom}))
        c.put(f"/api/knowledge/stores/{finance}/domain", json={"domain": dom})
        out["domain_bad"] = got(c.put(f"/api/knowledge/domains/{dom}", json={"name": "", "owner": "network team", "use_cases": []}))
        out["store_domain_unknown"] = got(c.put(f"/api/knowledge/stores/{network}/domain", json={"domain": "dom-none"}))
        out["domains"] = got(c.get("/api/knowledge/domains"))
        caller["who"] = VIEWER
        out["domain_put_viewer"] = got(c.put(f"/api/knowledge/domains/{dom}", json={"name": "Network", "owner": "someone", "use_cases": []}))
        out["stores_list"] = got(c.get("/api/knowledge"))
    return out


def record_searches(monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    monkeypatch.setattr(models, "offered", lambda tier="": None)
    store = unique("store")
    admitted_document(store, "access-policy", POLICY)
    admitted_document(store, "incident-response", INCIDENT)
    app_id, key = application([store])
    retriever = TestClient(service.create_app(own_pool=False))
    body = retriever.post("/api/knowledge/v1/search", headers={"authorization": f"Bearer {key}"}, json={"query": "dormant account review", "k": 3}).json()
    out: dict[str, Any] = {"workload": app_id, "search": body.get("search_id")}
    with console_app(knowledge_routes.router, {"who": ADMIN}) as c:
        out["listed"] = got(c.get("/api/knowledge/searches", params={"workload": app_id}))
        out["listed_none"] = got(c.get("/api/knowledge/searches", params={"workload": "app-none"}))
        out["one"] = got(c.get(f"/api/knowledge/searches/{body['search_id']}"))
        out["missing"] = got(c.get("/api/knowledge/searches/kws-none"))
    return out


def test_record_console_answers(monkeypatch: pytest.MonkeyPatch) -> None:
    fixture = {
        "about": "Recorded by record_knowledge_answers.py (reports/w2-access-ui.md, fix round 2) from knowledge's own routes in its "
                 "own test harness (api/knowledge.md §9.2, §9.6, §9.8). Ids and times vary per run.",
        "datasets": record_datasets(monkeypatch),
        "domains": record_domains(monkeypatch),
        "searches": record_searches(monkeypatch),
    }
    with open(os.environ["CONSOLE_FIXTURE_OUT"], "w") as f:
        json.dump(fixture, f, indent=1, default=str)
