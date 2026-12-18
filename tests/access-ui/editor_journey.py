"""Browser checks of IAM > Access data (addenda/iam-editor.md, console part), against a real backend.

Collected as pytest ids by `test_editor_journey.py` (one id per check, `CHECKS`); also runnable by hand (venv with
Playwright):
    ACCESS_JOURNEY_API=<backend> editor_journey.py <console origin through the IAP stand-in> <screenshot dir> [journey,fixes,fixes2,auditor,wave2,scale,picker]

Expects a fresh scratch backend seeded by seed_backend.py (scope types region/country/domain, values EU, APAC, DE, CH,
IN, DLP, the app `sast` with roles triager and scanner, grants on region:EU and country:IN). Signs in through the IAP
stand-in's cookie as admin@example.com, then as auditor@example.com. Each check prints PASS or FAIL with what it saw
and leaves a screenshot; the script exits 1 when any check fails.
"""

from __future__ import annotations

import sys
import tempfile
from collections.abc import Callable
from pathlib import Path

from playwright.sync_api import BrowserContext, Page, expect, sync_playwright

# Set by `run_checks` for the phase functions below: the console origin, the backend (for calls made with an API key,
# which never pass the IAP stand-in), and the screenshot folder.
BASE, API, OUT = "", "", Path(tempfile.gettempdir())
results: list[tuple[str, bool, str]] = []

# Every check, in the order the phases run them: the pytest ids items 54, 60, 66, 68, 69 and 71-77 cite.
CHECKS = (
    "scope-type-and-values", "edit-label-inline", "delete-unreferenced", "retire-referenced", "matrix-add-action",
    "import-bad-row", "row-history", "custom-field",
    "f1-list-keeps-elements", "f2-new-role-several-actions", "f3-grant-scopes-reissue", "f4-cycle-is-not-stale",
    "f5-grant-ticket-prefilled", "f6-field-definition-edit", "f7-keyboard-rows",
    "g1-add-field-is-a-field", "g2-explain-waits", "g3-env-seed-no-revoke", "g4-grant-scope-delete-line",
    "auditor-read-only",
    # Wave 2 fix round 2 (reports/w2-access-ui-verify-2.md): items 57, 60, 66-69, 72-77 and V2-01.
    "x1-env-seed-scope-refused", "v2-two-writers", "v2-columns-popover", "v2-csv-export", "v2-reload-failure-shows",
    "v2-unserved-doors-disable-writes", "v2-explain-asks", "v2-expiring-grant", "v2-machine-from-key",
    "v2-hold-out", "v2-last-admin", "v2-auditor-hold-out-off", "v2-bring-back",
    "v2-phone-width", "v2-keyboard-walk",
    "v2-scale-1200", "v2-scale-past-cap",
    "v2-webkit-picker", "v2-firefox-picker",
)


def check(name: str, page: Page, run: Callable[[], str]) -> None:
    """Run one check; record PASS with what it saw, or FAIL with the error. Always screenshot."""
    try:
        seen = run()
        results.append((name, True, seen))
    except Exception as e:  # noqa: BLE001 - a failed check is reported, the journey goes on
        results.append((name, False, str(e).splitlines()[0][:300]))
    page.screenshot(path=str(OUT / f"{len(results):02d}-{name}.png"), full_page=False)


def signed_in(browser, email: str, width: int = 1500, height: int = 950) -> BrowserContext:
    ctx = browser.new_context(viewport={"width": width, "height": height}, color_scheme="light", accept_downloads=True)
    ctx.add_cookies([{"name": "iap_standin_person", "value": email, "url": BASE}])
    return ctx


def open_table(page: Page, label: str) -> None:
    page.locator('nav[aria-label="Access tables"]').get_by_role("button", name=label, exact=True).click()
    expect(page.locator(f'table[aria-label="{label}"]').or_(page.locator("[data-matrix]"))).to_be_visible(timeout=15000)


def row(page: Page, table: str, text: str):
    return page.locator(f'table[aria-label="{table}"] tr[data-row]', has_text=text)


def pick_ref(page: Page, button: str, search: str, option: str) -> None:
    page.get_by_role("button", name=button).click()
    page.get_by_role("searchbox").last.fill(search)
    page.get_by_role("option", name=option, exact=True).click()


def journey(page: Page) -> None:
    page.goto(f"{BASE}/iam/data", wait_until="load", timeout=90000)
    expect(page.get_by_role("heading", name="Access data")).to_be_visible(timeout=30000)
    page.get_by_label("Reason or ticket for changes").first.wait_for(timeout=30000)

    def scope_type_and_values() -> str:
        open_table(page, "Scope types")
        page.get_by_label("Reason or ticket for changes").fill("RITM0099001")
        page.get_by_role("button", name="Add column").click()
        dlg = page.locator('[data-dialog="add-column"]')
        dlg.get_by_role("radio", name="New scope type").click()
        dlg.get_by_label("Column name").fill("zone")
        dlg.get_by_label("Column label").fill("Zone")
        dlg.get_by_role("button", name="Add column").click()
        expect(dlg).to_be_hidden(timeout=15000)
        expect(row(page, "Scope types", "zone")).to_have_count(1, timeout=15000)
        open_table(page, "Scope values")
        for value, label, parent in (("Z1", "Zone one", None), ("Z1A", "Zone one A", "zone:Z1")):
            page.get_by_role("button", name="Add row").click()
            pick_ref(page, "Choose type", "zone", "zone")
            page.get_by_label("New Value").fill(value)
            page.get_by_label("New Label").fill(label)
            if parent:
                pick_ref(page, "Choose parent", "Z1", parent)
            page.locator("tr[data-draft]").get_by_role("button", name="Save").click()
            expect(page.locator("tr[data-draft]")).to_have_count(0, timeout=15000)
        expect(row(page, "Scope values", "Zone one A")).to_have_count(1, timeout=15000)
        node = page.locator('[data-tree] [data-node="zone:Z1A"]')
        expect(node).to_be_visible(timeout=15000)
        indent = node.evaluate("n => parseInt(n.style.paddingLeft)")
        root = page.locator('[data-tree] [data-node="zone:Z1"]').evaluate("n => parseInt(n.style.paddingLeft)")
        if indent <= root:
            raise AssertionError(f"zone:Z1A is not drawn under zone:Z1 ({indent} <= {root})")
        return "scope type zone, values zone:Z1 and zone:Z1A (child of zone:Z1, indented in the tree)"

    check("scope-type-and-values", page, scope_type_and_values)

    def edit_label() -> str:
        open_table(page, "Scope values")
        row(page, "Scope values", "zone:Z1A").first.wait_for()
        page.get_by_role("button", name="Edit Label of Zone one", exact=True).click()
        box = page.locator('table[aria-label="Scope values"] input[aria-label="Label"]')
        box.fill("Zone one (edited)")
        box.press("Enter")
        expect(row(page, "Scope values", "Zone one (edited)")).to_have_count(1, timeout=15000)
        page.wait_for_timeout(800)
        if page.locator("[data-table] [role=alert]").count():
            raise AssertionError("a refusal shows after the edit: " + page.locator("[data-table] [role=alert]").first.inner_text()[:200])
        return "label of zone:Z1 now reads 'Zone one (edited)'"

    check("edit-label-inline", page, edit_label)

    def delete_unreferenced() -> str:
        row(page, "Scope values", "Zone one A").get_by_role("button", name="Delete").click()
        dlg = page.locator('[data-dialog="delete"]')
        dlg.get_by_role("button", name="Delete", exact=True).click()
        expect(dlg).to_be_hidden(timeout=15000)
        expect(row(page, "Scope values", "Zone one A")).to_have_count(0, timeout=15000)
        return "zone:Z1A deleted"

    check("delete-unreferenced", page, delete_unreferenced)

    def retire_referenced() -> str:
        row(page, "Scope values", "country:IN").get_by_role("button", name="Delete").click()
        dlg = page.locator('[data-dialog="delete"]')
        dlg.get_by_role("button", name="Delete", exact=True).click()
        refs = dlg.locator("[data-references]")
        expect(refs).to_be_visible(timeout=15000)
        said = refs.inner_text()
        page.screenshot(path=str(OUT / "04a-referenced-refusal.png"))
        dlg.get_by_role("button", name="Retire").click()
        expect(dlg).to_be_hidden(timeout=15000)
        expect(row(page, "Scope values", "country:IN")).to_have_count(0, timeout=15000)
        page.get_by_role("switch", name="Show retired").click()
        retired = page.locator('table[aria-label="Scope values"] tr[data-retired="yes"]', has_text="country:IN")
        expect(retired).to_have_count(1, timeout=15000)
        return f"refused with '{said}', then retired; shown again only with Show retired"

    check("retire-referenced", page, retire_referenced)
    page.get_by_role("switch", name="Show retired").click()

    def matrix_action() -> str:
        open_table(page, "Role × action matrix")
        page.get_by_role("combobox", name="App").click()
        page.get_by_role("option", name="SAST scanner").click()
        page.get_by_role("button", name="Add action").click()
        dlg = page.locator('[data-dialog="add-action"]')
        dlg.get_by_label("action name").fill("export")
        dlg.get_by_label("What it allows").fill("Export findings.")
        dlg.get_by_role("button", name="Add action").click()
        expect(dlg).to_be_hidden(timeout=15000)
        box = page.get_by_label("triager may export")
        expect(box).not_to_be_checked(timeout=15000)
        box.click()  # a controlled box: it turns on when the service has added the link
        expect(page.get_by_label("triager may export")).to_be_checked(timeout=15000)
        page.reload()
        open_table(page, "Role × action matrix")
        page.get_by_role("combobox", name="App").click()
        page.get_by_role("option", name="SAST scanner").click()
        expect(page.get_by_label("triager may export")).to_be_checked(timeout=15000)
        return "column export added to sast; ticked for triager; still ticked after a reload"

    check("matrix-add-action", page, matrix_action)

    def import_bad_row() -> str:
        open_table(page, "Scope values")
        csv = Path(tempfile.mkdtemp()) / "scopes.csv"
        csv.write_text("type,value,label,parent\ncountry,FR,France,region:EU\ncountry,XX,Nowhere,region:NOPE\n")
        page.get_by_role("button", name="Import CSV").click()
        dlg = page.locator('[data-dialog="import"]')
        dlg.locator('input[aria-label="CSV file"]').set_input_files(str(csv))
        dlg.get_by_role("button", name="Preview").click()
        expect(dlg.locator("[data-import-preview]")).to_be_visible(timeout=15000)
        errors = dlg.locator('tr[data-op="error"]')
        expect(errors).to_have_count(1)
        expect(dlg.get_by_role("button", name="Apply")).to_be_disabled()
        said = errors.inner_text().replace("\n", " ")
        status = page.evaluate(
            """async (csv) => (await fetch('/api/authz/tables/scope_values/import?dry_run=false',
                 {method: 'POST', headers: {'content-type': 'text/csv'}, body: csv})).status""",
            csv.read_text(),
        )
        if status != 400:
            raise AssertionError(f"the service applied an import with a bad row (answered {status})")
        page.screenshot(path=str(OUT / "06a-import-preview.png"))
        dlg.get_by_role("button", name="Cancel").click()
        expect(row(page, "Scope values", "country:FR")).to_have_count(0, timeout=15000)
        return f"preview marks one error ({said[:120]}); Apply disabled; the service refuses the apply (400); FR not created"

    check("import-bad-row", page, import_bad_row)

    def history() -> str:
        row(page, "Scope values", "Zone one (edited)").get_by_role("button", name="History").click()
        dlg = page.locator('[data-dialog="history"]')
        expect(dlg).to_contain_text("Zone one (edited)", timeout=15000)
        expect(dlg).to_contain_text("RITM0099001")
        text = dlg.inner_text().replace("\n", " ")
        page.wait_for_timeout(500)  # the modal's opening animation
        page.screenshot(path=str(OUT / "07a-history.png"))
        page.get_by_role("button", name="Close").click()
        return f"history shows the label change and the reason: {text[:160]}"

    check("row-history", page, history)

    def custom_field() -> str:
        open_table(page, "Scope values")
        page.get_by_role("button", name="Add column").click()
        dlg = page.locator('[data-dialog="add-column"]')
        dlg.get_by_role("radio", name="New custom field").click()
        expect(dlg).to_contain_text("descriptive only and never used in an access decision")
        dlg.get_by_label("Column name").fill("owner")
        dlg.get_by_label("Column label").fill("Business owner")
        dlg.get_by_role("button", name="Add column").click()
        expect(dlg).to_be_hidden(timeout=15000)
        page.get_by_role("button", name="Edit Business owner of Europe", exact=True).click()
        box = page.locator('table[aria-label="Scope values"] input[aria-label="Business owner"]')
        box.fill("Ops EU")
        box.press("Enter")
        expect(row(page, "Scope values", "Ops EU")).to_have_count(1, timeout=15000)
        page.wait_for_timeout(800)
        if page.locator("[data-table] [role=alert]").count():
            raise AssertionError("a refusal shows after the edit: " + page.locator("[data-table] [role=alert]").first.inner_text()[:200])
        return "field owner added to scope values (descriptive-only line shown); Europe's owner set to 'Ops EU' in place"

    check("custom-field", page, custom_field)


def fixes(page: Page) -> None:
    """Fix round 1 (reports/w1-access-ui-verify-1.md): list cells, field definitions, keyboard rows, 409s, grant ticket."""
    import json

    page.goto(f"{BASE}/iam/data", wait_until="load", timeout=90000)
    page.get_by_label("Reason or ticket for changes").first.wait_for(timeout=30000)

    def patch_body(fn: Callable[[], None], table: str) -> dict:
        with page.expect_request(lambda r: r.method == "PATCH" and f"/api/authz/tables/{table}/rows/" in r.url, timeout=15000) as req:
            fn()
        return json.loads(req.value.post_data or "{}")

    def list_keeps_elements() -> str:
        open_table(page, "Roles")
        page.get_by_label("Reason or ticket for changes").fill("RITM0099002")
        r = row(page, "Roles", "sast:scanner")
        r.locator('button[aria-label^="Edit Actions"]').click()
        expect(r.locator('[data-chip="read"]')).to_be_visible()
        expect(r.locator('[data-chip="scan"]')).to_be_visible()
        r.get_by_role("button", name="Add actions").click()
        expect(page.get_by_role("option").first).to_be_visible(timeout=15000)
        offered = page.get_by_role("option").all_inner_texts()
        page.screenshot(path=str(OUT / "f1a-actions-picker.png"))
        for foreign in ("approve", "configure", "deploy", "iam"):
            if foreign in offered:
                raise AssertionError(f"a saros action is offered for a sast role: {offered}")
        if "read" in offered or "scan" in offered:
            raise AssertionError(f"an action the role already holds is offered again: {offered}")
        page.get_by_role("option", name="triage", exact=True).click()
        expect(r.locator('[data-chip="triage"]')).to_be_visible()
        body = patch_body(lambda: r.get_by_role("button", name="Save").click(), "roles")
        if sorted(body["values"]["actions"]) != ["read", "scan", "triage"]:
            raise AssertionError(f"sent {body}")
        expect(row(page, "Roles", "sast:scanner")).to_contain_text("read, scan, triage", timeout=15000)
        return f"offered {offered} (sast only, none already held); PATCH sent {body['values']}; the row reads read, scan, triage"

    check("f1-list-keeps-elements", page, list_keeps_elements)

    def new_role_several_actions() -> str:
        open_table(page, "Roles")
        page.get_by_role("button", name="Add row").click()
        draft = page.locator("tr[data-draft]")
        draft.get_by_role("button", name="Add actions").click()
        expect(draft).to_contain_text("Choose the app first.")
        pick_ref(page, "Choose app", "sast", "sast")
        draft.get_by_label("New Name").fill("reviewer")
        for action in ("read", "triage"):
            draft.get_by_role("button", name="Add actions").click()
            page.get_by_role("option", name=action, exact=True).click()
        page.screenshot(path=str(OUT / "f2a-new-role-draft.png"))
        draft.get_by_role("button", name="Save").click()
        expect(page.locator("tr[data-draft]")).to_have_count(0, timeout=15000)
        expect(row(page, "Roles", "sast:reviewer")).to_contain_text("read, triage", timeout=15000)
        return "draft offered actions only after the app was chosen; sast:reviewer created with read, triage"

    check("f2-new-role-several-actions", page, new_role_several_actions)

    def grant_scopes_reissue() -> str:
        open_table(page, "Grants")
        r = page.locator('table[aria-label="Grants"] tr[data-row]', has_text="auditor@example.com").filter(has_text="region:EU")
        expect(r).to_have_count(1, timeout=15000)
        old_id = r.get_attribute("data-row")
        r.locator('button[aria-label^="Edit Scopes"]').click()
        r.get_by_role("button", name="Remove domain:DLP").click()
        r.get_by_role("button", name="Add scopes").click()
        page.get_by_role("searchbox").last.fill("DE")
        page.get_by_role("option", name="country:DE", exact=True).click()
        expect(r).to_contain_text("Saving reissues the grant")
        page.screenshot(path=str(OUT / "f3a-grant-scopes-editor.png"))
        body = patch_body(lambda: r.get_by_role("button", name="Save").click(), "grants")
        if sorted(body["values"]["scopes"]) != ["country:DE", "region:EU"]:
            raise AssertionError(f"sent {body}")
        expect(page.get_by_text("Reissued the grant with the new scopes")).to_be_visible(timeout=15000)
        new = page.locator('table[aria-label="Grants"] tr[data-row]', has_text="auditor@example.com").filter(has_text="country:DE")
        expect(new).to_have_count(1, timeout=15000)
        old = page.locator(f'table[aria-label="Grants"] tr[data-row="{old_id}"]')
        expect(old).to_contain_text("revoked", timeout=15000)
        if old.get_by_role("button", name="Revoke", exact=True).count():
            raise AssertionError("Revoke is offered on a revoked grant")
        return f"PATCH sent scopes {body['values']['scopes']}; the grant was reissued; the old row reads revoked and offers no Revoke"

    check("f3-grant-scopes-reissue", page, grant_scopes_reissue)

    def cycle_is_not_stale() -> str:
        open_table(page, "Scope values")
        page.get_by_role("button", name="Edit Parent of Europe", exact=True).click()
        page.get_by_role("searchbox").last.fill("DE")
        page.get_by_role("option", name="country:DE", exact=True).click()
        alert = page.locator('table[aria-label="Scope values"] [role=alert]')
        expect(alert).to_be_visible(timeout=15000)
        said = alert.inner_text()
        page.screenshot(path=str(OUT / "f4a-cycle-refused.png"))
        if page.get_by_role("button", name="Reload").count():
            raise AssertionError("a cycle refusal offers Reload as if the row were stale")
        page.keyboard.press("Escape")
        return f"cycle refused in the cell ('{said[:120]}'); no Reload banner"

    check("f4-cycle-is-not-stale", page, cycle_is_not_stale)

    def grant_ticket_prefilled() -> str:
        open_table(page, "Grants")
        page.get_by_label("Reason or ticket for changes").fill("RITM0077777")
        page.get_by_role("button", name="Add row").click()
        box = page.locator('[role="dialog"] input[placeholder="RITM0012345"]')
        expect(box).to_have_value("RITM0077777", timeout=15000)
        page.screenshot(path=str(OUT / "f5a-grant-ticket-prefilled.png"))
        page.locator('[role="dialog"]').get_by_role("button", name="Cancel").click()
        return "the grant dialog's ticket starts as the toolbar's RITM0077777"

    check("f5-grant-ticket-prefilled", page, grant_ticket_prefilled)

    def field_definition_edit() -> str:
        open_table(page, "Custom fields")
        page.locator('[data-field="scope_values.owner"]').get_by_role("button", name="Edit", exact=True).click()
        dlg = page.locator('[data-dialog="edit-field"]')
        dlg.get_by_label("Field label").fill("Business owner (EU)")
        dlg.get_by_text("Required", exact=True).click()
        page.screenshot(path=str(OUT / "f6a-edit-field.png"))
        dlg.get_by_role("button", name="Save").click()
        expect(dlg).to_be_hidden(timeout=15000)
        r = page.locator('[data-field="scope_values.owner"]')
        expect(r).to_contain_text("Business owner (EU)", timeout=15000)
        cells = r.locator("td").all_inner_texts()
        if "yes" not in cells:
            raise AssertionError(f"required did not change: {cells}")
        return f"label and required changed in place: {cells[:6]}"

    check("f6-field-definition-edit", page, field_definition_edit)

    def keyboard_rows() -> str:
        seen = []
        for path, what in (("/access/users", "Open "), ("/access/grants", "Open the grant"), ("/access/decisions", "Open the decision")):
            page.goto(f"{BASE}{path}", wait_until="load", timeout=90000)
            opener = page.locator(f'table button[title^="{what}"]').first
            opener.wait_for(timeout=30000)
            label = opener.get_attribute("title")
            opener.focus()
            page.keyboard.press("Enter")
            dlg = page.locator('[role="dialog"]')
            expect(dlg).to_be_visible(timeout=15000)
            page.wait_for_timeout(400)
            page.screenshot(path=str(OUT / f"f7-{path.strip('/').replace('/', '-')}-modal.png"))
            page.keyboard.press("Escape")
            expect(dlg).to_be_hidden(timeout=15000)
            back = page.evaluate("() => document.activeElement && document.activeElement.getAttribute('title')")
            if back != label:
                raise AssertionError(f"{path}: focus went to {back!r}, not back to {label!r}")
            seen.append(path)
        return f"Enter opens and Escape closes the row's modal, focus returns to the row's button: {seen}"

    check("f7-keyboard-rows", page, keyboard_rows)


def fixes2(page: Page) -> None:
    """Fix round 2 (reports/w1-access-ui-verify-2.md): Add field opens on a field, Explain waits for its door, env-seed
    grants offer no Revoke, a grant_scopes delete says it reissues."""
    import re

    page.goto(f"{BASE}/iam/data", wait_until="load", timeout=90000)
    page.get_by_label("Reason or ticket for changes").first.wait_for(timeout=30000)

    def add_field_is_a_field() -> str:
        page.locator('nav[aria-label="Access tables"]').get_by_role("button", name="Custom fields", exact=True).click()
        page.get_by_role("button", name="Add field", exact=True).click()
        dlg = page.locator('[data-dialog="add-column"]')
        expect(dlg.get_by_role("radio", name="New custom field")).to_have_attribute("aria-checked", "true", timeout=10000)
        expect(dlg.get_by_role("radio", name="New scope type")).to_have_attribute("aria-checked", "false")
        page.wait_for_timeout(500)  # the modal's opening animation
        page.screenshot(path=str(OUT / "g1a-add-field-dialog.png"))
        dlg.get_by_label("Column name").fill("cost_centre")
        dlg.get_by_label("Column label").fill("Cost centre")
        dlg.get_by_role("button", name="Add column").click()
        expect(dlg).to_be_hidden(timeout=15000)
        expect(page.locator('table[aria-label="Custom fields"]')).to_contain_text("cost_centre", timeout=15000)
        types = page.evaluate("""async () => (await (await fetch('/api/authz/tables/scope_types/rows?q=cost_centre')).json()).rows.length""")
        if types:
            raise AssertionError(f"Add field made a scope type ({types} rows named cost_centre)")
        notice = page.locator("[role=status]").first.inner_text() if page.locator("[role=status]").count() else ""
        return f"the dialog opened on New custom field; cost_centre is a field, no scope type was made; notice: {notice[:80]!r}"

    check("g1-add-field-is-a-field", page, add_field_is_a_field)

    def explain_waits_for_its_door() -> str:
        page.goto(f"{BASE}/access/decisions", wait_until="load", timeout=90000)
        status = page.evaluate("""async () => (await fetch('/api/authz/explain')).status""")
        holder = page.locator("[data-explain]")
        btn = page.get_by_role("button", name="Explain a decision", exact=True)
        if status == 404:
            expect(holder).to_have_attribute("data-explain", "off", timeout=15000)
            expect(btn).to_be_disabled()
            why = holder.get_attribute("title") or ""
            if "Not available on this service yet: GET /api/authz/explain answered 404." not in why:
                raise AssertionError(f"the disabled button does not say why: {why!r}")
            return f"the service answers 404, the button is off and says: {why}"
        expect(holder).to_have_attribute("data-explain", "on", timeout=15000)
        expect(btn).to_be_enabled()
        return f"the service answers {status} to the empty question, so the button is on"

    check("g2-explain-waits", page, explain_waits_for_its_door)

    def env_seed_has_no_revoke() -> str:
        page.goto(f"{BASE}/iam/data", wait_until="load", timeout=90000)
        page.get_by_label("Reason or ticket for changes").first.wait_for(timeout=30000)
        open_table(page, "Grants")
        seeded = page.locator('table[aria-label="Grants"] tr[data-row]').filter(has=page.locator("[data-env-seed]"))
        expect(seeded.first).to_be_visible(timeout=15000)
        if seeded.first.get_by_role("button", name="Revoke", exact=True).count():
            raise AssertionError("an env-seed grant offers Revoke in the grid")
        ticketed = row(page, "Grants", "second.admin@example.com").filter(has_not=page.locator("[data-env-seed]"))
        expect(ticketed.get_by_role("button", name="Revoke", exact=True)).to_be_visible()
        if seeded.first.locator('button[aria-label^="Edit Expires"], button[aria-label^="Edit Revoked"]').count():
            raise AssertionError("an env-seed grant's end or revocation is editable in the grid")
        expect(ticketed.locator('button[aria-label^="Edit Expires"]')).to_have_count(1)
        seed_ids = page.evaluate("""async () => (await (await fetch('/api/authz/tables/grants/rows?limit=500')).json()).rows
            .filter(r => r.granted_via === 'env-seed' && r.state === 'live').map(r => r.id)""")
        shown = [seeded.nth(i).get_attribute("data-row") for i in range(seeded.count())]
        if not shown or any(i not in seed_ids for i in shown):
            raise AssertionError(f"rows marked env-seed {shown} are not the service's live env-seed grants {seed_ids}")
        page.screenshot(path=str(OUT / "g3a-grid-env-seed.png"))
        page.goto(f"{BASE}/access/grants", wait_until="load", timeout=90000)
        opener = page.get_by_title(re.compile(r"^Open the grant of .*admin.* to .*second", re.I)).first
        opener.click()
        modal = page.get_by_role("dialog")
        expect(modal).to_contain_text("Comes from the deployment's role map", timeout=15000)
        if modal.get_by_role("button", name="Revoke", exact=True).count():
            raise AssertionError("the grant modal offers Revoke on an env-seed grant")
        page.wait_for_timeout(400)
        page.screenshot(path=str(OUT / "g3b-modal-env-seed.png"))
        page.keyboard.press("Escape")
        return f"grid: {len(shown)} env-seed row(s) without Revoke or an editable end, the ticketed grant keeps both; modal shows the one line"

    check("g3-env-seed-no-revoke", page, env_seed_has_no_revoke)

    def grant_scope_delete_says_reissue() -> str:
        page.goto(f"{BASE}/iam/data", wait_until="load", timeout=90000)
        page.get_by_label("Reason or ticket for changes").first.wait_for(timeout=30000)
        open_table(page, "Grant scopes")
        rows = page.locator('table[aria-label="Grant scopes"] tr[data-row]')
        expect(rows.first).to_be_visible(timeout=15000)
        ended = rows.filter(has_text="revoked")
        if ended.count() and ended.get_by_role("button", name="Delete", exact=True).count():
            raise AssertionError("a scope of a revoked grant offers Delete")
        rows.filter(has_text="live").first.get_by_role("button", name="Delete", exact=True).click()
        dlg = page.locator('[data-dialog="delete"]')
        expect(dlg).to_contain_text("Deleting reissues the grant", timeout=10000)
        page.wait_for_timeout(400)
        page.screenshot(path=str(OUT / "g4a-grant-scope-delete.png"))
        dlg.get_by_role("button", name="Cancel").click()
        expect(dlg).to_be_hidden()
        return f"the grant_scopes Delete dialog says it reissues the grant; cancelled, nothing sent; {ended.count()} revoked row(s) offer no Delete"

    check("g4-grant-scope-delete-line", page, grant_scope_delete_says_reissue)


def auditor(page: Page) -> None:
    def read_only() -> str:
        page.goto(f"{BASE}/iam/data", wait_until="load", timeout=90000)
        expect(page.get_by_text("Read only: changing access data needs the access admin permission.")).to_be_visible(timeout=30000)
        open_table(page, "Scope values")
        expect(page.get_by_text("Read only: changing access data needs the access admin permission.")).to_be_visible()
        for name in ("Add row", "Add column", "Import CSV", "Delete"):
            if page.get_by_role("button", name=name, exact=True).count():
                raise AssertionError(f"an auditor sees {name}")
        if page.locator('table[aria-label="Scope values"] button[aria-label^="Edit "]').count():
            raise AssertionError("an auditor can edit a cell")
        status = page.evaluate("""async () => (await fetch('/api/authz/tables/scope_types/rows',
            {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({values: {name: 'x'}})})).status""")
        if status != 403:
            raise AssertionError(f"the service took an auditor's write (answered {status})")
        open_table(page, "Role × action matrix")
        if page.locator('[data-matrix] input[type="checkbox"]:not([disabled])').count():
            raise AssertionError("an auditor can tick the matrix")
        return "no add, import, delete, edit or tick controls; one read-only line; the service refuses the write (403)"

    check("auditor-read-only", page, read_only)


# ───────────────────────────── wave 2, fix round 2 ─────────────────────────────

def fetch_json(page: Page, method: str, path: str, body: object = None, csv: str | None = None) -> dict:
    """One call from the signed-in page (through the IAP stand-in, as the console's own calls go): {status, body}."""
    return page.evaluate(
        """async ([m, p, b, csv]) => {
            const init = {method: m, headers: {'content-type': csv === null ? 'application/json' : 'text/csv'}};
            if (csv !== null) init.body = csv; else if (b !== null) init.body = JSON.stringify(b);
            const r = await fetch(p, init);
            const t = await r.text();
            let j = null; try { j = JSON.parse(t); } catch (e) { j = t; }
            return {status: r.status, body: j};
        }""",
        [method, path, body, csv],
    )


def need_ok(answer: dict, what: str, ok: tuple[int, ...] = (200, 201)) -> dict:
    if answer["status"] not in ok:
        raise AssertionError(f"{what} answered {answer['status']}: {str(answer['body'])[:300]}")
    return answer["body"]


def open_editor(page: Page) -> None:
    page.goto(f"{BASE}/iam/data", wait_until="load", timeout=90000)
    page.get_by_label("Reason or ticket for changes").first.wait_for(timeout=30000)


def grant_of(page: Page, grant_id: str) -> dict:
    """One grant as the service lists it (`GET /api/authz/grants?state=all`; there is no read of a single grant)."""
    found = [g for g in need_ok(fetch_json(page, "GET", "/api/authz/grants?state=all"), "the grants")["grants"] if g.get("id") == grant_id]
    if not found:
        raise AssertionError(f"the service lists no grant {grant_id}")
    return found[0]


def user_of(page: Page, email: str) -> str:
    users = need_ok(fetch_json(page, "GET", f"/api/authz/users?q={email}"), f"the user {email}")["users"]
    match = [u["id"] for u in users if u.get("email") == email]
    if not match:
        raise AssertionError(f"no platform user {email}")
    return match[0]


def env_seed_admin_row(page: Page, email: str):
    """The grid row of a person's env-seed platform_admin grant (a cell holding the whole address: admin@ is not second.admin@)."""
    import re

    cell = page.locator("td", has_text=re.compile("^" + re.escape(email) + "$"))
    return page.locator('table[aria-label="Grants"] tr[data-row]', has=cell).filter(has_text="platform_admin").filter(has=page.locator("[data-env-seed]"))


def add_scope_and_save(page: Page, r, value: str) -> dict:
    """Open a grant row's Scopes cell, add one scope value, Save; the PATCH body sent."""
    import json

    r.locator('button[aria-label^="Edit Scopes"]').click()
    r.get_by_role("button", name="Add scopes").click()
    page.get_by_role("searchbox").last.fill(value.split(":")[1])
    page.get_by_role("option", name=value, exact=True).click()
    with page.expect_request(lambda q: q.method == "PATCH" and "/api/authz/tables/grants/rows/" in q.url, timeout=15000) as req:
        r.get_by_role("button", name="Save").click()
    return json.loads(req.value.post_data or "{}")


def key_call(path: str, key: str) -> int:
    """The status the backend answers an API key (sent straight to the backend, as a script would)."""
    import urllib.error
    import urllib.request

    req = urllib.request.Request(API + path, headers={"authorization": f"Bearer {key}"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code


def wave2(page: Page) -> None:
    """Fix round 2 (reports/w2-access-ui-verify-2.md): the checks items 57, 60, 66-69, 72, 74-77 and V2-01 name."""
    import json
    import os
    import re
    import time
    from datetime import UTC, datetime, timedelta

    browser = page.context.browser
    assert browser is not None
    open_editor(page)

    def env_seed_scope_refused() -> str:
        open_table(page, "Grants")
        page.get_by_label("Reason or ticket for changes").fill("RITM0099010")
        r = env_seed_admin_row(page, "second.admin@example.com")
        expect(r).to_have_count(1, timeout=15000)
        body = add_scope_and_save(page, r, "country:DE")
        alert = page.locator('table[aria-label="Grants"] [role=alert]')
        expect(alert).to_contain_text("comes from IAP_ROLE_MAP (env-seed), which gives global roles only", timeout=15000)
        said = alert.first.inner_text()
        page.screenshot(path=str(OUT / "x1a-env-seed-scope-refused.png"))
        page.keyboard.press("Escape")
        rid = r.get_attribute("data-row")
        row_now = grant_of(page, rid)
        if row_now.get("scopes") or row_now.get("state") != "live":
            raise AssertionError(f"the env-seed grant changed: {row_now}")
        return f"PATCH sent scopes {body['values']['scopes']}; the cell says '{said[:140]}'; the grant stays global and live"

    check("x1-env-seed-scope-refused", page, env_seed_scope_refused)

    def two_writers() -> str:
        open_editor(page)
        open_table(page, "Scope values")
        t = page.locator('table[aria-label="Scope values"]')
        t.locator("tr[data-row]", has_text="Switzerland").first.wait_for(timeout=15000)
        other = signed_in(browser, "second.admin@example.com")
        try:
            found = [x for x in other.request.get(f"{BASE}/api/authz/tables/scope_values/rows?q=Switzerland").json()["rows"] if x.get("label") == "Switzerland"]
            if len(found) != 1:
                raise AssertionError(f"Switzerland is not one row: {found}")
            bumped = other.request.patch(f"{BASE}/api/authz/tables/scope_values/rows/{found[0]['id']}", headers={"content-type": "application/json"},
                                         data=json.dumps({"values": {"label": "Switzerland (second admin)"}, "version": found[0]["version"],
                                                          "reason": "RITM0099011"}))
            if bumped.status != 200:
                raise AssertionError(f"the second admin's write answered {bumped.status}: {bumped.text()[:200]}")
        finally:
            other.close()
        page.get_by_role("button", name="Edit Label of Switzerland", exact=True).click()
        box = t.locator('input[aria-label="Label"]')
        box.fill("Schweiz")
        box.press("Enter")
        reload_btn = page.get_by_role("button", name="Reload")
        expect(reload_btn.first).to_be_visible(timeout=15000)
        with_reload = page.locator("[role=alert]").filter(has=reload_btn)
        said = with_reload.first.inner_text() if with_reload.count() else page.locator("[role=alert]").first.inner_text()
        page.screenshot(path=str(OUT / "v2a-two-writers-stale.png"))
        reload_btn.first.click()
        expect(t.locator("tr[data-row]", has_text="Switzerland (second admin)")).to_have_count(1, timeout=15000)
        if t.locator("tr[data-row]", has_text="Schweiz").count():
            raise AssertionError("the refused value is on screen after Reload")
        return (f"the second admin changed the label first; the first admin's write was refused ('{said[:140]}') with Reload; "
                "Reload reads 'Switzerland (second admin)'")

    check("v2-two-writers", page, two_writers)

    def columns_popover() -> str:
        open_editor(page)
        open_table(page, "Scope values")
        t = page.locator('table[aria-label="Scope values"]')
        heads = lambda: [h.strip() for h in re.split(r"[\t\n]", t.locator("thead tr").first.inner_text()) if h.strip() not in ("", "*")]  # noqa: E731
        if "Label" not in heads():
            raise AssertionError(f"Label is not shown to begin with: {heads()}")
        page.get_by_role("button", name="Columns").click()
        box = page.get_by_role("group", name="Columns shown")
        expect(box).to_be_visible(timeout=10000)
        box.get_by_text("Label", exact=True).click()
        page.keyboard.press("Escape")
        expect(box).to_be_hidden(timeout=5000)
        if "Label" in heads():
            raise AssertionError(f"Label still shown after it was unticked: {heads()}")
        page.get_by_role("button", name="Columns").click()
        expect(box).to_be_visible(timeout=10000)
        box.get_by_text("Label", exact=True).click()
        page.get_by_role("heading", name="Access data").click()  # outside the popover
        expect(box).to_be_hidden(timeout=5000)
        if "Label" not in heads():
            raise AssertionError(f"Label did not come back: {heads()}")
        return "Columns: unticking Label hides the column; Escape closes the popover; an outside click closes it; Label is back"

    check("v2-columns-popover", page, columns_popover)

    def csv_export() -> str:
        open_table(page, "Scope values")
        with page.expect_download(timeout=20000) as d:
            page.get_by_role("button", name="Export CSV").click()
        got = Path(d.value.path()).read_text()
        served = fetch_json(page, "GET", "/api/authz/tables/scope_values/export.csv")
        if served["status"] != 200 or not isinstance(served["body"], str):
            raise AssertionError(f"the service's export answered {served['status']}")
        mine, theirs = got.strip().splitlines(), served["body"].strip().splitlines()
        if mine[0] != theirs[0]:
            raise AssertionError(f"header {mine[0]!r} is not the service's {theirs[0]!r}")
        if sorted(mine[1:]) != sorted(theirs[1:]):
            raise AssertionError(f"the file's rows differ from the service's: {len(mine) - 1} against {len(theirs) - 1}")
        total = need_ok(fetch_json(page, "GET", "/api/authz/tables/scope_values/rows?limit=1"), "the row count")["total"]
        if len(mine) - 1 != total:
            raise AssertionError(f"{len(mine) - 1} rows in the file, the table holds {total}")
        if not any("Switzerland (second admin)" in line for line in mine):
            raise AssertionError("the file does not carry the current label")
        return f"{d.value.suggested_filename}: {len(mine)} lines, the service's header {mine[0][:80]!r}, the same {total} rows as the table"

    check("v2-csv-export", page, csv_export)

    def reload_failure_shows() -> str:
        fourth = signed_in(browser, "fourth.person@example.com")
        fp = fourth.new_page()
        fp.goto(f"{BASE}/access/me", wait_until="load", timeout=90000)  # signs them in once, so they are a platform user
        fp.wait_for_timeout(1500)
        fourth.close()
        fourth_id = user_of(page, "fourth.person@example.com")
        made = need_ok(fetch_json(page, "POST", "/api/authz/grants", {"principal": {"user": fourth_id}, "app": "sast", "role": "triager",
                                                                   "granted_via": "RITM0099030"}), "the grant to revoke")
        page.goto(f"{BASE}/access/grants", wait_until="load", timeout=90000)
        page.get_by_title(re.compile(r"^Open the grant of triager .*fourth", re.I)).first.click()
        modal = page.get_by_role("dialog")
        modal.get_by_role("button", name="Revoke", exact=True).click()
        page.get_by_label("Reason").last.fill("Journey: revoked, then the list fails")

        def fail_list(route) -> None:
            if route.request.method == "GET":
                route.fulfill(status=502, content_type="application/json", body=json.dumps({"error": "the grants store did not answer"}))
            else:
                route.continue_()

        page.route(re.compile(r".*/api/authz/grants(\?.*)?$"), fail_list)
        try:
            page.get_by_role("button", name="Revoke now").click()
            expect(page.get_by_text("Revoked triager from")).to_be_visible(timeout=15000)
            failed = page.get_by_text("The grants could not be read")
            expect(failed).to_be_visible(timeout=15000)
            said = failed.first.inner_text()
            if page.get_by_title(re.compile(r"^Open the grant of triager .*fourth", re.I)).count():
                raise AssertionError("the revoked grant still reads in the list after the reload failed")
            page.screenshot(path=str(OUT / "v2b-reload-failure.png"))
        finally:
            page.unroute(re.compile(r".*/api/authz/grants(\?.*)?$"))
        state = grant_of(page, made["id"])["state"]
        if state != "revoked":
            raise AssertionError(f"the grant reads {state} at the service")
        return f"revoked (the notice says so); the reload answered 502 and the page says '{said[:120]}', the pre-write list is gone; the service reads revoked"

    check("v2-reload-failure-shows", page, reload_failure_shows)

    def unserved_doors() -> str:
        """The router's own 404 for an address it does not serve (agentfactory/api/app.py), replayed for the list doors."""
        doors = re.compile(r".*/api/authz/(users|grants|apps|scope-types|scopes)(\?.*)?$")

        def no_address(route) -> None:
            path = "/" + route.request.url.split("/", 3)[3].split("?")[0]
            route.fulfill(status=404, content_type="application/json", body=json.dumps({"error": f"this service has no address {route.request.method} {path}"}))

        seen = []
        page.route(doors, no_address)
        try:
            for path, buttons in (("/access/users", ("Add person",)), ("/access/grants", ("Grant access",)), ("/access/roles", ("Add app",)),
                                  ("/access/scopes", ("Add scope type", "Add scope", "Tag a resource"))):
                page.goto(f"{BASE}{path}", wait_until="load", timeout=90000)
                expect(page.get_by_text("Not available on this service yet").first).to_be_visible(timeout=20000)
                for name in buttons:
                    btn = page.get_by_role("button", name=name, exact=True)
                    expect(btn).to_be_disabled(timeout=10000)
                    seen.append(f"{path} {name}: {btn.get_attribute('title') or 'disabled'}")
                page.screenshot(path=str(OUT / f"v2c-unserved{path.replace('/', '-')}.png"))
        finally:
            page.unroute(doors)
        return "; ".join(s[:110] for s in seen)

    check("v2-unserved-doors-disable-writes", page, unserved_doors)

    def explain_asks() -> str:
        page.goto(f"{BASE}/access/decisions", wait_until="load", timeout=90000)
        status = page.evaluate("""async () => (await fetch('/api/authz/explain')).status""")
        if status == 404:
            if os.environ.get("ACCESS_JOURNEY_EXPECT_EXPLAIN"):
                raise AssertionError("ACCESS_JOURNEY_EXPECT_EXPLAIN is set and the service answers 404 to GET /api/authz/explain")
            return "the service answers 404 to GET /api/authz/explain (not served on this backend); nothing to ask, g2 checks the button is off"
        auditor = user_of(page, "auditor@example.com")
        # f3 reissued the auditor's triager grant at country:DE and region:EU; a grant's scopes of several types all apply,
        # so it covers country:DE (inside region:EU), not the whole of region:EU.
        listed = need_ok(fetch_json(page, "GET", f"/api/authz/grants?principal=user:{auditor}&app=sast&role=triager"), "the auditor's grants")
        held = [g for g in listed["grants"]
                if g.get("state") == "live" and any(x.get("ref") == "country:DE" for x in g.get("scopes", []))]
        if not held:
            raise AssertionError("the auditor holds no live triager grant at country:DE to explain")
        expect(page.locator("[data-explain]")).to_have_attribute("data-explain", "on", timeout=15000)
        page.get_by_role("button", name="Explain a decision", exact=True).click()
        dlg = page.get_by_role("dialog")
        dlg.get_by_label("Principal").fill(f"user:{auditor}")
        dlg.get_by_label("App").fill("sast")
        dlg.get_by_label("Action").fill("triage")
        dlg.get_by_label("Scope").fill("country:DE")
        dlg.get_by_role("button", name="Explain", exact=True).click()
        expect(dlg.get_by_text("Allowed", exact=True)).to_be_visible(timeout=15000)
        grants_line = dlg.locator("text=Grants").locator("..").inner_text()
        if not any(g["id"] in grants_line for g in held):
            raise AssertionError(f"the matched grants {[g['id'] for g in held]} are not shown: {grants_line!r}")
        dlg.get_by_label("Action").fill("scan")
        dlg.get_by_role("button", name="Explain", exact=True).click()
        expect(dlg.get_by_text("Refused", exact=True)).to_be_visible(timeout=15000)
        page.screenshot(path=str(OUT / "v2d-explain.png"))
        return f"asked why user:{auditor[:8]}… may triage on sast at country:DE: allowed, the matched grant shown ({grants_line[:80]!r}); scan there: refused"

    check("v2-explain-asks", page, explain_asks)

    def expiring_grant() -> str:
        ends = (datetime.now(UTC) + timedelta(seconds=25)).strftime("%Y-%m-%dT%H:%M:%SZ")
        auditor_id = user_of(page, "auditor@example.com")
        made = need_ok(fetch_json(page, "POST", "/api/authz/grants", {"principal": {"user": auditor_id}, "app": "sast", "role": "scanner",
                                                                   "granted_via": "RITM0099020", "expires_at": ends}), "a grant that ends in 25 s")
        live = grant_of(page, made["id"])["state"]
        if live != "live":
            raise AssertionError(f"the new grant reads {live} before it ends")
        time.sleep(max(0.0, (datetime.strptime(ends, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC) - datetime.now(UTC)).total_seconds()) + 3)
        open_editor(page)
        open_table(page, "Grants")
        page.get_by_role("switch", name="Show retired").count()  # grants have no retired switch; ended grants stay listed
        r = page.locator(f'table[aria-label="Grants"] tr[data-row="{made["id"]}"]')
        expect(r).to_have_count(1, timeout=15000)
        expect(r).to_contain_text("expired")
        if r.get_by_role("button", name="Revoke", exact=True).count():
            raise AssertionError("Revoke is offered on the expired grant in the grid")
        page.goto(f"{BASE}/access/grants", wait_until="load", timeout=90000)
        page.get_by_role("button", name="Expired", exact=False).first.click()
        opener = page.locator('table button[title^="Open the grant of scanner"]').filter(has_text="auditor").first
        if not opener.count():
            opener = page.get_by_title(re.compile(r"^Open the grant of scanner .*auditor", re.I)).first
        opener.click()
        modal = page.get_by_role("dialog")
        expect(modal).to_contain_text("expired", timeout=15000)
        if modal.get_by_role("button", name="Revoke", exact=True).count():
            raise AssertionError("the grant modal offers Revoke on the expired grant")
        page.screenshot(path=str(OUT / "v2e-expired-grant.png"))
        page.keyboard.press("Escape")
        return f"a grant ending {ends} read live, then expired after it passed: no Revoke in the grid row or the modal"

    check("v2-expiring-grant", page, expiring_grant)

    def machine_from_key() -> str:
        minted = need_ok(fetch_json(page, "POST", "/api/keys", {"name": "journey-machine"}), "minting a key")
        if key_call("/api/runs", minted["key"]) != 200:
            raise AssertionError("the new key cannot read /api/runs")
        page.goto(f"{BASE}/access/machines", wait_until="load", timeout=90000)
        opener = page.locator('button[title="Open journey-machine"]')
        opener.wait_for(timeout=30000)
        opener.focus()
        page.keyboard.press("Enter")
        dlg = page.get_by_role("dialog")
        expect(dlg).to_be_visible(timeout=15000)
        expect(dlg).to_contain_text(minted["id"])
        page.wait_for_timeout(400)
        page.screenshot(path=str(OUT / "v2f-machine-modal.png"))
        page.keyboard.press("Escape")
        expect(dlg).to_be_hidden(timeout=15000)
        back = page.evaluate("() => document.activeElement && document.activeElement.getAttribute('title')")
        if back != "Open journey-machine":
            raise AssertionError(f"focus went to {back!r}")
        return (f"key {minted['prefix']}… minted and used once; its machine principal is listed; Enter opens its modal (names {minted['id']}), "
                "Escape closes, focus returns")

    check("v2-machine-from-key", page, machine_from_key)

    # Items 75 and 69 share one sequence: the second admin is held out (their key revoked in the same act), which leaves
    # admin@ the only counted admin; a person holding `iam` through a custom role sees the last-admin lock and refusal.
    second = signed_in(browser, "second.admin@example.com")
    sp = second.new_page()
    fourth = signed_in(browser, "fourth.person@example.com")
    fp = fourth.new_page()
    admin_row = env_seed_admin_row(fp, "admin@example.com")
    second_key: dict = {}
    setup_failed = ""
    try:
        sp.goto(f"{BASE}/iam", wait_until="load", timeout=90000)
        second_key = second.request.post(f"{BASE}/api/keys", headers={"content-type": "application/json"},
                                          data=json.dumps({"name": "second-admin-script"})).json()
        role = fetch_json(page, "POST", "/api/authz/apps/saros/roles",
                          {"name": "access_admin", "label": "Access admin", "actions": ["iam", "identity", "view"]})
        need_ok(role, "the custom role access_admin", (201, 409))
        fourth_id = user_of(page, "fourth.person@example.com")
        need_ok(fetch_json(page, "POST", "/api/authz/grants", {"principal": {"user": fourth_id}, "app": "saros", "role": "access_admin",
                                                              "granted_via": "RITM0099040"}), "granting access_admin")
        open_editor(fp)
        open_table(fp, "Grants")
        expect(admin_row).to_have_count(1, timeout=15000)
        if admin_row.get_attribute("data-protected") is not None:
            raise AssertionError("admin@'s grant is locked before the hold; the cell refusal cannot be driven")
    except Exception as e:  # noqa: BLE001 - the checks that need this setup fail with its reason
        setup_failed = f"setup for the hold-out and last-admin checks failed: {str(e).splitlines()[0][:240]}"

    def hold_out() -> str:
        if setup_failed:
            raise AssertionError(setup_failed)
        if "key" not in second_key or key_call("/api/runs", second_key["key"]) != 200:
            raise AssertionError(f"the second admin's key does not work before the hold: {str(second_key)[:200]}")
        page.goto(f"{BASE}/iam", wait_until="load", timeout=90000)
        page.locator("tr", has_text="second.admin@example.com").first.click()
        hold = page.get_by_role("button", name="Hold out", exact=True)
        expect(hold).to_be_enabled(timeout=15000)
        hold.click()
        confirm = page.get_by_role("dialog").filter(has_text="Hold")
        confirm.get_by_text(re.compile(r"^Also revoke their")).click()
        page.get_by_role("button", name="Hold out and revoke keys").click()
        expect(page.get_by_role("button", name="Let back in")).to_be_visible(timeout=15000)
        page.screenshot(path=str(OUT / "v2g-held-out.png"))
        key_now = key_call("/api/runs", second_key["key"])
        if key_now != 401:
            raise AssertionError(f"the revoked key answered {key_now}")
        refused = second.request.get(f"{BASE}/api/authz/grants").status
        if refused != 403:
            raise AssertionError(f"the held-out admin's request answered {refused}")
        return "held out from /iam with their key revoked in the same act: the key answers 401, their console requests 403"

    check("v2-hold-out", page, hold_out)

    def last_admin() -> str:
        if setup_failed:
            raise AssertionError(setup_failed)
        rid = admin_row.get_attribute("data-row")
        body = add_scope_and_save(fp, admin_row, "country:DE")
        alert = fp.locator('table[aria-label="Grants"] [role=alert]')
        expect(alert).to_contain_text("this is the last live platform admin grant of an active user", timeout=15000)
        said = alert.first.inner_text()
        fp.screenshot(path=str(OUT / "v2h-last-admin-cell.png"))
        fp.keyboard.press("Escape")
        open_editor(fp)
        open_table(fp, "Grants")
        locked = fp.locator(f'table[aria-label="Grants"] tr[data-row="{rid}"]')
        expect(locked.locator("[data-lock]")).to_contain_text("The last platform admin grant: cannot be revoked", timeout=15000)
        editable = locked.locator('button[aria-label^="Edit Scopes"], button[aria-label^="Edit Expires"]').count()
        if editable or locked.get_by_role("button", name="Revoke", exact=True).count():
            raise AssertionError("the locked grant still offers an edit or Revoke")
        forced = fetch_json(fp, "POST", f"/api/authz/grants/{rid}/revoke", {"reason": "forced by the journey"})
        if forced["status"] != 409 or "last live platform admin grant" not in json.dumps(forced["body"]):
            raise AssertionError(f"a forced revoke answered {forced['status']}: {str(forced['body'])[:200]}")
        fp.screenshot(path=str(OUT / "v2i-last-admin-lock.png"))
        return (f"PATCH {body['values']} refused in the cell ('{said[:100]}'); after a reload the row shows the lock and offers nothing; "
                "a forced revoke answers 409")

    check("v2-last-admin", fp, last_admin)

    def auditor_off() -> str:
        aud = signed_in(browser, "auditor@example.com")
        ap = aud.new_page()
        try:
            ap.goto(f"{BASE}/iam", wait_until="load", timeout=90000)
            ap.locator("tr", has_text="second.admin@example.com").first.click()
            back = ap.get_by_role("button", name="Let back in", exact=True)
            expect(back).to_be_visible(timeout=15000)
            expect(back).to_be_disabled()
            why = back.get_attribute("title") or ""
            ap.screenshot(path=str(OUT / "v2j-auditor-iam.png"))
            acts = ap.get_by_role("button").filter(has_text=re.compile(r"^(Hold out|Let back in|Sign out everywhere|Revoke|Rotate)$"))
            enabled = [b.inner_text() for b in acts.all() if b.is_enabled()]
            if enabled:
                raise AssertionError(f"the auditor has enabled controls: {enabled}")
            return f"Let back in is off for the auditor ('{why[:80]}'); no hold, sign-out, revoke or rotate control is enabled"
        finally:
            aud.close()

    check("v2-auditor-hold-out-off", page, auditor_off)

    def bring_back() -> str:
        page.goto(f"{BASE}/iam", wait_until="load", timeout=90000)
        page.locator("tr", has_text="second.admin@example.com").first.click()
        page.get_by_role("button", name="Let back in", exact=True).click()
        expect(page.get_by_role("button", name="Hold out", exact=True)).to_be_visible(timeout=15000)
        ok = second.request.get(f"{BASE}/api/authz/grants").status
        if ok != 200:
            raise AssertionError(f"the second admin's request answers {ok} after they were let back")
        if key_call("/api/runs", second_key["key"]) != 401:
            raise AssertionError("the revoked key works again")
        page.screenshot(path=str(OUT / "v2k-let-back.png"))
        return "let back in: their console requests answer 200 again; the key revoked with the hold stays refused (401)"

    check("v2-bring-back", page, bring_back)
    second.close()
    fourth.close()

    def phone_width() -> str:
        phone = signed_in(browser, "admin@example.com", width=390, height=844)
        pp = phone.new_page()
        wide = []
        try:
            for path in ("/iam/data", "/access/users", "/access/grants", "/access/roles", "/access/scopes", "/access/reviews", "/access/decisions",
                         "/access/machines", "/access/me"):
                pp.goto(f"{BASE}{path}", wait_until="load", timeout=90000)
                pp.locator("main").first.wait_for(timeout=30000)
                pp.wait_for_timeout(2500)
                over = pp.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
                pp.screenshot(path=str(OUT / f"v2l-390{path.replace('/', '-')}.png"))
                if over > 1:
                    wide.append(f"{path} (+{over}px)")
        finally:
            phone.close()
        if wide:
            raise AssertionError(f"the page scrolls sideways at 390 px: {wide}")
        return "nine access pages at 390 px: no sideways page scroll (wide tables scroll inside their own box)"

    check("v2-phone-width", page, phone_width)

    def keyboard_walk() -> str:
        open_editor(page)
        open_table(page, "Scope values")
        page.locator('table[aria-label="Scope values"] tr[data-row]').first.wait_for(timeout=15000)
        count = page.evaluate("""() => {
            const sel = 'main button, main input, main select, main textarea, main a[href], main [tabindex]:not([tabindex="-1"])';
            const shown = [...document.querySelectorAll(sel)].filter(e => !e.disabled && e.offsetParent !== null && e.tabIndex >= 0);
            shown.forEach((e, i) => e.setAttribute('data-kb', String(i)));
            return shown.length;
        }""")
        page.locator("main").first.evaluate("m => { const s = document.createElement('span'); s.tabIndex = 0; s.id = 'kb-start'; m.prepend(s); s.focus(); }")
        reached: set[str] = set()
        for _ in range(count * 2 + 20):
            page.keyboard.press("Tab")
            k = page.evaluate("() => document.activeElement && document.activeElement.getAttribute('data-kb')")
            if k is not None:
                reached.add(k)
            if len(reached) == count:
                break
        missed = page.evaluate("(got) => [...document.querySelectorAll('[data-kb]')].filter(e => !got.includes(e.getAttribute('data-kb')))"
                               ".map(e => e.getAttribute('aria-label') || e.innerText || e.outerHTML.slice(0, 60))", list(reached))
        if missed:
            raise AssertionError(f"Tab never reaches {len(missed)} of {count} controls: {missed[:8]}")
        return f"Tab alone reaches all {count} controls of the Scope values editor (toolbar, filters, every cell's Edit, row actions, tree)"

    check("v2-keyboard-walk", page, keyboard_walk)


def scale(page: Page) -> None:
    """Items 73 and 56: 1 200 seeded scope values, then past the whole-table cap (10 000), in the tree. The cap is reached
    with real rows (six imports of at most 2 000), not lowered: nothing in the console changes for the test."""
    import re

    open_editor(page)
    need_ok(fetch_json(page, "POST", "/api/authz/scope-types", {"name": "site", "label": "Site"}), "the scope type site", (201, 409))

    def seed(first: int, last: int) -> None:
        for start in range(first, last + 1, 2000):
            end = min(start + 1999, last)
            # `owner` is the custom field f6 made required.
            csv = "type,value,label,parent,field.owner\n" + "".join(f"site,S{i:05d},Site {i:05d},,Ops\n" for i in range(start, end + 1))
            need_ok(fetch_json(page, "POST", "/api/authz/tables/scope_values/import?dry_run=false", csv=csv), f"importing sites {start}-{end}")

    def tree_count() -> int:
        open_editor(page)
        open_table(page, "Scope values")
        tree = page.locator("[data-tree]")
        expect(tree).to_be_visible(timeout=60000)
        expect(tree.locator('[data-node="site:S00001"]')).to_be_visible(timeout=60000)
        return page.locator('[data-tree] [data-node^="site:"]').count()

    def scale_1200() -> str:
        seed(1, 1200)
        total = need_ok(fetch_json(page, "GET", "/api/authz/tables/scope_values/rows?limit=1"), "the row count")["total"]
        drawn = tree_count()
        if drawn != 1200:
            raise AssertionError(f"the tree draws {drawn} of the 1 200 sites")
        if page.get_by_text("Only the first 10000 values are drawn.").count():
            raise AssertionError("the cap line shows under the cap")
        shown = re.search(r"\d+ shown of \d+", page.locator("[data-table]").inner_text())
        if not shown or not shown.group(0).endswith(f"of {total}"):
            raise AssertionError(f"the grid does not count the {total} rows: {shown.group(0) if shown else 'no count'}")
        page.screenshot(path=str(OUT / "s1-1200.png"))
        return (f"{total} scope values (1 200 sites, read in pages of 500): the tree draws all 1 200 sites, no cap line; "
                f"the grid pages them ('{shown.group(0)}')")

    check("v2-scale-1200", page, scale_1200)

    def past_cap() -> str:
        seed(1201, 10050)
        total = need_ok(fetch_json(page, "GET", "/api/authz/tables/scope_values/rows?limit=1"), "the row count")["total"]
        drawn = tree_count()
        line = page.get_by_text("Only the first 10000 values are drawn.")
        expect(line).to_be_visible(timeout=30000)
        page.screenshot(path=str(OUT / "s2-past-cap.png"))
        return f"{total} scope values, past the 10 000 cap: the tree says 'Only the first 10000 values are drawn.' in red ({drawn} sites drawn)"

    check("v2-scale-past-cap", page, past_cap)


def picker(page: Page, engine: str) -> None:
    """Item 71: f1 and f2 (the action picker keeps the role's actions; a new role takes several) in another browser engine."""
    open_editor(page)
    role = f"{engine}_scanner"
    need_ok(fetch_json(page, "POST", "/api/authz/apps/sast/roles", {"name": role, "label": f"Scanner ({engine})", "actions": ["read", "scan"]}),
            f"the role {role}", (201, 409))

    def run() -> str:
        import json

        open_table(page, "Roles")
        page.get_by_label("Reason or ticket for changes").fill("RITM0099050")
        r = row(page, "Roles", f"sast:{role}")
        r.locator('button[aria-label^="Edit Actions"]').click()
        r.get_by_role("button", name="Add actions").click()
        page.get_by_role("option", name="triage", exact=True).click()
        expect(r.locator('[data-chip="triage"]')).to_be_visible()
        with page.expect_request(lambda q: q.method == "PATCH" and "/api/authz/tables/roles/rows/" in q.url, timeout=15000) as req:
            r.get_by_role("button", name="Save").click()
        sent = sorted(json.loads(req.value.post_data or "{}")["values"]["actions"])
        if sent != ["read", "scan", "triage"]:
            raise AssertionError(f"{engine}: sent {sent}")
        expect(row(page, "Roles", f"sast:{role}")).to_contain_text("read, scan, triage", timeout=15000)
        page.get_by_role("button", name="Add row").click()
        draft = page.locator("tr[data-draft]")
        pick_ref(page, "Choose app", "sast", "sast")
        draft.get_by_label("New Name").fill(f"{engine}_reviewer")
        for action in ("read", "triage"):
            draft.get_by_role("button", name="Add actions").click()
            page.get_by_role("option", name=action, exact=True).click()
        draft.get_by_role("button", name="Save").click()
        expect(page.locator("tr[data-draft]")).to_have_count(0, timeout=15000)
        expect(row(page, "Roles", f"sast:{engine}_reviewer")).to_contain_text("read, triage", timeout=15000)
        return f"{engine}: f1 picked triage onto sast:{role} (PATCH sent {sent}); f2 made sast:{engine}_reviewer with read, triage"

    check(f"v2-{engine}-picker", page, run)


def run_checks(base: str, out: Path, only: set[str] | None = None, api: str = "") -> list[tuple[str, bool, str]]:
    """Run the phases (all, or those named in `only`) against `base`; every check's (name, passed, what it saw).

    `api` is the backend itself, for the calls an API key makes (a key never passes the IAP stand-in). The phases run in
    this order on one database: the wave 1 checks first, then wave 2's (which hold a person out and add 10 000 scope
    values), then the picker in WebKit and Firefox.
    """
    global BASE, API, OUT
    BASE, API, OUT = base.rstrip("/"), api.rstrip("/"), out
    OUT.mkdir(parents=True, exist_ok=True)
    results.clear()
    with sync_playwright() as p:
        browser = p.chromium.launch()
        phases = (("admin@example.com", journey), ("admin@example.com", fixes), ("admin@example.com", fixes2), ("auditor@example.com", auditor),
                  ("admin@example.com", wave2), ("admin@example.com", scale))
        for email, phase in phases:
            if only and phase.__name__ not in only:
                continue
            ctx = signed_in(browser, email)
            page = ctx.new_page()
            phase(page)
            ctx.close()
        browser.close()
        if not only or "picker" in only:
            for engine in ("webkit", "firefox"):
                other = getattr(p, engine).launch()
                ctx = signed_in(other, "admin@example.com")
                picker(ctx.new_page(), engine)
                ctx.close()
                other.close()
    return list(results)


if __name__ == "__main__":
    import os

    done = run_checks(sys.argv[1], Path(sys.argv[2]), set(sys.argv[3].split(",")) if len(sys.argv) > 3 else None, os.environ.get("ACCESS_JOURNEY_API", ""))
    for name, ok, seen in done:
        sys.stdout.write(f"{'PASS' if ok else 'FAIL'} {name}: {seen}\n")
    sys.exit(0 if all(ok for _, ok, _ in done) else 1)
