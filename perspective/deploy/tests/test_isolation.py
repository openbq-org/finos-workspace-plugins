import json
import os
import shutil
import subprocess
import sys
import time
import uuid
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
PLUGIN = ROOT.parent
sys.path.insert(0, str(PLUGIN / "backend"))

from identity import version_digest  # noqa: E402

VERSION = json.loads((PLUGIN / "package.json").read_text(encoding="utf-8"))["version"]
BUILT = PLUGIN / "dist" / "perspective" / VERSION
REACH = (ROOT / "reach.py").read_text(encoding="utf-8")
BASE = next(line.split()[1] for line in (ROOT / "backend" / "Dockerfile").read_text().splitlines() if line.startswith("FROM "))


def _docker() -> bool:
    if not shutil.which("docker"):
        return False
    return subprocess.run(["docker", "info"], capture_output=True).returncode == 0


pytestmark = [
    pytest.mark.skipif(not _docker(), reason="no Docker"),
    pytest.mark.skipif(not BUILT.is_dir(), reason="the package is not built"),
]

INSPECT_SELF = """
import json, os, subprocess

def write(path):
    try:
        with open(path, "w") as file:
            file.write("#!/bin/sh\\n")
        return "written"
    except OSError as error:
        return error.strerror

def run(path):
    try:
        os.chmod(path, 0o755)
        subprocess.run([path], check=True)
        return "ran"
    except OSError as error:
        return error.strerror

status = dict(line.split(":\\t", 1) for line in open("/proc/self/status").read().splitlines() if ":\\t" in line)
print(json.dumps({
    "uid": os.getuid(),
    "package": write("/opt/plugins/perspective/backend/planted.py"),
    "server": write("/opt/duckdb-server/planted.py"),
    "data": write("/data/planted.csv"),
    "work": write("/work/planted.sh"),
    "work_exec": run("/work/planted.sh"),
    "tmp": write("/tmp/planted.sh"),
    "tmp_exec": run("/tmp/planted.sh"),
    "capabilities": status["CapEff"].strip(),
    "no_new_privileges": status["NoNewPrivs"].strip(),
}))
"""

API = """
from http.server import BaseHTTPRequestHandler, HTTPServer

class Api(BaseHTTPRequestHandler):
    def respond(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"api")

    do_GET = do_POST = respond

HTTPServer(("", 8000), Api).serve_forever()
"""

FETCH = """
import json, sys, urllib.error, urllib.request

for method, url, body in json.loads(sys.stdin.read()):
    request = urllib.request.Request(url, data=None if body is None else json.dumps(body).encode(), method=method, headers={"content-type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            print(response.status, response.read().decode())
    except urllib.error.HTTPError as error:
        print(error.code, "")
"""

TICKS = "tick_id,symbol\n1,AAA\n2,BBB\n3,AAA\n"


def _run(args: list[str], **options) -> str:
    done = subprocess.run(args, capture_output=True, text=True, **options)
    assert done.returncode == 0, f"{' '.join(args[:5])}: {done.stderr[-4000:]}"
    return done.stdout


class Stack:
    def __init__(self, directory: Path):
        self.name = f"perspective-isolation-{uuid.uuid4().hex[:8]}"
        self.network = f"{self.name}-workspace"
        self.backend_image = f"{self.name}-backend:test"
        self.duckdb_image = f"{self.name}-duckdb:test"
        self.api = f"{self.name}-api"
        self.root = directory / "perspective"
        shutil.copytree(ROOT, self.root / "deploy", ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
        (self.root / "duckdb-server").mkdir()
        shutil.copy(PLUGIN / "duckdb-server" / "duckdb_server.py", self.root / "duckdb-server" / "duckdb_server.py")
        shutil.copytree(BUILT, self.root / "dist" / "perspective" / VERSION)
        (directory / "data").mkdir()
        (directory / "data" / "ticks.csv").write_text(TICKS, encoding="utf-8")
        (directory / "config").mkdir()
        override = self.root / "deploy" / "isolation.yaml"
        override.write_text(
            f"services:\n  perspective-backend:\n    image: {self.backend_image}\n  perspective-duckdb:\n    image: {self.duckdb_image}\n",
            encoding="utf-8",
        )
        files = ["-f", str(self.root / "deploy" / "compose.yaml"), "-f", str(override)]
        self.compose = ["docker", "compose", "-p", self.name, *files]
        self.env = {
            **os.environ,
            "PERSPECTIVE_VERSION": VERSION,
            "PERSPECTIVE_ORIGIN": "http://localhost:1420",
            "WORKSPACE_NETWORK": self.network,
            "PERSPECTIVE_DATA_DIR": str(directory / "data"),
            "PERSPECTIVE_CONFIG_DIR": str(directory / "config"),
        }

    def up(self) -> None:
        _run(["docker", "network", "create", self.network])
        api = ["--name", self.api, "--network", self.network, "--network-alias", "backend"]
        _run(["docker", "run", "-d", *api, BASE, "python", "-c", API])
        _run([*self.compose, "up", "-d", "--build", "--wait"], env=self.env)

    def down(self) -> None:
        subprocess.run(["docker", "rm", "-f", self.api], capture_output=True)
        subprocess.run([*self.compose, "down", "-v", "--remove-orphans"], env=self.env, capture_output=True)
        subprocess.run(["docker", "network", "rm", self.network], capture_output=True)
        subprocess.run(["docker", "image", "rm", self.backend_image, self.duckdb_image], capture_output=True)

    def container(self, service: str) -> str:
        return _run([*self.compose, "ps", "-q", service], env=self.env).strip()

    def python(self, container: str, script: str, *args: str, stdin: str | None = None) -> str:
        return _run(["docker", "exec", "-i", container, "python", "-c", script, *args], input=stdin or "")

    def reach(self, container: str, *targets: str) -> dict[str, str]:
        lines = _run(["docker", "exec", "-i", container, "python", "-", *targets], input=REACH).splitlines()
        return dict(line.split(": ", 1) for line in lines)

    def fetch(self, container: str, *requests: tuple) -> list[tuple[str, str]]:
        lines = self.python(container, FETCH, stdin=json.dumps(requests)).splitlines()
        return [tuple(line.split(" ", 1)) for line in lines]


@pytest.fixture(scope="module")
def stack(tmp_path_factory):
    deployed = Stack(tmp_path_factory.mktemp("isolation"))
    try:
        deployed.up()
        yield deployed
    finally:
        deployed.down()


def test_the_backend_reaches_the_gateway_and_nothing_else(stack):
    reached = stack.reach(
        stack.container("perspective-backend"),
        "perspective-gateway:8083",
        "perspective-duckdb:8091",
        "backend:8000",
        "1.1.1.1:443",
    )
    assert reached["perspective-gateway:8083"] == "open"
    assert reached["perspective-duckdb:8091"] == "closed (gaierror)"
    assert reached["backend:8000"] == "closed (gaierror)"
    assert reached["1.1.1.1:443"].startswith("closed")


def test_the_duckdb_server_reaches_its_gateway_and_neither_the_backend_nor_the_api(stack):
    reached = stack.reach(
        stack.container("perspective-duckdb"),
        "perspective-gateway:8090",
        "perspective-backend:8081",
        "backend:8000",
    )
    assert reached == {
        "perspective-gateway:8090": "open",
        "perspective-backend:8081": "closed (gaierror)",
        "backend:8000": "closed (gaierror)",
    }


def test_the_workspace_side_reaches_the_gateway_and_not_the_backend_or_the_duckdb_server(stack):
    reached = stack.reach(
        stack.api,
        "backend:8000",
        "perspective-gateway:8081",
        "perspective-gateway:8090",
        "perspective-backend:8081",
        "perspective-duckdb:8091",
    )
    assert reached == {
        "backend:8000": "open",
        "perspective-gateway:8081": "open",
        "perspective-gateway:8090": "open",
        "perspective-backend:8081": "closed (gaierror)",
        "perspective-duckdb:8091": "closed (gaierror)",
    }


def test_the_gateway_forwards_the_workspace_routes_with_the_digest_of_the_approved_package(stack):
    identity, root, routes = stack.fetch(
        stack.api,
        ("GET", "http://perspective-gateway:8081/.workspace/identity", None),
        ("GET", "http://perspective-gateway:8081/", None),
        ("GET", "http://perspective-gateway:8081/internal/plugin-broker/data/any", None),
    )
    assert identity[0] == "200"
    assert json.loads(identity[1]) == {"plugin": "perspective", "version": VERSION, "digest": version_digest(BUILT), "protocol": 1}
    assert root[0] == "404"
    assert routes[0] == "404"


def test_the_backend_reaches_only_the_brokers_route_for_the_two_data_sources_through_the_gateway(stack):
    results = stack.fetch(
        stack.container("perspective-backend"),
        ("POST", "http://perspective-gateway:8083/internal/plugin-broker/data/duckdb", {}),
        ("POST", "http://perspective-gateway:8083/internal/plugin-broker/data/clickhouse", {}),
        ("POST", "http://perspective-gateway:8083/internal/plugin-broker/data/other", {}),
        ("GET", "http://perspective-gateway:8083/internal/plugin-broker/data/duckdb", None),
        ("POST", "http://perspective-gateway:8083/app/widget-plugins", {}),
        ("POST", "http://perspective-gateway:8083/", {}),
    )
    assert results[0] == ("200", "api")
    assert results[1] == ("200", "api")
    assert [status for status, _ in results[2:]] == ["404", "403", "404", "404"]


def test_the_gateway_forwards_only_the_duckdb_servers_two_routes_and_the_server_answers(stack):
    results = stack.fetch(
        stack.api,
        ("POST", "http://perspective-gateway:8090/query?session=session-one-1234", {"sql": "SELECT symbol, count(*) AS n FROM ticks GROUP BY symbol ORDER BY symbol", "mode": "rows"}),
        ("POST", "http://perspective-gateway:8090/query?session=session-one-1234", {"sql": "SELECT * FROM read_csv('/etc/passwd')", "mode": "rows"}),
        ("POST", "http://perspective-gateway:8090/close?session=session-one-1234", {}),
        ("GET", "http://perspective-gateway:8090/query", None),
        ("POST", "http://perspective-gateway:8090/anything", {}),
    )
    assert results[0][0] == "200"
    assert json.loads(results[0][1])["rows"] == [["AAA", 2], ["BBB", 1]]
    assert results[1][0] == "400"
    assert json.loads(results[2][1]) == {"closed": True}
    assert [status for status, _ in results[3:]] == ["403", "404"]


def test_the_containers_run_unprivileged_on_read_only_filesystems(stack):
    backend = json.loads(stack.python(stack.container("perspective-backend"), INSPECT_SELF))
    assert backend == {
        "uid": 65534,
        "package": "Read-only file system",
        "server": "No such file or directory",
        "data": "No such file or directory",
        "work": "No such file or directory",
        "work_exec": "No such file or directory",
        "tmp": "written",
        "tmp_exec": "Permission denied",
        "capabilities": "0000000000000000",
        "no_new_privileges": "1",
    }
    duckdb = json.loads(stack.python(stack.container("perspective-duckdb"), INSPECT_SELF))
    assert duckdb == {
        "uid": 65534,
        "package": "No such file or directory",
        "server": "Read-only file system",
        "data": "Read-only file system",
        "work": "written",
        "work_exec": "Permission denied",
        "tmp": "written",
        "tmp_exec": "Permission denied",
        "capabilities": "0000000000000000",
        "no_new_privileges": "1",
    }
    for service, memory, networks in (
        ("perspective-backend", 512, {"plugin-rpc"}),
        ("perspective-duckdb", 2048, {"data", "egress"}),
    ):
        container = json.loads(_run(["docker", "inspect", stack.container(service)]))[0]
        host = container["HostConfig"]
        assert container["Config"]["User"] == "65534:65534"
        assert host["ReadonlyRootfs"] is True
        assert host["Privileged"] is False
        assert host["CapDrop"] == ["ALL"]
        assert not host["CapAdd"]
        assert "no-new-privileges:true" in host["SecurityOpt"]
        assert host["Memory"] == memory * 1024 * 1024
        assert host["PidsLimit"] == 128
        assert set(container["NetworkSettings"]["Networks"]) == {f"{stack.name}_{network}" for network in networks}
        assert not [mount for mount in container["Mounts"] if mount["RW"]]
