# Deploying the Perspective plugin's server side

The `virtual` widget runs on two things that a deployment provides: the plugin's own backend, which hosts Perspective's virtual servers, and the organization's data, which is a DuckDB web server and/or a ClickHouse. This directory builds and runs the first and the DuckDB web server, in the shape that [Run a plugin backend](https://workspace.finos.org/tutorials/plugins/run-a-plugin-backend) asks for, and `compose.yaml` is the working reference for it. A Kubernetes deployment gives each part below the same properties.

| Part | Image | Reaches | Is reached by |
|---|---|---|---|
| `perspective-backend` | [backend/Dockerfile](backend/Dockerfile): the approved package's `backend/` and the hashed [requirements](backend/requirements.txt) | only the gateway's port 8083 | only the gateway's port 8081 |
| `perspective-duckdb` | [duckdb/Dockerfile](duckdb/Dockerfile): [the DuckDB web server](../duckdb-server/README.md), `httpfs` and `aws` installed when the image is built, and the hashed [requirements](duckdb/requirements.txt) | the buckets it reads, through the `egress` network, and nothing else | only the gateway's port 8090 |
| `perspective-gateway` | nginx, configured by [gateway.conf](gateway.conf) | the backend, the DuckDB web server and the API's broker route | the API (8081 and 8090) and the backend (8083) |

The gateway passes the API's calls under `/.workspace/` to the backend (port 8081), the API's broker's `POST /query` and `POST /close` to the DuckDB web server (port 8090), and, from the backend, only `POST /internal/plugin-broker/data/duckdb` and `.../clickhouse` to the API (port 8083). Everything else answers 404, and other methods on those routes 403. The backend and the DuckDB web server run unprivileged on read-only root file systems with no capabilities, no privilege escalation, and limits on memory and processes. The backend has no mounts, and the DuckDB web server has two read-only ones, `/data` and `/config`, and a writable volume of memory in `/work` for the tables that it loads.

## Run it

Build the package (`npm run build` in `perspective/`), then, in this directory:

```bash
export PERSPECTIVE_VERSION=1.0.0
export PERSPECTIVE_ORIGIN=https://<the origin of the Workspace web app>
export WORKSPACE_NETWORK=<the Docker network of the Workspace stack>
docker compose up -d --build
```

| Setting | Default | |
|---|---|---|
| `PERSPECTIVE_VERSION` | required | The version of the built package. The image is built from `dist/perspective/<version>`. |
| `PERSPECTIVE_ORIGIN` | required | The origin of the web app, which the API requires of every broker call. |
| `WORKSPACE_NETWORK` | required | The existing network on which the API runs. The API's service name on it must be `backend`, as in Workspace's own Compose file, and otherwise `gateway.conf` names the API in its `proxy_pass` of port 8083. |
| `PERSPECTIVE_DATA_DIR` | `./data` | A directory mounted at `/data`, with the files that become tables. |
| `PERSPECTIVE_CONFIG_DIR` | `./config` | A directory mounted at `/config`, for the two files below. |
| `PERSPECTIVE_SOURCES`, `PERSPECTIVE_SECRETS` | empty | The paths, inside the container, of the sources and the secrets of [the DuckDB web server](../duckdb-server/README.md#the-data), for example `/config/sources.json`. |
| `PERSPECTIVE_WORK_SIZE` | `2g` | The size of the memory volume that holds the tables copied into the database. |

Mount the secrets file from the platform's secret store, not from a directory of the repository.

## Tell Workspace

1. **The API's environment.**

   ```
   WIDGET_PLUGIN_BACKENDS={"perspective": "http://perspective-gateway:8081"}
   WIDGET_PLUGIN_BACKEND_RATE_PER_USER=600/minute
   WIDGET_PLUGINS_PINS={"perspective@<version>": "<the version digest that plugin_check --digest prints>"}
   WIDGET_PLUGINS_REQUIRE_PINS=true
   ```

   The rate limit is raised because Perspective's protocol takes about a dozen round trips to open a card. Pin the digest of the built package, and give every API replica the same files. The backend's identity answer carries that digest, so an image built from other files gets no calls.

2. **The approval and the roles.** Approve and enable the plugin, grant the roles its widgets, and run **Check now** in its Backend section (`plugin check-backend perspective`).

3. **The data sources.** Add each database as a connection of the organization: for DuckDB, the address `http://perspective-gateway:8090` with no header; for ClickHouse, its HTTP address with the headers `X-ClickHouse-User` and `X-ClickHouse-Key`. Map the plugin's `duckdb` and `clickhouse` data sources to them (**Admin → Widgets → Plugin widgets**), and grant the roles that may read the data access to the connections. A user whose roles do not grant a connection reads nothing from it.

## A Perspective server

The `websocket` widget needs nothing of the above. Its card connects from the browser to the organization's own Perspective server, so the server's address is the only thing to tell Workspace: a superuser adds it to the plugin's `connect-src` (see [A Perspective server](../README.md#a-perspective-server)).

## Data in a bucket

The DuckDB web server reads tables and databases from a bucket. Put the URLs in the sources file and the credentials in the secrets file, as [its README](../duckdb-server/README.md#tables-and-databases-in-a-bucket) shows, and mount both at `/config`. The `egress` network is how the container reaches the bucket. In a deployment that restricts egress, allow the bucket's endpoint and nothing else for this one workload. Everything that a user who holds the connection can read is in the DuckDB web server, so give it only data that every role granted the connection may read, and use one connection and one server for each audience.

ClickHouse reads buckets natively, with its S3 engine and `s3()` table function, under the access of the ClickHouse user that the connection names.

## Test the shape

[tests/test_isolation.py](tests/test_isolation.py) starts this Compose file next to a stand-in for the API and checks what each part reaches and what the gateway forwards, that the backend's identity answer carries the digest of the built package, that the DuckDB web server answers through the gateway and refuses to read a file, and that the containers are unprivileged with read-only file systems and the limits above. It needs Docker, the built package and `pytest`:

```bash
python -m pytest tests
```
