"""Browser checks of IAM > Access data (addenda/iam-editor.md, console part), against a real backend.

Usage (venv with Playwright):
    editor_journey.py <console origin through the IAP stand-in> <screenshot dir> [journey,fixes,fixes2,auditor]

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

BASE, OUT = sys.argv[1].rstrip("/"), Path(sys.argv[2])
OUT.mkdir(parents=True, exist_ok=True)
results: list[tuple[str, bool, str]] = []


def check(name: str, page: Page, run: Callable[[], str]) -> None:
    """Run one check; record PASS with what it saw, or FAIL with the error. Always screenshot."""
    try:
        seen = run()
        results.append((name, True, seen))
    except Exception as e:  # noqa: BLE001 - a failed check is reported, the journey goes on
        results.append((name, False, str(e).splitlines()[0][:300]))
    page.screenshot(path=str(OUT / f"{len(results):02d}-{name}.png"), full_page=False)


def signed_in(browser, email: str) -> BrowserContext:
    ctx = browser.new_context(viewport={"width": 1500, "height": 950}, color_scheme="light")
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
            """async (csv) => (await fetch('/api/authz/tables/scope_values/import?dry_run=false', {method: 'POST', headers: {'content-type': 'text/csv'}, body: csv})).status""",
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
            opener = page.locator(f'table button[aria-label^="{what}"]').first
            opener.wait_for(timeout=30000)
            label = opener.get_attribute("aria-label")
            opener.focus()
            page.keyboard.press("Enter")
            dlg = page.locator('[role="dialog"]')
            expect(dlg).to_be_visible(timeout=15000)
            page.wait_for_timeout(400)
            page.screenshot(path=str(OUT / f"f7-{path.strip('/').replace('/', '-')}-modal.png"))
            page.keyboard.press("Escape")
            expect(dlg).to_be_hidden(timeout=15000)
            back = page.evaluate("() => document.activeElement && document.activeElement.getAttribute('aria-label')")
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
        opener = page.get_by_role("button", name=re.compile(r"^Open the grant of .*admin.* to .*second", re.I)).first
        opener.click()
        modal = page.get_by_role("dialog")
        expect(modal).to_contain_text("Comes from IAP_ROLE_MAP (env-seed)", timeout=15000)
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
        expect(page.get_by_text("Read only: changing access data needs the iam permission.")).to_be_visible(timeout=30000)
        open_table(page, "Scope values")
        expect(page.get_by_text("Read only: changing access data needs the iam permission.")).to_be_visible()
        for name in ("Add row", "Add column", "Import CSV", "Delete"):
            if page.get_by_role("button", name=name, exact=True).count():
                raise AssertionError(f"an auditor sees {name}")
        if page.locator('table[aria-label="Scope values"] button[aria-label^="Edit "]').count():
            raise AssertionError("an auditor can edit a cell")
        status = page.evaluate("""async () => (await fetch('/api/authz/tables/scope_types/rows', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({values: {name: 'x'}})})).status""")
        if status != 403:
            raise AssertionError(f"the service took an auditor's write (answered {status})")
        open_table(page, "Role × action matrix")
        if page.locator('[data-matrix] input[type="checkbox"]:not([disabled])').count():
            raise AssertionError("an auditor can tick the matrix")
        return "no add, import, delete, edit or tick controls; one read-only line; the service refuses the write (403)"

    check("auditor-read-only", page, read_only)


with sync_playwright() as p:
    browser = p.chromium.launch()
    only = set(sys.argv[3].split(",")) if len(sys.argv) > 3 else None
    for email, run in (("admin@example.com", journey), ("admin@example.com", fixes), ("admin@example.com", fixes2), ("auditor@example.com", auditor)):
        if only and run.__name__ not in only:
            continue
        ctx = signed_in(browser, email)
        page = ctx.new_page()
        run(page)
        ctx.close()
    browser.close()

for name, ok, seen in results:
    sys.stdout.write(f"{'PASS' if ok else 'FAIL'} {name}: {seen}\n")
sys.exit(0 if all(ok for _, ok, _ in results) else 1)
