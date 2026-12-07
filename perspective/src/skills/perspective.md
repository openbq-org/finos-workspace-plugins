# Pivot grids and charts with the Perspective widgets

A Perspective card shows rows as a data grid or as one of 16 charts, grouped, split, sorted, filtered and with computed columns. Use it when the user wants to explore rows or see them as a chart. A plain list of a few values is better as text.

## Change a card on a dashboard

A card's view is its `view` setting: one JSON object, sent as text in `ui_args.config.view`. The user's sidebar writes the same setting.

1. Call `read_widget`. The current view is the text in `ui_args.config.view`.
   - When it is empty, the card shows the view its backend gave. Write a view with only the keys you change, such as `{"filter": [["status", "==", "Filled"]]}`, and leave every other key out. Never send `"columns": []`: an empty list hides every column, while a view without `columns` shows them all.
   - Otherwise it is the workspace the card saved, with `version`, `layout` and `panels`. A card with one panel saves this:

```json
{ "version": "5.10.0", "layout": { "type": "tab-layout", "tabs": ["main"], "selected": 0 },
  "panels": { "main": { "version": "5.10.0", "table": "data", "title": "data", "theme": "Pro", "plugin": "Datagrid", "plugin_config": {}, "columns_config": {},
    "columns": ["desk", "side", "notional"], "group_by": [], "split_by": [], "sort": [], "filter": [], "expressions": {}, "aggregates": {},
    "group_rollup_mode": "rollup", "split_rollup_mode": "flat" } } }
```

2. When `panels` holds one panel, take that panel's object (`panels.main` above) and leave out its `version`, `table` and `title`: without `table` the card keeps the table it shows. Change only the keys the user asked about and keep the others as they are, so the user's column styles stay. That object is the view you send. Never send `version`, `layout` or `panels` for a card with one panel.
3. When you change `plugin` to a chart, set `group_rollup_mode` and `split_rollup_mode` to `flat`, and give `columns` in the form that chart takes (see the table of roles below).
4. When `panels` holds several panels, or the workspace has `derived_tables`, `masters` or `global_filters`, send the whole workspace with your change in it.
5. Write the view as JSON text: every quote inside it is escaped as `\"`. Before you call `update_widget`, check that the text parses as JSON and that each brace and bracket closes once, in the order they opened.

The panel above, turned into a bar chart of notional by desk, split by side:

```json
{ "widget_uuid": "<uuid>", "ui_args": { "config": { "view": "{\"theme\": \"Pro\", \"plugin\": \"Y Bar\", \"plugin_config\": {}, \"columns_config\": {}, \"columns\": [\"notional\"], \"group_by\": [\"desk\"], \"split_by\": [\"side\"], \"sort\": [], \"filter\": [], \"expressions\": {}, \"aggregates\": {}, \"group_rollup_mode\": \"flat\", \"split_rollup_mode\": \"flat\"}" } } }
```

- `update_widget` answers ok once it has stored the setting. The card applies the view afterwards. A dry run checks the call, not the view.
- Give `table` only to show another of the card's tables, by a name the card has. A table the card does not have is refused.
- A view takes only the keys in the table below, `table`, `title`, `theme` and `settings` (true or false). Any other key, such as `type`, `row_pivots`, `column_pivots` or `aggregations`, is refused.
- If the card cannot apply a view, it shows the view its backend gave and tells the user why: text that is not JSON, a key it does not know, a column that does not exist, an expression that does not compile. Fix what you got wrong and send the view again.
- Read the view again before a second change, because the user may have changed it.
- When the user asks to group, filter, sort, chart or show other columns of a card, change the card's view. Do not answer with a table you computed instead, and do not say that the card changed unless `update_widget` answered ok.
- A widget with the parameter `selection` narrows its rows on its backend. Set it with `data_args`, as text such as `{"selection": "{\"filters\": [[\"desk\", \"==\", \"Delta One\"]]}"}`. Each filter is a column, `==` or `in`, and a value (a list for `in`). Empty text shows every row.
- Rows come from the card's endpoint. You cannot change them with `update_widget`; ask the user to change the data source, or show the rows you want in the chat.
- The view holds at most 24,000 characters.

## Show rows in the chat

`show_plugin_artifact` with the component `perspective/table` shows a card under your answer, which the user can add to a dashboard. Put the rows in `data.rows` and the view in `data.view`, as an object. Leave `config` out: its `view` is the setting of a card that is already on a dashboard. Give the card a `title`.

```json
{
  "title": "Notional by desk",
  "rows": [
    { "desk": "Equities Cash", "side": "BUY", "quantity": 1200, "price": 238.4, "notional": 286080.0, "traded_at": "2026-11-24T14:31:07Z" },
    { "desk": "Delta One", "side": "SELL", "quantity": 800, "price": 421.2, "notional": 336960.0, "traded_at": "2026-11-24T14:33:52Z" }
  ],
  "schema": { "notional": "float" },
  "view": { "plugin": "Y Bar", "group_by": ["desk"], "split_by": ["side"], "columns": ["notional"], "group_rollup_mode": "flat" }
}
```

- Rows are objects with the same keys. Dates and times are ISO 8601 text and become `date` or `datetime` columns. Nested objects become columns named `parent.child`, and an array in a cell becomes its JSON text.
- A column's type is read from its values and cannot change afterwards. A column whose values are all whole numbers becomes `integer`, even when it is a price or an amount; name it in `schema` as `float`. The types are `integer`, `float`, `boolean`, `date`, `datetime` and `string`.
- Give at most 5,000 rows, and say in your answer when you left rows out. Rows you loaded can fill `data.rows` through `from_table_id` or `sql` with `rows_key` set to `rows`, so they do not pass through your answer.
- For rows from several sources, give `tables` instead of `rows`. Each table has its own `rows`, `schema`, and either `index` (a key column: a later row with the same key replaces the old one) or `limit` (keep only the newest rows). `joins` combines two tables on a key column, and `view.table` names the table or join that the view shows:

```json
{
  "tables": {
    "trades": { "rows": [ { "symbol": "AAPL", "quantity": 500 } ] },
    "securities": { "rows": [ { "symbol": "AAPL", "sector": "Technology" } ] }
  },
  "joins": [ { "name": "trades_by_sector", "left": "trades", "right": "securities", "on": "symbol", "join_type": "left" } ],
  "view": { "table": "trades_by_sector", "group_by": ["sector"], "columns": ["quantity"] }
}
```

A join is read-only, updates when either table changes, and has the columns of both tables. `join_type` is `inner` (the default), `left` or `outer`.

## The keys of a view

All keys are optional.

| Key | What it does |
|---|---|
| `plugin` | How the rows are drawn. `Datagrid` (the default), `Summary`, or a chart: `Y Bar`, `X Bar`, `Y Line`, `Y Scatter`, `Y Area`, `X/Y Scatter`, `X/Y Line`, `Density`, `Treemap`, `Sunburst`, `Heatmap`, `Candlestick`, `OHLC`, `Map Scatter`, `Map Line`, `Map Density`. |
| `columns` | The columns to show: a list for the grid, `Summary` and a chart with one slot, and an object by slot name for a chart with several slots (see the table of roles). |
| `group_by` | Columns that make the rows into a tree of groups with totals. |
| `split_by` | Columns whose distinct values become columns of their own. |
| `sort` | `[["notional", "desc"]]`. Directions: `asc`, `desc`, `asc abs`, `desc abs`, and `col asc`, `col desc` for split columns. |
| `filter` | `[["side", "==", "BUY"], ["quantity", ">", 1000], ["venue", "is not null"]]`. `in` and `not in` take a list of values; `is null` and `is not null` take none. All must hold, unless `filter_op` is `or`. Operators for text: `==`, `!=`, `contains`, `begins with`, `ends with`, `in`, `not in`, `is null`, `is not null`. For numbers and dates: `==`, `!=`, `>`, `>=`, `<`, `<=`, `is null`, `is not null`. |
| `aggregates` | How a column is totalled in a group: `{"price": "avg"}`. The default is `sum` for numbers and `count` for the rest. Others: `min`, `max`, `median`, `first`, `last`, `distinct count`, `unique`, `any`, `stddev`, `var`, `pct sum parent`, `pct sum total`, `["weighted mean", ["quantity"]]`, `["max by", ["traded_at"]]`. |
| `expressions` | New columns: `{"spread": "\"ask\" - \"bid\""}`. Quote column names with double quotes, then list the new column in `columns`. |
| `windows` | Rolling columns: `{"10-tick average": {"column": "price", "aggregate": "avg", "rows": 10}}`, or `"cumulative": true`, or `"range"` with `order_by`. List the name in `columns`. |
| `group_rollup_mode` | `rollup` (the grid's default: subtotals and a total), `flat` (leaf groups only) or `total`. Every chart takes `flat` only. |
| `title` | The name in the card's tab. |
| `plugin_config` | The options of the plugin, as one flat object: `{"include_zero": false}`. |

### Roles of the columns in a chart

`group_by` and `split_by` have roles that depend on the chart. `columns` is a list for the grid, `Summary` and a chart with one slot. For a chart with several slots it is an object by slot name, such as `{"X Axis": "price", "Y Axis": "quantity", "Size": "notional"}`: the last slot, `Tooltip`, takes a list of columns, every other slot takes one column, and a slot that is left out stays empty. A chart accepts only the rollup modes in the last column, and `plugin_config` only the options below, each with its range and default.

| Chart | `group_by` | `split_by` | `columns` | Rollup modes |
|---|---|---|---|---|
| `Datagrid` | none | none | list of Columns | group `rollup`, `flat`, `total`; split `flat`, `rollup` |
| `X Bar` | Y Axis | Series | list of X Axis | group `flat`; split `flat` |
| `Y Bar` | X Axis | Series | list of Y Axis | group `flat`; split `flat` |
| `Y Line` | X Axis | Series | list of Y Axis | group `flat`; split `flat` |
| `Y Scatter` | X Axis | Series | list of Y Axis | group `flat`; split `flat` |
| `Y Area` | X Axis | Series | list of Y Axis | group `flat`; split `flat` |
| `X/Y Scatter` | none | none | object: `X Axis` (required), `Y Axis` (required), `Color`, `Size`, `Label`, `Tooltip` (a list) | group `flat`; split `flat` |
| `X/Y Line` | none | none | object: `X Axis` (required), `Y Axis` (required), `Tooltip` (a list) | group `flat`; split `flat` |
| `Density` | none | none | object: `X Axis` (required), `Y Axis` (required), `Color`, `Tooltip` (a list) | group `flat`; split `flat` |
| `Treemap` | Hierarchy | Facets | object: `Size` (required), `Color`, `Tooltip` (a list) | group `flat`; split `flat` |
| `Sunburst` | Hierarchy | Facets | object: `Size` (required), `Color`, `Tooltip` (a list) | group `flat`; split `flat` |
| `Heatmap` | X Axis | Y Axis | list of Color | group `flat`; split `flat` |
| `Candlestick` | X Axis | Series | object: `Open` (required), `Close`, `High`, `Low`, `Tooltip` (a list) | group `flat`; split `flat` |
| `OHLC` | X Axis | Series | object: `Open` (required), `Close`, `High`, `Low`, `Tooltip` (a list) | group `flat`; split `flat` |
| `Map Scatter` | none | none | object: `Longitude` (required), `Latitude` (required), `Color`, `Size`, `Label`, `Tooltip` (a list) | group `flat`; split `flat` |
| `Map Line` | none | none | object: `Longitude` (required), `Latitude` (required), `Tooltip` (a list) | group `flat`; split `flat` |
| `Map Density` | none | none | object: `Longitude` (required), `Latitude` (required), `Color`, `Tooltip` (a list) | group `flat`; split `flat` |
| `Summary` | none | none | list of Columns | group `total`; split `flat`, `rollup` |

The map charts draw OpenStreetMap or VersaTiles tiles behind the points, and show the points on a blank background when the administrator has removed those hosts.

### Options of a plugin

`plugin_config` is a flat object of the options of the chart that the view uses. A key that the chart does not have is refused.

- `Datagrid`: `edit_mode` (EDIT | READ_ONLY | SELECT_ROW | SELECT_COLUMN | SELECT_REGION | SELECT_ROW_TREE; READ_ONLY), `scroll_lock` (true or false, false), `column_menus` (true or false, false), `font_family` (text; inherit), `font_size` (4–96; 12), `bold` (true or false, false), `italic` (true or false, false), `align` (left | center | right), `word_wrap` (true or false, false), `row_height` (8–512; 23), `zebra_rows` (0–; 0).
- `X Bar`, `Y Bar`, `Y Area`: `auto_alt_y_axis` (true or false, false), `include_zero` (true or false, true), `domain_mode` (fit | expand; expand), `facet_mode` (grid | overlay | last_group_by_grid | last_group_by_overlay; overlay), `series_zoom_mode` (dynamic | fixed; dynamic), `line_width_px` (0.5–16; 2), `point_size_px` (1–32; 8), `band_inner_frac` (0.1–1; 0.5), `bar_inner_pad` (0–0.9; 0.1), `group_pad` (0–2; 0), `legend_mode` (auto | sidebar | none | floating; auto), `legend_size_mode` (auto | fixed; auto), `legend_width_px` (0–512; 0), `legend_height_px` (48–1024; 160), `legend_anchor` (top-left | top-right | bottom-left | bottom-right; top-right), `legend_x` (0–1; 0), `legend_y` (0–1; 0), `legend_opacity` (0–1; 0.8), `tooltip_max_column_px` (40–512; 160), `tooltip_opacity` (0–1; 0.8).
- `Y Line`, `Y Scatter`: `auto_alt_y_axis` (true or false, false), `include_zero` (true or false, false), `domain_mode` (fit | expand; expand), `facet_mode` (grid | overlay | last_group_by_grid | last_group_by_overlay; overlay), `series_zoom_mode` (dynamic | fixed; dynamic), `line_width_px` (0.5–16; 2), `point_size_px` (1–32; 8), `band_inner_frac` (0.1–1; 0.5), `bar_inner_pad` (0–0.9; 0.1), `group_pad` (0–2; 0), `legend_mode` (auto | sidebar | none | floating; auto), `legend_size_mode` (auto | fixed; auto), `legend_width_px` (0–512; 0), `legend_height_px` (48–1024; 160), `legend_anchor` (top-left | top-right | bottom-left | bottom-right; top-right), `legend_x` (0–1; 0), `legend_y` (0–1; 0), `legend_opacity` (0–1; 0.8), `tooltip_max_column_px` (40–512; 160), `tooltip_opacity` (0–1; 0.8).
- `X/Y Scatter`, `X/Y Line`: `domain_mode` (fit | expand; expand), `facet_mode` (grid | overlay; grid), `facet_zoom_mode` (shared | independent; shared), `line_width_px` (0.5–16; 2), `point_size_px` (1–32; 8), `legend_mode` (auto | sidebar | none | floating; auto), `legend_size_mode` (auto | fixed; auto), `legend_width_px` (0–512; 0), `legend_height_px` (48–1024; 160), `legend_anchor` (top-left | top-right | bottom-left | bottom-right; top-right), `legend_x` (0–1; 0), `legend_y` (0–1; 0), `legend_opacity` (0–1; 0.8), `tooltip_max_column_px` (40–512; 160), `tooltip_opacity` (0–1; 0.8).
- `Density`: `domain_mode` (fit | expand; expand), `facet_mode` (grid | overlay; grid), `facet_zoom_mode` (shared | independent; shared), `gradient_color_mode` (mean | density | extreme | signed; mean), `gradient_radius_px` (2–256; 32), `gradient_intensity` (0.05–4; 0.6), `gradient_heat_max` (0.1–64; 4), `legend_mode` (auto | sidebar | none | floating; auto), `legend_size_mode` (auto | fixed; auto), `legend_width_px` (0–512; 0), `legend_height_px` (48–1024; 160), `legend_anchor` (top-left | top-right | bottom-left | bottom-right; top-right), `legend_x` (0–1; 0), `legend_y` (0–1; 0), `legend_opacity` (0–1; 0.8), `tooltip_max_column_px` (40–512; 160), `tooltip_opacity` (0–1; 0.8).
- `Treemap`: `legend_mode` (auto | sidebar | none | floating; sidebar), `legend_size_mode` (auto | fixed; auto), `legend_width_px` (0–512; 0), `legend_height_px` (48–1024; 160), `legend_anchor` (top-left | top-right | bottom-left | bottom-right; top-right), `legend_x` (0–1; 0), `legend_y` (0–1; 0), `legend_opacity` (0–1; 0.8), `tooltip_max_column_px` (40–512; 160), `tooltip_opacity` (0–1; 0.8).
- `Sunburst`: `legend_mode` (auto | sidebar | none | floating; auto), `legend_size_mode` (auto | fixed; auto), `legend_width_px` (0–512; 0), `legend_height_px` (48–1024; 160), `legend_anchor` (top-left | top-right | bottom-left | bottom-right; top-right), `legend_x` (0–1; 0), `legend_y` (0–1; 0), `legend_opacity` (0–1; 0.8), `tooltip_max_column_px` (40–512; 160), `tooltip_opacity` (0–1; 0.8).
- `Heatmap`: `facet_zoom_mode` (shared | independent; shared), `legend_mode` (auto | sidebar | none | floating; sidebar), `legend_size_mode` (auto | fixed; auto), `legend_width_px` (0–512; 0), `legend_height_px` (48–1024; 160), `legend_anchor` (top-left | top-right | bottom-left | bottom-right; top-right), `legend_x` (0–1; 0), `legend_y` (0–1; 0), `legend_opacity` (0–1; 0.8), `tooltip_max_column_px` (40–512; 160), `tooltip_opacity` (0–1; 0.8).
- `Candlestick`, `OHLC`: `domain_mode` (fit | expand; expand), `facet_mode` (grid | overlay; overlay), `series_zoom_mode` (dynamic | fixed; dynamic), `band_inner_frac` (0.1–1; 0.5), `bar_inner_pad` (0–0.9; 0.1), `wick_width_px` (0.5–8; 1), `ohlc_line_width_px` (0.5–8; 1), `tooltip_max_column_px` (40–512; 160), `tooltip_opacity` (0–1; 0.8).
- `Map Scatter`: `domain_mode` (fit | expand; expand), `numeric_axes` (true or false, true), `facet_mode` (grid | overlay; grid), `facet_zoom_mode` (shared | independent; shared), `point_size_px` (1–32; 8), `map_tile_provider` (osm | versatiles-satellite; osm), `map_tile_alpha` (0–1; 1), `legend_mode` (auto | sidebar | none | floating; auto), `legend_size_mode` (auto | fixed; auto), `legend_width_px` (0–512; 0), `legend_height_px` (48–1024; 160), `legend_anchor` (top-left | top-right | bottom-left | bottom-right; top-right), `legend_x` (0–1; 0), `legend_y` (0–1; 0), `legend_opacity` (0–1; 0.8), `tooltip_max_column_px` (40–512; 160), `tooltip_opacity` (0–1; 0.8).
- `Map Line`: `domain_mode` (fit | expand; expand), `numeric_axes` (true or false, true), `facet_mode` (grid | overlay; grid), `facet_zoom_mode` (shared | independent; shared), `line_width_px` (0.5–16; 2), `map_tile_provider` (osm | versatiles-satellite; osm), `map_tile_alpha` (0–1; 1), `legend_mode` (auto | sidebar | none | floating; auto), `legend_size_mode` (auto | fixed; auto), `legend_width_px` (0–512; 0), `legend_height_px` (48–1024; 160), `legend_anchor` (top-left | top-right | bottom-left | bottom-right; top-right), `legend_x` (0–1; 0), `legend_y` (0–1; 0), `legend_opacity` (0–1; 0.8), `tooltip_max_column_px` (40–512; 160), `tooltip_opacity` (0–1; 0.8).
- `Map Density`: `domain_mode` (fit | expand; expand), `numeric_axes` (true or false, true), `facet_mode` (grid | overlay; grid), `facet_zoom_mode` (shared | independent; shared), `gradient_color_mode` (mean | density | extreme | signed; mean), `gradient_radius_px` (2–256; 32), `gradient_intensity` (0.05–4; 0.6), `gradient_heat_max` (0.1–64; 4), `map_tile_provider` (osm | versatiles-satellite; osm), `map_tile_alpha` (0–1; 1), `legend_mode` (auto | sidebar | none | floating; auto), `legend_size_mode` (auto | fixed; auto), `legend_width_px` (0–512; 0), `legend_height_px` (48–1024; 160), `legend_anchor` (top-left | top-right | bottom-left | bottom-right; top-right), `legend_x` (0–1; 0), `legend_y` (0–1; 0), `legend_opacity` (0–1; 0.8), `tooltip_max_column_px` (40–512; 160), `tooltip_opacity` (0–1; 0.8).
- `Summary`: `label_position` (auto | top | bottom | left | right | none; auto), `value_fit` (uniform | independent; uniform), `layout_mode` (flat | hierarchy; flat), `grid_columns` (0–100; 0), `grid_rows` (0–100; 0), `font_family` (text; inherit), `bold` (true or false, false), `italic` (true or false, false), `align` (left | center | right).
### Examples

A pivot of totals by desk and side:

```json
{ "plugin": "Datagrid", "group_by": ["desk"], "split_by": ["side"], "columns": ["notional"], "sort": [["notional", "desc"]] }
```

A line of average price per minute, one line per symbol:

```json
{ "plugin": "Y Line", "group_by": ["minute"], "split_by": ["symbol"], "columns": ["price"], "aggregates": { "price": "avg" },
  "group_rollup_mode": "flat", "expressions": { "minute": "bucket(\"traded_at\", 'm')" } }
```

A treemap of exposure by sector and symbol, sized by notional and colored by P&L:

```json
{ "plugin": "Treemap", "group_by": ["sector", "symbol"], "columns": { "Size": "notional", "Color": "pnl" }, "group_rollup_mode": "flat" }
```

A moving average next to the price:

```json
{ "plugin": "Y Line", "group_by": ["traded_at"], "columns": ["price", "average_20"], "group_rollup_mode": "flat",
  "windows": { "average_20": { "column": "price", "aggregate": "avg", "rows": 20 } } }
```

Several panels, each with its own view, arranged in a grid:

```json
{
  "panels": {
    "by_desk": { "table": "data", "title": "By desk", "plugin": "Y Bar", "group_by": ["desk"], "columns": ["notional"], "group_rollup_mode": "flat" },
    "blotter": { "table": "data", "title": "Blotter", "plugin": "Datagrid" }
  },
  "layout": { "type": "split-layout", "orientation": "vertical", "sizes": [0.5, 0.5],
    "children": [ { "type": "tab-layout", "tabs": ["by_desk"] }, { "type": "tab-layout", "tabs": ["blotter"] } ] }
}
```

### Expressions

Expressions use column names in double quotes and run on each row before any totals. Operators: `+ - * / %`, `== != < > <= >=`, `and or not`, `if ... else ...`. Functions: `abs ceil floor round sqrt exp log pow min max clamp`, `upper lower concat length substring replace match`, `bucket(x, 'D')` (units `s m h D W M Y`; on numbers `bucket(x, 10)`), `hour_of_day day_of_week month_of_year`, `today() now()`, `to_string to_integer to_float to_boolean`, `is_null is_not_null`, `percent_of(a, b)`. A date cannot be added to a number directly: convert with `float("date")`, add milliseconds, and convert back with `datetime(...)`. An expression cannot use another expression. A ratio of two totals cannot be an expression, because each row is divided before the totals are added; give the two totals as columns and say so.

## The kinds of card

- `perspective`: the rows of one endpoint answer, loaded into the card. Everything in the view works.
- `perspective-streaming`: kept current by a feed. Its table can have a key (`index`), so a row with the same key replaces the old one, or a `limit` that keeps only the newest rows. Say that the numbers change while the user looks at the card.
- `perspective-virtual`: the table stays in a DuckDB or a ClickHouse, and only the visible rows are loaded. Group by, sort (also by an aggregate), filters, aggregates, computed columns and window columns work; split by works in DuckDB only; the rollup mode `total` does not work. A view that the database refuses comes back as a message; simplify it. You cannot change which table the card shows.
- `perspective-websocket`: the tables of a Perspective server that the organization runs, computed on that server, which pushes updates. You cannot change which server the card talks to.

## Limits

- A table that does not fit in the browser belongs in a `perspective-virtual` card, not in rows you copy in.
- A chart with very many cells asks the user to confirm before it draws.
- Say what stands out in the data. Do not read out every row.
