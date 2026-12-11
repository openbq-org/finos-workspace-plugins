# AgGrid widgets for Workspace

A Workspace widget plugin with six widgets built on [AG Grid](https://www.ag-grid.com/)
Enterprise 34.3 and AG Charts Enterprise 12.3. Each widget handles its own widget type, and
each one gets its rows from its widget's endpoint in `widgets.json`. The server-side and SQL
widgets can instead read the organization's SQL database through the plugin's own backend
([The plugin's backend](#the-plugins-backend)).

| Widget | Type | Row model | What it is for |
|---|---|---|---|
| `table` | `aggrid-table` | Client-side | The rows a backend returns, with formats, render functions, hover cards, sparklines, cell clicks and the table-to-chart view. |
| `ssrm` | `aggrid-ssrm` | Server-side | A large table that the backend pages, sorts, filters, groups, aggregates and pivots. Each request of the grid is a POST to the endpoint, or, when the definition names a `table`, a query that the plugin's backend runs on the organization's SQL database. |
| `infinite` | `aggrid-infinite` | Infinite | A long table that loads in blocks as the user scrolls, from a backend that answers `startRow` and `endRow`, `offset` and `limit`, or the request as a POST body. |
| `streaming` | `aggrid-streaming` | Client-side | A table kept current by a WebSocket that Workspace opens, which updates rows, inserts new ones and removes them. |
| `file` | `aggrid-file` | Client-side | A CSV, TSV, JSON, Excel (.xlsx) or Parquet file, from the endpoint or the user's computer, as a table. |
| `sql` | `aggrid-sql` | Client-side or server-side | A SQL editor with completion for the backend's database and `{{name}}` parameters, with the result in a grid, or paged on the server. Added on its own from Add widget, it runs on the organization's SQL database through the plugin's backend. |

Nothing in the plugin imports Workspace code. It talks to Workspace only through the widget plugin
contract: `plugin.json`, the AFM module in `entry.js`, traits and host commands. The same built
package serves FINOS Workspace and BQ Workspace.

## What every widget has

- **AG Grid Enterprise.** The side bar has the Columns panel and AG Grid 34's Filters tool panel,
  where the user adds a filter per column and reads each filter's summary
  (`enableFilterHandlers: true`, which the panel requires). Cells can be selected
  as ranges, and the status bar shows the row count and the aggregation of the selected cells.
  Integrated charts are on: a selected range is charted from the context menu.
- **Grouping, aggregation and pivot.** Open **Columns** and turn on **Pivot Mode** to use the
  native row groups, values and column labels. The table and streaming
  widgets group in the browser. The server-side widget sends the grouping to the backend. The
  infinite widget has no grouping, because AG Grid's infinite row model does not group.
- **The backend's grid options.** An answer's `gridOptions` are passed to AG Grid as they are, and
  they replace the plugin's defaults. That includes `defaultColDef`, `sideBar`, `statusBar`,
  `rowSelection`, `pagination` and any other option of AG Grid 34.
- **Themes.** The grid's base theme is one of AG Grid's four, `balham` (small type and the
  default), `quartz`, `alpine` or `material`, or the plugin's `compact`: Alpine with 12px type,
  30px rows, no column lines and every other row shaded. Its colours come from the site's light or
  dark palette, so the grid follows the site when the user switches. The base theme is chosen in
  this order: the card's `theme` setting, the backend's `gridOptions.theme`, the organization's
  `theme` admin setting, then `balham`. Charts use AG Charts' light or dark theme to match.
- **The organization's look.** An organization admin can set, for every card: `accentColor`,
  `headerBackgroundColor`, `fontFamily`, `fontSize` (9 to 20), `rowHeight` (20 to 60),
  `stripedRows` and `columnBorders`. A value that is not a plain colour, font list or number in
  range is ignored. These replace the base theme's own values, and the site's colours for the
  accent and the font. `chartColors` (colours separated by commas) and `chartFontFamily` make an
  organization chart theme, in light and dark, that every chart uses: the chart view, charts of a
  selection and pivot charts.
- **Saved state.** The grid's state (columns, order, widths, sort, filters, row groups, pivot, open
  groups and the side bar) is saved in the widget's `state` trait and restored when the dashboard
  opens again. On the table and streaming widgets, the table-to-chart view and its chart are saved
  too.
- **Copilot context.** The AI agent can read the columns the user sees (hidden columns and their
  values are left out; formula columns are in), their headers, a sample of the rows as they are
  filtered and sorted, the row count, number statistics, the filter and sort models, the grouping
  and the card's formulas. The server-side and infinite widgets give the rows they have loaded.
- **Asking the AI agent about cells.** The context menu's **Ask the AI agent about these cells**
  copies the selected cells (the first range, up to 100 rows and 20 columns) as a Markdown table
  in a prompt, for the user to paste into the AI agent, and keeps it in the widget's Copilot
  context. Workspace has no command that posts a message to the agent, so the clipboard carries
  it. **Copy all rows** copies the rows the user sees, with their headers, as tab-separated text;
  on the server-side and infinite widgets it is **Copy loaded rows**. Both are on every grid but
  the SQL widget's.
- **Card actions.** The table, server-side, streaming, file and SQL widgets' header has a **Chart**
  toggle, which switches the card's `chart` setting and with it the card between the table and its
  chart. The table and the chart each keep their own state, and Workspace saves the setting with the
  dashboard and shows the button pressed while the chart shows. A widget whose `chartView.enabled`
  is true opens on the chart and turns the setting on, which needs `core:config:write`.
  The card's options menu has **Autosize columns**, which sizes every column to its content,
  **Clear filters and sort**, and **Reset columns**, which puts the columns back as the column
  definitions have them (order, widths, visibility, pinning and grouping) and keeps the filters.
  The table, streaming and file widgets add **Transpose**, saved with the card.
  The table widget adds **Add chart as a widget**, which puts the chart
  view, or else the chart opened last, on the dashboard as a new table widget that opens as that
  chart, with the charted columns of the first 1,000 rows (`core:dashboard:add-widget`). A pivot
  chart goes as its pivot table flattened: one row per group at the deepest level, one column per
  pivot result column. Workspace draws them from the widget's `actions` in `plugin.json`
  (`core:ui:button`, `core:ui:menu`) and sends the widget an `action` event when the user picks
  one. The autosize item's icon is the package's `assets/autosize.svg`.
- **Download chart.** The table widget's **Download chart as image** button saves the chart view,
  or else the chart opened last, as a PNG (`core:download:save`).
- **Filters.** The column filters, floating filters and Advanced Filter are AG Grid's own. The
  backend's `gridOptions` turn them on, such as `defaultColDef.floatingFilter` and
  `enableAdvancedFilter`. The server-side widget sends the Advanced Filter to the backend as
  `filterModel`, a tree of `{ filterType: "join", type: "AND" | "OR", conditions }` and
  `{ filterType, colId, type, filter }` conditions. AG Grid's infinite row model has no Advanced
  Filter.
- **Active filters bar.** While a filter is on, a bar above the grid names each one, such as
  *TVL > 10* or *Name contains b*, with a button that removes it, and **Clear all** when there are
  several. With the Advanced Filter on, it shows one chip for it. The card's `filterBar` setting
  turns it off. When the filters hide every row, the grid says so instead of *No rows to show*.
- **Column menu and selection.** A column's menu adds **Hide column** and, for a column wider than
  200px, **Narrow column**. Right-clicking a header opens the menu of AG Grid. Double-clicking a
  header selects the column's cells (with Shift, every column from the one picked before), and
  double-clicking a cell selects its row, so the status bar sums them and they can be copied or
  charted.
- **Card settings.** Besides the theme and the filters: `statusBar` (on unless turned off) on
  every grid, `filterBar` on every grid, and on the table and streaming widgets `decimals` (0 to
  8, for numbers without their own `decimalPlaces`; empty follows the site), `abbreviateNumbers`
  (a million or more as M, B or T, with the full number in the tooltip), `pagination` (`auto`, the
  default, pages above 100 rows unless the backend's `gridOptions` say otherwise; `on` and `off`
  decide for the card) and `pageSize` (`auto` fits the rows to the card, or 50 to 1000).
- **Charting a selection.** The context menu's **Chart** item lists every chart type that AG
  Grid 34 charts a selection with, in its groups: column, bar, line and area (plain, stacked and
  100% stacked), pie and donut, scatter and bubble, polar (radar line, radar area, nightingale,
  radial column, radial bar), statistical (box plot, histogram, range bar, range area),
  hierarchical (treemap, sunburst), specialized (heatmap, waterfall), funnel (funnel, cone funnel,
  pyramid) and combination (column and line, area and column). The chart has the plugin's look,
  and the custom combination is chosen in the chart's own settings, as in AG Grid. A type that
  needs more number columns than the selection has is greyed out (scatter two, bubble three), and
  a selection of more than 200,000 cells is refused. The item also lists the charts that AG Charts
  Enterprise draws and AG Grid's integrated charts do not: financial (candlestick, OHLC), flow
  (sankey, chord), gauge (radial, linear) and map (map shape, map line, map marker). The plugin
  draws these itself in a window over the grid, from the selected cells, and closes it with its
  Close button or Escape. Each takes its columns by name or by kind: a date or category column
  and `open`, `high`, `low` and `close` numbers; `from` and `to` texts and a `size` number; one
  number for a gauge, whose scale runs from 0 (or the lowest value) to a column named `max`, `limit` or `target`, else to the highest value; a feature name
  and a value for a map shape or line, or `latitude` and `longitude` for markers. A map needs the
  widget's `chartView.topology`. A type the selection cannot fill is greyed out, with what it
  needs as its tooltip.
- **Chart settings.** The table and streaming widgets' `chartNavigator`, `chartMiniChart` (a range
  selector under cartesian charts, with or without a small copy of the chart; unset follows the
  widget's `chartView`) and `chartDistinctColors` (one colour per category for one series of
  bars) redraw the chart, keeping what the user arranged. AG Grid's own chart menu keeps the chart
  type, data and format panels and the image download.
- **Exports.** The table and streaming widgets export the rows as CSV and as an Excel workbook,
  with raw values. The server-side and infinite widgets export the rows loaded so far, as CSV or
  Excel.

## Widget names and the export switch

- **Names.** A widget the plugin adds gets a name from what it holds: a chart from its series and
  category (*Revenue and Cost by Quarter*), a file copy from its file and sheet, a SQL copy from
  the table its query reads (*trades query*).
- **The export switch.** The organization's admin setting `allowExports: false` takes every export
  away: the card's Export menu and AG Grid's own CSV and Excel export.

## Two-way communication with the backend

A widget never calls a backend itself. It asks Workspace with the command `core:data:query`, and
Workspace sends the widget's own request to its endpoint, through the widget's data connection,
with the grid's side of the conversation as the JSON body. The widget gets the answer back
directly. The endpoint needs `"method": "POST"`. All six widget types declare `core:data:query`.

Workspace builds the request from the widget's endpoint and the card's params, as it does for the
card's data, and adds the grid's keys at the top of the body. The params the widget declares
`in: "body"` stay in the body, and the grid never sends a key of the same name. A body is at most
256 KiB.

### Linked dashboard parameters

All six widgets can set a dashboard parameter from a clicked column. Declare the parameter on
the source widget, then link it to matching parameters on the other dashboard widgets with
Workspace's parameter grouping controls. Configure the source column in `columnsDefs` under
`data["<widget-type>"]`:

```json
{
  "field": "location",
  "renderFn": "cellOnClick",
  "renderFnParams": {
    "actionType": "groupBy",
    "groupBy": { "paramName": "event_id", "valueField": "id" }
  }
}
```

Clicking `location` writes that row's `id` to `event_id`. Omit `valueField` to use the clicked
cell's value. Workspace applies the new value to the linked group. Server-side and SQL widgets
match the exact returned column names. SQL result columns can use unique aliases, and SQL widgets
use a separate parameter from the `sql` or `query` parameter that carries the statement.

## The table widget (`aggrid-table`)

The endpoint returns the rows in any of these shapes:

- An object with `columnDefs`, `rowData` and optionally `gridOptions`, passed to AG Grid as they are.
- A list of records, which is pandas `to_dict("records")`.
- A dict of columns, which is pandas `to_dict("list")`.
- The pandas split format: `{ "columns": [...], "index": [...], "data": [[...], ...] }`.
- `{ "transaction": { "add": [...], "update": [...], "remove": [...] } }`, which changes the rows
  the grid already has instead of replacing them.

Without `columnDefs`, the columns are the keys of the rows. Numbers are right-aligned and
formatted, ISO dates filter as dates, and booleans show as Yes or No. Pagination switches on above
100 rows. Rows keep their identity across refreshes by `wsRowIdColumn` (default `id`), so a refresh
applies only the rows that changed.

### Expressions

A column with `calculatedExpression` gets its value from the other columns of its row, such as
`[revenue] - [cost]`. With `enableCellExpressions` (in the definition or the answer's
`gridOptions`), a cell value that starts with `=` is an expression too, such as
`=[quantity] * [price]`. Expressions take literals, `[column]`, `+ - * / %`, comparisons,
`&& || ??`, `?:` and `Math.abs`, `min`, `max`, `round`, `floor`, `ceil` and `sign`. A calculated
column can name another one. The plugin evaluates expressions itself and never runs them as code.
An expression that fails, divides by zero or refers to itself shows `#ERROR`.

### Table configuration

A table widget is configured in `data["aggrid-table"]`. The plugin declares the object's schema
for each widget type (`definition` in `plugin.json`), with a description of every key, which
Workspace serves as part of the `widgets.json` schema. A backend whose keys or values do not fit
sees the problem, with its JSON pointer, when it connects. The table, streaming and file widgets take the keys below. The
streaming widget adds `maxStreamRows` and `streamNewestFirst`. The file widget adds `dataKey` and
`sheet`. The infinite widget takes `columnsDefs`, `showAll`, `formatterFn`, `emptyValue`,
`enableCellExpressions` and the row IDs, with columns that have no
grouping, pivot, aggregation or `showCellChange`.

```json
{
  "assets": {
    "name": "Assets",
    "description": "TVL by asset",
    "type": "aggrid-table",
    "endpoint": "/assets",
    "data": {
      "aggrid-table": {
        "enableCharts": true,
        "chartView": { "enabled": false, "chartType": "column" },
        "columnsDefs": [
          { "field": "name", "headerName": "Asset", "renderFn": "titleCase", "pinned": "left", "chartDataType": "category" },
          { "field": "tvl", "headerName": "TVL (USD)", "formatterFn": "int", "chartDataType": "series" },
          { "field": "change_1d", "headerName": "24h Change", "formatterFn": "percent", "renderFn": "greenRed" }
        ]
      }
    }
  }
}
```

| Key | What the plugin does |
|---|---|
| `columnsDefs[]`: `field`, `headerName`, `headerTooltip`, `width`, `minWidth`, `maxWidth`, `hide`, `pinned`, `align` | The AG Grid column options of the same names. A column with `width` keeps it instead of sharing the card's width. |
| `field` | Taken as the key it is: `eps.ttm` reads the row's `"eps.ttm"`, not a nested `eps.ttm`. A backend whose raw `columnDefs` read nested objects sets `gridOptions.suppressFieldDotNotation: false`. |
| `cellDataType` (`text`, `number`, `boolean`, `date`, `dateString`, `object`) | The column's filter, alignment and formatting, and the operators of the Advanced Filter. Without it, the type is inferred from the rows; a column whose name says it is a date or a time (`date`, `trade_date`, `createdAt`, `timestamp`) and holds Unix times, in seconds or milliseconds, is a date column. Date strings sort, filter and chart as dates and show as they came, except that a time of midnight shows as its date. |
| `rowGroup`, `rowGroupIndex`, `pivot`, `aggFunc` (`sum`, `min`, `max`, `count`, `avg`, `first`, `last`) | The rows are grouped, pivoted and aggregated by these columns when a card opens. The user can change it in the Columns panel. |
| `formatterFn` (`int`, `none`, `percent`, `normalized`, `normalizedPercent`, `dateToYear`, `compact`), on a column or the whole table; `decimalPlaces`; `prefix`, `suffix` | Formatted cell text. `compact` shows a million or more as M, B or T (`45.00B`), with the full number in the tooltip. Sorting, filtering, charts and the exports keep the raw values. Numbers follow the site's locale and decimals, or the card's `decimals`. A text longer than 200 characters is cut with `…` and shows in full in its tooltip; so does any text cut by its column's width. A text column whose values are mostly `http(s)://` links shows them as links, which open after the user confirms (`core:ui:open-link`; only `https:` and `mailto:`). |
| `renderFn` (one or a list) and `renderFnParams` | `greenRed`, `titleCase`, `columnColor` (`colorRules` with every condition, `fill`, `colorValueKey`; when several rules match, the last one wins, and `contains` and `notContains` ignore case), `hoverCard` (`cellField`, `title`, `markdown` with `{field}` placeholders, or `hoverCardData`), `cellOnClick` and `showCellChange`, both described below. A cell with a hover card shows a help pointer and a dotted underline. |
| `sparkline` (`line`, `area`, `bar`; `dataField`; `options`) | AG Charts sparklines: stroke, fill, opacity, markers (with `shape`), padding, bar `direction`, `min` and `max`, every point of interest, `customFormatter`, `tooltip` and `crosshair` (`enabled`), `axis` (`visible`, `stroke`, `strokeWidth`) and, on bars, `label` (`enabled`, `placement`, `color`, `fontSize`, `fontWeight`). Points are numbers, or objects read with `xKey` and `yKey`. |
| `chartDataType` (`category`, `series`, `time`, `excluded`) | The column's role in charts. |
| `calculatedExpression` | The column's value as an expression over its row, as under [Expressions](#expressions). |
| `showAll` | Default `true`: fields the rows have and `columnsDefs` does not are shown after the declared ones. `false` shows only `columnsDefs`. |
| `transpose` | One row per column and one column per row, headed by the first column's values. Each cell keeps its column's format and colours. |
| `enableCharts`, `chartView` (`enabled`, `chartType`, `cellRangeCols`, `ignoreCellRange`, `chartNavigatorEnabled`, `chartMiniChartEnabled`, `xLabel`, `yLabel`, `dateLabels`, `topology`, `topologyIdKey`) | The card's Chart toggle and a chart linked to the rows: an integrated chart of any chart type of AG Grid 34, including `stackedLine`, `normalizedLine`, `funnel`, `coneFunnel` and `pyramid`, or a chart of AG Charts Enterprise that AG Grid does not integrate: `candlestick`, `ohlc`, `sankey`, `chord`, `radialGauge`, `linearGauge`, `mapShape`, `mapLine` and `mapMarker`. These take their columns from `cellRangeCols[chartType]` in a fixed order (candlestick and ohlc: date, open, high, low, close; sankey and chord: from, to, size; gauges: the value, then the top of the scale; mapShape: feature name and colour value; mapLine: feature name and width value; mapMarker: latitude, longitude and size), or else by name and kind as the context menu does. A map chart draws `topology`, a GeoJSON FeatureCollection, as its background and matches the rows to the features by the property `topologyIdKey` names (`name` by default). The chart is drawn again over the rows the grid shows when it changes, and its download and *Add chart as widget* work as for the others. The chart a user arranges is saved with the dashboard and restored, unless `ignoreCellRange`. `xLabel` and `yLabel` title the category and number axes; `dateLabels` shows dates as `quarter` (Q3 2024) or `year` (FY 2024). Number axes show short numbers (45B), and cartesian charts zoom. In pivot mode the view is a pivot chart; a transposed table charts its rows of numbers. A line or area of a single row is drawn as columns. A series tooltip heads with the category
(a fiscal period with `dateLabels`) and shows the value in full, with thousands separators. While the table has no number column, the Chart toggle says so and goes back off, and a `cellRangeCols` list that names no column is reported. A series column of texts such as `$1.2M`, `(300)` or `12.5%` charts, sorts and filters as numbers and shows as written. `enableCharts: false` turns charting off. |
| `enableAdvanced` | `true` opens the Columns panel; `false` hides the side bar. |
| `emptyValue` | The text of an empty cell, such as `-`. Empty by default. |
| `columnState`, `filterModel` | The layout and the filters a new card opens with. `columnState` holds parts of an AG Grid grid state (`sort`, `rowGroup`, `pivot`, `aggregation`, `columnOrder`, `columnVisibility`, `columnPinning`, `columnSizing`, `columnGroup`, `filter`, `sideBar`), directly or under `default`; `filterModel` is an AG Grid filter model keyed by column. Only the parts named change: a column's own `rowGroup` stays unless `columnState` sets the row groups. Once a user changes the card, its own saved layout is used instead. |
| `wsRowIdColumn`, `wsRowIdColumns` | The field that identifies a row across refreshes (default `id`), or several fields whose values joined with `-` make the id, so changed rows are applied as transactions and `showCellChange` knows which cell moved. |
| `enableCellExpressions` | See [Expressions](#expressions). |
| `enableFormulas` | The Formulas panel, below. On unless `false`. |

**Cell clicks** (`renderFn: "cellOnClick"`):

- `actionType: "groupBy"` sets the [linked dashboard parameter](#linked-dashboard-parameters).
- `actionType: "openUrl"` opens the cell's value, or `renderFnParams.url` with `{field}`
  placeholders, after the user confirms. Only `https:` and `mailto:` links open.
- `actionType: "sendToAgent"` fills `sendToAgent.markdown` from the row, copies it to the clipboard
  and keeps it in the widget's Copilot context. FINOS Workspace has no host command that sends a
  message to the AI agent, so the user pastes it.

**`showCellChange`**: when a refresh, a `refetchInterval` or a stream brings new values, a changed
cell flashes green when it rose and red when it fell (by `colorValueKey`'s field when set), and a
number shows for a moment how far it moved, such as *▲ 0.25*. `enableCellChangeWs: false` turns
it off for a column.

**The current row**: a `cellOnClick` column with `actionType: "groupBy"` marks the row whose
value is the widget's current value of that param, with an accent bar, so the row the dashboard
follows stays visible.

**`customFormatter`** is a JavaScript function in a string. The frame forbids `eval`, and a
backend's string should not run as code, so the plugin evaluates the subset formatters use, over
the formatter's params only: `(params) => ({ ... })`, `params => { return {...} }` or
`function (params) { return {...} }`, with literals, `params.x` and `params["x"]`,
`! - + * / %`, comparisons, `&& || ??`, `?:` and `Math.abs/min/max/round/floor/ceil/sign`.
Anything else is ignored with a console warning.

**Formulas** (`enableFormulas`, on unless `false`): the side bar's **Formulas** panel adds columns
that a user computes from the others, such as `[Revenue] - [Cost]` or
`ROUND(AVG([Q1], [Q2], [Q3], [Q4]), 2)`. A formula names a column by its header or its field, in
brackets, in any case, and may name another formula. It takes `+ - * / %`, comparisons and the
functions `SUM`, `AVG`, `MIN`, `MAX` and `COUNT` (of their numeric arguments), `ABS`,
`ROUND(x, places)` and `IF(test, then, else)`. The panel checks a formula as it is typed and names
an unknown column. The columns sort, filter, group, aggregate, pivot, chart and export like the
others, and they are saved with the card (in its `state`, at most 20) and shown to the AI agent. A
formula whose column is gone shows `#ERROR`. The plugin evaluates formulas with its own expression
engine, never as code. A backend whose `gridOptions.sideBar` replaces the side bar has no Formulas
panel.

**Not supported:** the clickable links inside a hover card, which show as text.

## The server-side widget (`aggrid-ssrm`)

The widget uses AG Grid's server-side row model. When the definition names a table,
`data["aggrid-ssrm"].table` (`trades`, or `schema.table`), the plugin's backend serves it from
the organization's `sql` data source: the route `ssrm_columns` gives the table's columns, each
with the filter of its kind, and `ssrm_rows` answers every block. Workspace still requests the
widget's endpoint when the card opens, and the card ignores that answer.
[The plugin's backend](#the-plugins-backend) says how to set it up.

Otherwise its endpoint is `POST`. The card's first answer, to a request with no grid keys, gives
the columns:

```json
{ "columnDefs": [{ "field": "desk" }, { "field": "notional", "aggFunc": "sum" }], "gridOptions": {} }
```

After that, every block the grid needs is a query whose JSON body is AG Grid's
`IServerSideGetRowsRequest`: `startRow`, `endRow`, `rowGroupCols`, `valueCols`, `pivotCols`,
`pivotMode`, `groupKeys`, `filterModel` and `sortModel`, so a backend written for AG Grid's
request reads it as it is. The backend answers with the block:

```json
{ "rowData": [{ "desk": "FX", "notional": 1250000 }], "rowCount": 4, "pivotResultFields": [] }
```

`rowCount` is the number of rows at that level, when the backend knows it. `pivotResultFields` are
the pivot columns, joined with `|`. An answer `{ "error": "..." }` shows the message on the card.
The widget sends one request at a time and gives up on one after 35 seconds.

**A backend that answers rows only.** The first answer may be the first page itself,
`{ "rowData": [...], "rowCount": 250 }`, with no `columnDefs`: the columns are then the fields of
its rows, with headers made from their names (`trade_id` is *Trade Id*), and that answer is the
grid's first block, so the grid asks for nothing more until the user scrolls, sorts, filters or
groups. `pivotFields` is read as `pivotResultFields`. The widget's own params go in the query
string or the body as their `in` says, next to the request's keys.

**Chart of the page.** The card's Chart toggle (on from the start with `chartView.enabled`)
shows a chart of the current page's rows, as the table widget's chart view does
(`chartType`, `cellRangeCols`, `xLabel`, `yLabel`, `dateLabels`, and the card's chart settings).
The chart follows the page and its rows when they change, keeping the chart type the user picked.
`wsRowIdColumns` names several fields that identify a row, as on the streaming widget.

`definition.pageSize` (default 100), or the card's `pageSize` setting, is the page and block size;
the setting takes effect when the card opens again. The columns size to their content when the
row groups, values or pivot change. With `wsRowIdColumn` and a
`data.streamEndpoint`, a WebSocket can change the rows the grid already has, with messages
`{ "op": "transaction", "route": [...], "add": [...], "update": [...], "remove": [...] }` and
`{ "op": "refresh", "route": [...], "purge": true }`.

## The infinite widget (`aggrid-infinite`)

The widget uses AG Grid's infinite row model. The table has no pages: the grid asks for the next
block of rows as the user scrolls, and asks again from the top when the sort or a filter changes.
It works with the way the backend already pages its rows. The widget declares the params its
endpoint takes, as hidden params, and the widget fills the ones it finds:

| Param | Value |
|---|---|
| `startRow`, `endRow` | The first row and the row after the last. |
| `offset`, `limit` | The first row and the number of rows. |
| `sort`, `order` | The first sorted column and `asc` or `desc`. |
| `sortModel`, `filterModel` | AG Grid's sort and filter models as JSON. |

`definition.requestParams` maps one of these to the endpoint's own name, for example
`{ "offset": "skip", "limit": "top" }`. `blockSize` (default 100) is the number of rows each
request asks for, and `maxBlocksInCache` (default 20) is the number of blocks the grid keeps.

A widget that declares none of these params asks its `POST` endpoint for each block with
`core:data:query`, with `{ "startRow", "endRow", "sortModel", "filterModel" }` as the JSON body.

The grid offers only what reaches the endpoint. A widget that declares block params but not
`filterModel` has no filters on its columns and no Filters panel in its side bar; without
`sortModel` or `sort`, its columns do not sort. A filter or a sort the endpoint is never told would
leave the rows unchanged.

The answer is a list of records, or an object with its rows under `rowData`, `rows`, `items`,
`results`, `records`, `value` or `data`, or in a pandas format. The total number of rows is read
from `rowCount`, `lastRow`, `total`, `totalCount`, `total_count`, `count`, `totalRecords` or
`@odata.count`. Without a total, the table ends at a block shorter than the request, or when the
answer says `hasMore: false`, `has_more: false` or `next: null`. For any other shape,
`definition.rowsKey` and `definition.totalKey` are dot paths to the rows and the total.

With block params, the first block is the answer Workspace already has for the widget's params,
so the first screen needs no second request. The columns come from that answer's `columnDefs`, from
`definition.columnsDefs`, or from the keys of its rows. `wsRowIdColumn` or `wsRowIdColumns` name
the fields that identify a row. A selection of loaded rows can be charted from the context menu;
the widget has no chart view, because its rows have no pages to chart.

## The streaming widget (`aggrid-streaming`)

The widget is the table widget with a live feed. Its endpoint returns the first rows, as for
`aggrid-table`, and every row has an id (`wsRowIdColumn`, default `id`). `data.streamEndpoint` in
`widgets.json` is a WebSocket on the backend, which Workspace opens and relays to the widget. Its
messages are JSON:

- `{ "op": "snapshot", "rows": [...] }` replaces every row.
- `{ "op": "upsert", "rows": [...] }` merges each row into the row with its id, or adds it as a new
  row.
- `{ "op": "remove", "ids": [...] }` removes rows by id.
- A row, or a list of rows, with no `op`: each updates the row with its id, or is added after the
  last row. A row without an id is always added, so a feed of prints or log lines needs no ids.

`wsRowIdColumns` names several fields that together identify a row (their values joined with `-`,
such as `NYSE-IBM`); it replaces `wsRowIdColumn`. When any column has `enableCellChangeWs: true`,
an update changes only those columns and keeps the others as they were; without one, it changes
every field it has. A stream keeps at most `maxStreamRows` rows (5,000 by default), dropping the
oldest. A backend whose WebSocket was declared as `wsEndpoint` sets `data.streamEndpoint` to it.
`streamNewestFirst: true` puts rows a stream adds on top, and the oldest leave from the bottom.
The widget does not send messages up the WebSocket. Workspace opens `data.streamEndpoint` with
the widget's query params in its URL and opens it again when they change, so a feed follows the
params by reading them from its URL.

Changes are applied every 150 ms. Changed cells flash with `showCellChange`. The strip above the
grid shows whether the feed is live, retrying or closed. The widget takes the same configuration
as the table widget, with `maxStreamRows` and `streamNewestFirst`.

## The file widget (`aggrid-file`)

The widget shows a file as an AgGrid table, with everything the table widget has: formats,
filters, formulas, charts, exports and the card's settings. The file comes from:

- **The widget's endpoint**, which answers with the file itself: the widget's handle declares
  `accepts: "file"`, so Workspace reads the answer's bytes and passes them on, named by the
  answer's `Content-Disposition` or the URL. A JSON answer still works too: a JSON file of rows, or
  one that carries a file, `{ "file": { "name": "positions.xlsx", "base64": "..." } }`,
  `{ "file": { "name": "trades.csv", "text": "..." } }`, `{ "csv": "..." }` or `{ "tsv": "..." }`.
- **The user's computer**: the **Open file** button, or a file dropped on the card. Such a file
  stays in the card until it is closed or reloaded; it is not saved with the dashboard, because a
  card saves its state, not files. **Add as a table widget** keeps a copy, as the SQL widget's
  static copy does (the first 1,000 rows and 60 columns).

It reads `.parquet` files with the package's DuckDB-WASM (started in the frame the first time a
Parquet file opens), with decimals, big integers, dates and timestamps as plain values, and
`.csv` and `.txt` (the delimiter is the one of comma, tab and semicolon the first line has
most of), `.tsv`, `.json` (a list of records, the list at `dataKey`, any shape the table widget
reads, or one record) and Excel `.xlsx` workbooks. A workbook is read in the frame with the
browser's own zip and XML support, so the package carries no spreadsheet library: a sheet picker
lists its sheets (`sheet` sets the first, and the user's pick is saved with the card), formulas show
their last computed values, error cells are empty, and cells with a date format are ISO dates. The
header is the first row with more than one value, so a title row above it is skipped; empty
headers become *Column N*, repeated ones get a number, and rows and columns with no value are
dropped. Numbers, `true` and `false` in text files are read as values. An `.xls` workbook is
refused with a request to save it as `.xlsx`. Files are read up to 50 MB and 200,000 rows.

When the AI agent reads the card, it gets every row the widget read from the file, not a sample:
the module gives them to Workspace through `copilotRows`, and the agent loads them into its SQL
table. The agent never gets the file's bytes.

The widget is standalone, so it can be added without a backend and opened on a file.

## The SQL widget (`aggrid-sql`)

The widget shows a SQL editor above a grid. A card added on its own from Add widget, or any card
whose widget declares no `sql` body param, runs on the organization's `sql` data source through the
plugin's backend: the route `sql_schema` gives the tables for the list and the completion, and
`sql_query` runs the query, which the data source refuses unless it only reads.

A backend's widget instead takes the query as its `sql` body param, so the endpoint is `POST`. The
backend answers:

```json
{
  "schema": { "engine": "SQLite", "tables": [{ "name": "trades", "columns": [{ "name": "desk", "type": "TEXT" }] }] },
  "columns": ["desk", "trades"],
  "rows": [["FX", 5012]],
  "truncated": false,
  "elapsedMs": 4
}
```

or `{ "schema": ..., "error": "..." }`. An empty query is answered with the schema alone. The editor completes keywords, functions, tables and
columns from `schema`, with DuckDB-WASM's completion running inside the frame on the package's own
WebAssembly. The tables and their columns are listed in the **Tables** panel beside the editor.
Running a query sends it to the backend, which decides what may run: the example backend opens
SQLite read-only, with an authorizer and a time limit.

**The Tables panel.** A click on a table or column inserts its name into the query. The panel's
right edge is dragged to resize it (or focused and moved with the arrow keys, Home and End), and a
double-click puts the width back. The panel always starts collapsed to a *Tables* button drawn
like the grid's own Columns and Filters buttons, in the grid's theme, which opens it; its chevron
collapses it again. When the backend sends no `schema`, the opened
panel says what it is for and that the data source did not send its tables. The card's menu item
**Show or hide tables** (the `tables` action, `core:ui:menu`) takes the panel away and brings it
back open. Its width and whether it is hidden are saved with the card. Below 520px wide the card
has no panel.

The card's **Create static widget** button copies the current result into an AgGrid table widget
of its own, with no parameters and no query: the first 60 columns and the first 1,000 rows, as the
table's artifact holds them, with each text cut to 500 characters, and fewer rows when they would
pass 380,000 bytes, which keeps the copy under Workspace's limit. The button is the widget's
`freeze` action (`core:ui:button`), and the copy is made with the command
`core:dashboard:add-widget`, which Workspace takes only right after the click. A static copy is an
AgGrid table, so it has the table's buttons and menu items.

**Chart.** The card's **Chart** button switches the card's `chart` setting, and with it the result
between its grid and its chart, as on the table widget, with the card's chart settings. Each query's
result is charted again with its own columns and all its rows; a result paged on the server charts
its current page. The chart the user arranges is saved with the card.
`data["aggrid-sql"].chartView.enabled` opens the card on its chart and turns the setting on
(`core:config:write`), and `enableCharts: false` turns charting off.

**Parameters.** A query may name parameters as `{{name}}`, such as
`SELECT * FROM trades WHERE desk = {{desk}} AND quantity > {{min_qty}}`. The **Parameters** button
defines them: a name, a label, a type (`text`, `number`, `date`, `boolean` or `list`, with its
options and whether several can be picked) and a default. Each defined parameter gets a control
above the editor, and its value goes into the query as a SQL literal before it is sent: a text
quoted with its quotes doubled, a number that must be a number, a date that must be `YYYY-MM-DD`,
`TRUE` or `FALSE`, and a list as `'a', 'b'`. A value that does not fit stops the run with a message,
so a parameter cannot change the query's shape. Placeholders without a definition are counted on a
pulsing badge, which opens the definitions with their names filled in. The definitions, values,
query, the editor's height and whether it is hidden are saved with the card.

A line under the editor shows the query as it will run, with each parameter filled in, or what
stops it from running (an undefined parameter, a value that does not fit).

**Running and copying.** Shift+Enter, Ctrl+Enter or ⌘+Enter runs the query; after an edit or a
parameter change the Run button pulses and the status says so. **Copy query** and **Copy table**
(tab-separated, with headers) use the clipboard. A result of one text longer than 100 characters
shows as formatted text instead of a grid. A backend may name the query param `query` instead of
`sql`.

**Paged on the server** (`data["aggrid-sql"].serverSide: true`, with `pageSize`): for results too
large for the browser. The backend answers a query with its first page,
`{ "rowData": [...], "rowCount": 25000 }`. The grid then uses AG Grid's server-side row model:
every page, sort and filter is AG Grid's request as the JSON body, sent with `core:data:query` as
the server-side widget sends it, and Workspace adds the query, which is the widget's own body
param. The example backend's `/ag-grid/sql-pages` wraps the
query as a subquery and applies the filters, sort and rows around it, with the column names checked
against the query's own and the values bound as parameters.

## The table component in the chat

The `table` widget is also an agent component: the AI agent shows rows in the chat with
`columnDefs` and `rowData` (at most 1,000 rows), and the user can add the card to a dashboard.
With `chartView: { "enabled": true, "chartType": "line" }` and `chartDataType` on its columns, the
artifact opens as a chart of the supplied rows. On a dashboard, Workspace provides the card's
**Chart** switch and menu actions. Registered Workspace connections are available to dashboard widgets.
The plugin's skill, `skills/ag-grid-widgets.md`, tells the agent when each widget fits, how to
show rows or a chart of them in the chat (`chartView` with `chartDataType` on the columns), and
which definition options each widget supports.

## Model traits

| Trait | Writable | Purpose |
|---|---|---|
| `data` | No | The endpoint's answer, at the widget's `dataKey`. |
| `definition` | No | The widget's `data["<type>"]` object, checked against the definition in `plugin.json`. |
| `params` | Yes | Declared widget parameters, including block params, the SQL statement, and linked dashboard parameters. |
| `config` | Yes, the `chart` setting | The card's settings: `licenseKey`, `theme` and, on the table, server-side, streaming and file widgets, `chart`. |
| `theme` | No | The site's mode and colour tokens. |
| `adminSettings` | No | The organization's settings: `licenseKey` and `theme`. |
| `state` | Yes | The saved grid state, the selection, the last event, the chart view and the editor's query. |
| `meta` | No | The widget id, which selects the widget's module. |

## Licence key

The package bundles AG Grid Enterprise and AG Charts Enterprise. Without a key they run in trial
mode, with a watermark. The plugin reads the key from the card's `licenseKey` setting, or else
from the organization's `licenseKey` under Admin, Widgets, AgGrid, Settings. A key works only for
AG Grid releases its licence covers.

## Build

```bash
npm ci          # exact versions from package-lock.json
npm run build   # writes dist/ag-grid/<version>/
npm run verify  # checks the package as Workspace's discovery does, prints its digest
```

The build bundles the plugin and its dependencies into the one module `entry.js`, because a
plugin frame loads a single module. It copies `entry.css`, the icons, the skill, DuckDB-WASM's
WebAssembly and worker, and DuckDB's `autocomplete` and `json` extensions. The build reads the
extensions from `third-party/` and verifies their pinned SHA-256 hashes before packaging them.
The build writes every bundled package's licence under `licenses/`, takes DuckDB's licence
texts from `third-party/`, computes the checksum, and writes `plugin.json` with `version` and
`checksum`.

The package Workspace consumes is the folder `dist/ag-grid/<version>/`:

```
dist/ag-grid/0.1.1/
  plugin.json                                manifest; version and checksum written by the build
  entry.js                                   the AFM module (entry.module)
  entry.css                                  the styles (entry.styles)
  assets/icon.svg                            the icon
  assets/autosize.svg                        the icon of Autosize columns
  assets/duckdb-eh.wasm                      DuckDB-WASM, for the SQL editor's completion
  assets/duckdb-browser-eh.worker.js         its worker
  assets/autocomplete.duckdb_extension.wasm  DuckDB's completion extension
  assets/json.duckdb_extension.wasm          DuckDB's JSON extension
  skills/ag-grid-widgets.md                  the agent's skill
  backend/                                   the plugin's backend: its Python modules and requirements.txt
  licenses/<package>/                        the licence of every bundled package
```

The build copies `backend/` without its README, its development requirements and its tests, and
refuses any other file there, since every file of the package is part of the version's digest.

The manifest's CSP adds `'wasm-unsafe-eval'` to `script-src`, to compile DuckDB's WebAssembly, and
`blob:` to `connect-src`, where DuckDB reads that file from. The frame reaches no host.

## Checksum and digest

```
src/ + package-lock.json
  ↓ npm ci && npm run build
dist/ag-grid/<version>/            the package: every file's SHA-256
  ↓ checksum = all files but plugin.json, written into plugin.json
  ↓ version digest = all files, plugin.json included
Workspace: rescan → approve that digest → serve /<id>/<digest>/files/… → the browser re-hashes each file
```

Both values are `sha256-` and the unpadded base64url SHA-256 of the sorted lines
`<path>\0<sha256 hex>\n`, the formula of Workspace's
`backend-api/backend/api/widget_plugins/discovery.py` (`listing_digest`). Only paths and bytes
count, so the same folder has the same digest on every deployment. It changes if anything
changes a byte: a rebuild with other dependency or esbuild versions (both are pinned), a
line-ending conversion, or a stray file such as `.DS_Store` (`npm run verify` refuses one). Ship
the built folder; don't rebuild it per deployment.

`npm run verify` prints the version digest a deployer pins in `WIDGET_PLUGINS_PINS`. Workspace's
own validator stays the authority, from a Workspace checkout's `backend-api/backend`:

```bash
python -m scripts.plugin_check <path>/dist/ag-grid/<version>          # full check
python -m scripts.plugin_check --digest <path>/dist/ag-grid/<version> # checksum and digest
```

Every change is a new version: raise `version` in `package.json` and build again. Workspace
blocks a version whose files change after it was discovered, and keeps it blocked.

## Test

```bash
npm test
```

The tests run in Node, with real grids rendered in jsdom. They cover the shared grid code
(themes, options, expressions and saved state) in `grid.test.mjs`; each
widget in `table.test.mjs`, `ssrm.test.mjs`, `infinite.test.mjs`, `streaming.test.mjs` and
`sql.test.mjs`; the SQL completion in `completion.test.mjs`; the table configuration in
`ag-table-chart.test.mjs`; and the manifest in `manifest.test.mjs`. Drawing charts needs a browser;
check them on a dashboard. The plugin's backend has its own tests,
[`backend/README.md`](backend/README.md#tests).

## Workspace version

The widgets ask their endpoint with the permission `core:data:query`
(finos-labs/finos-workspace#144), and the file widget's handle declares `accepts: "file"` and gives
the AI agent every row of its file through `copilotRows` (finos-labs/finos-workspace#142). A
Workspace without them blocks the version when it scans it.

## The plugin's backend

Two widgets read a database through the plugin's own backend, not through a widget endpoint:

- a server-side table whose definition names a table, `"data": {"aggrid-ssrm": {"table": "trades"}}`;
- the SQL card that a user adds on its own from the widget menu, without a backend's widget.

The backend is the Python service in [`backend/`](backend/README.md). It writes the SQL for every
page, filter, group and pivot of the server-side table, and passes on the SQL card's queries. It
never connects to a database. It sends each query to Workspace's API, and the API sends it to the
organization backend that an admin chose for the plugin's data source `sql`, with the credentials
stored for that backend. The API does this only for a user whose role gives them access to that
backend.

To make it work, set up the five things below in order.

### 1. A backend with a `POST /sql` route

Your database needs an HTTP backend in front of it with one route, `POST /sql`. The plugin sends a
JSON body `{"sql": "<text>"}`:

| Body | Answer, with status 200 |
|---|---|
| `{"sql": ""}` | `{"schema": {"engine": "<database and version>", "tables": [{"name": "trades", "schema": "public", "columns": [{"name": "id", "type": "text"}, ...]}]}}`. `schema` is optional; when it is there, a widget can also name the table as `public.trades`. |
| `{"sql": "<query>"}` | `{"columns": [{"name": "desk", "type": "text"}, ...], "rows": [["Rates", ...], ...]}`, with `"truncated": true` when rows were left out, and optionally `"elapsedMs"`. |
| a query that fails or is not allowed | `{"error": "<the message the user sees>"}` |

The route must also meet these rules:

- **A 2xx status and a JSON object for every answer**, errors included. Any other status shows on
  the card as "The sql data source answered <status> without a result."
- **`type` is the database's own type name.** The plugin chooses each column's filter from how
  the name starts, ignoring case. `int`, `integer`, `tinyint`, `smallint`, `bigint` and `hugeint`
  (also with a `u` in front or digits after, such as `int8`), `real`, `float`, `double`,
  `decimal`, `numeric`, `number` and `money` are numbers. `date`, `datetime`, `timestamp` and
  `time` are dates. `bool` is a boolean. Anything else, `mediumint` and `serial` included, is
  text.
- **At least 1,000 rows per answer.** The server-side table asks for pages of up to 1,000 rows
  with `LIMIT` and shows the rows it gets back.
- **Long queries.** The SQL card's queries are at most 4,096 characters. The server-side table's
  own queries have no fixed limit: in Pivot Mode they hold one `CASE` expression for each pivot
  value and value column, up to 100 pivot values. The example accepts 65,536 characters.
- **Reads only.** The SQL card sends the user's text as it is, so the backend decides what may
  run, for example by connecting as a database user that can only read.
- **The plugin's SQL dialect.** The plugin writes double-quoted names, `LIMIT` and `OFFSET`,
  `CAST(x AS TEXT)`, `SUBSTR` and `LIKE ... ESCAPE '\'`. SQLite, DuckDB and PostgreSQL run it, and
  the tests run on all three.

The request carries the credentials stored with the backend and nothing about the user.

The example backend's `POST /sql` ([`example-backend/server.py`](example-backend/server.py),
[`sqldb.py`](example-backend/sqldb.py)) is a complete one. It serves SQLite, opened read-only, with an
authorizer that allows only reads.

### 2. Add that backend for the organization

Only a backend of the organization can serve `sql`. A backend that a person connects on the
Connections page belongs to that person and is not offered. Add it with the admin command line in
the API's container (`docker compose exec backend` on the local stack):

```bash
python -m scripts.workspace_admin entity list
python -m scripts.workspace_admin data-backend add <entity-id> --name "<name>" --url <URL>
```

Add `--header key:value` once for each header the backend needs, such as an API key. The URL is
called by the API, never by the browser, so it must be an address the API's container can reach.
On the local stack, a backend that runs on your machine is `http://host.docker.internal:<port>`,
not `http://localhost:<port>`, and it must listen on an address the container reaches.

### 3. Run the plugin's backend

Build the image from the package that was approved, so that its digest matches:

```bash
npm ci && npm run build
docker build -f deploy/Dockerfile -t ag-grid-backend:<version> dist/ag-grid/<version>
```

Run it with these settings:

| Setting | Value |
|---|---|
| `AG_GRID_API` | The API's address as the container reaches it. Default `http://backend:8000`. |
| `AG_GRID_ORIGIN` | The web app's origin, such as `http://localhost:1420` on the local stack. The API refuses data reads from an origin it does not allow. |

It listens on port 8082. Give its address to the API, in the API's environment:

```
WIDGET_PLUGIN_BACKENDS={"ag-grid": "http://<its host>:8082"}
```

Then check it from the API's container:

```bash
python -m scripts.workspace_admin plugin check-backend ag-grid
```

| It prints | Meaning |
|---|---|
| `ag-grid backend: identity ok (the approved version)` | The API routes the widgets' calls to it. |
| `ag-grid backend: not listed in WIDGET_PLUGIN_BACKENDS` | The API's environment does not name it. |
| `ag-grid backend: identity unreachable (...)` | The API cannot reach the address. |
| `ag-grid backend: identity mismatch (its digest differ from the approved version)` | The image was built from other files than the approved version. Build it again from `dist/ag-grid/<version>`. | In production, run it with the isolation that
[Run a plugin backend](https://workspace.finos.org/tutorials/plugins/run-a-plugin-backend)
describes.

### 4. Choose the backend and give roles access

An admin of the organization does this in the admin area:

1. **Admin, Widgets, Plugin widgets, AgGrid, More, Data sources.** Set `sql` to the backend of
   step 2. Each organization chooses its own, and `plugin forget` clears the choice.
2. **Admin, Roles and Access, Edit permissions.** Choose the role, open the tab Widgets, set the
   backend of step 2 to Access under Backend Widgets, and save. Every user who opens these widgets
   needs a role with this access. The backend's own widgets do not have to be granted for this.
3. **Admin, Roles and Access, Widget plugins.** Grant the AgGrid plugin's widgets to the same roles.

### 5. Use it

For the server-side table, add a widget to a backend's `widgets.json`:

```json
"trades": {
  "name": "Trades",
  "description": "Every trade, paged by the plugin's backend",
  "type": "aggrid-ssrm",
  "endpoint": "/ag-grid/trades/ssrm",
  "method": "POST",
  "data": { "aggrid-ssrm": { "table": "trades", "pageSize": 50 } }
}
```

`table` names a table that the schema of step 1 lists. The widget still needs an `endpoint` with
`"method": "POST"`, because Workspace requires an endpoint for every widget and requests it when the
card opens. The card ignores that answer, so any route of the backend that answers `POST` with
JSON will do.

For the SQL card, open a dashboard's widget menu with the button at the bottom right, and add
AgGrid SQL from its category Data. Its Tables panel lists the tables of the schema, and it runs the user's queries.
No backend's `widgets.json` is needed for it.

### When something is missing

The card shows the reason:

| The card says | What to fix |
|---|---|
| The plugin's backend could not be reached: ... | Step 3: the backend is not running, not in `WIDGET_PLUGIN_BACKENDS`, or not the approved version. |
| The sql data source could not be read: the organization serves no backend as sql. | Step 4.1. |
| The sql data source could not be read: the user may not read this data source. | Step 4.2, or the backend is disabled in App Management. |
| The sql data source could not be read: the data source could not be reached. | Step 2: the API cannot reach the backend's URL. |
| The sql data source answered 404 without a result. | Step 1: the backend has no `POST /sql`. |
| The data source has no table ... | Step 5: `table` names no table that the schema of step 1 lists. |

## The data backend

The other widgets' rows come from a data backend that runs on its own server, outside Workspace,
which a Workspace admin or user adds under **Connections**:

- The backend serves `GET /widgets.json`, declaring widgets of the six types with their
  `endpoint`, `method`, `params`, `dataKey` and configuration in `data["<type>"]`. Its endpoints
  are on the same origin as the Connection's URL.
- Workspace's API calls it for the browser (`/api-source/<id>/request`), with the keys stored on
  the Connection and an `X-Workspace-Identity` token, and opens its WebSockets. The frame never
  calls it, so the plugin needs no proxy and no secret, and the backend needs no CORS for the
  frame.
- Each Workspace sets the URL on its own Connection, so one package serves every deployment.

[`example-backend/`](example-backend/README.md) is an example of such a data backend, with a widget
of every type on port 7800.

## Deploy

1. Copy `dist/ag-grid/<version>/` into the plugins directory (`WIDGET_PLUGINS_DIR`), as
   `ag-grid/<version>/`.
2. Where versions must be pinned, add the digest to `WIDGET_PLUGINS_PINS` as
   `"ag-grid@<version>": "<digest>"`.
3. Admin, Widgets, Deployment: Rescan, review, approve, and enable the plugin. Grant it to the
   roles that may use it. Enter the AG Grid licence key and choose the theme under the plugin's
   settings.
4. Run the plugin's backend and map the `sql` data source, as
   [The plugin's backend](#the-plugins-backend) describes.
5. Add the data backend under Connections, and put its widgets on a dashboard.

## Try it on a local Workspace

A local Workspace stack (`local/` in the Workspace repository, `make up`) mounts the folder named by
`WORKSPACE_PLUGINS_DIR` (set in `workspace/local/.env`, default `widget-plugins/` at the Workspace
repository's root) as its plugins directory. Fetching the plugin into it needs no change to
Workspace:

```bash
npm ci && npm run build
WORKSPACE_PLUGINS_DIR=<plugins directory> npm run install:workspace
```

`install:workspace` runs `verify`, then copies `dist/ag-grid/<version>/` to
`<plugins directory>/ag-grid/<version>/`, next to the versions already there. It does nothing when
that version is already there with the same files, and refuses when its files differ: raise the
version instead.

Then rescan and approve, in Admin, Widgets, Deployment, or from the backend container:

```bash
docker exec workspace-local-backend-1 python -m scripts.workspace_admin plugin rescan
docker exec workspace-local-backend-1 python -m scripts.workspace_admin plugin show ag-grid
docker exec workspace-local-backend-1 python -m scripts.workspace_admin plugin approve ag-grid <version> --digest <version digest> --acknowledge
```

The approved version replaces the active one for every organization that enabled the plugin.
A first install also needs `plugin enable` and `plugin grant` (or the Admin pages). Add the data
backend under Connections (`MODE=local` accepts `http://localhost:<port>`) and put its widgets on a
dashboard.

To try the plugin's backend on the local stack with the example backend, run these from the
stack's `local/` folder:

1. Start the example backend on port 7800 and add `http://localhost:7800` under Connections, as
   [its README](example-backend/README.md#run-it) says. Its `POST /sql` serves the `trades` and
   `desks` tables.
2. Build the plugin backend's image, as in [step 3](#3-run-the-plugins-backend).
3. Save this as `compose.override.yaml` next to `compose.yaml`, which `make up` then reads too, and
   run `make up`:

   ```yaml
   services:
     backend:
       environment:
         WIDGET_PLUGIN_BACKENDS: '{"ag-grid": "http://ag-grid-backend:8082"}'
     ag-grid-backend:
       image: ag-grid-backend:<version>
       pull_policy: never
       read_only: true
       cap_drop: [ALL]
       security_opt: [no-new-privileges:true]
       environment:
         AG_GRID_API: http://backend:8000
         AG_GRID_ORIGIN: http://localhost:1420
   ```

4. Add the example backend for the organization, and check the plugin's backend:

   ```bash
   docker compose exec backend python -m scripts.workspace_admin entity list
   docker compose exec backend python -m scripts.workspace_admin data-backend add <entity-id> --name "AgGrid examples (organization)" --url http://host.docker.internal:7800
   docker compose exec backend python -m scripts.workspace_admin plugin check-backend ag-grid
   ```

5. Do [step 4](#4-choose-the-backend-and-give-roles-access) in the admin area. Then put
   *Trades, server-side through the plugin backend* and *AgGrid SQL* on a dashboard.
