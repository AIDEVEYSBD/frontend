"""Records sso-oidc's client administration answers for access-ui's console tests (W3-access-ui-31, -32, -35, A-50, O-01 Apps).

Copy this file to tests/sso/ in a scratch backend tree that holds sso-oidc's and authz's work (the sheet names authz's scope tree
door, RW-105, only when authz's `external.scope_tree` is there; never into a team's own tree; move the copy's fixed test ports in
tests/sso/sso_support.py to access-ui's range first), then:
    SSO_CLIENTS_OUT=<console>/tests/access-ui/fixtures/sso-client-answers.json $SAROS_PY -m pytest tests/sso/<this file>
Each answer is kept as {status, body} (markdown and HTML sheets as {status, text}). Every client secret the service answers is replaced
by the fixed text SECRET_SHOWN_ONCE before it is written, so no secret reaches the fixture.
"""
from __future__ import annotations

import json
import os
import re
from typing import Any

from conftest import make_app
from sso_support import U0, U0_OID, sign_in_entra

OUT: dict[str, Any] = {}
CLIENTS = "/api/authz/apps/{}/sso-clients"
SECRET = "SECRET_SHOWN_ONCE"


def keep(name: str, r: Any) -> Any:
    try:
        OUT[name] = {"status": r.status_code, "body": r.json()}
    except ValueError:
        OUT[name] = {"status": r.status_code, "text": r.text, "content_type": r.headers.get("content-type", "")}
    return OUT[name].get("body")


def test_record_clients(app: Any, entra: Any, wb: Any, admin_person: Any, admin_headers: dict[str, str], monkeypatch: Any) -> None:
    auditor = {**sign_in_entra(app, entra, U0, oid=U0_OID), "origin": "https://testserver"}
    make_app(admin_person, "case-desk", roles={"analyst": ["case.read"]})
    base = CLIENTS.format("case-desk")
    keep("discovery", app.get("/api/sdk/sso/.well-known/openid-configuration"))
    keep("list_empty", app.get(base, headers=admin_headers))
    keep("sheet_no_client", app.get("/api/authz/apps/case-desk/integration-sheet", headers=admin_headers))
    keep("validate_bad", app.post(base + "/validate", headers=admin_headers,
                                  json={"name": "Case desk", "kind": "confidential", "auth_method": "client_secret_basic",
                                        "redirect_uris": ["http://case-desk.test/cb", "https://case-desk.test/cb#frag"]}))
    keep("validate_ok", app.post(base + "/validate", headers=admin_headers,
                                 json={"name": "Case desk", "kind": "confidential", "auth_method": "client_secret_basic",
                                       "redirect_uris": ["https://case-desk.test/cb"]}))
    keep("create_bad_redirect", app.post(base, headers=admin_headers,
                                         json={"name": "Case desk", "kind": "confidential", "auth_method": "client_secret_basic",
                                               "redirect_uris": ["http://case-desk.test/cb"]}))
    made = keep("create_confidential", app.post(base, headers=admin_headers, json={
        "name": "Case desk web", "kind": "confidential", "auth_method": "client_secret_basic", "redirect_uris": ["https://case-desk.test/cb"],
        "post_logout_redirect_uris": ["https://case-desk.test/bye"], "backchannel_logout_uri": "https://case-desk.test/backchannel",
        "home_url": "https://case-desk.test/", "request_access": "Ask the case desk owners in the service portal.", "reason": "RITM0042900"}))
    keep("create_public", app.post(base, headers=admin_headers, json={
        "name": "Case desk SPA", "kind": "public", "auth_method": "none", "redirect_uris": ["https://case-desk.test/spa/cb"], "reason": "RITM0042901"}))
    keep("create_private_key_jwt", app.post(base, headers=admin_headers, json={
        "name": "Case desk worker", "kind": "confidential", "auth_method": "private_key_jwt", "redirect_uris": ["https://case-desk.test/worker/cb"],
        "jwks_uri": "https://case-desk.test/.well-known/jwks.json", "reason": "RITM0042902"}))
    cid = made["client_id"]
    one = base + f"/{cid}"
    keep("list", app.get(base, headers=admin_headers))
    keep("list_auditor", app.get(base, headers=auditor))
    keep("create_auditor_refused", app.post(base, headers=auditor, json={"name": "x", "kind": "public", "auth_method": "none",
                                                                         "redirect_uris": ["https://case-desk.test/x"]}))
    keep("get", app.get(one, headers=admin_headers))
    keep("patch_ok", app.patch(one, headers=admin_headers, json={"name": "Case desk (web)", "expected_version": 1, "reason": "RITM0042903"}))
    keep("patch_stale", app.patch(one, headers=admin_headers, json={"name": "again", "expected_version": 1}))
    keep("patch_bad_redirect", app.patch(one, headers=admin_headers, json={"redirect_uris": ["https://*.case-desk.test/cb"], "expected_version": 2}))
    keep("rotate", app.post(one + "/rotate-secret", headers=admin_headers, json={"reason": "RITM0042904"}))
    keep("denied_info", app.get("/api/sso/denied-info?app=case-desk", headers=auditor))
    keep("denied_info_unknown", app.get("/api/sso/denied-info?app=no-such-app", headers=auditor))
    keep("sheet_markdown", app.get("/api/authz/apps/case-desk/integration-sheet", headers=admin_headers))
    keep("sheet_html", app.get("/api/authz/apps/case-desk/integration-sheet?format=html", headers=admin_headers))
    keep("sheet_auditor", app.get("/api/authz/apps/case-desk/integration-sheet", headers=auditor))
    keep("create_on_saros", app.post(CLIENTS.format("saros"), headers=admin_headers, json={"name": "x", "kind": "public", "auth_method": "none",
                                                                                          "redirect_uris": ["https://x.test/cb"]}))
    # A second person must approve: 202, the secret once (only its hash kept), the change id. The change is an approvals request of
    # kind "sso_app" (RW-101); approvals' side is sso-oidc's own ApprovalsStandIn, as in its tests/sso/test_clients.py.
    from agentfactory.authz import admin as authz_admin
    from sso_support import ApprovalsStandIn

    ApprovalsStandIn(monkeypatch)
    monkeypatch.setattr(authz_admin, "second_person_admin", lambda: True)
    keep("create_pending", app.post(base, headers=admin_headers, json={
        "name": "Case desk reports", "kind": "confidential", "auth_method": "client_secret_post", "redirect_uris": ["https://case-desk.test/reports/cb"],
        "reason": "RITM0042905"}))
    keep("list_with_pending", app.get(base, headers=admin_headers))
    monkeypatch.undo()
    keep("retire", app.delete(one + "?expected_version=3&reason=RITM0042906", headers=admin_headers))
    keep("list_with_retired", app.get(base + "?retired=1", headers=admin_headers))
    text = json.dumps(OUT, indent=1, sort_keys=True)
    text = re.sub(r'"client_secret": "[^"]+"', f'"client_secret": "{SECRET}"', text)
    assert made.get("client_secret") and made["client_secret"] not in text
    with open(os.environ["SSO_CLIENTS_OUT"], "w") as f:
        f.write(text + "\n")
