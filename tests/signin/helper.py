"""The other end of tests/signin/browser.mjs: the Entra stand-in and the few changes to the scratch database a browser cannot make.
Reads one JSON command per line on stdin, answers one per line. The stack's settings come from its state file; no value of it is printed."""
import importlib.util
import json
import os
import sys

TREE = os.environ["JOURNEY_BACKEND_TREE"]
sys.path.insert(0, TREE)
import psycopg  # noqa: E402

from tests.journeys import stack  # noqa: E402

spec = importlib.util.spec_from_file_location("oidc_standin", f"{TREE}/dev/standins/oidc.py")
oidc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(oidc)
state = json.load(open(f"{TREE}/tests/journeys/.out/stack.json"))
cfg = state["config"]
if not state["database"].startswith("signin_"):
    raise SystemExit("this is not the sign-in test's own scratch database")
entra = None


def sql(text, *args):
    with psycopg.connect(f"{cfg['db_server']}/{state['database']}", autocommit=True) as c:
        return c.execute(text, args).rowcount


def do(c):
    global entra
    what = c["do"]
    if what == "entra-up":
        entra = oidc.EntraStandIn(port=int(cfg["oidc_port"]), tenant=stack.OIDC_TENANT, client_id=cfg["oidc_client_id"], client_secret=cfg["oidc_client_secret"])
        entra.user = entra.person(stack.OIDC_ADMIN, oid=stack.OIDC_ADMIN_OID)
    elif what == "as":  # the admin, or a person nobody gave a role
        entra.user = entra.person(stack.OIDC_ADMIN, oid=stack.OIDC_ADMIN_OID) if c["who"] == "admin" else entra.person(c["who"])
    elif what == "consent":
        entra.consented = c["on"]
    elif what == "other-directory":
        entra.tamper = (lambda t: {**t, "tid": "00000000-0000-0000-0000-000000000001"}) if c["on"] else None
    elif what == "expire":
        return sql("UPDATE auth_sessions SET expires_at = now() - interval '1 second' WHERE ended_at IS NULL AND expires_at > now()")
    elif what == "disable":
        return sql("UPDATE users SET state = %s WHERE email = %s", "disabled" if c["on"] else "active", c["who"])
    elif what == "stop":
        raise SystemExit(0)
    return "ok"


print(json.dumps({"ready": True}), flush=True)
for line in sys.stdin:
    try:
        print(json.dumps({"ok": do(json.loads(line))}), flush=True)
    except Exception as e:  # noqa: BLE001
        print(json.dumps({"error": f"{type(e).__name__}: {e}"}), flush=True)
