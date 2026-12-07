# The Perspective plugin's backend

The server-side code of the `perspective` plugin, which the package carries in its `backend/` directory. Workspace never serves it to a browser. The person who deploys Workspace builds it into an image, runs it as a restricted process of its own and lists it in `WIDGET_PLUGIN_BACKENDS`, as [Run a plugin backend](https://workspace.finos.org/tutorials/plugins/run-a-plugin-backend) explains. The API is its only caller. The plugin's README, [The plugin's backend](../README.md#the-plugins-backend), describes what it does for the `virtual` widget, the data sources, the sessions and the limits.

It hosts the virtual servers of `perspective-python`, `DuckDBVirtualServer` and `ClickhouseVirtualServer`, as the library ships them. Everything that turns a Perspective view into SQL is the library's. What the package adds is the database object that each virtual server takes, whose `execute`, `sql`, `query` and `command` send their SQL through the API's broker, and a session for each card.

| File | |
|---|---|
| `app.py` | The application: `uvicorn app:app`. |
| `server.py` | The three requests of a plugin backend, `GET /.workspace/identity`, `GET /.workspace/health` and `POST /.workspace/routes/<route>`, and the routes `request` and `close`. |
| `sessions.py` | The sessions: one virtual-server session for each card and user, dropped when idle. |
| `broker.py` | The database objects. They call `POST <API>/internal/plugin-broker/data/<data source>` with the call's token, and turn the answers into what the library expects (ClickHouse's JSON into rows, DuckDB's Arrow as base64). |
| `identity.py` | The plugin, the version and the version digest, computed from the package's files when the backend starts. |
| `requirements.txt` | What the image installs. |

The identity answer carries the digest of every file of the version, so an image built from anything else, or with a file changed, gets no calls until it is rebuilt from the approved package.

## Build and run

[`../deploy`](../deploy/README.md) builds the image, runs it and tests its isolation. It builds from the built package, `dist/perspective/<version>`, so that the files are the approved ones. The image installs `requirements.txt` as the hashed lock in `deploy/backend/requirements.txt` and runs `python -m uvicorn app:app --host 0.0.0.0 --port 8081` from the package's `backend/`. The backend finds the package, which holds `plugin.json`, in the parent of its directory, or in `PERSPECTIVE_PACKAGE`.

| Setting | Default | |
|---|---|---|
| `PERSPECTIVE_PACKAGE` | the parent directory | The package, for the identity answer. |
| `PERSPECTIVE_API` | `http://backend:8000` | The address of Workspace's API, for the broker. |
| `PERSPECTIVE_ORIGIN` | `http://localhost:1420` | The origin of the web app, which the API requires of every broker call. |

A deployment gives the container no privileges, a read-only root with a writable `/tmp`, no mounts from the deployment other than the package, and a network on which it reaches only the gateway that forwards its calls to the API. It needs no database address and no secret: the organization's data sources are reached through the API.

## Tests

```bash
pip install -r requirements-dev.txt
python -m pytest tests
```

The tests drive the routes the way the browser does, with a Perspective client whose transport is the route, and a stand-in for the broker that has the same request and answer. Behind it is the DuckDB web server of `../duckdb-server` and, with `PERSPECTIVE_TEST_CLICKHOUSE` set to the URL of a ClickHouse that the tests may change (`http://user:password@host:8123`), a real ClickHouse. Every view is compared with what Perspective's own in-memory engine gives for the same rows. Without the variable the ClickHouse tests are skipped.
