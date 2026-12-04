# Perspective

Widgets for FINOS Workspace that draw a backend's tables with [Perspective](https://perspective-dev.github.io/guide/): a data grid with pivots, sorting, filters, computed and window columns, 16 chart types, joins between tables and several panels in one card. The engine is Perspective's WebAssembly build, which runs in a Web Worker inside the plugin's frame, so the data never leaves the browser unless the widget is one of the server types.

| Widget | Handles | Data |
|---|---|---|
| `table` | `perspective` | The endpoint's JSON: one table, or several tables with joins. |
| `streaming` | `perspective-streaming` | The endpoint's first rows, then the messages of the WebSocket that Workspace opens for `data.streamEndpoint`. |
| `virtual` | `perspective-virtual` | A table that stays in a DuckDB or a ClickHouse. The plugin's own backend hosts Perspective's virtual servers for it and reads the organization's data source for the user, so it needs that backend (see [The plugin's backend](#the-plugins-backend)). |
| `websocket` | `perspective-websocket` | The tables of a Perspective server that the organization runs. Perspective's own client in the frame talks to it over a WebSocket, so a server that already works for Perspective users works here (see [A Perspective server](#a-perspective-server)). |

The `table` widget also has an artifact, so the AI agent can show rows it holds under its answer and the user can add them to a dashboard.

## Build and test

```bash
npm ci --ignore-scripts
npm run build
npm test
npm run verify
```

`npm run build` writes `dist/perspective/<version>/` and prints its checksum and version digest. It fails when the bundle or the engine's worker contains `eval` or `new Function`, because the frame's policy blocks both. `npm run verify` checks the package as Workspace's discovery does. `npm run install:workspace` copies it into a plugins directory, and `npm run dev:workspace` mirrors a build into a development version (`../scripts/`).

`npm run schema` writes the definitions and the skill from `src/plugins.meta.json`, and `npm run schema:probe` writes that file from the plugins that the viewer registers, which needs the same Chromium as the end-to-end tests. `npm run e2e` loads the built package in Chromium, in a page with the frame's policy and a stand-in for the host, and runs the widgets against the engine. It needs Playwright's Chromium (`npx playwright install chromium`, or `E2E_CHROMIUM` with the path of one). Two of its files need more:

- `backend.spec.mjs` needs `E2E_EXAMPLE_BACKEND`, the URL of the [example backend](example-backend/README.md).
- `workspace.spec.mjs` also needs `E2E_USER_EMAIL`, `E2E_USER_PASSWORD`, `E2E_BASE_URL` and `E2E_API_URL` of a stack where the plugin is approved and enabled and its backend runs and is listed in `WIDGET_PLUGIN_BACKENDS`, `E2E_CLICKHOUSE_URL` (with `E2E_CLICKHOUSE_USER` and `E2E_CLICKHOUSE_PASSWORD`) of a ClickHouse that holds the table `ticks`, as the API reaches it, `E2E_DUCKDB_URL` of a DuckDB web server that holds the table `data.ticks`, as the API reaches it, and `E2E_BACKEND_HOST` if the stack reaches the example backend under another name than `host.docker.internal`. The spec creates the connections, maps the data sources, grants a role and removes all of it again. Its agent case also needs `E2E_AGENT_URL`, the address of the stack's agent with a model that calls tools: it asks the agent one question about each kind of card in the chat and compares the answer with the example backend's rows.

The plugin's backend has its own tests in `backend/`, the DuckDB web server has its own in `duckdb-server/`, and the example backend has its own in `example-backend/`. They run in a Python 3.14 environment with `pip install -r requirements-dev.txt` and `python -m pytest tests`, and `deploy/tests` checks the deployed shape ([Deploying](deploy/README.md)). The backend's tests drive the routes with Perspective's own client and compare every view with what Perspective's in-memory engine gives for the same rows, against the DuckDB web server and, when `PERSPECTIVE_TEST_CLICKHOUSE` is the URL of a ClickHouse that the tests may change (`http://user:password@host:8123`), against ClickHouse too.

## What a backend returns

A widget declares one of the types in its `widgets.json`, with the starting view in `data["<type>"]`:

```json
{
  "trades_by_sector": {
    "name": "Trades by sector",
    "category": "Markets",
    "type": "perspective",
    "endpoint": "/trades",
    "data": { "perspective": { "table": "trades_by_security", "plugin": "Datagrid", "group_by": ["sector"], "columns": ["notional"] } }
  }
}
```

### One table

The endpoint returns rows as a list of objects, an object of columns, pandas' `split` form, or `{ "rows": ..., "schema": ..., "index": ..., "limit": ... }`. The card names the table `data`.

A column's type is read from its values: whole numbers become `integer` (a 32-bit integer; larger ones and fractions become `float`), `true` and `false` become `boolean`, ISO 8601 text becomes `date` or `datetime`, and the rest is `string`. A column whose values happen to be whole numbers but should be `float`, such as an amount, is declared in `schema`. Perspective cannot change a column's type later.

A nested object becomes columns named `parent.child`, and an array in a cell becomes its JSON text.

`index` names the key column (or a list of them). A table with an index replaces the row that has the same key when a row arrives again, and the streaming widget can remove rows by key. `limit` keeps the newest rows of an append-only table. A table has an index or a limit, never both.

### Several tables and joins

```json
{
  "tables": {
    "trades": { "rows": [], "index": "trade_id", "schema": { "notional": "float" } },
    "securities": { "rows": [] }
  },
  "joins": [ { "name": "trades_by_security", "left": "trades", "right": "securities", "on": "symbol", "join_type": "left" } ]
}
```

Every table and every join is a table the card's panels can show. A join is read-only and follows both of its sources; `join_type` is `inner` (the default), `left` or `outer`, and `right_on` names the key column of the right table when it has another name. The definition can carry the same `tables` and `joins`.

When a refresh brings a table with other columns, the card builds the table again, joins included, and applies the saved view without the columns that no longer exist. A table that is gone takes only its panels with it.

### A feed

The first answer has the shape of the table widget. `data.streamEndpoint` is the path of a WebSocket that sends JSON messages:

| Message | Effect |
|---|---|
| `{ "op": "snapshot", "rows": [] }` | Replaces the rows of the table. |
| `{ "op": "upsert", "rows": [] }` | Adds rows, or replaces the rows with the same key when the table has an index. A row may carry only some columns. |
| `{ "op": "remove", "ids": [] }` | Removes rows by key. The table needs an index. |

Each message may carry `"table": "<name>"`; without it the message is for `data`. A table that does not exist yet is created from the first snapshot or upsert that names it. Messages are applied in batches every 150 ms.

### A table in a database

The `virtual` widget keeps its table in a DuckDB or a ClickHouse and draws only the rows it shows. Perspective's own virtual server turns every view that the viewer builds into SQL, the database runs it, and only the visible window comes back. The connection's `widgets.json` declares the widget, and the endpoint it names answers nothing that the widget reads:

```json
{
  "tick_history": {
    "name": "Tick history",
    "category": "Markets",
    "type": "perspective-virtual",
    "endpoint": "/perspective/ticks",
    "data": { "perspective-virtual": { "engine": "duckdb", "table": "data.ticks", "plugin": "Datagrid", "columns": ["traded_at", "symbol", "price"] } }
  }
}
```

`engine` is `duckdb` or `clickhouse`, and `table` is the table of the first panel, named as the database names it: `catalog.table` in DuckDB, `table` or `database.table` in ClickHouse. The viewer lists every table the database shows to its user and lets the user build panels over any of them.

### A Perspective server

The `websocket` widget shows the tables of a Perspective server, which is what people who already use Perspective run: a `perspective-python` or Node server with its tables hosted, as [Perspective's own guide](https://perspective-dev.github.io/guide/) describes. The card is Perspective's viewer with Perspective's own client, which opens a WebSocket from the frame to the server and speaks the protocol of the library in both directions, so the server keeps the tables, their `index` and `limit`, and decides when they change, and every update reaches the card as it does in any Perspective page. The endpoint that the widget names does not carry the table. It answers the address of the server for the user who asks:

```json
{
  "trades_on_the_server": {
    "name": "Trades on the server",
    "category": "Markets",
    "type": "perspective-websocket",
    "endpoint": "/perspective/server",
    "data": { "perspective-websocket": { "table": "trades", "plugin": "Datagrid" } }
  }
}
```

The endpoint answers `{ "url": "wss://<host>/ws?token=<token>" }`. Workspace's API sends the request, with the user's identity headers, and only for a user whose roles grant the connection, so the server issues the token for that user, with the lifetime and the scope that it chooses, and the browser holds nothing else. `table` is optional: the card shows the first table that the server hosts when it is absent, and the viewer lists every hosted table. [example-backend/perspective_server.py](example-backend/perspective_server.py) is a server of this kind, with the endpoint, a check of the token on the socket, a hosted table and a feed of new trades.

- **The policy.** The frame has no network until `connect-src` names the server, and the manifest cannot know where an organization runs it. A superuser adds the address to the plugin's policy, which replaces the directive's list, so the list keeps `blob:`: `plugin override perspective --csp-file policy.json` with `{ "connect-src": ["blob:", "wss://<host>"] }`, or the same in the override editor. An address that is not `wss://` with a name, such as `ws://localhost:7810` of a stack on your own machine, needs the confirmations `insecure-scheme` and `private-host`. The review rates a host in `connect-src` as high risk, as it should: the frame can send the card's data to that server. A card whose server the policy does not allow says which address to add.
- **The server's own access control.** Perspective's reference handlers have no authentication, authorization, origin check or rate limit, and the server's Security notes say so. The frame's origin is opaque, so the server sees `Origin: null` and no cookie, and the token is the way in. The token is in the address, so the browser can see it: give it a short life.
- **A connection that drops.** The card shows *Disconnected, retrying* and connects again with growing waits, up to 15 seconds, with the newest address. Perspective's client resumes the views that the card had. A token that has expired is replaced when the user refreshes the widget, because the card reads the endpoint again then.
- **A browser on a public page and a server on a private address.** Chromium's local network access checks can block a public page's connection to a private address (the error is `ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS`), which concerns a Workspace that is served from the internet and a server on a private network.
- **Where the server is.** The browser connects to the server directly, because Workspace's API relays only JSON, so the server must be reachable from the user's browser.

## How the data gets there

The plugin declares two data sources, `duckdb` and `clickhouse`. An administrator of an organization maps each one to one of the organization's own backends (**Admin → Widgets → Plugin widgets**, or `PUT /admin/plugins/perspective` with `data_sources`) and grants roles access to that backend and to the plugin's widgets. The plugin holds no credential and no address. Workspace's API reads the data source for the user, so a user whose roles do not grant the backend reads nothing, and the backend's own credentials, which are the `endpointHeaders` of the backend, are added by the API.

| Data source | The backend is | The backend must |
|---|---|---|
| `duckdb` | A web server in front of DuckDB. | Answer `POST /query?session=<id>` with `{ "sql", "mode" }` and `POST /close?session=<id>`, holding one DuckDB connection for each session. [The DuckDB web server](duckdb-server/README.md) is that, with local files and buckets as its data. |
| `clickhouse` | ClickHouse's own HTTP interface. | Let its user read the tables and create and drop views in its database. Nothing else is needed: the backend is the ClickHouse's address, with the user and the password as the header values `X-ClickHouse-User` and `X-ClickHouse-Key`. |

The plugin sends SQL, and the database answers it as the user that the backend names. Access finer than the backend, such as one table for one role, is therefore the database's to enforce. Workspace's roles grant the backend.

## The plugin's backend

The package has a `backend/` directory, which Workspace never serves to a browser. The person who deploys Workspace builds it into an image, runs it as a restricted process of its own and lists it in `WIDGET_PLUGIN_BACKENDS`, as [Run a plugin backend](https://workspace.finos.org/tutorials/plugins/run-a-plugin-backend) explains. [Deploying](deploy/README.md) has the images, the gateway, the Compose file and the settings for this plugin. Workspace's API is its only caller, and it routes nothing to a backend whose `GET /.workspace/identity` answer does not carry the approved version's digest.

The backend hosts Perspective's own virtual servers, `DuckDBVirtualServer` and `ClickhouseVirtualServer` of `perspective-python`, unchanged. The plugin adds the two things that Workspace needs: the database object that each of them takes, which sends SQL through the API's broker to the mapped backend, and a session for each card. Two routes carry the protocol of Perspective's client:

| Route | Arguments | Does |
|---|---|---|
| `request` | `engine`, `session`, `messages`, and `features` and `page_size` from the widget's definition | Hands the list of messages (a JSON list of at most 64 base64 strings of at most 32,768 characters in all) to the card's virtual-server session, and answers with `{ "messages": [...] }`. |
| `close` | `engine`, `session` | Closes the session, which drops the views that the card made. |

The card is a standard Perspective client whose transport is `core:backend:call`. It sends the messages that wait for their turn in one call, and the API's limit on calls is therefore the number of round trips, not of messages.

- **What a view can be.** Whatever the library's virtual server offers for the engine: group by, sort (also by an aggregate, at every level), filters, aggregates, computed columns (expressions) and window columns. DuckDB also pivots with split by, and offers expand and collapse. The viewer hides what the engine cannot do. The rollup mode *total* is the exception: perspective-python 5.10.0 generates SQL for it that both DuckDB and ClickHouse reject, and the tests keep that failure on record.
- **Sessions.** The backend keeps one session for each card, apart for each user, and drops it after five minutes without a call, or at most 64 together. A DuckDB web server's session holds the views of a card as temporary tables of its own connection. ClickHouse's views are views of its database, so a browser that closes without the card's teardown leaves its views behind. They are named with random ids. Give the ClickHouse user a database of its own, and drop what is old:

  ```sql
  SELECT concat('DROP VIEW ', name) FROM system.tables
  WHERE database = currentDatabase() AND engine = 'View' AND match(name, '^[A-Za-z0-9_-]{21}$') AND metadata_modification_time < now() - INTERVAL 1 DAY
  ```
- **Settings.** The backend reads the API's address and the web app's origin, which the API requires of every broker call, from `PERSPECTIVE_API` (default `http://backend:8000`) and `PERSPECTIVE_ORIGIN` (default `http://localhost:1420`). The settings that ClickHouse needs to read the library's SQL correctly (`prefer_column_name_to_alias`) travel with each request.
- **What `features` and `pageSize` limit.** The card sends them with its calls, and the backend narrows what the library's virtual server offers and cuts the windows it returns. They shape the card. They do not protect the data: a user who calls the route with other values reaches whatever the connection's database user may read, so the database's own access is what protects it.
- **Limits.** The API allows one user 60 backend calls a minute by default (`WIDGET_PLUGIN_BACKEND_RATE_PER_USER`), and Perspective's protocol takes about a dozen round trips to open a card and a few for each change, so a deployment that uses this widget raises the setting, for example to `600/minute`. The card keeps to the frame's own limit of two calls a second with bursts of ten, waits when the API answers `rate_limited`, and tries again. A call may take 30 seconds and its answer may hold 5 MiB.
- **What it logs.** The route, the time and the first characters of the pseudonym, never a message, a statement or a value.

## The definition

`data["<type>"]` is a starting view. Every key is optional:

| Key | Meaning |
|---|---|
| `plugin` | `Datagrid`, `Summary`, or a chart: `Y Bar`, `X Bar`, `Y Line`, `Y Scatter`, `Y Area`, `X/Y Scatter`, `X/Y Line`, `Density`, `Treemap`, `Sunburst`, `Heatmap`, `Candlestick`, `OHLC`, `Map Scatter`, `Map Line`, `Map Density`. |
| `table` | The table or join the panel shows. The first table when absent. |
| `columns`, `group_by`, `split_by`, `sort`, `filter`, `filter_op`, `expressions`, `aggregates`, `windows`, `group_rollup_mode`, `split_rollup_mode`, `group_by_depth` | Perspective's view configuration. |
| `plugin_config` | The options of the plugin, as one flat object, such as `{ "include_zero": false }` for `Y Bar` or `{ "row_height": 26 }` for `Datagrid`. |
| `title`, `theme`, `settings` | The panel's title, the theme by name, and whether the sidebar starts open. |
| `schema`, `index`, `limit`, `tables`, `joins` | The table options above (`table` and `streaming` only). |
| `engine`, `table`, `pageSize`, `features` | `virtual` only; `engine` and `table` are required there. `engine` is the kind of database (`duckdb` or `clickhouse`). `pageSize` (10 to 2000) is the most rows the server returns for one window of a view: a request for more, such as an export of the whole view, is cut to it. `features` narrows what the viewer offers, with the names of the library's own `Features`: `group_by`, `split_by`, `sort`, `expressions`, `on_update`, `view_derivations`, `expand_collapse` and `update` as `true` or `false`, `group_rollup_mode` (`rollup`, `flat`, `total`) and `split_rollup_mode` (`flat`, `rollup`) as lists, and `filter_ops`, `aggregates` and `window_aggregates` as a list of names for each column type. A key that is absent keeps what the database's virtual server offers, and nothing can be added to it, so `{ "group_rollup_mode": ["rollup", "flat"] }` removes the rollup mode *total*, which the library cannot run, and `{ "expressions": false }` removes computed columns. |

## The view the user and the agent share

The card saves its view in the setting `view`, a JSON string of at most 24,000 characters in the form that Perspective's `saveWorkspace()` writes: the panels, their layout, derived tables, master panels, global filters and colors. It writes the setting a short moment after the user changes the view in the sidebar, and applies it when the setting changes, whoever changed it. Only a change of the user's writes the setting; a card that has not been touched keeps following its definition.

The AI agent reads and writes the same setting with `read_widget` and `update_widget`, in this form or in the short form of one panel's keys. The skill `perspective` teaches the agent the keys, the roles of the columns in each chart, and the limits. A view that cannot be applied is checked first, and the card keeps its last view, tells the user why and gives the reason to the agent in its context.

A view that is too large loses its column styles, then its plugin settings, and is not saved at all if it is still too large.

## What the agent reads

The AI agent reads a card through Workspace, with `get_widget_data` in the chat or through the MCP companion. For a card on the dashboard, Workspace asks the card itself:

- `copilotRows` hands the agent the card's rows, which it loads as a table that it queries with SQL. A `perspective`, `perspective-streaming` or `perspective-websocket` card gives every row of the table that its main panel shows, as the engine holds it at that moment, so a streaming card gives the rows with the ticks applied and a server card gives the server's rows. A `perspective-virtual` card gives the rows of its current view, because its table stays in the database: one row for each group when the view is grouped, with the groups as columns, or the visible window when it is not. Dates and times are ISO text. At most 200,000 rows and 24 MiB are given.
- `copilotContext` tells the agent each table's name, columns, row count and a sample, the panels, and the current view, so the agent writes a view with columns that exist.

A widget whose `widgets.json` sets `raw` turns both off: the agent then gets the rows that the backend answers to `raw=true` instead, and the card has a button that shows those rows. The plugin shows them in a plain grid of Perspective, without reading or writing the card's saved view. It knows that it is showing rows when a `perspective-virtual` or `perspective-websocket` card gets a list, or when another type gets a list and its definition names a `table` other than `data`. A card without `raw` gives the agent more, so the example backend sets it on no widget.

The agent changes a card with `update_widget`, writing the setting `view` (see [The view the user and the agent share](#the-view-the-user-and-the-agent-share)), and the skill `perspective` teaches it the keys. A widget with the parameter `selection` narrows its rows on the backend, and the agent sets it with `data_args`. `disableRetrievalForCopilot` keeps a widget away from the agent.

## Card actions, exports and commands

| Action | Does |
|---|---|
| Settings sidebar | Opens and closes Perspective's sidebar. |
| Create static widget | Adds a card with the rows that the card holds now and its view (`table` and `streaming`). |
| Reset view | Forgets the saved view and goes back to the definition. |
| Copy CSV, Copy view JSON | Put the view's rows or the saved view on the clipboard. |

### What each plugin takes

The definition is not one list of keys. Each plugin has its own option in the schema, chosen by the name in `plugin` (the grid when `plugin` is absent), and the option fixes what that plugin accepts:

- **`columns`** are a list of column names for the grid, `Summary` and a chart with one slot. A chart with several slots takes an object by slot name instead: `X Axis`, `Y Axis`, `Color`, `Size`, `Label` and `Tooltip` for `X/Y Scatter`, `Open`, `Close`, `High`, `Low` and `Tooltip` for `Candlestick`, and so on. `Tooltip` takes a list of columns, every other slot takes one column, and a slot that is left out stays empty. The slots a plugin needs are required (`X Axis` and `Y Axis` for `X/Y Scatter`, `Longitude` and `Latitude` for the map charts). The card turns this object into the viewer's list of columns and back, so the saved view has the same form.
- **`group_rollup_mode` and `split_rollup_mode`** take the modes the plugin supports. Every chart is `flat` only, `Summary` groups as `total` only, and the grid takes all three.
- **`plugin_config`** is closed: only the options of that plugin, each with its type, range and default. An option of another plugin, an unknown key or a value out of range is refused. Perspective's own viewer refuses a bad value of some enumerated options, such as the grid's `edit_mode`, and it keeps an unknown key, a number out of range and an alignment it does not know, so the schema is what catches those.
- **`group_by` and `split_by`** are described by the role they have in the chart, such as the hierarchy of a `Treemap` or the X axis of a `Y Bar`.

The skill's table of the roles of the columns lists the plugins and their options, and both are generated from what the plugins declare about themselves, never typed by hand. `src/definitions.json` and the skill's chart section are rewritten by `npm run schema` from `src/plugins.meta.json`, which `npm run schema:probe` writes from the plugins in Chromium, and from `schema/properties.json`, which holds the keys that every plugin shares. The build merges the definitions into the manifest and writes it without indentation, because a manifest may be at most 256 KiB, and the four definitions with their options are about 140 KiB. A test of the build fails when they differ, and when a new Perspective version changes a plugin, `e2e/plugins.spec.mjs` fails until the file is probed again.

The card's Export offers CSV, all rows as CSV, JSON, NDJSON, Arrow, HTML, the view's configuration, and, for a chart, a PNG. The right-click menu has *Copy value*, *Copy row as JSON*, *Open link* for cells that hold a link, and *Use as dashboard filter* for a widget whose `widgets.json` declares a body parameter `selection`: the card then writes `{ "filters": [[column, operator, value]] }` to it when the user selects rows or picks the command.

## Policy and permissions

The package asks the frame for `script-src 'wasm-unsafe-eval'`, which the engine's WebAssembly needs, and `connect-src blob:`, which its worker needs. Both read the package's own files. It asks for `img-src https://tile.openstreetmap.org https://tiles.versatiles.org` for the basemaps of the three map charts; an administrator who removes both leaves the maps without a basemap. No other host is reachable from the frame, and the package has no proxies and no secrets. Its server side is the plugin's backend, which reads the data sources `duckdb` and `clickhouse` for the user, and it learns the anonymous id of the user (`identity: "pseudonymous"`), with which it keeps the sessions of different users apart.

Each widget also asks for the permissions of its buttons, menu, exports, clipboard, downloads, links, presets and parameters, `core:data:stream` (`streaming`), `core:backend:call` and `core:data:read` for the rows of a widget that sets `raw` (`virtual`), or only `core:data:read` for the address (`websocket`), and `core:dashboard:add-widget` (`table` and `streaming`).

The `websocket` widget needs a `connect-src` entry for each server, which a superuser adds (see [A Perspective server](#a-perspective-server)).

## Versions

Perspective's minor releases may change its API and its saved configuration, so every `@perspective-dev/*` package is pinned to one release. A new minor release is a new plugin version: change the pins, run `npm test` and `npm run e2e`, and check that views saved by the old release still apply (`migrate` in `@perspective-dev/client` upgrades them).
