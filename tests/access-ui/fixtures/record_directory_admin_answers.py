"""Records the directory's administration answers for access-ui's console tests (W3-access-ui-37, -38, -39, -45, -46 and the
last-admin warning of -36), against dev/standins/graph.py and ABB's whiteboard shape (addenda/sso-broker.md section 7).

Copy this file to tests/directory/ in a scratch copy of the directory workspace (never into directory's own tree), then:
    DIRECTORY_ADMIN_OUT=<console>/tests/access-ui/fixtures/directory-admin-answers.json $SAROS_PY -m pytest tests/directory/<this file>
Each answer is kept as {status, body}; request ids, the stand-in's tenant and the run's generated ids are replaced by fixed values.
"""
from __future__ import annotations

import json
import os
import re
from typing import Any

import dirsupport
from agentfactory.directory import sync
from graph import WHITEBOARD_MAP, whiteboard

OUT: dict[str, Any] = {}


def keep(name: str, r: Any) -> Any:
    OUT[name] = {"status": r.status_code, "body": r.json()}
    return OUT[name]["body"]


def org(ba: str, div: str) -> dict[str, Any]:
    return {"onPremisesExtensionAttributes": {"extensionAttribute1": ba, "extensionAttribute2": div}}


def test_record_admin(graph: Any, client: Any, admin: dict[str, str], auditor: dict[str, str], monkeypatch: Any) -> None:
    dirsupport.set_mapping(monkeypatch, WHITEBOARD_MAP)
    keep("mapping_setting", client.get("/api/directory/mapping", headers=admin))
    keep("moves_empty", client.get("/api/directory/moves", headers=admin))
    keep("attributes_empty", client.get("/api/directory/attributes", headers=admin))
    oids = whiteboard(graph)
    for n in range(2):
        graph.user(dirsupport.unique_email(f"div3a{n}"), **org("BA1", "Div3"))
    graph.user(dirsupport.unique_email("div3b"), **org("BA2", "Div3"))
    graph.user(dirsupport.unique_email("rnd"), **org("BA1", "R&D"))
    assert dirsupport.run()["outcome"] == "ok"
    keep("attributes_mirror", client.get("/api/directory/attributes", headers=admin))
    keep("check_ok", client.post("/api/directory/check", headers=admin, json={}))
    graph.deny_graph()
    keep("check_denied", client.post("/api/directory/check", headers=admin, json={}))
    graph.deny_graph(False)
    keep("check_auditor_refused", client.post("/api/directory/check", headers=auditor, json={}))
    keep("attributes_sample", client.post("/api/directory/attributes/sample", headers=admin, json={}))
    keep("attributes_sample_bad", client.post("/api/directory/attributes/sample", headers=admin, json={"mapping": {"x": {"from": "nowhere"}}}))
    # Mapping saves: a good one, a bad path, a stale version.
    saved = keep("mapping_saved", client.put("/api/directory/mapping", headers=admin,
                                             json={"mapping": WHITEBOARD_MAP, "expected_version": 0, "reason": "RITM0042810"}))
    keep("mapping_stored", client.get("/api/directory/mapping", headers=auditor))
    keep("mapping_bad_path", client.put("/api/directory/mapping", headers=admin,
                                        json={"mapping": {"country": {"from": "nowhere.at.all"}}, "expected_version": saved["version"]}))
    keep("mapping_stale", client.put("/api/directory/mapping", headers=admin, json={"mapping": WHITEBOARD_MAP, "expected_version": 0}))
    keep("mapping_auditor_refused", client.put("/api/directory/mapping", headers=auditor, json={"mapping": WHITEBOARD_MAP, "expected_version": 1}))
    # The import: a preview with an ambiguous parent and a value that is not a key; apply refused without the choice, then applied.
    p = keep("import_preview", client.post("/api/directory/import/preview", headers=admin, json={}))
    keep("import_preview_read", client.get(f"/api/directory/import/previews/{p['id']}", headers=auditor))
    keep("import_apply_needs_parent", client.post("/api/directory/import/apply", headers=admin,
                                                  json={"preview_id": p["id"], "expected_digest": p["digest"], "choices": {}, "reason": "RITM0042811"}))
    keep("import_apply_digest_changed", client.post("/api/directory/import/apply", headers=admin,
                                                    json={"preview_id": p["id"], "expected_digest": "0" * 64, "choices": {"parents": {"Div3": "BA1"}}}))
    keep("import_applied", client.post("/api/directory/import/apply", headers=admin,
                                       json={"preview_id": p["id"], "expected_digest": p["digest"],
                                             "choices": {"parents": {"Div3": "BA1"}, "keys": {"R&D": "RnD"}}, "reason": "RITM0042811"}))
    keep("import_apply_not_open", client.post("/api/directory/import/apply", headers=admin,
                                              json={"preview_id": p["id"], "expected_digest": p["digest"], "choices": {"parents": {"Div3": "BA1"}}}))
    keep("import_preview_auditor_refused", client.post("/api/directory/import/preview", headers=auditor, json={}))
    # A mover (U1 to BA2) holding a live grant, and a leaver (U5).
    u1 = dirsupport.user_of(oids["u1"])["id"]
    u5 = dirsupport.user_of(oids["u5"])["id"]
    g1 = dirsupport.grant(client, admin, u1, "auditor")
    dirsupport.grant(client, admin, u5, "auditor")
    graph.change(oids["u1"], onPremisesExtensionAttributes={"extensionAttribute1": "BA2", "extensionAttribute2": "Div1"})
    graph.remove(oids["u5"])
    assert dirsupport.run()["outcome"] == "ok"
    keep("moves_open", client.get("/api/directory/moves", headers=admin))
    keep("moves_open_auditor", client.get("/api/directory/moves", headers=auditor))
    keep("user_mover", client.get(f"/api/authz/users/{u1}", headers=admin))
    keep("user_leaver", client.get(f"/api/authz/users/{u5}", headers=admin))
    keep("grant_mover", client.get(f"/api/authz/grants/{g1}", headers=admin))
    keep("grants_mover", client.get(f"/api/authz/grants?principal=user:{u1}", headers=admin))
    keep("users_list", client.get("/api/authz/users?limit=200", headers=admin))
    keep("users_rows", client.get("/api/authz/tables/users/rows?limit=200", headers=admin))
    keep("grants_rows", client.get("/api/authz/tables/grants/rows?limit=200", headers=admin))
    keep("clear_flag", client.patch(f"/api/authz/users/{u1}", headers=admin, json={"review_flag": False}))
    keep("moves_after_clear", client.get("/api/directory/moves", headers=admin))
    keep("moves_cleared", client.get("/api/directory/moves?state=cleared", headers=admin))
    # The last platform admin leaving: kept active, flagged, named in status.
    oid = graph.user(dirsupport.unique_email("last.admin"))["id"]
    assert dirsupport.run()["outcome"] == "ok"
    last = dirsupport.user_of(oid)["id"]
    dirsupport.grant(client, admin, last, "platform_admin")
    graph.remove(oid)
    with dirsupport.others_held_out(last):
        dirsupport.run()
        OUT["status_last_admin_kept"] = {"status": 200, "body": json.loads(json.dumps(sync.status(), default=str))}
    text = json.dumps(OUT, indent=1, sort_keys=True)
    text = re.sub(r'"request_id": "[^"]+"', '"request_id": "req-recorded"', text)
    if graph.tenant:
        text = text.replace(graph.tenant, "00000000-0000-4000-8000-00000000c0de")
    with open(os.environ["DIRECTORY_ADMIN_OUT"], "w") as f:
        f.write(text + "\n")
