"""Records authz's IAM -> Sign-in, SSO decision, whiteboard and directory-flag answers for access-ui's console tests
(W3-access-ui-O-01 Sign-in, -43, -44, -45, -46).

Copy this file to tests/authz/ in a scratch copy of the authz workspace (never into authz's own tree), then:
    AGENTFACTORY_TEST_PORTS=8630-8635 AUTHZ_SIGNIN_OUT=<console>/tests/access-ui/fixtures/authz-signin-answers.json \
        $SAROS_PY -m pytest tests/authz/<this file>
Each answer is kept as {status, body} (a redirect as {status, location}). No client secret is ever answered by these doors; the
recorder asserts that before it writes. `attributes.entra` and the review flags are written the way the directory sync writes them
(one UPDATE each, because the sync's own module is directory's), so the console reads the same row shape the sync leaves.
"""
from __future__ import annotations

import json
import os
from typing import Any

import pytest

from authz_support import AUDITOR, ENTRA_ADMIN_OID, SAME_SITE, new_guid, sign_in_iap
from test_signin_setup import S1, S2, _admin, _draft, _test_sign_in, setup  # noqa: F401 (pytest fixture taken by name)
from test_sso_entry import _enter, _person, world  # noqa: F401 (pytest fixture taken by name)
from test_whiteboard import board  # noqa: F401 (pytest fixture taken by name)

OUT: dict[str, Any] = {}


def keep(name: str, r: Any) -> Any:
    if r.status_code in (301, 302, 303, 307):
        OUT[name] = {"status": r.status_code, "location": r.headers.get("location", "")}
        return None
    try:
        OUT[name] = {"status": r.status_code, "body": r.json()}
    except ValueError:
        OUT[name] = {"status": r.status_code, "text": r.text[:400]}
    return OUT[name].get("body")


def test_record_signin(client: Any, entra: Any, iap_keys: Any, setup: Any) -> None:  # noqa: F811
    h = _admin(client, entra)
    auditor = {**sign_in_iap(client, iap_keys, AUDITOR), **SAME_SITE}
    keep("status_none", client.get("/api/auth/signin", headers=h))
    keep("status_auditor", client.get("/api/auth/signin", headers=auditor))
    keep("draft_auditor", _draft(client, auditor, entra, S1))
    keep("check_active", client.get("/api/auth/signin/check", headers=h))
    keep("check_auditor", client.get("/api/auth/signin/check", headers=auditor))
    keep("draft_locked", _draft(client, h, entra, S1, client_id="99999999-2222-3333-4444-555555555555"))
    keep("draft_bad_tenant", client.post("/api/auth/signin/draft", headers=h, json={"tenant_id": "not-a-tenant", "client_id": entra.client_id,
                                                                                 "credential": "secret", "client_secret": S1}))
    keep("draft_no_secret", client.post("/api/auth/signin/draft", headers=h, json={"tenant_id": entra.tenant, "client_id": entra.client_id,
                                                                                "credential": "secret"}))
    keep("draft_other_tenant", _draft(client, h, entra, S1, tenant_id=new_guid()))
    first = keep("draft_saved", _draft(client, h, entra, S1))["draft"]["id"]
    keep("status_draft", client.get("/api/auth/signin", headers=h))
    keep("check_draft", client.get("/api/auth/signin/check", headers=h, params={"config": "draft"}))
    keep("activate_not_tested", client.post(f"/api/auth/signin/draft/{first}/activate", headers=h))
    keep("revert_nothing", client.post("/api/auth/signin/revert", headers=h))
    keep("test_other_person", _test_sign_in(client, entra, h, first, oid=new_guid()))
    keep("test_ok", _test_sign_in(client, entra, h, first, oid=ENTRA_ADMIN_OID))
    keep("activate_ok", client.post(f"/api/auth/signin/draft/{first}/activate", headers=h))
    keep("status_active", client.get("/api/auth/signin", headers=h))
    second = _draft(client, h, entra, S2).json()["draft"]["id"]
    _test_sign_in(client, entra, h, second)
    keep("activate_second", client.post(f"/api/auth/signin/draft/{second}/activate", headers=h))
    keep("status_with_previous", client.get("/api/auth/signin", headers=h))
    keep("revert_ok", client.post("/api/auth/signin/revert", headers=h))
    keep("status_reverted", client.get("/api/auth/signin", headers=h))
    keep("federated_draft", _draft(client, h, entra, S1, credential="google-workload-identity", client_secret=None))


def test_record_signin_pending(client: Any, entra: Any, approvals: Any, iap_keys: Any, setup: Any) -> None:  # noqa: F811
    from authz_support import SECOND

    sign_in_iap(client, iap_keys, SECOND)
    h = _admin(client, entra)
    draft = _draft(client, h, entra, S1).json()["draft"]["id"]
    _test_sign_in(client, entra, h, draft)
    keep("activate_pending", client.post(f"/api/auth/signin/draft/{draft}/activate", headers=h))
    keep("status_pending", client.get("/api/auth/signin", headers=h))


def test_record_sso_decisions(client: Any, world: dict[str, Any]) -> None:  # noqa: F811
    _enter(world, _person(world, "granted"))
    _enter(world, _person(world, "revoked"))
    _enter(world, _person(world, "disabled"))
    keep("decisions_sso", client.get("/api/authz/decisions", headers=world["admin"], params={"via": "sso", "app": world["app"]}))
    keep("decisions_all", client.get("/api/authz/decisions", headers=world["admin"], params={"app": world["app"], "limit": 50}))


def test_record_whiteboard(client: Any, board: dict[str, Any], iap_keys: Any) -> None:  # noqa: F811
    from authz_support import ADMIN

    admin = {**sign_in_iap(client, iap_keys, ADMIN), **SAME_SITE}
    keep("scopes", client.get("/api/authz/scopes", headers=admin))
    keep("scope_types", client.get("/api/authz/scope-types", headers=admin))
    keep("grants_u1", client.get("/api/authz/grants", headers=admin, params={"user": board["u1"]["id"]}))
    keep("grants_u2", client.get("/api/authz/grants", headers=admin, params={"user": board["u2"]["id"]}))
    keep("check_tagged", client.post("/api/sdk/authz/v1/check", headers=board["key"],
                                     json={"user": board["u1"]["entra_oid"], "action": "case.read",
                                           "tags": ["business_area:BA1", "country:US"]}))
    keep("decisions_board", client.get("/api/authz/decisions", headers=admin, params={"app": board["app"], "limit": 20}))


def test_record_flags_and_attributes(client: Any, board: dict[str, Any], iap_keys: Any) -> None:  # noqa: F811
    from agentfactory import db as service_db
    from authz_support import ADMIN

    admin = {**sign_in_iap(client, iap_keys, ADMIN), **SAME_SITE}
    u1, u2 = board["u1"]["id"], board["u2"]["id"]
    made = client.post("/api/authz/fields", headers=admin, json={"table": "users", "name": "cost_centre", "label": "Cost centre", "type": "text"})
    keep("field_created", made)
    entra = {"department": "Claims", "job_title": "Analyst", "office_location": "Zurich"}
    service_db.execute("UPDATE users SET review_flag = true, attributes = attributes || %s WHERE user_id = %s",
                       (json.dumps({"entra": entra}), u1))
    service_db.execute("UPDATE grants SET review_flag = true WHERE user_id = %s", (u1,))
    service_db.execute("UPDATE users SET state = 'disabled' WHERE user_id = %s", (u2,))
    service_db.execute("UPDATE grants SET review_flag = true WHERE user_id = %s", (u2,))
    keep("user_flagged", client.get(f"/api/authz/users/{u1}", headers=admin))
    keep("user_leaver", client.get(f"/api/authz/users/{u2}", headers=admin))
    keep("users_list", client.get("/api/authz/users", headers=admin, params={"q": "wb."}))
    keep("grants_flagged", client.get("/api/authz/grants", headers=admin, params={"user": u1}))
    keep("grants_leaver", client.get("/api/authz/grants", headers=admin, params={"user": u2}))
    keep("reviews", client.get("/api/authz/reviews", headers=admin))
    row = keep("users_row", client.get(f"/api/authz/tables/users/rows/{u1}", headers=admin))
    version = (row or {}).get("row", {}).get("version")
    keep("users_tables", client.get("/api/authz/tables", headers=admin))
    keep("custom_field_save", client.patch(f"/api/authz/tables/users/rows/{u1}", headers=admin,
                                           json={"values": {"attributes": {"cost_centre": "CC-100"}}, "version": version, "reason": "RITM0960001"}))
    keep("entra_change_refused", client.patch(f"/api/authz/tables/users/rows/{u1}", headers=admin,
                                              json={"values": {"attributes": {"entra": {"department": "Other"}}}, "version": (version or 0) + 1,
                                                    "reason": "RITM0960002"}))
    keep("users_row_after", client.get(f"/api/authz/tables/users/rows/{u1}", headers=admin))


@pytest.fixture(scope="module", autouse=True)
def _write() -> Any:
    yield
    text = json.dumps(OUT, indent=1, sort_keys=True)
    for s in (S1, S2):
        assert s not in text, "a stored secret reached the fixture"
    with open(os.environ["AUTHZ_SIGNIN_OUT"], "w") as f:
        f.write(text + "\n")
