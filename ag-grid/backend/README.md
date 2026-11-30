# The AgGrid plugin's backend

The server-side code of the `ag-grid` plugin, which the package carries in its `backend/`
directory. Workspace never serves it to a browser. The person who deploys Workspace builds it into
an image, runs it as a restricted process of its own and lists it in `WIDGET_PLUGIN_BACKENDS`, as
[Run a plugin backend](https://workspace.finos.org/tutorials/plugins/run-a-plugin-backend) explains.
The API is its only caller. [The plugin's backend](../README.md#the-plugins-backend) in the
plugin's README describes the routes and the `sql` data source.

| File | |
|---|---|
| `app.py` | The application: `uvicorn app:app`. |
| `server.py` | The three requests of a plugin backend, `GET /.workspace/identity`, `GET /.workspace/health` and `POST /.workspace/routes/<route>`, and the routes `sql_schema` and `sql_query`. |
| `ssrm.py` | The routes `ssrm_columns` and `ssrm_rows`: AG Grid's server-side request as SQL over one table of the data source. |
| `broker.py` | Reads the `sql` data source: `POST <API>/internal/plugin-broker/data/sql` with the call's token. |
| `identity.py` | The plugin, the version and the version digest, computed from the package's files when the backend starts. |
| `requirements.txt` | What the image installs. |

The identity answer carries the digest of every file of the version, so an image built from
anything else, or with a file changed, gets no calls until it is rebuilt from the approved package.

## Build and run

Build the image from the built package, `dist/ag-grid/<version>`, so that its files are the
approved ones, with the Dockerfile in [`../deploy`](../deploy/Dockerfile):

```bash
docker build -f deploy/Dockerfile -t ag-grid-backend:<version> dist/ag-grid/<version>
```

The image runs `python -m uvicorn app:app --host 0.0.0.0 --port 8082` as an unprivileged user from
the package's `backend/`. It finds the package, which holds `plugin.json`, in `AG_GRID_PACKAGE`.

| Setting | Default | |
|---|---|---|
| `AG_GRID_PACKAGE` | the parent directory | The package, for the identity answer. |
| `AG_GRID_API` | `http://backend:8000` | The address of Workspace's API, for the broker. |
| `AG_GRID_ORIGIN` | `http://localhost:1420` | The origin of the web app, which the API requires of every broker call. |

A deployment gives the container no privileges, a read-only root, no mounts from the deployment,
and a network on which it reaches only the gateway that forwards its calls to the API. It needs no
database address and no secret: it reaches the organization's database through the API, with the
user's own access.

## Tests

```bash
pip install -r requirements-dev.txt
python -m pytest tests
```

The tests drive the routes the way the API does, with a stand-in for the broker that checks the
call token and the origin and answers the same way. Behind it, every server-side test runs on the
example backend's SQLite data source (`../example-backend/sqldb.py`), on DuckDB and, when
`AG_GRID_TEST_POSTGRES` holds a connection URL, on PostgreSQL, with the same 20,000 trades, and
every answer is compared with what the trades give in Python. CI runs them on PostgreSQL 19:

```bash
docker run -d --name aggrid-pg -p 127.0.0.1:5432:5432 -e POSTGRES_HOST_AUTH_METHOD=trust postgres:19
AG_GRID_TEST_POSTGRES=postgresql://postgres@localhost:5432/postgres python -m pytest tests
```

The tests replace the tables `trades` and `desks` of that database.
