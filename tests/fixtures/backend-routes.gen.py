"""Write tests/fixtures/backend-routes.json: every address the backend mounts (surface `all`), its methods, and whether it is one of
the contract's not-built doors (answers 501). The console's address check (tests/address-check.test.ts) reads it.

Run from the backend tree, with its settings loaded, giving the console tree:
    cd <backend> && . dev/env.sh && PYTHONPATH=$PWD <venv>/bin/python <console>/tests/fixtures/backend-routes.gen.py <console>
"""
import json
import sys
from pathlib import Path

from agentfactory.api import notbuilt
from fastapi import FastAPI

from agentfactory.api.app import create_app


def walk(routes, prefix: str, out: dict[str, set[str]]) -> None:
    """Every route path under `routes`, through included routers, with its methods."""
    for r in routes:
        if hasattr(r, "original_router"):
            context = getattr(r, "include_context", None)
            walk(r.original_router.routes, prefix + (getattr(context, "prefix", "") or ""), out)
        elif getattr(r, "path", None) is not None:
            out.setdefault(prefix + r.path, set()).update(getattr(r, "methods", None) or [])


def main() -> None:
    console = Path(sys.argv[1])
    mounted: dict[str, set[str]] = {}
    walk(create_app("all").router.routes, "", mounted)
    held = FastAPI()  # the 501 doors alone: `notbuilt.mount` adds one for each contract door no router answers (I3: it takes the app)
    notbuilt.mount(held)
    not_built: dict[str, set[str]] = {}
    walk(held.router.routes, "", not_built)
    rows = [{"path": p, "methods": sorted(m - {"HEAD"}), "not_built": sorted(not_built.get(p, set()) - {"HEAD"})} for p, m in sorted(mounted.items())]
    (console / "tests/fixtures/backend-routes.json").write_text(json.dumps({"surface": "all", "routes": rows}, indent=1) + "\n")
    sys.stdout.write(f"{len(rows)} addresses\n")


if __name__ == "__main__":
    main()
