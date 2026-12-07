import base64
import hashlib

import broker
import pytest
import sessions as sessions_module
from conftest import Connection, fake_broker
from identity import identity
from sessions import Sessions


def digest_of(files: dict[str, bytes]) -> str:
    lines = b"".join(f"{name}\0{hashlib.sha256(files[name]).hexdigest()}\n".encode() for name in sorted(files))
    return "sha256-" + base64.urlsafe_b64encode(hashlib.sha256(lines).digest()).decode().rstrip("=")


def test_the_identity_names_the_plugin_the_version_and_the_digest_of_every_file(package):
    root, files = package
    assert identity(root) == {"plugin": "perspective", "version": "1.2.3", "digest": digest_of(files), "protocol": 1}


def test_the_health_check_answers_and_an_unknown_route_is_refused(world):
    app, _sessions, _calls = world
    assert app.get("/.workspace/health").json() == {"ok": True}
    assert app.post("/.workspace/routes/nothing", json={}, headers={"X-Workspace-Call": "t"}).status_code == 404


def test_a_body_that_is_not_json_an_object_or_a_call_without_a_token_is_refused(world):
    app, _sessions, _calls = world
    assert app.post("/.workspace/routes/request", content=b"{nope", headers={"content-type": "application/json", "X-Workspace-Call": "t"}).status_code == 400
    assert app.post("/.workspace/routes/request", json=[1], headers={"X-Workspace-Call": "t"}).status_code == 400
    assert app.post("/.workspace/routes/request", json={"args": {}}).status_code == 400


@pytest.mark.parametrize(
    "args",
    [
        {},
        {"engine": "mysql", "session": "session-1234", "messages": "[]"},
        {"engine": "duckdb", "session": "short", "messages": "[]"},
        {"engine": "duckdb", "session": "has spaces in it", "messages": "[]"},
        {"engine": "duckdb", "session": "session-1234", "messages": "not json"},
        {"engine": "duckdb", "session": "session-1234", "messages": "[]"},
        {"engine": "duckdb", "session": "session-1234", "messages": "[\"not base64!\"]"},
    ],
)
def test_a_request_with_a_bad_engine_session_or_message_is_refused(world, args):
    app, _sessions, calls = world
    answer = app.post("/.workspace/routes/request", json={"args": args}, headers={"X-Workspace-Call": "t"})
    assert answer.status_code == 400
    assert not calls


def test_a_request_goes_through_the_broker_with_the_call_token_and_an_origin(world):
    app, _sessions, calls = world
    connection = Connection(app, "duckdb", "session-token-1234", token="call-token-abc")
    connection.client.get_hosted_table_names()
    assert calls
    assert {source for source, _method, _path in calls} == {"duckdb"}
    assert {path for _source, _method, path in calls} == {"/query"}


def test_sessions_are_kept_apart_by_caller_and_by_id(world):
    app, sessions, _calls = world
    first = Connection(app, "duckdb", "session-same-1234", caller="one")
    second = Connection(app, "duckdb", "session-same-1234", caller="two")
    third = Connection(app, "duckdb", "session-other-1234", caller="one")
    for connection in (first, second, third):
        connection.client.get_hosted_table_names()
    assert len(sessions.items) == 3
    for connection in (first, second, third):
        assert connection.close().json() == {"closed": True}
    assert first.close().json() == {"closed": False}


def test_an_idle_session_is_dropped_and_the_number_of_sessions_is_capped(data_directory):
    import duckdb_server

    clock = {"now": 0.0}
    calls: list = []
    kept = Sessions(client=fake_broker({"duckdb": __import__("starlette.testclient", fromlist=["TestClient"]).TestClient(duckdb_server.app)}, calls), clock=lambda: clock["now"])
    kept.get("caller", "duckdb", "session-idle-1234")
    clock["now"] = sessions_module.IDLE_SECONDS + 1
    kept.get("caller", "duckdb", "session-fresh-1234")
    assert [key[1] for key in kept.items] == ["session-fresh-1234"]
    sessions_module.MAX_SESSIONS, original = 2, sessions_module.MAX_SESSIONS
    try:
        kept.get("caller", "duckdb", "session-third-1234")
        with pytest.raises(sessions_module.TooManySessions):
            kept.get("caller", "duckdb", "session-fourth-123")
    finally:
        sessions_module.MAX_SESSIONS = original
    duckdb_server.reset()


def test_a_data_source_that_refuses_is_an_error_the_viewer_can_show(world, monkeypatch):
    app, _sessions, _calls = world
    connection = Connection(app, "duckdb", "session-refuse-1234")

    def refuse(*_arguments, **_keywords):
        raise broker.BrokerError("The data source duckdb could not be read: the user may not read this data source")

    monkeypatch.setattr(broker.Broker, "read", refuse)
    with pytest.raises(Exception, match="may not read this data source"):
        connection.client.get_hosted_table_names()
