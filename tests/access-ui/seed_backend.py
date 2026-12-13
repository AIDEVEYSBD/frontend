"""Seed a scratch Saros backend with access data for the access-ui browser checks.

Usage: seed_backend.py <backend workspace> <api base>

Signs in through the IAP stand-in of the backend workspace (dev/standins/iap.py), as admin@example.com, and makes
scope types and values, an app with actions and roles, a pre-created user and a few grants through the real
`/api/authz/*` doors. Each step prints its status; a refusal other than "already there" (409) stops the script.
Run it once against a fresh scratch database. It never runs against a shared environment.
"""

from __future__ import annotations

import json
import os
import sys
from datetime import UTC, datetime, timedelta
from typing import Any

WORKSPACE, API = sys.argv[1], sys.argv[2].rstrip("/")
sys.path.insert(0, WORKSPACE)
os.chdir(WORKSPACE)

import httpx  # noqa: E402
from dev.standins import iap  # noqa: E402

ADMIN = "admin@example.com"


def ask(method: str, path: str, body: Any = None, who: str = ADMIN, ok: tuple[int, ...] = (200, 201, 409)) -> Any:
    """One call as a person; stops on an answer outside `ok`."""
    r = httpx.request(method, API + path, headers={"x-goog-iap-jwt-assertion": iap.mint(who)}, json=body, timeout=60)
    sys.stdout.write(f"{r.status_code} {method} {path}\n")
    if r.status_code not in ok:
        sys.stdout.write(r.text[:600] + "\n")
        raise SystemExit(1)
    return r.json() if r.content else None


def user_id(email: str) -> str:
    """The platform user id of a person the service has seen."""
    users = ask("GET", f"/api/authz/users?q={email}")["users"]
    match = [u for u in users if u.get("email") == email]
    if not match:
        raise SystemExit(f"no user {email}: sign in as them once first")
    return match[0]["id"]


def day(offset: int) -> str:
    return (datetime.now(UTC) + timedelta(days=offset)).strftime("%Y-%m-%dT23:59:59Z")


def main() -> None:
    for who in (ADMIN, "second.admin@example.com", "auditor@example.com"):
        ask("GET", "/api/auth/session", who=who)
    for name, label in (("region", "Region"), ("country", "Country"), ("domain", "Business domain")):
        ask("POST", "/api/authz/scope-types", {"name": name, "label": label})
    for t, v, label, parent in (
        ("region", "EU", "Europe", None),
        ("region", "APAC", "Asia Pacific", None),
        ("country", "DE", "Germany", "region:EU"),
        ("country", "CH", "Switzerland", "region:EU"),
        ("country", "IN", "India", "region:APAC"),
        ("domain", "DLP", "Data loss prevention", None),
    ):
        body = {"type": t, "value": v, "label": label} | ({"parent": parent} if parent else {})
        ask("POST", "/api/authz/scopes", body)
    ask("POST", "/api/authz/apps", {"name": "sast", "label": "SAST scanner"})
    for name, means in (("scan", "Start a scan of a repository."), ("triage", "Mark findings as accepted or false positive."), ("read", "Read scan results.")):
        ask("POST", "/api/authz/apps/sast/actions", {"name": name, "means": means})
    ask("POST", "/api/authz/apps/sast/roles", {"name": "triager", "label": "Triager", "actions": ["read", "triage"]})
    ask("POST", "/api/authz/apps/sast/roles", {"name": "scanner", "label": "Scanner", "actions": ["read", "scan"]})
    ask("POST", "/api/authz/users", {"entra_oid": "6f1d2c3b-0000-4a5b-9c8d-111122223333", "email": "new.analyst@example.com", "name": "New Analyst"})
    auditor, second = user_id("auditor@example.com"), user_id("second.admin@example.com")
    grants = (
        {
            "principal": {"user": auditor},
            "app": "sast",
            "role": "triager",
            "scopes": ["region:EU", "domain:DLP"],
            "granted_via": "RITM0012345",
            "expires_at": day(10),
            "review_due_at": day(5),
        },
        {
            "principal": {"group": "0a1b2c3d-1111-2222-3333-444455556666", "label": "SAST triage team (Entra)"},
            "app": "sast",
            "role": "scanner",
            "scopes": ["country:IN"],
            "granted_via": "RITM0012400",
        },
        {"principal": {"user": second}, "app": "sast", "role": "scanner", "granted_via": "RITM0012401"},
    )
    for g in grants:
        made = ask("POST", "/api/authz/grants", g, ok=(200, 201, 403, 409))
        if isinstance(made, dict) and made.get("code") == "groups_unknown":
            # authz's wave 2 tree refuses group grants from a person signed in through IAP (no Entra groups reach Saros);
            # country:IN still needs a grant on it (retire-referenced), so the auditor holds scanner there instead.
            ask("POST", "/api/authz/grants", {**g, "principal": {"user": auditor}})
        elif isinstance(made, dict) and made.get("error"):
            sys.stdout.write(json.dumps(made)[:600] + "\n")
            raise SystemExit(1)
    sys.stdout.write(json.dumps({"seeded": True}) + "\n")


if __name__ == "__main__":
    main()
