"""The SSO, directory, whiteboard grants, bill of materials and withheld/knowledge browser checks (W3-access-ui-21, -31 to -39,
-44, -49) as collected pytest ids, one per check of `sso_journey.py`.

Run with the Playwright venv from the console tree: `python -m pytest tests/access-ui/test_sso_journey.py`.

It always brings its own stack up with `sso_stack.py` (the backend tree's journey `stack.py` plus a Graph stand-in, the
directory sync pointed at it and run-only signing keys), on a backend tree that holds authz's, sso-oidc's, sso-saml's and
directory's wave 3 work. Settings: JOURNEY_BACKEND_TREE, JOURNEY_PY or SAROS_PY, JOURNEY_DB_SERVER or SAROS_WS_DB_BASE and
PGPASSWORD, as the journey suite; SSO_JOURNEY_CONSOLE (default: this console tree); SSO_JOURNEY_PORTS
"api,iap,model,mcp,console,graph" [8630,8635,8633,8634,3204,8631]. A missing setting fails with its name; nothing is
skipped. The run's screenshots are kept in pytest's temporary folder, named after each check.
"""

from __future__ import annotations

import sys
from collections.abc import Iterator
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

# The two modules sit beside this file, which pytest does not put on the path itself.
import sso_journey  # noqa: E402
import sso_stack  # noqa: E402


@pytest.fixture(scope="session")
def journey(tmp_path_factory: pytest.TempPathFactory) -> Iterator[dict[str, tuple[bool, str]]]:
    """Every check's (passed, what it saw), from one run of the phases on a freshly made stack."""
    shots = tmp_path_factory.mktemp("sso-journey-shots")
    try:
        stack = sso_stack.up(tmp_path_factory.mktemp("sso-journey-stack"))
    except SystemExit as e:  # a missing setting: fail with its name, never skip
        pytest.fail(str(e))
    try:
        env = sso_journey.Env(origin=stack.origin, api=stack.api, backend=stack.backend, move=stack.move, people=stack.whiteboard,
                              chore=stack.chore)
        done = sso_journey.run_checks(env, shots)
        print(f"\nscreenshots: {shots}")
        for name, ok, seen in done:
            print(f"{'PASS' if ok else 'FAIL'} {name}: {seen}")
        yield {name: (ok, seen) for name, ok, seen in done}
    finally:
        sso_stack.down(stack)


@pytest.mark.parametrize("check", sso_journey.CHECKS)
def test_sso_journey(journey: dict[str, tuple[bool, str]], check: str) -> None:
    assert check in journey, f"{check} did not run (its phase stopped before it)"
    ok, seen = journey[check]
    assert ok, seen
