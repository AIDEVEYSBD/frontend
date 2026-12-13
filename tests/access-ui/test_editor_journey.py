"""The access editor's browser journey (W-access-ui-49) as collected pytest ids, one per check of `editor_journey.py`.

Run with the Playwright venv from the console tree: `python -m pytest tests/access-ui/test_editor_journey.py`.

Two ways to point it at a stack (environment):
- ACCESS_JOURNEY_ORIGIN (console origin through the IAP stand-in) and ACCESS_JOURNEY_API (the backend): a stack already
  running. ACCESS_JOURNEY_BACKEND names its backend tree (for the seed's IAP stand-in key).
- Otherwise the test brings one up with the journey suite's own `stack.py` (backend tree `tests/journeys/`, copied to a
  scratch folder so its state file never meets another run's): a scratch database, the IAP and model stand-ins, the
  backend and this console. Needs JOURNEY_BACKEND_TREE (or ACCESS_JOURNEY_BACKEND), JOURNEY_PY or SAROS_PY,
  JOURNEY_DB_SERVER or SAROS_WS_DB_BASE and PGPASSWORD, as the journey suite does. Ports: ACCESS_JOURNEY_PORTS
  "api,iap,model,console" [8630,8635,8633,3204]; console mode JOURNEY_CONSOLE_MODE [dev].

Either way the backend is seeded by `seed_backend.py` (once per run), then the phases run once and each check is its
own test id. A missing setting fails with the setting's name; nothing is skipped. The picker checks also launch
Playwright's WebKit and Firefox (`python -m playwright install webkit firefox` once per machine).
ACCESS_JOURNEY_EXPECT_EXPLAIN=1 makes `v2-explain-asks` fail when the service does not serve GET /api/authz/explain
(set it on a tree that carries authz's wave 2 doors).
"""

from __future__ import annotations

import importlib.util
import os
import shutil
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
CONSOLE = HERE.parents[1]
sys.path.insert(0, str(HERE))

import editor_journey  # noqa: E402


def _need(*names: str) -> str:
    for name in names:
        if os.environ.get(name):
            return os.environ[name]
    pytest.fail(f"set {' or '.join(names)}: the access journey does not guess which stack to use")


def _stack_module(backend: Path, scratch: Path):
    """The journey suite's stack.py, loaded from a scratch copy so its `.out` state file is this run's own."""
    source = backend / "tests" / "journeys"
    # stack.py alone since I3: it starts the backend tree's own dev/standins/model.py (the one shared model stand-in).
    for name in ("stack.py",):
        if not (source / name).exists():
            pytest.fail(f"{source / name} is missing: the access journey brings its stack up with the journey suite's stack.py")
        shutil.copy(source / name, scratch / name)
    spec = importlib.util.spec_from_file_location("access_journey_stack", scratch / "stack.py")
    if spec is None or spec.loader is None:
        raise RuntimeError(f"the journey suite's stack.py cannot be loaded from {scratch}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module  # its dataclasses look their module up while they are made
    spec.loader.exec_module(module)
    return module


def _seed(backend: str, api: str, py: str) -> None:
    done = subprocess.run([py, str(HERE / "seed_backend.py"), backend, api], capture_output=True, text=True, timeout=300)
    if done.returncode != 0:
        pytest.fail(f"seeding the backend failed ({done.returncode}): {(done.stdout + done.stderr)[-1500:]}")


@pytest.fixture(scope="session")
def journey(tmp_path_factory: pytest.TempPathFactory) -> Iterator[dict[str, tuple[bool, str]]]:
    """Every check's (passed, what it saw), from one run of the four phases on a freshly seeded backend."""
    shots = tmp_path_factory.mktemp("access-journey-shots")
    py = _need("JOURNEY_PY", "SAROS_PY")
    origin = os.environ.get("ACCESS_JOURNEY_ORIGIN")
    stack = None
    if origin:
        api = _need("ACCESS_JOURNEY_API")
        backend = _need("ACCESS_JOURNEY_BACKEND", "JOURNEY_BACKEND_TREE")
    else:
        backend = _need("ACCESS_JOURNEY_BACKEND", "JOURNEY_BACKEND_TREE")
        api_port, iap_port, model_port, console_port = os.environ.get("ACCESS_JOURNEY_PORTS", "8630,8635,8633,3204").split(",")
        os.environ.update({
            "JOURNEY_BACKEND_TREE": backend, "JOURNEY_CONSOLE_TREE": os.environ.get("ACCESS_JOURNEY_CONSOLE", str(CONSOLE)),
            "JOURNEY_API_PORT": api_port, "JOURNEY_IAP_PORT": iap_port, "JOURNEY_MODEL_PORT": model_port,
            "JOURNEY_CONSOLE_PORT": console_port, "JOURNEY_DB_PREFIX": "test_access_journey_",
        })
        stack = _stack_module(Path(backend), tmp_path_factory.mktemp("access-journey-stack"))
        cfg = stack.Config.from_env()
        stack.up(cfg)
        origin, api = cfg.people_origin, cfg.api
    try:
        _seed(backend, api, py)
        done = editor_journey.run_checks(origin, shots, api=api)
        yield {name: (ok, seen) for name, ok, seen in done}
    finally:
        if stack is not None:
            stack.down()


@pytest.mark.parametrize("check", editor_journey.CHECKS)
def test_access_editor(journey: dict[str, tuple[bool, str]], check: str) -> None:
    assert check in journey, f"{check} did not run (its phase stopped before it)"
    ok, seen = journey[check]
    assert ok, seen
