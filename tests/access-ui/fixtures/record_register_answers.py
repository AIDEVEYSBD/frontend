"""Writes tests/access-ui/fixtures/register-answers.json: the identity register (`GET /api/iam/identities`, identity/register.py) as
the service answers it once an attached agent and an application are registered (W3-access-ui-01: the roster must draw kind
`application`).

It is a pytest module that runs inside workloads' own test folder, with workloads' fixtures (`legacy`, `people`, `http`), the way
tests/workloads/test_register.py builds its workloads; the identity router is mounted beside them with the same stand-in gate.
Every answer is what the routes returned; person names and addresses are then replaced by role addresses at example.com.

Run from a copy of the I2 backend, after `. dev/env.sh && . <ws>/ws-env.sh`:
    cp <console>/tests/access-ui/fixtures/record_register_answers.py tests/workloads/test_zz_console_register.py
    CONSOLE_FIXTURE_OUT=<console>/tests/access-ui/fixtures/register-answers.json \
        PYTHONPATH=$PWD $SAROS_PY -m pytest -q tests/workloads/test_zz_console_register.py
"""
from __future__ import annotations

import json
import os
from typing import Any

ROLE_NAMES = {"sub-ada": "sub-admin", "sub-bob": "sub-second", "sub-aud": "sub-auditor",
              "ada@example.test": "admin@example.com", "bob@example.test": "second@example.com", "aud@example.test": "auditor@example.com",
              "Ada": "Platform admin", "Bob": "Second admin", "Aud": "Auditor"}


def scrubbed(value: Any) -> Any:
    """The answer with every person's name and address replaced by its role (longest first, so an address goes before its name)."""
    text = json.dumps(value, default=str)
    for name in sorted(ROLE_NAMES, key=len, reverse=True):
        text = text.replace(name, ROLE_NAMES[name])
    return json.loads(text)


def test_record_register(legacy: dict[str, Any], people: dict[str, Any], http) -> None:
    from fastapi import FastAPI, HTTPException, Request
    from fastapi.responses import JSONResponse
    from fastapi.testclient import TestClient

    from agentfactory.api.routes import identity

    made = http("admin", "POST", "/api/attached", {"id": "reg-agent", "name": "Register agent", "model": "chat-small", "grants": ["notify.send"]})
    assert made.status_code == 201, made.text
    app_made = http("admin", "POST", "/api/applications", {"name": "Register bot", "class": "chatbot", "owner": "Search",
                                                           "policy": {"models": ["chat-small"], "data_class": "internal", "system_prompt": "Answer briefly."}})
    assert app_made.status_code == 201, app_made.text

    app = FastAPI()
    app.include_router(identity.router)

    @app.exception_handler(HTTPException)
    async def refused(_: Request, e: HTTPException) -> JSONResponse:
        return JSONResponse(e.detail if isinstance(e.detail, dict) else {"error": str(e.detail)}, status_code=e.status_code)

    @app.middleware("http")
    async def as_person(request: Request, call_next):
        request.state.person = people[request.headers["x-test-as"]]
        return await call_next(request)

    listing = TestClient(app).get("/api/iam/identities", headers={"x-test-as": "auditor"})
    assert listing.status_code == 200, listing.text
    kinds = {i["kind"] for i in listing.json()["identities"]}
    assert {"attached_agent", "application"} <= kinds, kinds
    fixture = {"about": "Recorded by record_register_answers.py (reports/w3-access-ui.md) from the identity router in workloads' test "
                        "harness. Ids and times vary per run.",
               "application": app_made.json()["application"]["id"], "register": {"status": listing.status_code, "body": listing.json()}}
    with open(os.environ["CONSOLE_FIXTURE_OUT"], "w") as f:
        json.dump(scrubbed(fixture), f, indent=1, default=str)
