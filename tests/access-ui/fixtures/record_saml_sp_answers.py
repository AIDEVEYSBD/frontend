"""Records sso-saml's SP administration answers for access-ui's console tests (W3-access-ui-33, -34; O-01 Apps).

Copy this file to tests/sso/saml/ in a scratch copy of the sso-saml workspace (never into sso-saml's own tree; move the copy's fixed
test ports in tests/sso/saml/saml_support.py to access-ui's range first), then:
    SAML_SP_OUT=<console>/tests/access-ui/fixtures/saml-sp-answers.json $SAROS_PY -m pytest tests/sso/saml/<this file>
Each answer is kept as {status, body}, or {status, text, content_type, disposition} for the metadata and the sheet. Certificates
are made for the run by sso-saml's test support; nothing secret is recorded (an SP certificate is public).
"""
from __future__ import annotations

import json
import os
from typing import Any

from saml_sp import ServiceProvider
from saml_support import cert_pem, rsa_pair

OUT: dict[str, Any] = {}


def keep(name: str, r: Any) -> Any:
    try:
        OUT[name] = {"status": r.status_code, "body": r.json()}
    except ValueError:
        OUT[name] = {"status": r.status_code, "text": r.text, "content_type": r.headers.get("content-type", ""),
                     "disposition": r.headers.get("content-disposition", "")}
    return OUT[name].get("body")


def test_record_saml_sps(world: Any, monkeypatch: Any) -> None:
    c, admin = world.client, world.admin
    assert c.post("/api/authz/apps", headers=admin, json={"name": "frr", "label": "FRR"}).status_code == 201
    path = "/api/authz/apps/frr/saml-sp"
    email, _ = world.new_user("saml-auditor", (("saros", "auditor", []),))
    auditor = {**world.session(email), "origin": "http://testserver"}
    keep("get_none", c.get(path, headers=admin))
    keep("put_http_acs", c.put(path, headers=admin, json={"entity_id": "https://frr.example.test/saml", "acs_urls": ["http://frr.example.test/acs"]}))
    _, expired = rsa_pair("frr-expired", expired=True)
    keep("put_bad_cert", c.put(path, headers=admin, json={"entity_id": "https://frr.example.test/saml", "acs_urls": ["https://frr.example.test/acs"],
                                                          "sp_cert": cert_pem(expired)}))
    keep("put_bad_name_id", c.put(path, headers=admin, json={"entity_id": "https://frr.example.test/saml", "acs_urls": ["https://frr.example.test/acs"],
                                                             "name_id_format": "transient"}))
    keep("put_created", c.put(path, headers=admin, json={"entity_id": "https://frr.example.test/saml", "acs_urls": ["https://frr.example.test/acs"]}))
    sp = ServiceProvider("https://frr.example.test/saml", "https://frr.example.test/acs", sign=True)
    keep("put_changed", c.put(path, headers=admin, json={"entity_id": sp.entity_id, "acs_urls": [sp.acs_url, "https://frr.example.test/acs/2"],
                                                         "sp_cert": sp.cert_pem, "name_id_format": "email", "slo_url": "https://frr.example.test/slo"}))
    keep("get", c.get(path, headers=admin))
    keep("get_auditor", c.get(path, headers=auditor))
    keep("put_auditor_refused", c.put(path, headers=auditor, json={"entity_id": sp.entity_id, "acs_urls": [sp.acs_url]}))
    keep("metadata_admin", c.get(path + "/metadata", headers=admin))
    keep("metadata_public", c.get("http://machine.test/api/sdk/sso/saml/frr/metadata"))
    keep("sheet", c.get(path + "/sheet", headers=admin))
    from agentfactory import controls
    from agentfactory.approvals import requests

    monkeypatch.setattr(controls, "reviewed", lambda: True)
    monkeypatch.setattr(requests, "open_change", lambda kind, *, subject, proposed_by, summary, deadline_hours=72: "ar_recorded1")
    monkeypatch.setattr(requests, "register_applier", lambda kind, apply: None)
    keep("put_pending", c.put(path, headers=admin, json={"entity_id": sp.entity_id, "acs_urls": [sp.acs_url, "https://frr.example.test/acs/3"],
                                                         "sp_cert": sp.cert_pem, "name_id_format": "email"}))
    monkeypatch.undo()
    keep("delete", c.delete(path, headers=admin))
    keep("delete_again", c.delete(path, headers=admin))
    keep("metadata_retired", c.get("http://machine.test/api/sdk/sso/saml/frr/metadata"))
    with open(os.environ["SAML_SP_OUT"], "w") as f:
        f.write(json.dumps(OUT, indent=1, sort_keys=True) + "\n")
