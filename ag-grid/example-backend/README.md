# AgGrid example backend

An example data backend for the `ag-grid` plugin, with a widget of every type the plugin handles.
It is a Starlette app that a Workspace admin or user adds under **Connections**, like any data
backend. It is not a plugin backend (a package's `backend/`, which widgets call through
`core:backend:call` and Workspace runs behind `WIDGET_PLUGIN_BACKENDS`), and the plugin does not
depend on it: the package is built from `../src/` only, and Workspace's API calls this server for
the browser, as it calls any connection.

## OpenBQ's table examples

The examples of OpenBQ Workspace's AgGrid table page, as widgets of type `aggrid-table` with their
configuration in `data["aggrid-table"]` ([ag_table_chart.py](ag_table_chart.py)), in the category
*AgGrid table chart examples*.

| Route | Answers |
|---|---|
| `GET /ag-table-chart/assets`, `projects`, `time-series`, `regions`, `sparklines`, `profit-loss`, `companies`, `trades-by-desk`, `directory`, `quarterly` | The rows of one example each. |
| `GET /ag-table-chart/company?symbol=MSFT` | One company, for *Company detail*, which *Companies* sets through its `symbol` param. |
| `GET /ag-table-chart/live` | Prices that move every five seconds, for *Live prices* (`refetchInterval: 5000`, `showCellChange`). |

| Widget | Shows |
|---|---|
| Table widget | Rows only: columns, types and formats inferred |
| Table with column definitions | Header names and tooltips, data types, formats, widths, pinning, a hidden column |
| Table with render functions | `columnColor` rules, `greenRed`, `titleCase` |
| Table with hover card | A Markdown card filled from the cell's object |
| Table to chart | `chartView`: a column chart of TVL by asset |
| Table to time series | A line chart over dates, with the navigator and its mini chart |
| Chart with default ranges | `cellRangeCols`: a stacked area of two regions |
| Table with sparklines | Line and bar sparklines with their minimum and maximum points |
| Sparklines with custom formatters | `customFormatter` colours each bar by its value |
| Companies (cell clicks) | `cellOnClick`: `groupBy` a symbol through a hidden `symbol` param, `sendToAgent`, `openUrl` |
| Company detail | `transpose`: the company *Companies* names, one row per field |
| Live prices | `showCellChange`, by row id (`wsRowIdColumn`), refetched every five seconds |
| Quarterly revenue chart | `chartView` with a stacked line, `xLabel` and `yLabel`, `dateLabels: "quarter"` (Q1 2023), and a series column of money texts (`$83.4B`) charted as numbers |
| Company directory | `formatterFn: "compact"`, `emptyValue`, link cells, a long text in its tooltip, and bar sparklines of object points (`xKey`, `yKey`) with labels and tooltips |
| Grouped trades with a starting layout | `rowGroup` and `aggFunc` per column, a field with a dot (`eps.ttm`), Unix times read as dates, and `columnState` and `filterModel`: sorted by notional, notionals over 100,000 |

## The widget type examples

One example of each widget type ([grids.py](grids.py)), in the category *AgGrid widget types*.

| Widget | Type | Route | Shows |
|---|---|---|---|
| Positions, recalculated by the backend | `aggrid-table` | `POST /ag-grid/positions` | `gridEvents: ["cellValueChanged"]`: an edited quantity or price goes to the backend as the JSON body, with `core:data:query`, which answers with the book recalculated ([positions.py](positions.py)). A calculated column, *Notional at -20%*, and target prices written as `=` expressions. |
| Trades, server-side | `aggrid-ssrm` | `POST /ag-grid/trades/ssrm` | AG Grid's request as the whole body, as a backend written for it expects: 20,000 generated trades, paged, sorted, filtered (column filters or the Advanced Filter), grouped, aggregated and pivoted by the backend ([trades.py](trades.py)). The WebSocket `/ag-grid/trades/updates` sends server-side transactions that move prices. |
| Trades, infinite (request in the body) | `aggrid-infinite` | `POST /ag-grid/trades/infinite/state` | No block params: each block's `startRow`, `endRow`, `sortModel` and `filterModel` are the JSON body, answered with `rowData` and `rowCount`. |
| Trades, infinite (offset and limit) | `aggrid-infinite` | `GET /ag-grid/trades/infinite/rest` | Hidden `offset`, `limit`, `sort`, `order` and `filterModel` (the grid's filters as JSON) query params, answered with `items` and `total`. |
| Trades, infinite (skip and top) | `aggrid-infinite` | `GET /ag-grid/trades/infinite/list` | Hidden `skip` and `top` params, mapped with `requestParams`, answered with a plain list and no total: a short block ends the table. It takes no filter or sort, so the grid offers neither. |
| Live instruments | `aggrid-streaming` | `GET /ag-grid/instruments` | The first rows; the WebSocket `/ag-grid/instruments/stream` sends a snapshot, then price updates, new instruments and removals by row id ([instruments.py](instruments.py)). |
| Trade tape | `aggrid-streaming` | `GET /ag-grid/tape` | The WebSocket `/ag-grid/tape/stream` sends plain rows with no `op` and no id, one or a list at a time; the grid adds them on top (`streamNewestFirst`) and keeps the newest 200 (`maxStreamRows`). |
| Positions workbook | `aggrid-file` | `GET /ag-grid/files/positions.xlsx` | An `.xlsx` workbook written with the standard library's `zipfile` ([files.py](files.py)) and sent as the file itself: a title row above the header, dates, and a second sheet, *By desk*. `/ag-grid/files/positions` sends it as base64 in JSON. |
| Trades CSV | `aggrid-file` | `GET /ag-grid/files/trades.csv` | A CSV sent as the file itself; `/ag-grid/files/trades-csv` sends it as `{ "csv": ... }`. |
| Trades SQL | `aggrid-sql` | `POST /ag-grid/sql` | SQLite over the trades and desks ([sqldb.py](sqldb.py)), opened read-only, with an authorizer that allows one read, and a time limit. |
| Trades SQL, paged on the server | `aggrid-sql` | `POST /ag-grid/sql-pages` | `serverSide: true`: AG Grid's request in the body, next to the `sql` body param; the backend pages, sorts and filters the query as a subquery, with column names checked against the query's own and values bound as parameters. |

## The chart type examples

One example of each chart that AG Charts Enterprise draws and AG Grid does not integrate
([chart_types.py](chart_types.py)), in the category *AgGrid chart types*. Each is an
`aggrid-table` widget whose `chartView` opens on the chart, with its columns in
`cellRangeCols`.

| Widget | Chart | Route | Shows |
|---|---|---|---|
| Apple daily prices | `candlestick` | `GET /ag-grid/charts/apple-daily` | 90 trading days of open, high, low and close, and the volume. |
| Microsoft weekly prices | `ohlc` | `GET /ag-grid/charts/microsoft-weekly` | A year of weekly bars, each week's first open, highest high, lowest low and last close. |
| Notional from desks to regions | `sankey` | `GET /ag-grid/charts/desk-region-flows` | The 20,000 trades' notional by desk and the region they were booked in. |
| Notional between regions and currencies | `chord` | `GET /ag-grid/charts/region-currency-flows` | The same notional by region and currency. |
| Rates desk: limit used | `radialGauge` | `GET /ag-grid/charts/desk-limits` | Each desk's notional as a share of its limit; the gauge shows the first row, the Rates desk, on a scale to its `limit` column. |
| Value at risk against its limit | `linearGauge` | `GET /ag-grid/charts/desk-var` | Each desk's one-day value at risk and its limit. |
| Clients by country | `mapShape` | `GET /ag-grid/charts/clients-by-country` | Active clients per country, matched to the map by ISO code (`topologyIdKey: "iso3"`). |
| Settlement flows between financial centres | `mapLine` | `GET /ag-grid/charts/settlement-routes` | The settled notional on great-circle routes between nine financial centres, which the definition's `topology` adds to the map as lines. |
| Offices | `mapMarker` | `GET /ag-grid/charts/offices` | The nine offices at their coordinates, sized by headcount. |

The map is Natural Earth's 1:110m countries (public domain), as the npm package
[sane-topojson](https://www.npmjs.com/package/sane-topojson) 4.0.0 (MIT) ships it in TopoJSON.
[geo.py](geo.py) reads it from `../node_modules`, a devDependency of the plugin, and turns it into
the GeoJSON FeatureCollection that `chartView.topology` takes.

## Run it

Install the plugin's npm packages first, from `..`, for the world map:

```bash
npm ci --ignore-scripts
```

Then, here:

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn server:app --host 127.0.0.1 --port 7800
```

Add `http://localhost:7800` under Connections (`MODE=local` accepts `http://localhost:<port>`)
and put the widgets of the three categories on a dashboard. On macOS, Workspace's API container
reaches it through `host.docker.internal`; on Linux, listen on `0.0.0.0`.

## Test

```bash
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/python -m pytest -q tests
```

The tests check every widget's configuration and example endpoint response against the plugin's
`definition` and `response.schema` in `../src/plugin.json`. They also
check that the widgets that post their state declare it as a hidden body param, and they exercise
the edit event, the server-side requests with grouping, aggregation and pivot, the infinite
answers in their three shapes, the streams and the SQL guard.
