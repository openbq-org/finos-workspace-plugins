# The DuckDB web server

The server that the plugin's `duckdb` data source needs. An organization admin maps the data source to a Workspace backend whose address is this server, and the plugin's own backend then sends Perspective's SQL to it through the API's broker, as the user whose roles grant that backend. The server is one small module, [duckdb_server.py](duckdb_server.py), and a deployment only sets its environment variables and starts it. [deploy/](../deploy/README.md) builds it into an image and runs it.

```bash
pip install -r requirements.txt
PERSPECTIVE_DATA=/path/to/data python -m uvicorn duckdb_server:app --host 127.0.0.1 --port 8091
```

## The routes

- `POST /query?session=<id>` with `{ "sql", "mode" }` runs one statement in the session's own DuckDB connection. `mode` is `execute` or `rows`, which answer `{ columns, dtypes, rows }`, or `arrow`, which answers `{ arrow }`, an Arrow stream in base64. The views that Perspective builds are temporary tables of that connection, so they live as long as the session. A statement that fails answers 400 with `{ "error": "<DuckDB's message>" }`, and a statement that runs for more than 25 seconds is interrupted.
- `POST /close?session=<id>` closes the session.
- A session is dropped after ten minutes without a statement, and at most 64 sessions are open.

## The data

The server builds one database when it first needs it. Every table of it is read-only to the sessions, and the sessions cannot read a file, a URL or a secret's value: external access is off and the configuration is locked. The data comes from three places, in this order of loading.

| Setting | Holds |
|---|---|
| `PERSPECTIVE_DATA` (default `/data`) | A directory. Every `.parquet`, `.csv`, `.json` and `.jsonl` file of it becomes a table named after the file, in lower case with every other character replaced by `_`, and it is copied into the database. |
| `PERSPECTIVE_SOURCES` | The path of a JSON file that names more tables and databases, below. |
| `PERSPECTIVE_SECRETS` | The path of a JSON file with DuckDB secrets, below, for the sources that need credentials. |
| `PERSPECTIVE_EXTENSIONS` | The directory with DuckDB's `httpfs` extension, and `aws` for the credential chain. The image installs both when it is built. The server never installs an extension. |

The tables are copied into a database file in the directory of `TMPDIR`, which a deployment gives a writable volume that holds all of them. DuckDB's own memory is limited to 1 GB, and a session that needs more spills there too.

### Tables and databases in a bucket

`PERSPECTIVE_SOURCES` is a JSON object with two lists, both optional:

```json
{
  "tables": [{ "name": "ticks", "url": "s3://<bucket>/ticks/*.parquet" }],
  "databases": [{ "name": "lake", "url": "s3://<bucket>/lake.duckdb" }]
}
```

- A **table** is read from the URL when the server loads its data, and copied into the database file, as the files of `PERSPECTIVE_DATA` are. The URL may hold a glob. The format is the URL's ending (`.parquet`, `.csv`, `.json`, `.jsonl`), or the entry's `format`. The table is as fresh as the last start.
- A **database** is a DuckDB database file in the bucket, attached read-only under its name, so its data stays in the bucket and DuckDB reads only the ranges that a query needs. Its tables are `lake.main.<table>` in the viewer. Perspective's DuckDB server needs a table, not a view, which every table of an attached database is. The URL is the only remote path that the sessions may open.

Any URL that DuckDB's `httpfs` reads works the same way, with a secret of the matching type.

### Credentials

`PERSPECTIVE_SECRETS` is a JSON list, and each entry is one DuckDB secret: its `name`, its `type` and the options of that type, exactly as [DuckDB's `CREATE SECRET`](https://duckdb.org/docs/stable/configuration/secrets_manager) takes them.

```json
[{ "name": "lake", "type": "s3", "key_id": "<access key id>", "secret": "<secret access key>", "region": "<region>", "scope": "s3://<bucket>" }]
```

An entry with `"provider": "credential_chain"` takes the credentials from the environment of the process, such as a role of the workload, and loads the `aws` extension. Mount the file from the platform's secret store. The server creates the secrets in memory when it starts. A session sees them only as `redacted` text, and cannot change what the server has already opened.

Both files are checked when the server loads: a name that is not an identifier, an unknown format or a table defined twice stops it.

## Tests

```bash
pip install -r requirements-dev.txt
python -m pytest tests
```

The tests check the answers, the sessions, what the sessions refuse, and the two files. With `PERSPECTIVE_TEST_S3` set to the URL of an S3-compatible server that the tests may write to (`http://host:9090`) and `PERSPECTIVE_TEST_EXTENSIONS` set to a directory that holds DuckDB's `httpfs` (`INSTALL httpfs` with `extension_directory` set to it), they also copy and attach data from a bucket, and check that nothing else of the bucket is readable.
