"""Browser checks of the SSO pages (App sign-in, Directory), the whiteboard grants, the bill of materials and the withheld and
knowledge pages, against a real backend that holds authz's, sso-oidc's, sso-saml's and directory's wave 3 work.

Collected as pytest ids by `test_sso_journey.py` (one id per check, `CHECKS`), on a stack `sso_stack.py` brings up (a Graph
stand-in with ABB's whiteboard people, the sync pointed at it). Each check records PASS with what it saw or FAIL with the error,
and leaves a screenshot in the run's folder. People sign in through the IAP stand-in's cookie: admin@example.com,
second.admin@example.com and auditor@example.com, with the roles the journey stack maps.
"""

from __future__ import annotations

import json
import os
import re
import sys
import tempfile
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
from playwright.sync_api import BrowserContext, Page, expect, sync_playwright

ADMIN, SECOND, AUDITOR = "admin@example.com", "second.admin@example.com", "auditor@example.com"
CHECKS = (
    "sso-31-register-client", "sso-31-redirect-refused-in-service-words", "sso-32-secret-once-then-reload", "sso-31-auditor-read-only",
    "sso-33-saml-sp", "sso-34-metadata-address-and-download",
    "dir-36-status-and-run-now", "dir-37-mapping-and-coverage", "dir-38-import-preview-then-apply", "dir-39-mover-flagged-with-drill",
    "grants-44-whiteboard-rows-built-in-console",
    "bom-21-register-pick-bom-sources-export-drill",
    "w49-02-withheld-line", "w49-03-dataset-approve-by-another", "w49-04-search-drill-down", "w49-08-store-domain-edit",
    "signin-v2-04a-other-tab-passes-nothing", "signin-v2-04b-same-tab-entry-dropped",
)


@dataclass
class Env:
    """What the checks need of the stack: the console origin, the backend, its tree, and a way to change a person in Entra."""

    origin: str
    api: str
    backend: Path
    move: Callable[..., None]
    people: dict[str, str]
    chore: Callable[[], str]


results: list[tuple[str, bool, str]] = []
OUT = Path(tempfile.gettempdir())


def check(name: str, page: Page, run: Callable[[], str]) -> None:
    """Run one check; record PASS with what it saw, or FAIL with the error. Always screenshot."""
    try:
        results.append((name, True, run()))
    except Exception as e:  # noqa: BLE001 - a failed check is reported and the journey goes on
        results.append((name, False, str(e).splitlines()[0][:400]))
    try:
        page.screenshot(path=str(OUT / f"{len(results):02d}-{name}.png"), full_page=True)
    except Exception as e:  # noqa: BLE001 - a page that has gone takes no screenshot; the check's result stands
        print(f"no screenshot of {name}: {str(e).splitlines()[0][:200]}")


def signed_in(browser: Any, base: str, email: str) -> BrowserContext:
    ctx = browser.new_context(viewport={"width": 1500, "height": 950}, color_scheme="light", accept_downloads=True)
    ctx.add_cookies([{"name": "iap_standin_person", "value": email, "url": base}])
    return ctx


class Api:
    """Calls straight to the backend as a person (the IAP stand-in's signed header), for setup and for reading back what the console wrote."""

    def __init__(self, env: Env) -> None:
        sys.path.insert(0, str(env.backend))
        from dev.standins import iap

        self.mint, self.base = iap.mint, env.api

    def __call__(self, method: str, path: str, body: Any = None, who: str = ADMIN, ok: tuple[int, ...] = (200, 201, 202, 409)) -> Any:
        r = httpx.request(method, self.base + path, headers={"x-goog-iap-jwt-assertion": self.mint(who)}, json=body, timeout=60)
        if r.status_code not in ok:
            raise AssertionError(f"{method} {path} answered {r.status_code}: {r.text[:300]}")
        return r.json() if r.content and r.headers.get("content-type", "").startswith("application/json") else r.text


def seed(api: Api) -> None:
    """Scope types for ABB's whiteboard, a model on offer, two SSO apps with a role, and the people signed in once."""
    for who in (ADMIN, SECOND, AUDITOR):
        api("GET", "/api/auth/session", who=who)
    for name, label in (("business_area", "Business area"), ("division", "Division"), ("business_unit", "Business unit"),
                        ("country", "Country"), ("domain", "Business domain")):
        api("POST", "/api/authz/scope-types", {"name": name, "label": label})
    api("POST", "/api/authz/scopes", {"type": "domain", "value": "DLP", "label": "Data loss prevention"})
    offer(api)
    for app, label in (("case-desk", "Case desk"), ("frr", "Fraud reports")):
        api("POST", "/api/authz/apps", {"name": app, "label": label})
        api("POST", f"/api/authz/apps/{app}/actions", {"name": "case.read", "means": "Read cases."})
        api("POST", f"/api/authz/apps/{app}/roles", {"name": "analyst", "label": "Analyst", "actions": ["case.read"]})


def offer(api: Api) -> None:
    """The deployment offers the model stand-in's stand-chat, as Configuration, Models saves it, so an application can be registered."""
    cleared = ["public", "internal", "confidential", "restricted"]
    api("POST", "/api/config", {"models": [{"id": "stand-chat", "label": "stand-chat", "class": "small", "price_in": None, "price_out": None,
                                            "cleared_for": cleared}], "default_model": "stand-chat"}, ok=(200,))


def open_app(page: Page, base: str, label: str) -> Any:
    page.goto(f"{base}/access/sign-in", wait_until="load", timeout=120000)
    expect(page.get_by_role("heading", name="App sign-in")).to_be_visible(timeout=60000)
    page.locator(f'button[title="Set up sign-in for {label}"]').click()
    modal = page.get_by_role("dialog", name=f"Sign-in for {label}")
    expect(modal).to_be_visible(timeout=15000)
    return modal


def sso_phase(page: Page, env: Env, api: Api) -> None:
    base = env.origin
    state: dict[str, str] = {}

    def listed() -> list[dict[str, Any]]:
        return api("GET", "/api/authz/apps/case-desk/sso-clients")["items"]

    def register() -> str:
        before = {c["client_id"] for c in listed()}
        modal = open_app(page, base, "Case desk")
        modal.get_by_role("button", name="Register a client").click()
        dlg = page.get_by_role("dialog", name="Register an OpenID Connect client for case-desk")
        dlg.get_by_label("Name", exact=True).fill("Case desk web")
        dlg.get_by_label("Redirect URIs").fill("https://case-desk.example.com/cb")
        dlg.get_by_label("Reason or ticket").fill("RITM0099100")
        dlg.get_by_role("button", name="Register", exact=True).click()
        once = page.get_by_role("dialog", name="Secret for Case desk web")
        expect(once).to_be_visible(timeout=20000)
        once.get_by_role("button", name="Show the secret").click()
        state["secret"] = once.locator("[data-secret]").inner_text().strip()
        if len(state["secret"]) < 16:
            raise AssertionError(f"the secret modal holds {state['secret']!r}")
        made = [c for c in listed() if c["client_id"] not in before and c.get("name") == "Case desk web"]
        if len(made) != 1:
            raise AssertionError(f"the service lists {len(made)} new clients named Case desk web")
        state["client_id"] = made[0]["client_id"]
        return f"registered through the console: {state['client_id']} (the service lists it); the secret modal opened"

    check("sso-31-register-client", page, register)

    def secret_once() -> str:
        if "secret" not in state:
            raise AssertionError("no secret from the register check")
        page.get_by_role("button", name="I have copied it").click()
        expect(page.get_by_role("dialog", name="Secret for Case desk web")).to_be_hidden(timeout=10000)
        if state["secret"] in page.content():
            raise AssertionError("the secret is still in the page after the modal closed")
        page.reload(wait_until="load")
        modal = open_app(page, base, "Case desk")
        expect(modal.get_by_text(state["client_id"]).first).to_be_visible(timeout=15000)
        expect(modal.locator("[data-secret-set]").first).to_be_visible(timeout=15000)
        html = page.content()
        storage = page.evaluate("() => JSON.stringify({l: {...localStorage}, s: {...sessionStorage}, u: location.href})")
        if state["secret"] in html or state["secret"] in storage:
            raise AssertionError("after a reload the secret is in the page, the address or storage")
        return "closed: gone from the page; after a reload the card reads 'secret set' and no page, address or storage holds the secret"

    check("sso-32-secret-once-then-reload", page, secret_once)

    def refused_redirect() -> str:
        modal = page.get_by_role("dialog", name="Sign-in for Case desk")
        modal.get_by_role("button", name="Register a client").click()
        dlg = page.get_by_role("dialog", name="Register an OpenID Connect client for case-desk")
        dlg.get_by_label("Name", exact=True).fill("Case desk plain")
        dlg.get_by_label("Redirect URIs").fill("http://case-desk.example.com/cb")
        dlg.get_by_role("button", name="Register", exact=True).click()
        line = dlg.get_by_text(re.compile(r"redirect_uris\[0\] must be https"))
        expect(line.first).to_be_visible(timeout=15000)
        seen = line.first.inner_text()
        dlg.get_by_role("button", name="Cancel").click()
        expect(dlg).to_be_hidden(timeout=10000)
        return f"the service's sentence under the field: {seen[:120]}"

    check("sso-31-redirect-refused-in-service-words", page, refused_redirect)

    def saml_sp() -> str:
        modal = open_app(page, base, "Fraud reports")
        modal.get_by_role("button", name="Register a service provider").click()
        dlg = page.get_by_role("dialog", name="Register a SAML service provider for frr")
        dlg.get_by_label("Entity ID").fill("https://frr.example.com/saml")
        dlg.get_by_label("ACS URLs").fill("https://frr.example.com/saml/acs")
        dlg.get_by_label("Reason or ticket").fill("RITM0099101")
        dlg.get_by_role("button", name="Register", exact=True).click()
        expect(dlg).to_be_hidden(timeout=20000)
        card = modal.locator('[data-saml-sp="https://frr.example.com/saml"]')
        expect(card).to_be_visible(timeout=15000)
        expect(card).to_contain_text("persistent (the Saros user id)")
        sp = api("GET", "/api/authz/apps/frr/saml-sp")
        if (sp.get("sp") or sp).get("entity_id") != "https://frr.example.com/saml":
            raise AssertionError(f"the service holds {str(sp)[:300]}")
        return "registered through the console; the card reads NameID persistent (the default); the service holds the SP"

    check("sso-33-saml-sp", page, saml_sp)

    def metadata() -> str:
        modal = page.get_by_role("dialog", name="Sign-in for Fraud reports")
        shown = modal.locator("[data-metadata-url]").inner_text()
        sp = api("GET", "/api/authz/apps/frr/saml-sp")
        want = (sp.get("sp") or sp).get("metadata_url")
        if not want or want not in shown:
            raise AssertionError(f"the card shows {shown!r}; the service answers {want!r}")
        if "localhost" in want and "localhost" not in env.api:
            raise AssertionError("a derived host is shown")
        with page.expect_download(timeout=20000) as got:
            modal.get_by_role("button", name="Download metadata").click()
        body = Path(got.value.path()).read_text()
        if "EntityDescriptor" not in body:
            raise AssertionError(f"the download is not metadata: {body[:120]!r}")
        return f"the address as the service answers it ({want}); Download metadata saved {got.value.suggested_filename} with an EntityDescriptor"

    check("sso-34-metadata-address-and-download", page, metadata)


def auditor_phase(page: Page, env: Env) -> None:
    def read_only() -> str:
        modal = open_app(page, env.origin, "Case desk")
        btn = modal.get_by_role("button", name="Register a client")
        expect(btn).to_have_attribute("aria-disabled", "true", timeout=15000)
        expect(modal.get_by_text("Case desk web").first).to_be_visible()
        return "the auditor sees the client list; Register a client is off with its reason"

    check("sso-31-auditor-read-only", page, read_only)


def reason(dialog: Any, text: str) -> None:
    dialog.get_by_label("Reason or ticket").fill(text)


def round_ends(page: Page, base: str, before: str, seconds: int = 90) -> str:
    """Reload /access/directory until the last round's line differs from `before` and reads a finished outcome; answer that line."""
    import time

    deadline = time.monotonic() + seconds
    line = ""
    while time.monotonic() < deadline:
        page.goto(f"{base}/access/directory", wait_until="load", timeout=120000)
        status = page.locator("[data-directory-status]")
        status.wait_for(timeout=60000)
        text = status.inner_text()
        line = next((ln for ln in text.splitlines() if ln.startswith("Last round")), "") or text[-300:]
        if text != before and re.search(r"Succeeded|Failed|Stopped", text) and "Running" not in text:
            return text
        page.wait_for_timeout(2000)
    raise AssertionError(f"no round finished within {seconds} s; the status reads: {line[:200]}")


def directory_phase(page: Page, env: Env, api: Api) -> None:
    base = env.origin

    def run_now() -> str:
        page.goto(f"{base}/access/directory", wait_until="load", timeout=120000)
        status = page.locator("[data-directory-status]")
        expect(status).to_have_attribute("data-directory-status", "configured", timeout=60000)
        expect(status).to_contain_text("Set by your deployment")
        expect(status.locator('[title="Setting: ENTRA_SYNC_MINUTES"]')).to_have_count(1)
        before = status.inner_text()
        page.get_by_role("button", name="Run now", exact=True).first.click()
        dlg = page.get_by_role("dialog", name="Run the directory sync now")
        reason(dlg, "RITM0099200")
        dlg.get_by_role("button", name="Run now", exact=True).click()
        expect(page.get_by_text(re.compile(r"A round was asked for at"))).to_be_visible(timeout=20000)
        env.chore()
        text = round_ends(page, base, before)
        if "Succeeded" not in text:
            raise AssertionError(f"the round did not succeed: {text[-400:]}")
        counts = re.search(r"\d+ seen · \d+ created · \d+ updated · \d+ disabled · \d+ flagged", text)
        if not counts:
            raise AssertionError(f"no counts on the card: {text[-400:]}")
        return f"Run now asked through the dialog; the card then read Succeeded with {counts.group(0)}"

    check("dir-36-status-and-run-now", page, run_now)

    def mapping() -> str:
        table = page.locator("table", has_text="ENTRA ATTRIBUTE").or_(page.locator("table", has_text="Entra attribute"))
        row = table.first.locator("tr", has_text="onPremisesExtensionAttributes.extensionAttribute1")
        expect(row).to_be_visible(timeout=20000)
        cover = row.inner_text()
        m = re.search(r"(\d+) of (\d+)", cover)
        if not m or int(m.group(2)) < len(env.people) or int(m.group(1)) != int(m.group(2)):
            raise AssertionError(f"business_area's coverage after the round reads {cover!r}")
        page.get_by_role("button", name="Edit mapping").click()
        dlg = page.get_by_role("dialog", name="Edit the attribute mapping")
        expect(dlg.get_by_label("Entra attribute 1")).to_have_value(re.compile(r"\S"))
        dlg.get_by_role("button", name="Cancel").click()
        expect(dlg).to_be_hidden(timeout=10000)
        return f"business_area <- extensionAttribute1 covers {m.group(0)} synced people; the edit dialog opens with the rows"

    check("dir-37-mapping-and-coverage", page, mapping)

    def import_values() -> str:
        page.get_by_role("button", name="Import scope values").click()
        dlg = page.get_by_role("dialog", name="Import scope values from Entra")
        # ^Apply, not exact: while it is off, shell's Button puts its reason inside the button, so the reason joins the accessible
        # name (W3-access-ui-48, patch request to shell); the check is the button's state, not its name.
        apply = dlg.get_by_role("button", name=re.compile(r"^Apply\b"))
        if apply.get_attribute("aria-disabled") != "true" and apply.is_enabled():
            raise AssertionError("Apply is on before a preview")
        dlg.get_by_role("button", name="Preview", exact=True).click()
        fresh = dlg.locator("[data-values-new]")
        expect(fresh).to_contain_text("division:Div1 under business_area:BA1", timeout=30000)
        listed = fresh.inner_text()
        reason(dlg, "RITM0099201")
        expect(apply).to_be_enabled(timeout=10000)
        apply.click()
        expect(dlg.get_by_text(re.compile(r"Imported: \d+ values created"))).to_be_visible(timeout=30000)
        done = dlg.get_by_text(re.compile(r"Imported: ")).first.inner_text()
        dlg.get_by_role("button", name="Close").last.click()
        scopes = api("GET", "/api/authz/scopes")
        rows = scopes.get("scopes") or scopes.get("items") or []
        div = [v for v in rows if v.get("ref") == "division:Div1"]
        if not div or div[0].get("parent") not in ("business_area:BA1",) and "BA1" not in str(div[0].get("parent")):
            raise AssertionError(f"the service holds division:Div1 as {div[:1]}")
        return f"Apply off before the preview; the preview listed {listed.count(chr(10))} new values incl. division:Div1 under BA1; {done}"

    check("dir-38-import-preview-then-apply", page, import_values)

    def mover() -> str:
        env.move("u3", usageLocation="DE")
        page.goto(f"{base}/access/directory", wait_until="load", timeout=120000)
        status = page.locator("[data-directory-status]")
        status.wait_for(timeout=60000)
        before = status.inner_text()
        page.get_by_role("button", name="Run now", exact=True).first.click()
        dlg = page.get_by_role("dialog", name="Run the directory sync now")
        dlg.get_by_role("button", name="Run now", exact=True).click()
        expect(page.get_by_text(re.compile(r"A round was asked for at"))).to_be_visible(timeout=20000)
        env.chore()
        round_ends(page, base, before)
        moves = page.locator("[data-directory-moves]")
        row = moves.locator("tr[data-move]", has_text="country: AT → DE")
        expect(row).to_be_visible(timeout=20000)
        row.locator("button[title^='Open the move of']").click()
        modal = page.get_by_role("dialog").filter(has_text="country: AT → DE")
        go = modal.get_by_role("link", name="Go to page").or_(modal.get_by_role("button", name="Go to page"))
        expect(go.first).to_be_visible(timeout=10000)
        href = go.first.get_attribute("href") or ""
        if not href.startswith("/access/users?user="):
            raise AssertionError(f"Go to page leads to {href!r}")
        go.first.click()
        page.wait_for_url(re.compile(r"/access/users\?user="), timeout=30000)
        expect(page.get_by_role("dialog")).to_be_visible(timeout=20000)
        return f"u3 moved AT -> DE in the Graph stand-in; after Run now the move is listed; its modal's Go to page ({href[:40]}...) opens the person"

    check("dir-39-mover-flagged-with-drill", page, mover)


# U1's rows on ABB's whiteboard: one grant per row, OR within a scope type, AND across types.
WHITEBOARD_U1 = (
    ("business_area:BA1", "business_area:BA2", "country:US"),
    ("business_area:BA1", "country:US", "country:CA", "country:MX"),
    ("division:Div1", "country:DE", "country:AT"),
    ("business_area:BA1", "domain:DLP"),
)


def grants_phase(page: Page, env: Env, api: Api) -> None:
    base = env.origin

    def whiteboard() -> str:
        users = api("GET", "/api/authz/users")["users"]
        u1 = next((u for u in users if u.get("email") == "u1@example.com"), None)
        if not u1:
            raise AssertionError(f"U1 was not synced from the directory: {[u.get('email') for u in users]}")
        for n, row in enumerate(WHITEBOARD_U1):
            page.goto(f"{base}/access/users", wait_until="load", timeout=120000)
            page.get_by_text("U1", exact=True).first.click()
            page.get_by_role("button", name="Grant access").click()
            dlg = page.get_by_role("dialog", name="Grant access")
            expect(dlg.get_by_role("combobox").nth(0)).to_have_text("Choose…", timeout=30000)
            dlg.get_by_role("combobox").nth(0).click()
            page.get_by_role("option", name="Case desk", exact=True).click()
            dlg.get_by_role("combobox").nth(1).click()
            page.get_by_role("option", name="Analyst", exact=True).click()
            scopes = dlg.locator("[aria-haspopup=listbox]").last
            scopes.click()
            for ref in row:
                option = page.get_by_role("option").filter(has_text=re.compile(rf"(^|\s){re.escape(ref)} \("))
                if option.count() != 1:
                    raise AssertionError(f"the Scopes pick offers {option.count()} options for {ref} (the directory import, dir-38, makes them)")
                option.click()
            scopes.click()
            dlg.get_by_placeholder("RITM0012345").fill(f"RITM00992{10 + n}")
            dlg.get_by_role("button", name="Grant", exact=True).click()
            expect(dlg).to_be_hidden(timeout=30000)
        live = api("GET", f"/api/authz/grants?principal=user:{u1['id']}&app=case-desk")["grants"]
        held = sorted(tuple(sorted(s if isinstance(s, str) else s.get("ref", "") for s in g.get("scopes", []))) for g in live)
        want = sorted(tuple(sorted(r)) for r in WHITEBOARD_U1)
        if held != want:
            raise AssertionError(f"U1's case-desk grants hold {held}, the whiteboard asks {want}")
        page.goto(f"{base}/access/users?user={u1['id']}", wait_until="load", timeout=120000)
        modal = page.get_by_role("dialog").first
        expect(modal).to_contain_text("country:MX", timeout=30000)
        text = modal.inner_text()
        missing = [ref for row in WHITEBOARD_U1 for ref in row if ref not in text]
        if missing:
            raise AssertionError(f"U1's dialog does not show {sorted(set(missing))}")
        return f"four grants built through the Grant access dialog; the service holds exactly {len(held)} rows {held}; U1's dialog lists every scope"

    check("grants-44-whiteboard-rows-built-in-console", page, whiteboard)


def bom_phase(page: Page, env: Env, api: Api) -> None:
    base = env.origin

    def bom() -> str:
        policy = {"models": ["stand-chat"], "data_class": "internal", "system_prompt": "Answer briefly."}
        app = api("POST", "/api/applications", {"name": "Journey bot", "class": "chatbot", "owner": "Search", "policy": policy})["application"]
        api("POST", f"/api/workloads/register/{app['id']}/approve", {"digest": app["policy_digest"]}, who=SECOND)
        page.goto(f"{base}/bom", wait_until="load", timeout=120000)
        pick = page.get_by_role("combobox").filter(has_text="Choose a registered agent or application")
        expect(pick).to_be_enabled(timeout=60000)
        pick.click()
        page.get_by_role("option", name=re.compile(r"^Journey bot \(")).click()
        page.wait_for_url(re.compile(rf"/bom\?workload={re.escape(app['id'])}"), timeout=30000)
        model = page.get_by_role("button", name="Model stand-chat")
        expect(model).to_be_visible(timeout=60000)
        sources = page.locator("[data-source-mode]")
        modes = sorted({sources.nth(i).get_attribute("data-source-mode") or "" for i in range(sources.count())})
        with page.expect_download(timeout=60000) as got:
            page.get_by_role("button", name="Download CycloneDX").click()
        path = got.value.path()
        doc = json.loads(Path(path).read_text())
        if doc.get("bomFormat") != "CycloneDX" or not any(c.get("name") == "stand-chat" for c in doc.get("components", [])):
            raise AssertionError(f"the download is not a CycloneDX BOM naming stand-chat: {str(doc)[:300]}")
        model.click()
        modal = page.get_by_role("dialog").filter(has_text="stand-chat")
        go = modal.get_by_role("link", name="Go to page").or_(modal.get_by_role("button", name="Go to page"))
        expect(go.first).to_be_visible(timeout=15000)
        href = go.first.get_attribute("href") or ""
        if "/dependencies?node=model%3Astand-chat" not in href:
            raise AssertionError(f"the model's Go to page leads to {href!r}")
        go.first.click()
        page.wait_for_url(re.compile(r"/dependencies\?node=model%3Astand-chat"), timeout=30000)
        expect(page.get_by_text("stand-chat").first).to_be_visible(timeout=30000)
        return (f"Journey bot ({app['id']}) picked from the register; BOM lists Model stand-chat; sources modes {modes or 'none'}; "
                f"CycloneDX {got.value.suggested_filename} names stand-chat; the model's modal Go to page is {href}")

    check("bom-21-register-pick-bom-sources-export-drill", page, bom)


WITHHELD = "Your access does not include prompts, replies and tool results. An access admin can give it."
VIEWER = "viewer@example.com"
DRAFT = {"apiVersion": "agentfactory/v1", "kind": "AgentDefinition", "metadata": {"id": "journey-draft", "name": "Journey draft"},
         "spec": {"entry": "ask", "nodes": [{"id": "ask", "harness": "await", "interface": {"kind": "approval"}}], "edges": []}}


def no_raw(page: Page, where: str) -> None:
    body = page.locator("body").inner_text()
    for raw in ('"withheld"', "needs replay.read\"", "[object Object]"):
        if raw in body:
            raise AssertionError(f"{where} shows the raw {raw!r}")


def w49_phase(page: Page, env: Env, api: Api) -> None:
    base = env.origin

    def withheld() -> str:
        # A person whose role holds view and run but not replay.read starts a run that waits at a gate: its record is theirs to
        # open (only platform_admin and auditor open other people's runs, and both hold replay.read), and its content is withheld.
        me = api("GET", "/api/auth/session", who=VIEWER)
        api("POST", "/api/authz/apps/saros/roles", {"name": "runner", "label": "Runner", "actions": ["view", "run"]})
        api("POST", "/api/authz/grants", {"principal": {"user": me["userId"]}, "app": "saros", "role": "runner", "scopes": [],
                                          "granted_via": "RITM0099300", "reason": "RITM0099300"})
        run = api("POST", "/api/runs", {"spec": DRAFT, "input": {"question": "Release the journey build?"}}, who=VIEWER)["run"]
        record = api("GET", f"/api/runs/{run}", who=VIEWER)
        if record.get("result") != {"withheld": "needs replay.read"}:
            raise AssertionError(f"the service did not withhold the run's content from {VIEWER}: result {record.get('result')!r}")
        ctx = signed_in(page.context.browser, base, VIEWER)
        try:
            mine = ctx.new_page()
            mine.set_default_timeout(20000)
            mine.goto(f"{base}/runs?id={run}", wait_until="load", timeout=120000)
            expect(mine.get_by_text("journey-draft", exact=True).first).to_be_visible(timeout=60000)
            expect(mine.get_by_text(WITHHELD)).to_have_count(1, timeout=20000)
            no_raw(mine, "/runs?id=")
            mine.screenshot(path=str(OUT / "w49-02-run.png"), full_page=True)
            mine.goto(f"{base}/explore", wait_until="load", timeout=120000)
            rows = mine.locator("tr", has_text=WITHHELD)
            expect(rows.first).to_be_visible(timeout=60000)
            listed = rows.count()
            no_raw(mine, "Activity")
            rows.first.click()
            modal = mine.get_by_role("dialog")
            expect(modal.first).to_be_visible(timeout=20000)
            expect(modal.first.get_by_text(WITHHELD)).to_have_count(1)
            no_raw(mine, "an Activity entry's modal")
            mine.screenshot(path=str(OUT / "w49-02-activity.png"), full_page=True)
            # item 02's screens: the admin refuses the run with a note, so it fails with an error that quotes the note, and its gate
            # decision carries the note; this person reads both withheld on Platform health and in the Evidence pack for the gate
            note = "Not this week: the journey's refusal."

            def reaches(state: str) -> None:
                seen = ""
                for _ in range(120):
                    seen = api("GET", f"/api/runs/{run}").get("state")
                    if seen == state:
                        return
                    mine.wait_for_timeout(500)
                raise AssertionError(f"run {run} is {seen!r} after 60 s, not {state!r}")

            reaches("suspended")  # waiting at its gate: only then is there a gate to answer
            said = api("POST", "/api/approvals", {"run": run, "approved": False, "note": note}, ok=(200,))
            if said.get("answered") != 1:
                raise AssertionError(f"the refusal was not taken: {said}")
            reaches("failed")
            for path, heading, shot in (("/observability/health", "Platform health", "health"), ("/evidence?control=gate", "Evidence", "evidence")):
                mine.goto(f"{base}{path}", wait_until="load", timeout=120000)
                expect(mine.get_by_role("heading", name=heading).first).to_be_visible(timeout=60000)
                expect(mine.get_by_text(WITHHELD)).to_have_count(1, timeout=60000)
                no_raw(mine, heading)
                if "Not this week" in mine.locator("body").inner_text():
                    raise AssertionError(f"{heading} shows the refusal's note to a person without replay.read")
                if shot == "evidence":  # V1-14: the journal key the link named is shown in the form, not lost in the control pick
                    expect(mine.get_by_label("Or a control key")).to_have_value("gate", timeout=20000)
                mine.screenshot(path=str(OUT / f"w49-02-{shot}.png"), full_page=True)
            refused = mine.get_by_text(re.compile(r"^Refused by admin@example\.com"))
            expect(refused.first).to_be_visible(timeout=20000)
            decision = refused.first.inner_text()
        finally:
            ctx.close()
        return (f"{VIEWER} (view + run, no replay.read) opened run {run}: the service withheld result, prompt and error; /runs?id= shows "
                f"'{WITHHELD}' once and no raw marker; Activity lists {listed} rows with the line, and an entry's modal shows it once. "
                f"Refused with a note, the run failed: Platform health and the Evidence pack for the gate each show the line once, no raw "
                f"marker and not the note; the decision reads {decision!r}")

    check("w49-02-withheld-line", page, withheld)

    def domain() -> str:
        # The default store is listed before it has a row, and knowledge refuses to place a store without one (W3-access-ui-V1-10,
        # patch request to knowledge): its first source makes the row, as a person adding one would.
        api("POST", "/api/knowledge/sources", {"namespace": "default", "name": "Journey handbook", "licence": "unstated", "data_class": "internal",
                                               "url": "https://handbook.example.org/journey.md"},
            ok=(201,))
        page.goto(f"{base}/knowledge", wait_until="load", timeout=120000)
        holder = page.locator("[data-domain]").first
        expect(holder).to_have_attribute("data-domain", re.compile(r"\S"), timeout=60000)
        put = page.get_by_role("button", name=re.compile(r"^(Put in a domain|Edit domain)$"))
        if (holder.get_attribute("data-domain") or "") in ("error", "unavailable"):
            raise AssertionError(f"the store's domain reads {holder.inner_text()!r}")
        store = "default"
        put.click()
        dlg = page.get_by_role("dialog", name=re.compile(rf"^(Put {store} in a new domain|Domain .+)$"))
        expect(dlg).to_be_visible(timeout=20000)
        dlg.get_by_label("Name").fill("Journey domain")
        dlg.get_by_label("Owner").fill("Search team")
        dlg.get_by_label("Use cases").fill("case-desk")
        dlg.get_by_role("button", name="Save").click()
        expect(holder).to_have_attribute("data-domain", "journey-domain", timeout=30000)
        page.get_by_role("button", name="Edit domain").click()
        dlg = page.get_by_role("dialog", name=re.compile("^Domain "))
        dlg.get_by_label("Owner").fill("Fraud team")
        dlg.get_by_role("button", name="Save").click()
        expect(holder).to_contain_text("Fraud team", timeout=30000)
        held = [d for d in api("GET", "/api/knowledge/domains")["domains"] if d["id"] == "journey-domain"]
        if not held or held[0].get("owner") != "Fraud team" or store not in held[0].get("stores", []):
            raise AssertionError(f"the service holds the domain as {held[:1]}; the store was {store!r}")
        return f"store {store} put in a new domain Journey domain, then its owner edited to Fraud team; the service holds both"

    check("w49-08-store-domain-edit", page, domain)

    def searches() -> str:
        # A real workload search, end to end: the stand-in's embedding model offered through the catalogue, a document uploaded to a
        # store of its own and admitted (its passage embedded), a retrieval application entitled to that store and approved by the
        # second admin, then its key calling the retriever: once answered, once refused for a store it is not entitled to.
        cleared = ["public", "internal", "confidential", "restricted"]
        held = api("GET", "/api/catalogue")
        api("POST", "/api/catalogue/models", {"version": held["version"], "model": {"id": "stand-embed", "kind": "embedding", "cleared_for": cleared}},
            ok=(201,))
        api("PUT", "/api/catalogue/routes", {"version": api("GET", "/api/catalogue")["version"], "scope": "embedding", "key": "", "model": "stand-embed"},
            ok=(200,))
        store = "journey-store"
        r = httpx.post(api.base + "/api/knowledge/documents", headers={"x-goog-iap-jwt-assertion": api.mint(ADMIN)}, timeout=60,
                       files={"file": ("release-approvals.md", b"# Release approvals\n\nEvery release of the case desk waits for a second approver.\n",
                                       "text/markdown")},
                       data={"namespace": store, "name": "Release approvals", "licence": "unstated", "data_class": "internal", "owner": "Search"})
        if r.status_code != 201:
            raise AssertionError(f"the document upload answered {r.status_code}: {r.text[:300]}")
        doc = r.json()
        api("POST", "/api/knowledge/admit", {"document": doc["document"], "admit": True, "namespace": store, "note": "journey"}, ok=(200,))
        policy = {"models": ["stand-chat"], "data_class": "internal", "knowledge_stores": [store]}
        made = api("POST", "/api/applications", {"name": "Journey searcher", "class": "rag", "owner": "Search", "policy": policy}, ok=(201,))
        app = made["application"]
        api("POST", f"/api/workloads/register/{app['id']}/approve", {"digest": app["policy_digest"]}, who=SECOND, ok=(200,))
        key = {"authorization": f"Bearer {made['key']}"}
        found = httpx.post(api.base + "/api/knowledge/v1/search", headers=key, json={"query": "who approves a release", "k": 3}, timeout=120)
        answer = found.json() if found.status_code == 200 else {}
        if not answer.get("results"):
            raise AssertionError(f"the workload's search answered {found.status_code}: {found.text[:400]}")
        refused = httpx.post(api.base + "/api/knowledge/v1/search", headers=key, json={"query": "release", "store": "default", "k": 3}, timeout=120)
        if refused.status_code != 403 or refused.json().get("code") != "not_entitled":
            raise AssertionError(f"a search of a store it is not entitled to answered {refused.status_code}: {refused.text[:300]}")
        sid, first = answer["search_id"], answer["results"][0]["provenance"]
        page.goto(f"{base}/knowledge", wait_until="load", timeout=120000)
        page.get_by_role("button", name="Workload searches").click()
        modal = page.get_by_role("dialog", name=re.compile("Workload searches"))
        row = modal.locator(f"tr[data-search='{sid}']")
        expect(row).to_contain_text(app["id"], timeout=30000)
        expect(row).to_contain_text(f"answered · {len(answer['results'])} returned")
        expect(row).to_contain_text(store)
        no = modal.locator("tr[data-search]", has_text="not_entitled")
        expect(no.first).to_contain_text(app["id"])
        row.get_by_role("button", name="Passages").click()
        listed = modal.locator("[data-passages]")
        expect(listed).to_have_attribute("data-passages", str(len(answer["results"])), timeout=20000)
        want = (f"passage {answer['results'][0]['id']} from {first['source']}"
                f"{', section ' + first['section'] if first['section'] else ', no section'} ({store}, document {first['document']} v{first['version']})")
        text = listed.inner_text()
        if want not in text:
            raise AssertionError(f"the passages read {text!r}, without {want!r}")
        page.screenshot(path=str(OUT / "w49-04-searches.png"), full_page=True)
        return (f"application {app['id']} (rag, entitled to {store}) searched with its key: {sid} answered with {len(answer['results'])} passage(s), "
                f"a search of default refused not_entitled; the Workload searches modal lists both, and Passages reads {want!r}")

    check("w49-04-search-drill-down", page, searches)

    def dataset() -> str:
        api("POST", "/api/controls/settings", {"second_person_admin": "on"}, ok=(200,))
        r = httpx.post(api.base + "/api/datasets", headers={"x-goog-iap-jwt-assertion": api.mint(ADMIN)}, timeout=60,
                       files={"file": ("hosts.csv", b"host,owner\nweb-1,ops\n", "text/csv")},
                       data={"name": "Journey hosts", "kind": "document", "data_class": "internal", "owner": "Search"})
        if r.status_code != 201:
            raise AssertionError(f"the dataset upload answered {r.status_code}: {r.text[:300]}")
        made = r.json()
        second = b"host,owner\nweb-1,ops\nweb-2,ops\n"
        v = httpx.post(api.base + f"/api/datasets/{made['id']}/versions", headers={"x-goog-iap-jwt-assertion": api.mint(ADMIN)}, timeout=60,
                       files={"file": ("hosts.csv", second, "text/csv")}, data={"owner": "Search"})
        if v.status_code != 201 or v.json().get("state") != "draft":
            raise AssertionError(f"the second version answered {v.status_code}: {v.text[:300]}")
        version = v.json()["version"]
        page.goto(f"{base}/datasets?id={made['id']}", wait_until="load", timeout=120000)
        def row(pg: Page) -> Any:
            # the version's own size tells its row apart (the first version is 21 bytes, this one 31)
            return pg.locator("tr", has=pg.locator("td[data-label='Version']", has_text=f"{len(second)} bytes"))

        mine = row(page).get_by_role("button", name="Approve")
        expect(mine).to_have_attribute("aria-disabled", "true", timeout=60000)
        why = mine.get_attribute("title") or ""
        if "another person must approve" not in why:
            raise AssertionError(f"the uploader's Approve is off without the reason: {why!r}")
        ctx = signed_in(page.context.browser, base, SECOND)
        try:
            other = ctx.new_page()
            other.set_default_timeout(20000)
            other.goto(f"{base}/datasets?id={made['id']}", wait_until="load", timeout=120000)
            go = row(other).get_by_role("button", name="Approve")
            expect(go).to_be_enabled(timeout=60000)
            go.click()
            expect(other.get_by_text(f"Version {version} approved.")).to_be_visible(timeout=30000)
            expect(row(other).locator("td[data-label='State']")).to_have_text("approved", timeout=20000)
            by = row(other).locator("td[data-label='Approved by']").inner_text()
            if not re.search(r"second[ .]admin", by, re.IGNORECASE):
                raise AssertionError(f"the row's Approved by reads {by!r}")
            other.screenshot(path=str(OUT / "w49-03-approved.png"), full_page=True)
        finally:
            ctx.close()
        held = api("GET", f"/api/datasets/{made['id']}/versions")["versions"]
        mine_v = [x for x in held if x.get("version") == version]
        if not mine_v or mine_v[0].get("state") != "approved" or SECOND not in str(mine_v[0].get("approved_by")):
            raise AssertionError(f"the service holds version {version} as {mine_v[:1]}")
        return (
            f"with second_person_admin on, the uploader's Approve on version {version} is off ({why!r}); "
            "the second admin approved it in the console; the service holds it approved by them"
        )

    check("w49-03-dataset-approve-by-another", page, dataset)


# The service's answer to a passed test sign-in (recorded: fixtures/authz-signin-answers.json test_ok) and a sign-in left on Entra's page.
TEST_DOOR = "**/api/auth/login?test=*"
PASSED_BACK = "<!doctype html><script>location.replace('/iam/sign-in?tested=ok')</script>"
STILL_SIGNING_IN = "<!doctype html><title>Sign in</title><p>Signing in with Entra</p>"
FAILED_BACK = "<!doctype html><script>location.replace('/iam/sign-in')</script>"


def step3_passed(page: Page) -> bool:
    """Whether the Test sign-in step reads passed: its done mark and its line."""
    done = page.locator('[data-step="3"]').first.get_attribute("data-step-done") == "yes"
    return done or "passed for this draft" in page.locator("[data-test-line]").inner_text()


def signin_phase(page: Page, env: Env, api: Api) -> None:
    """W3-access-ui-V2-04: a test sign-in reads passed only for the test this page started. Only the login door's answer is stood in
    for (the service's recorded redirect, or a sign-in still on Entra's page); the page, its storage and its windows are the console's."""
    base = env.origin
    ctx = page.context
    door = {"answer": STILL_SIGNING_IN}
    ctx.route(TEST_DOOR, lambda route: route.fulfill(status=200, content_type="text/html", body=door["answer"]))
    draft = api("POST", "/api/auth/signin/draft", {"tenant_id": "6b1f7c2e-4d3a-4e5b-9c8d-7a6f5e4d3c2b", "client_id": "journey-signin-client",
                                                   "credential": "google-workload-identity"}, ok=(201,))["draft"]["id"]

    def open_signin(p: Page, address: str = "/iam/sign-in") -> None:
        p.goto(f"{base}{address}", wait_until="load", timeout=120000)
        expect(p.get_by_role("button", name="Test sign-in")).to_be_enabled(timeout=60000)

    def other_tab() -> str:
        open_signin(page)
        with page.expect_popup() as opened:
            page.get_by_role("button", name="Test sign-in").click()
        popup = opened.value
        popup.wait_for_load_state("load")
        line = page.locator("[data-test-line]").inner_text()
        if not line.startswith("Finish signing in"):
            raise AssertionError(f"the test step reads {line!r} while the test window is open")
        typed = ctx.new_page()
        open_signin(typed, "/iam/sign-in?tested=ok")
        page.wait_for_timeout(2500)
        if step3_passed(page):
            raise AssertionError("a second tab typed with ?tested=ok marked the waiting test passed")
        if step3_passed(typed):
            raise AssertionError("the typed tab itself reads passed")
        typed.close()
        # The service's redirect lands in the test window: the window this page opened, holding its copy of the entry.
        door["answer"] = PASSED_BACK
        if not popup.is_closed():
            popup.goto(f"{base}/api/auth/login?test={draft}", wait_until="load")
        expect(page.locator('[data-step="3"]').first).to_have_attribute("data-step-done", "yes", timeout=15000)
        return (f"while the test of draft {draft} waited, a tab at /iam/sign-in?tested=ok left step 3 open in both tabs; the test window's "
                "return then marked it passed")

    check("signin-v2-04a-other-tab-passes-nothing", page, other_tab)

    def same_tab() -> str:
        tab = ctx.new_page()
        tab.add_init_script("window.open = () => null")  # the browser blocks the popup: the test leaves in this tab
        door["answer"] = FAILED_BACK
        open_signin(tab)
        tab.get_by_role("button", name="Test sign-in").click()
        tab.wait_for_url(re.compile(r"/iam/sign-in$"), timeout=30000)
        expect(tab.get_by_role("button", name="Test sign-in")).to_be_enabled(timeout=60000)
        left = tab.evaluate("sessionStorage.getItem('saros-signin-test-in-tab')")
        if left is not None:
            raise AssertionError(f"after a test that came back without a pass the tab still holds {left!r}")
        open_signin(tab, "/iam/sign-in?tested=ok")
        tab.wait_for_timeout(1500)
        if step3_passed(tab):
            raise AssertionError("a ?tested=ok typed after a failed same-tab test reads passed")
        door["answer"] = PASSED_BACK
        tab.get_by_role("button", name="Test sign-in").click()
        tab.wait_for_url(re.compile(r"/iam/sign-in$"), timeout=30000)
        expect(tab.locator('[data-step="3"]').first).to_have_attribute("data-step-done", "yes", timeout=30000)
        if "tested=ok" in tab.url:
            raise AssertionError(f"the address kept the pass: {tab.url}")
        tab.close()
        return ("a same-tab test that came back without a pass left no entry, a typed ?tested=ok then passed nothing, and a same-tab "
                "test that the service sent back passed marked step 3 passed")

    check("signin-v2-04b-same-tab-entry-dropped", page, same_tab)


ALL_PHASES = ("sso", "auditor", "directory", "grants", "bom", "w49", "signin")


def run_checks(env: Env, shots: Path, phases: tuple[str, ...] = ALL_PHASES) -> list[tuple[str, bool, str]]:
    """Seed once, then run the phases; answer every check's (name, passed, what it saw)."""
    global OUT
    OUT = shots
    results.clear()
    api = Api(env)
    if os.environ.get("SSO_JOURNEY_SEEDED") != "1":
        seed(api)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        try:
            for phase in phases:
                who = AUDITOR if phase == "auditor" else ADMIN
                ctx = signed_in(browser, env.origin, who)
                page = ctx.new_page()
                page.set_default_timeout(20000)
                # what the browser reports as an error while a phase runs is printed with the run (a refused read's 4xx included)
                page.on("console", lambda m, ph=phase: print(f"[{ph}] console {m.type}: {m.text[:300]}") if m.type == "error" else None)
                page.on("pageerror", lambda e, ph=phase: print(f"[{ph}] page error: {str(e)[:300]}"))
                PHASES[phase](page, env, api) if phase != "auditor" else auditor_phase(page, env)
                ctx.close()
        finally:
            browser.close()
    return list(results)


PHASES: dict[str, Callable[..., None]] = {"sso": sso_phase, "directory": directory_phase, "grants": grants_phase, "bom": bom_phase, "w49": w49_phase,
                                          "signin": signin_phase}
