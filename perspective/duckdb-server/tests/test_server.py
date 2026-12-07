import base64
import io
import json
import os
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path

import duckdb
import pytest
from pyarrow import ipc
from starlette.testclient import TestClient

SERVER = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVER))

import duckdb_server  # noqa: E402


@pytest.fixture
def gateway(tmp_path, monkeypatch):
    connection = duckdb.connect()
    connection.execute("CREATE TABLE ticks AS SELECT i AS id, 'S' || (i % 3) AS symbol FROM range(30) t(i)")
    connection.execute(f"COPY ticks TO '{tmp_path / 'Ticks Data.parquet'}' (FORMAT parquet)")
    connection.close()
    monkeypatch.setattr(duckdb_server, "DATA", tmp_path)
    duckdb_server.reset()
    yield TestClient(duckdb_server.app)
    duckdb_server.reset()


def ask(gateway, sql, mode="rows", session="session-one-1234"):
    return gateway.post("/query", params={"session": session}, json={"sql": sql, "mode": mode})


def test_files_become_tables_named_after_the_file(gateway):
    answer = ask(gateway, "SELECT count(*) FROM ticks_data").json()
    assert answer["rows"] == [[30]]
    assert answer["columns"] == ["count_star()"]
    assert answer["dtypes"] == ["BIGINT"]


def test_every_mode_answers(gateway):
    assert ask(gateway, "CREATE TEMPORARY TABLE t AS SELECT 1 AS x", "execute").json()["rows"] in ([[1]], [])
    assert ask(gateway, "SELECT x FROM t").json()["rows"] == [[1]]
    table = ipc.open_stream(io.BytesIO(base64.b64decode(ask(gateway, "SELECT id FROM ticks_data ORDER BY id", "arrow").json()["arrow"]))).read_all()
    assert table.column("id").to_pylist() == list(range(30))


def test_dates_and_times_are_text(gateway):
    row = ask(gateway, "SELECT TIMESTAMP '2026-01-05 14:30:00' AS t, DATE '2026-01-05' AS d").json()["rows"][0]
    assert row == ["2026-01-05T14:30:00", "2026-01-05"]


def test_sessions_keep_their_temporary_tables_apart_and_close_drops_them(gateway):
    ask(gateway, "CREATE TEMPORARY TABLE mine AS SELECT 1 AS x", "execute", session="session-one-1234")
    assert ask(gateway, "SELECT x FROM mine", session="session-one-1234").status_code == 200
    assert ask(gateway, "SELECT x FROM mine", session="session-two-1234").status_code == 400
    assert gateway.post("/close", params={"session": "session-one-1234"}).json() == {"closed": True}
    assert gateway.post("/close", params={"session": "session-one-1234"}).json() == {"closed": False}
    assert ask(gateway, "SELECT x FROM mine", session="session-one-1234").status_code == 400


def test_the_tables_cannot_be_changed_and_the_machine_cannot_be_read(gateway):
    assert ask(gateway, "DROP TABLE ticks_data", "execute").status_code == 400
    assert ask(gateway, "INSERT INTO ticks_data VALUES (1, 'x')", "execute").status_code == 400
    assert ask(gateway, "SELECT * FROM read_csv('/etc/passwd')").status_code == 400


def test_a_bad_request_or_a_failing_statement_is_a_400_with_the_databases_message(gateway):
    assert gateway.post("/query", params={"session": "x"}, json={"sql": "SELECT 1", "mode": "rows"}).status_code == 400
    assert gateway.post("/query", params={"session": "session-one-1234"}, json={"sql": "SELECT 1", "mode": "nope"}).status_code == 400
    failing = ask(gateway, "SELECT * FROM nothing")
    assert failing.status_code == 400
    assert "nothing" in failing.json()["error"]


def test_nulls_sort_first_in_every_session_and_the_settings_stay_locked(gateway):
    assert ask(gateway, "SELECT x FROM (VALUES (1), (NULL), (2)) t(x) ORDER BY x").json()["rows"] == [[None], [1], [2]]
    assert ask(gateway, "SET default_null_order = 'nulls_last'", "execute").status_code == 400
    assert ask(gateway, "SET enable_external_access = true", "execute").status_code == 400


def test_a_secret_is_a_create_secret_statement_whose_names_and_values_are_quoted():
    statement = duckdb_server.secret_statement(
        {"name": "lake", "type": "s3", "key_id": "AK'IA", "secret": "s", "use_ssl": False, "scope": "s3://bucket"}
    )
    assert statement == (
        "CREATE OR REPLACE SECRET \"lake\" (TYPE s3, key_id 'AK''IA', secret 's', use_ssl false, scope 's3://bucket')"
    )
    for bad in ({"name": "a b", "type": "s3"}, {"name": "a", "type": "s3; DROP"}, {"name": "a"}, {"name": "a", "type": "s3", "k v": 1}):
        with pytest.raises(ValueError):
            duckdb_server.secret_statement(bad)


def test_a_remote_table_is_read_by_the_format_of_its_url_or_the_format_it_names():
    assert duckdb_server.reader_of({"url": "s3://b/t/*.parquet"}) == "read_parquet('s3://b/t/*.parquet')"
    assert duckdb_server.reader_of({"url": "gs://b/t/**", "format": "csv"}) == "read_csv('gs://b/t/**')"
    with pytest.raises(ValueError):
        duckdb_server.reader_of({"url": "s3://b/t.xlsx"})


def test_tables_of_the_sources_file_are_loaded_next_to_the_files(tmp_path, monkeypatch):
    duckdb.connect().execute(f"COPY (SELECT 7 AS n) TO '{tmp_path / 'seven.csv'}' (FORMAT csv, HEADER)")
    sources = tmp_path / "sources.json"
    sources.write_text(json.dumps({"tables": [{"name": "again", "url": str(tmp_path / "seven.csv")}]}), encoding="utf-8")
    monkeypatch.setattr(duckdb_server, "DATA", tmp_path / "none")
    monkeypatch.setattr(duckdb_server, "SOURCES", str(sources))
    duckdb_server.reset()
    try:
        client = TestClient(duckdb_server.app)
        assert ask(client, "SELECT n FROM again").json()["rows"] == [[7]]
    finally:
        duckdb_server.reset()


S3 = os.environ.get("PERSPECTIVE_TEST_S3")
EXTENSION_DIRECTORY = os.environ.get("PERSPECTIVE_TEST_EXTENSIONS")


def put(url, data):
    urllib.request.urlopen(urllib.request.Request(url, data=data, method="PUT")).read()


@pytest.mark.skipif(not (S3 and EXTENSION_DIRECTORY), reason="PERSPECTIVE_TEST_S3 and PERSPECTIVE_TEST_EXTENSIONS name an S3 endpoint and a directory with httpfs")
def test_bucket_data_is_copied_into_tables_or_attached_and_nothing_else_of_the_bucket_is_readable(tmp_path, monkeypatch):
    host = S3.removeprefix("http://")
    bucket = f"gateway-{uuid.uuid4().hex[:8]}"
    try:
        put(f"{S3}/{bucket}", b"")
    except urllib.error.HTTPError:
        pass
    local = duckdb.connect(str(tmp_path / "lake.duckdb"))
    local.execute("CREATE TABLE ticks AS SELECT i AS id, 'S' || (i % 3) AS symbol FROM range(300) t(i)")
    local.execute(f"COPY ticks TO '{tmp_path / 'copied.parquet'}' (FORMAT parquet)")
    local.execute(f"COPY (SELECT 1 AS secret) TO '{tmp_path / 'private.parquet'}' (FORMAT parquet)")
    local.close()
    put(f"{S3}/{bucket}/lake.duckdb", (tmp_path / "lake.duckdb").read_bytes())
    put(f"{S3}/{bucket}/copied/part.parquet", (tmp_path / "copied.parquet").read_bytes())
    put(f"{S3}/{bucket}/private.parquet", (tmp_path / "private.parquet").read_bytes())
    secrets = tmp_path / "secrets.json"
    secrets.write_text(
        json.dumps([{"name": "lake", "type": "s3", "key_id": "x", "secret": "very-secret-value", "endpoint": host, "url_style": "path", "use_ssl": False, "scope": f"s3://{bucket}"}]),
        encoding="utf-8",
    )
    sources = tmp_path / "sources.json"
    sources.write_text(
        json.dumps(
            {
                "tables": [{"name": "copied", "url": f"s3://{bucket}/copied/*.parquet"}],
                "databases": [{"name": "lake", "url": f"s3://{bucket}/lake.duckdb"}],
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setattr(duckdb_server, "DATA", tmp_path / "none")
    monkeypatch.setattr(duckdb_server, "SOURCES", str(sources))
    monkeypatch.setattr(duckdb_server, "SECRETS", str(secrets))
    monkeypatch.setattr(duckdb_server, "EXTENSIONS", EXTENSION_DIRECTORY)
    duckdb_server.reset()
    try:
        client = TestClient(duckdb_server.app)
        assert ask(client, "SELECT count(*), min(id) FROM copied").json()["rows"] == [[300, 0]]
        assert ask(client, "SELECT symbol, count(*) FROM lake.main.ticks GROUP BY symbol ORDER BY symbol").json()["rows"] == [["S0", 100], ["S1", 100], ["S2", 100]]
        assert ask(client, "SELECT rowid FROM lake.main.ticks LIMIT 1").status_code == 200
        assert ask(client, f"SELECT * FROM read_parquet('s3://{bucket}/private.parquet')").status_code == 400
        assert ask(client, f"ATTACH 's3://{bucket}/private.parquet' AS again (READ_ONLY)", "execute").status_code == 400
        assert ask(client, "LOAD aws", "execute").status_code == 400
        assert "very-secret-value" not in str(ask(client, "SELECT secret_string FROM duckdb_secrets()").json()["rows"])
    finally:
        duckdb_server.reset()
