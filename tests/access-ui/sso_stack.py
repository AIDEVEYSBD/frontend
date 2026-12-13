"""The stack the SSO and inventory browser journey drives (W3-access-ui-31 to -39, -44, -21, -49), on a backend tree that holds
authz's, sso-oidc's, sso-saml's and directory's wave 3 work.

It is the journey suite's own `stack.py` (the backend tree's tests/journeys/, copied to a scratch folder so its state file is this
run's own), with what the SSO pages need on top:
  * a Microsoft Graph stand-in in this process (the backend tree's dev/standins/graph.py, ABB's whiteboard people), so a check can
    move a person in Entra and run the sync again;
  * the directory sync pointed at it (secret credential; the stand-in's secret written to the run's own vault; schedule off, so
    only "Run now" starts a round);
  * signing keys made for this run only: the platform's EC key (SSO tokens) and an RSA key and certificate for the SAML IdP.
No value here is a real credential; every key is generated per run and dropped with the scratch database.

Settings: JOURNEY_BACKEND_TREE, JOURNEY_PY, JOURNEY_DB_SERVER (or SAROS_WS_DB_BASE) and PGPASSWORD, as the journey suite;
SSO_JOURNEY_CONSOLE (default: this console tree); SSO_JOURNEY_PORTS "api,iap,model,mcp,console,graph" [8630,8635,8633,8634,3204,8631].
"""

from __future__ import annotations

import importlib.util
import json
import os
import shutil
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
CONSOLE = HERE.parents[1]
SECRET_NAME = "entra-graph-standin"
KEYS = r"""
import json, sys
from datetime import datetime, timedelta, timezone
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from cryptography.x509.oid import NameOID
from jwt.algorithms import ECAlgorithm
key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "saros-idp-journey")])
now = datetime.now(timezone.utc)
cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key()).serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=5)).not_valid_after(now + timedelta(days=2)).sign(key, hashes.SHA256()))
pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()
print(json.dumps({"SIGNING_KEY": json.dumps(json.loads(ECAlgorithm.to_jwk(ec.generate_private_key(ec.SECP256R1())))),
                  "SAML_SIGNING_KEY": pem.strip().replace("\n", "\\n"),
                  "SAML_SIGNING_CERT": cert.public_bytes(serialization.Encoding.PEM).decode().strip().replace("\n", "\\n")}))
"""
# What reliability's chores clock will call every 30 s once W3-reliability-42 registers `_sync_directory` (agentfactory/work/chores.py):
# until then nothing in the service runs a requested round, so the journey makes that one call itself after each "Run now".
CHORE = (
    "import os\n"
    "from agentfactory import db\n"
    "from agentfactory.directory import sync\n"
    "db.open_pool(os.environ['DATABASE_URL'], 2)\n"
    "print(sync.run_due())\n"
)
# The journey suite's model stand-in serves chat only. A workload's knowledge search embeds the query, and admitting a document
# embeds its passages, so the copy this stack starts also answers POST /v1/embeddings: one 384-wide vector per input, made from
# the input's words (hashed into buckets), so passages that share words with a query lie close to it. It is a stand-in like
# stand-chat, offered as "stand-embed" by the journey's seed through the catalogue API; nothing is written behind the service.
EMBEDDINGS = r"""
import hashlib, json, math, re, sys, time
sys.path.insert(0, __file__.rsplit("/", 1)[0])
import standin_model_base as base

WIDTH = 384


def vector(text):
    out = [0.0] * WIDTH
    for word in re.findall(r"[a-z0-9]+", str(text).lower()):
        out[int(hashlib.sha256(word.encode()).hexdigest(), 16) % WIDTH] += 1.0
    norm = math.sqrt(sum(v * v for v in out)) or 1.0
    return [v / norm for v in out] if any(out) else [1.0 / math.sqrt(WIDTH)] * WIDTH


class Handler(base._Handler):
    def do_POST(self):  # noqa: N802
        if self.path.rstrip("/") != "/v1/embeddings":
            return super().do_POST()
        asked = json.loads(self.rfile.read(int(self.headers.get("content-length") or 0)) or b"{}")
        given = asked.get("input")
        inputs = given if isinstance(given, list) else [given]
        self._send(200, {"object": "list", "model": asked.get("model"), "created": int(time.time()),
                         "data": [{"object": "embedding", "index": i, "embedding": vector(t)} for i, t in enumerate(inputs)],
                         "usage": {"prompt_tokens": 8 * len(inputs), "total_tokens": 8 * len(inputs)}})


base._Handler = Handler
if __name__ == "__main__":
    base.main()
"""
VAULT = (
    "import os, sys\n"
    "from agentfactory import db\n"
    "from agentfactory.guard import vault\n"
    "db.open_pool(os.environ['DATABASE_URL'], 1)\n"
    "vault.store().set(sys.argv[1], os.environ['STANDIN_SECRET'], label='Graph stand-in secret', by='access-ui journey')\n"
)


@dataclass
class Stack:
    """A running stack: where people open the console, the backend, the Graph stand-in and the backend tree."""

    origin: str
    api: str
    backend: Path
    graph: Any
    whiteboard: dict[str, str]
    module: Any
    env: dict[str, str]
    py: str

    def chore(self) -> str:
        """Run the directory chore once with the backend's settings (a round if one is due); answer what it printed."""
        done = subprocess.run([self.py, "-c", CHORE], cwd=self.backend, capture_output=True, text=True, env=self.env, timeout=300, check=False)
        if done.returncode != 0:
            raise RuntimeError(f"the directory chore failed: {done.stderr[-1200:]}")
        return done.stdout.strip()

    def move(self, person: str, **attrs: Any) -> None:
        """Change a whiteboard person in the Graph stand-in (None is an explicit null), as Entra would."""
        self.graph.change(self.whiteboard[person], **attrs)


def need(*names: str) -> str:
    for name in names:
        if os.environ.get(name):
            return os.environ[name]
    raise SystemExit(f"set {' or '.join(names)}: the SSO journey does not guess which stack to use")


def _load_stack(backend: Path, scratch: Path) -> Any:
    source = backend / "tests" / "journeys"
    shutil.copy(source / "stack.py", scratch / "stack.py")
    shutil.copy(source / "standin_model.py", scratch / "standin_model_base.py")
    (scratch / "standin_model.py").write_text(EMBEDDINGS)
    spec = importlib.util.spec_from_file_location("sso_journey_stack", scratch / "stack.py")
    if spec is None or spec.loader is None:
        raise RuntimeError(f"the journey suite's stack.py cannot be loaded from {scratch}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def up(scratch: Path) -> Stack:
    """Start the Graph stand-in, then the journey stack with the SSO settings, then write the stand-in's secret to the run's vault."""
    backend = Path(need("JOURNEY_BACKEND_TREE"))
    py = need("JOURNEY_PY", "SAROS_PY")
    api_port, iap_port, model_port, mcp_port, console_port, graph_port = os.environ.get(
        "SSO_JOURNEY_PORTS", "8630,8635,8633,8634,3204,8631").split(",")
    sys.path.insert(0, str(backend / "dev" / "standins"))
    from graph import WHITEBOARD_MAP, GraphStandIn, whiteboard

    graph = GraphStandIn(int(graph_port), page_size=100)
    people = whiteboard(graph)
    keys = json.loads(subprocess.run([py, "-c", KEYS], capture_output=True, text=True, check=True, cwd=backend,
                                     env={**os.environ, "PYTHONPATH": str(backend)}).stdout)
    extra = {
        **keys,
        "ENTRA_GRAPH_URL": graph.graph_url, "ENTRA_LOGIN_URL": graph.login_url, "ENTRA_SYNC_TENANT_ID": graph.tenant,
        "ENTRA_SYNC_CLIENT_ID": graph.client_id, "ENTRA_SYNC_CREDENTIAL": "secret", "ENTRA_SYNC_CLIENT_SECRET_NAME": SECRET_NAME,
        "ENTRA_SYNC_MAP": json.dumps(WHITEBOARD_MAP), "ENTRA_SYNC_MINUTES": "0",
    }
    os.environ.update({
        "JOURNEY_BACKEND_TREE": str(backend), "JOURNEY_CONSOLE_TREE": os.environ.get("SSO_JOURNEY_CONSOLE", str(CONSOLE)),
        "JOURNEY_API_PORT": api_port, "JOURNEY_IAP_PORT": iap_port, "JOURNEY_MODEL_PORT": model_port, "JOURNEY_MCP_PORT": mcp_port,
        "JOURNEY_CONSOLE_PORT": console_port, "JOURNEY_DB_PREFIX": "test_access_sso_",
    })
    module = _load_stack(backend, scratch)
    plain = module._backend_env
    made: dict[str, str] = {}

    def backend_env(*args: Any, **kwargs: Any) -> dict[str, str]:
        env = {**plain(*args, **kwargs), **extra}
        made.update(env)
        return env

    module._backend_env = backend_env
    cfg = module.Config.from_env()
    try:
        module.up(cfg)
        wrote = subprocess.run([py, "-c", VAULT, SECRET_NAME], cwd=backend, capture_output=True, text=True,
                               env={**made, "STANDIN_SECRET": graph.client_secret}, check=False)
        if wrote.returncode != 0:
            raise RuntimeError(f"writing the Graph stand-in's secret to the run's vault failed: {wrote.stderr[-1200:]}")
    except BaseException:
        try:
            module.down()
        finally:
            graph.stop()
        raise
    return Stack(origin=cfg.people_origin, api=cfg.api, backend=backend, graph=graph, whiteboard=people, module=module, env=made, py=py)


def down(stack: Stack | None) -> None:
    if stack is None:
        return
    try:
        stack.module.down()
    finally:
        stack.graph.stop()
