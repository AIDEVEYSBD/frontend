"""Taint marks in a browser on a served pair (W3-access-ui-12): `/runs?id=` for a run whose untrusted tool result taints later entries.

The run is the one `fixtures/make_taint_fixture.py` writes (`write_run`), written into the stack's own database before this runs:
    PYTHONPATH=$PWD DATABASE_URL=<stack database> $SAROS_PY -c "import ...; m.db.open_pool(...); m.write_run()"
Environment: ACCESS_JOURNEY_ORIGIN (the console through the IAP stand-in), TAINT_RUN_ID [taint-fixture], TAINT_SHOTS (a folder for
the screenshot). A missing origin fails with its name; nothing is skipped.
"""

from __future__ import annotations

import os
from pathlib import Path

import pytest
from playwright.sync_api import expect, sync_playwright


def _need(name: str) -> str:
    if not os.environ.get(name):
        pytest.fail(f"set {name}: the taint check does not guess which stack to use")
    return os.environ[name]


def test_taint_marks_on_the_run_page(tmp_path: Path) -> None:
    base = _need("ACCESS_JOURNEY_ORIGIN").rstrip("/")
    run = os.environ.get("TAINT_RUN_ID", "taint-fixture")
    shots = Path(os.environ.get("TAINT_SHOTS") or tmp_path)
    shots.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = browser.new_context(viewport={"width": 1500, "height": 950}, color_scheme="light")
        ctx.add_cookies([{"name": "iap_standin_person", "value": "admin@example.com", "url": base}])
        page = ctx.new_page()
        page.goto(f"{base}/runs?id={run}", wait_until="load", timeout=120000)
        # The journal's marks (components/runs.tsx TaintLine): one entry point, the two model calls it taints.
        entry = page.locator('[data-taint-line="entry"]')
        expect(entry).to_have_count(1, timeout=30000)
        expect(entry).to_be_visible()
        expect(entry).to_have_text("untrusted content entered here from web.fetch", use_inner_text=True)
        tainted = page.locator('[data-taint-line="tainted"]')
        expect(tainted).to_have_count(2, timeout=15000)
        for line in tainted.all():
            expect(line).to_be_visible()
            expect(line).to_have_text("tainted carries untrusted content from web.fetch", use_inner_text=True)
        page.screenshot(path=str(shots / "taint-run.png"), full_page=True)
        ctx.close()
        browser.close()
