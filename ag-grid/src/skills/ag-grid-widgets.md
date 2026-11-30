# The AgGrid widgets

The AgGrid plugin has six widgets. Show the table in the chat; the others need a backend's widget, which the user adds to a dashboard. The file widget can also be added on its own and opened on a file, and the SQL widget added on its own runs on the organization's SQL database through the plugin's backend.

| Widget | Type | Shows | When it fits |
|---|---|---|---|
| `ag-grid/table` | `aggrid-table` | Rows a backend returns, or rows you give | Any list of records the user will want to sort, filter, group, pivot, chart, copy or export. This is the one you show in the chat. |
| `ag-grid/ssrm` | `aggrid-ssrm` | A large table paged, sorted, filtered, grouped and pivoted by the backend | Tables too big to send at once. The backend answers each request of the grid, or, for a widget that names a `table`, the plugin's backend runs it on the organization's SQL database. |
| `ag-grid/infinite` | `aggrid-infinite` | A long table that loads in blocks as the user scrolls | A backend that answers blocks of rows (startRow and endRow, offset and limit, or a grid state), without grouping. |
| `ag-grid/streaming` | `aggrid-streaming` | Rows kept current by a WebSocket that FINOS Workspace opens | A feed that changes while the user watches, such as prices or a trade tape. |
| `ag-grid/file` | `aggrid-file` | A CSV, TSV, JSON or Excel (.xlsx) file as a table | A file the backend sends, or one the user opens on the card. |
| `ag-grid/sql` | `aggrid-sql` | A SQL editor with completion, `{{name}}` parameters, and the result | A question about a backend's database, or the organization's, that the user will want to edit and rerun. |

## The table component

Use `ag-grid/table` to show rows in the conversation. The user can add the card to a dashboard as a widget that keeps its rows, so give it a clear name. For a handful of values, a table in your answer is enough.

```json
{
  "columnDefs": [
    { "field": "quarter", "headerName": "Quarter", "chartDataType": "category" },
    { "field": "revenue", "headerName": "Revenue", "type": "numericColumn", "chartDataType": "series" }
  ],
  "rowData": [
    { "quarter": "2026-Q1", "revenue": 124500 },
    { "quarter": "2026-Q2", "revenue": 98700 }
  ],
  "chartView": { "enabled": true, "chartType": "groupedColumn" }
}
```

- `rowData` is the rows: objects of strings, numbers, booleans or nulls. At most 1,000 rows, and a value at most 500 characters.
- `columnDefs` is optional. Leave it out and the columns are the keys of the rows, with numbers right-aligned and formatted. Give it when you want other headers (`headerName`), an order, a `width`, or `type: "numericColumn"` for a number that arrives as text.
- A `field` is the key of the row's value. Keys that are not in `columnDefs` are not shown.
- **A chart**: add `chartView: { enabled: true, chartType }` and mark one column `chartDataType: "category"` (the axis) and the value columns `"series"`. `chartType` is any chart type of AG Grid 34: `groupedColumn` (or `column`), `stackedColumn`, `normalizedColumn`, `groupedBar` (or `bar`), `stackedBar`, `normalizedBar`, `line`, `stackedLine`, `normalizedLine`, `area`, `stackedArea`, `normalizedArea`, `pie`, `donut`, `scatter`, `bubble`, `radarLine`, `radarArea`, `nightingale`, `radialColumn`, `radialBar`, `boxPlot`, `histogram`, `rangeBar`, `rangeArea`, `treemap`, `sunburst`, `heatmap`, `waterfall`, `funnel`, `coneFunnel`, `pyramid`, `columnLineCombo`, `areaColumnCombo` and `customCombo`, and the AG Charts Enterprise charts `candlestick` and `ohlc` (columns named `open`, `high`, `low`, `close` and a date or category column), `sankey` and `chord` (`from` and `to` texts and a `size` number) and `radialGauge` and `linearGauge` (the first row's first number column, on a scale up to a column named `max`, `limit` or `target`). On a dashboard widget, `chartType` may also be `mapShape`, `mapLine` or `mapMarker`, with `chartView.topology`, a GeoJSON FeatureCollection, and `chartView.topologyIdKey`, the feature property that holds the names the rows give (`name` by default); markers take `latitude` and `longitude` columns. The artifact opens as a chart of the supplied rows.

## Dashboard widget definitions

The `type` is the AgGrid type, and the widget's options go in `data["<type>"]`, such as `data["aggrid-table"]`.

- **Table and streaming** (`data["aggrid-table"]`, `data["aggrid-streaming"]`): `columnsDefs` with `field`, `headerName`, `formatterFn` (`int`, `none`, `percent`, `normalized`, `normalizedPercent`, `dateToYear`, `compact` for 45.00B), `decimalPlaces`, `prefix`, `suffix`, `renderFn` (`greenRed`, `columnColor` with `colorRules`, `titleCase`, `hoverCard`, `cellOnClick`, `showCellChange`), `sparkline`, `chartDataType`, `rowGroup`, `aggFunc`, `pivot`, `hide`, `pinned`, `width`. Table keys: `chartView` (`chartType`, `xLabel`, `yLabel`, `dateLabels`: `quarter` or `year`), `columnState` and `filterModel` (the layout a new card opens with), `transpose`, `showAll`, `emptyValue`, `enableFormulas`.
- **Click-through**: `renderFn: "cellOnClick"` with `renderFnParams: { actionType: "groupBy", groupBy: { paramName } }` writes the cell to a param of the widget, which must be declared in its `params`; give it `"show": false` to keep it off the card.
- Prefer a `sparkline` column or `chartView` over a separate chart widget when the numbers belong to the rows.
- **Server-side** (`aggrid-ssrm`): `POST`; each request's body is AG Grid's request (`startRow`, `endRow`, `sortModel`, `filterModel`, `rowGroupCols`, `groupKeys` and the rest), and the backend answers `{ rowData, rowCount }`. A request with no `startRow` asks for the columns. With `data["aggrid-ssrm"].table` (`trades`, or `schema.table`), the plugin's backend serves that table of the organization's SQL database instead, and the endpoint is not read.
- **Infinite** (`aggrid-infinite`): hidden block params (`offset` and `limit`, `startRow` and `endRow`, `sort`, `order`, `filterModel`) for a `GET` endpoint, or none for a `POST` endpoint that takes `{ startRow, endRow, sortModel, filterModel }` as the body.
- **SQL** (`aggrid-sql`): `POST`, with a `sql` (or `query`) body param; `data["aggrid-sql"].serverSide: true` pages the result on the server, with AG Grid's request in the body next to the query. A SQL widget with no `sql` body param, such as the card added on its own, runs its query on the organization's SQL database through the plugin's backend, which only reads.
- **Streaming**: `data.streamEndpoint` is the WebSocket; `wsRowIdColumn` or `wsRowIdColumns` identify rows. Messages are `{ op: "snapshot" | "upsert" | "remove" }` or plain rows.
- **File** (`aggrid-file`): the endpoint answers with the file itself (CSV, TSV, JSON, .xlsx or .parquet, named by `Content-Disposition`), or JSON that carries one.

## Rules

- Rows you loaded in the conversation: do not copy them into the call. Fill `rowData` from the loaded table with `sql` (SELECT only, up to 1,000 rows) or `from_table_id`, with `rows_key` set to `rowData`.
- Numbers as numbers, dates as ISO 8601 strings (`2026-01-31`).
- Name columns for the reader (`headerName`), not for the database.
- Sort the rows the way the question reads (the newest, the largest) before you send them; the user can re-sort, group and pivot.
- The grid follows the workspace's light or dark colours. Do not describe colours.
- Say what the rows show; do not repeat them in your answer.
- A user may paste cells from a grid ("Here are cells from a table on my dashboard"): answer about those cells.
