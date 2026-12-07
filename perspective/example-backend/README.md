# Perspective example data backend

An example of the data that the `perspective` plugin's widgets draw. It is a Starlette app that a Workspace admin or user adds under **Connections**: its `widgets.json` declares one widget of each kind, its routes answer the types that read their data from the connection, It is not the plugin's backend. That is the package's own [`backend/`](../backend/README.md), which Workspace runs as a restricted process of its own and which answers for the `virtual` widget, and the data that the two tick widgets read is in the databases of the organization, as [Deploying](../deploy/README.md) describes.

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn server:app --host 127.0.0.1 --port 7810
```

Then add `http://localhost:7810` under **Connections**. A Workspace that runs in Docker reaches it as `http://host.docker.internal:7810`, and the process must listen on `0.0.0.0` then.

## Widgets

| Widget | Type | Route | Shows |
|---|---|---|---|
| Trades by sector | `perspective` | `GET /perspective/trades` | 400 trades and the ten securities they trade, as two tables and a left join, grouped by sector and symbol. |
| Notional by desk | `perspective` | `GET /perspective/trades` | The same answer as a bar chart of notional by desk, split by side. |
| Trade blotter | `perspective` | `GET /perspective/trades` | The trades sorted by time, with the computed column `fee`. |
| Trades of the selection | `perspective` | `POST /perspective/trades/selected` | The trades that match the body parameter `selection`, which another card writes with *Use as dashboard filter*. |
| Live watchlist | `perspective-streaming` | `GET /perspective/quotes`, WebSocket `/perspective/quotes/stream` | Ten quotes keyed by symbol. Four of them change every half second, and every twelve ticks a symbol leaves the watchlist and one joins. |
| Live order flow | `perspective-streaming` | `GET /perspective/orders`, WebSocket `/perspective/orders/stream` | About 20,000 orders in the table `orders` (keyed by `order_id`) and the last 20,000 executions in the table `executions` (a rolling window). Every 250 ms about 90 orders fill, and each fill adds an execution; new orders arrive and filled ones leave. The card shows the orders as a blotter, and the sidebar adds panels over both tables. |
| Trades on a Perspective server | `perspective-websocket` | `GET /perspective/server`, WebSocket `/perspective/ws` | A real `perspective-python` server inside this app: the table `trades` (400 trades, then three more every second) is hosted by Perspective's own server, and the card's client talks to it over the WebSocket. The endpoint answers the address with a token for the user in `X-Workspace-User`, which the socket checks, and the token lives ten minutes. Set `PERSPECTIVE_SERVER_URL` to the address that the browser reaches (default `ws://localhost:7810`) and `PERSPECTIVE_SERVER_KEY` to keep tokens valid across restarts. A superuser has to allow that address in `connect-src` ([A Perspective server](../README.md#a-perspective-server)). |
| Tick history, in DuckDB | `perspective-virtual` | `GET /perspective/ticks` | Two million ticks in the table `data.ticks` of the [DuckDB web server](../duckdb-server/README.md). The endpoint answers nothing that the widget reads. |
| Tick history, in ClickHouse | `perspective-virtual` | `GET /perspective/ticks` | The same ticks in the table `ticks` of a ClickHouse. |

## What the agent reads

No widget sets `raw`. The cards hand the AI agent their rows and their view themselves, so the agent reads what each card holds: the trades and the join, the live quotes and orders, the trades on the Perspective server, and the rows of the tick history's current view. The parameter `selection` of *Trades of the selection* describes its JSON format, so the agent can set it.

## The data of the server-side widgets

The two tick widgets read data that the plugin's backend reaches through the organization's data sources. `make_ticks.py` writes the table, as a Parquet file:

```bash
.venv/bin/python make_ticks.py /path/to/data
```

It writes `ticks.parquet` with two million ticks of the ten securities, from 5 January 2026, 14:30 UTC, one every nine seconds.

- **DuckDB.** Give that directory to the [DuckDB web server](../duckdb-server/README.md) as `PERSPECTIVE_DATA`, which loads `ticks.parquet` as the table `ticks` in the catalog `data`, so the ticks are `data.ticks`.
- **ClickHouse.** Create the table and load the file, as a user that may also create and drop views in the database, and add the ClickHouse's HTTP address as a connection, with the user and the password as the headers `X-ClickHouse-User` and `X-ClickHouse-Key`:

  ```sql
  CREATE TABLE ticks (tick_id Int32, symbol String, exchange String, side String, size Int32, price Float64, notional Float64, traded_at DateTime, trade_date Date) ENGINE = MergeTree ORDER BY tick_id;
  INSERT INTO ticks FROM INFILE 'ticks.parquet' FORMAT Parquet;
  ```

Then, as an organization admin, map the plugin's data sources under **Admin → Widgets → Plugin widgets**: `duckdb` to a connection whose address is the DuckDB web server, and `clickhouse` to the ClickHouse connection, and grant the roles access to both connections.

## Tests

```bash
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/python -m pytest tests
```

The tests check that every widget's definition is valid for the type's schema in `../src/plugin.json`, and that the generator writes the table the widgets name.
