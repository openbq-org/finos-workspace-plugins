import { mountFilterBar } from "./filterBar.js";
import {
  applyTheme,
  attachCardActions,
  clipboardActions,
  cellExpressionsOf,
  columnFieldsOf,
  columnHeadersOf,
  compactColumnDefs,
  createGrid,
  sampleRows,
  visibleRowsOf,
  createTracker,
  exportsAllowed,
  displaySettingsOf,
  fieldsOf,
  filterModelOf,
  gridOptionsFor,
  groupingOf,
  idFieldOf,
  keyOf,
  modeOf,
  LOADED_EXPORTS,
  loadedExport,
  setLicense,
  sortModelOf,
  withExpressions,
  writeGroupedParam,
} from "./grid.js";
import { createChartView } from "./ag-table-chart/chartView.js";
import { onCellClick, renderFnsOf } from "./ag-table-chart/columns.js";
import { headerFromField } from "./ag-table-chart/format.js";
import { chartSettingsOf } from "./table.js";
import { queryEndpoint, sameParam } from "./requests.js";
import { attachGridEvents } from "./gridEvents.js";

export const DEFAULT_PAGE_SIZE = 100;
export const PIVOT_SEPARATOR = "|";

export function ssrmRowId(idField) {
  return ({ api, data, level, parentKeys = [] }) => {
    const own = keyOf(data, idField);
    if (own !== null) return [...parentKeys, own].join("/");
    const groupField = api.getRowGroupColumns()[level]?.getColDef().field;
    return [...parentKeys, String(groupField ? data?.[groupField] : JSON.stringify(data))].join("/");
  };
}

/** True when the definition names the fields that identify a row. */
export function hasRowIds(definition) {
  return typeof definition?.wsRowIdColumn === "string" || (Array.isArray(definition?.wsRowIdColumns) && definition.wsRowIdColumns.length > 0);
}

export function withGroupedParamColumns(columns, configuredColumns, fieldOf = (field) => field) {
  const clicks = new Map(
    (Array.isArray(configuredColumns) ? configuredColumns : [])
      .filter((column) => column?.field && renderFnsOf(column).includes("cellOnClick") &&
        column.renderFnParams?.actionType === "groupBy" && column.renderFnParams.groupBy?.paramName)
      .map((column) => {
        const field = fieldOf(column.field);
        const { groupBy } = column.renderFnParams;
        const valueField = groupBy.valueField && fieldOf(groupBy.valueField);
        return [field, { field, renderFnParams: { actionType: "groupBy", groupBy: { ...groupBy, valueField } } }];
      })
      .filter(([field]) => field !== undefined),
  );
  if (!clicks.size) return columns;
  const decorate = (list) => list.map((column) => {
    if (Array.isArray(column.children)) return { ...column, children: decorate(column.children) };
    const configured = clicks.get(column.field);
    if (!configured) return column;
    const original = typeof column.onCellClicked === "function" ? column.onCellClicked : undefined;
    return {
      ...column,
      onCellClicked(params) {
        original?.(params);
        if (params.data) onCellClick(configured, params);
      },
      cellClassRules: { ...column.cellClassRules, "ag-table-chart-clickable": (params) => Boolean(params.data) },
    };
  });
  return decorate(columns);
}

export function watchRowParams(model, refresh, { excluded = new Set(), waitForData = false } = {}) {
  let current = model.get("params") || {};
  let waiting = false;
  let timer;
  const schedule = () => {
    waiting = false;
    clearTimeout(timer);
    timer = setTimeout(refresh, 0);
  };
  const onParams = () => {
    const next = model.get("params") || {};
    const names = new Set([...Object.keys(current), ...Object.keys(next)]);
    const changed = [...names].some((name) => !excluded.has(name) && !sameParam(current[name], next[name]));
    current = next;
    if (!changed) return;
    if (waitForData) waiting = true;
    else schedule();
  };
  const onData = () => {
    onParams();
    if (waiting && model.get("data") != null) schedule();
  };
  model.on("change:params", onParams);
  if (waitForData) model.on("change:data", onData);
  return () => {
    clearTimeout(timer);
    model.off("change:params", onParams);
    if (waitForData) model.off("change:data", onData);
  };
}

export function optionsFor({ model, definition, columnDefs, gridOptions = {}, datasource, initialState, context }) {
  const pageSize = displaySettingsOf(model).pageSize ?? definition.pageSize ?? DEFAULT_PAGE_SIZE;
  return gridOptionsFor({
    model,
    serverSide: true,
    gridOptions,
    rowModelType: "serverSide",
    serverSideDatasource: datasource,
    maxConcurrentDatasourceRequests: 1,
    serverSidePivotResultFieldSeparator: PIVOT_SEPARATOR,
    pagination: true,
    paginationPageSize: pageSize,
    cacheBlockSize: pageSize,
    maxBlocksInCache: 10,
    columnDefs,
    ...(initialState && typeof initialState === "object" ? { initialState } : {}),
    ...(hasRowIds(definition) ? { getRowId: ssrmRowId(idFieldOf(definition)) } : {}),
    ...(context ? { context } : {}),
  });
}

/**
 * The columns of the first answer: its `columnDefs`, or else the fields of its `rowData`, as a
 * backend that answers rows only (with `rowCount`) has them. Null until one of them is there.
 */
export function startColumnsOf(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  if (Array.isArray(data.columnDefs)) return data.columnDefs;
  if (!Array.isArray(data.rowData) || !data.rowData.length) return null;
  return fieldsOf(data.rowData).map((field) => ({ field, headerName: headerFromField(field) }));
}

/** True when a getRows request asks for what the first answer already holds: the first rows, with no grouping, filter or sort. */
export function isFirstBlock(request) {
  return (request.startRow ?? 0) === 0 && !request.rowGroupCols?.length && !request.groupKeys?.length && !request.pivotMode && !request.sortModel?.length && !Object.keys(request.filterModel ?? {}).length;
}

export function answerOf(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return { error: "The endpoint did not answer with an object." };
  if (typeof data.error === "string") return { error: data.error };
  if (!Array.isArray(data.rowData)) return { error: "The endpoint's answer has no rowData." };
  return {
    success: {
      rowData: data.rowData,
      ...(typeof data.rowCount === "number" ? { rowCount: data.rowCount } : {}),
      ...(Array.isArray(data.pivotResultFields ?? data.pivotFields) ? { pivotResultFields: data.pivotResultFields ?? data.pivotFields } : {}),
    },
  };
}

export async function backendCall(experimental, route, args = {}) {
  const [answer] = await experimental.invoke("core:backend:call", { route, args });
  return answer;
}

export function backendColumnDefs(columns) {
  return (Array.isArray(columns) ? columns : []).map(({ name, kind }) => ({
    field: name,
    headerName: headerFromField(name),
    ...(kind === "number" ? { type: "numericColumn", filter: "agNumberColumnFilter" } : kind === "date" ? { filter: "agDateColumnFilter" } : { filter: "agTextColumnFilter" }),
  }));
}

export function backendRows(experimental, table) {
  return async (request) => {
    const answer = await backendCall(experimental, "ssrm_rows", { table, request: JSON.stringify(request) });
    if (!answer || typeof answer !== "object") return { error: "The plugin's backend did not answer." };
    if (typeof answer.error === "string") return { error: answer.error };
    return { rowData: answer.rows, rowCount: answer.rowCount, ...(Array.isArray(answer.pivotResultFields) ? { pivotResultFields: answer.pivotResultFields } : {}) };
  };
}

export function createDatasource({ query, say, first = null }) {
  const fail = (params, error) => {
    say(error);
    params.fail();
  };
  let held = first;
  return {
    discardFirst() {
      held = null;
    },
    getRows(params) {
      const ready = held;
      held = null;
      const { pivotMode, rowGroupCols = [], groupKeys = [] } = params.request;
      if (pivotMode && rowGroupCols.length && groupKeys.length >= rowGroupCols.length) {
        params.success({ rowData: [], rowCount: 0 });
        return;
      }
      if (ready && isFirstBlock(params.request)) {
        const answer = answerOf(ready);
        if (!answer.error) {
          params.success(answer.success);
          return;
        }
      }
      query(params.request).then(
        (data) => {
          const answer = answerOf(data);
          if (answer.error) return fail(params, answer.error);
          say("");
          params.success(answer.success);
        },
        (error) => fail(params, error instanceof Error ? error.message : String(error)),
      );
    },
  };
}

/**
 * The chart of a server-side grid's current page, which the card's Chart toggle shows and hides:
 * drawn again when the page or its rows change, with the chart type the user picked.
 */
export function mountPageChart({ api, gridEl, chartEl, chartView, saved, model, tracker }) {
  const rowRange = () => {
    const count = api.getDisplayedRowCount();
    if (!count) return null;
    const size = api.paginationGetPageSize?.() || count;
    const start = (api.paginationGetCurrentPage?.() ?? 0) * size;
    return { rowStartIndex: Math.min(start, count - 1), rowEndIndex: Math.min(start + size, count) - 1 };
  };
  const view = createChartView({
    api,
    gridEl,
    chartEl,
    chartView,
    saved,
    mode: modeOf(model),
    rowRange,
    settings: () => chartSettingsOf(model),
    onChange: (value) => {
      tracker.state.chartView = value;
      tracker.persist();
    },
  });
  let timer;
  const follow = () => {
    clearTimeout(timer);
    timer = setTimeout(() => !api.isDestroyed() && view.rebuild(), 150);
  };
  api.addEventListener("paginationChanged", follow);
  api.addEventListener("modelUpdated", follow);
  return {
    get isOpen() { return view.isOpen; },
    show(on) {
      if (!on) return view.close();
      if (view.isOpen) return;
      view.open();
      view.rebuild();
    },
    setMode: (mode) => view.setMode(mode),
    destroy() {
      clearTimeout(timer);
      if (!api.isDestroyed()) {
        api.removeEventListener("paginationChanged", follow);
        api.removeEventListener("modelUpdated", follow);
      }
      view.destroy();
    },
  };
}

let api = null;

export default {
  initialize({ model }) {
    setLicense(model);
    return {
      exportOptions: () => (api && exportsAllowed(model) ? LOADED_EXPORTS : []),
      exportData: (id) => (api && exportsAllowed(model) ? loadedExport(api, id) : null),
      copilotContext: () => {
        if (!api) return null;
        const loaded = visibleRowsOf(api, 500, (fn) => api.forEachNode(fn));
        return {
          columns: columnFieldsOf(api),
          columnHeaders: columnHeadersOf(api),
          rows: sampleRows(loaded),
          rowsLoaded: loaded.length,
          rowsAtThisLevel: api.getDisplayedRowCount(),
          filterModel: filterModelOf(api),
          sortModel: sortModelOf(api),
          grouping: groupingOf(api),
        };
      },
    };
  },

  async render({ model, el, signal, experimental }) {
    el.replaceChildren();
    const definition = model.get("definition") || {};
    const root = document.createElement("div");
    root.className = "ag-stack";
    const strip = document.createElement("div");
    strip.className = "ag-strip";
    strip.setAttribute("aria-live", "polite");
    const chartsOn = definition.enableCharts !== false;
    const body = document.createElement("div");
    body.className = "ag-fill";
    const gridEl = document.createElement("div");
    Object.assign(gridEl.style, { position: "absolute", inset: "0" });
    const chartEl = document.createElement("div");
    chartEl.className = "ag-table-chart-chart";
    Object.assign(chartEl.style, { position: "absolute", inset: "0", visibility: "hidden" });
    body.append(gridEl, chartEl);
    root.append(strip, body);
    el.appendChild(root);
    const say = (text) => { strip.textContent = text; };
    let chartView = null;
    const chartSetting = () => (model.get("config") || {}).chart;
    const setChartSetting = (on) => {
      try {
        model.set("config", { ...(model.get("config") || {}), chart: on });
        Promise.resolve(model.save_changes()).catch(() => {});
      } catch {}
    };

    const saved = model.get("state") || {};
    const tracker = createTracker(model, { grid: saved.grid ?? null, chartView: saved.chartView ?? null, agentPrompt: null });
    let detach = () => {};
    let detachActions = () => {};
    let detachGridEvents = () => {};
    let detachParams = () => {};
    let filterBar = null;
    let gridOptions = {};

    const table = typeof definition.table === "string" && definition.table ? definition.table : null;

    const start = () => {
      if (table) return;
      const data = model.get("data");
      const startColumns = api ? null : startColumnsOf(data);
      if (!startColumns) return;
      gridOptions = data.gridOptions && typeof data.gridOptions === "object" ? data.gridOptions : {};
      const rowsOnly = !Array.isArray(data.columnDefs);
      const sample = rowsOnly ? data.rowData : [];
      mount(startColumns, sample, createDatasource({ query: (body) => queryEndpoint(experimental, body), say, first: rowsOnly && !saved.grid ? data : null }));
    };

    const startFromBackend = async () => {
      let answer;
      try {
        answer = await backendCall(experimental, "ssrm_columns", { table });
      } catch (error) {
        say(`The plugin's backend could not be reached: ${error instanceof Error ? error.message : String(error)}`);
        return;
      }
      if (signal.aborted || api) return;
      if (typeof answer?.error === "string") {
        say(answer.error);
        return;
      }
      mount(backendColumnDefs(answer?.columns), [], createDatasource({ query: backendRows(experimental, table), say }));
    };

    const mount = (startColumns, sample, datasource) => {
      const context = {
        actions: {
          ...clipboardActions({ experimental, tracker }),
          groupBy: (...args) => writeGroupedParam({ model, experimental, tracker }, ...args),
        },
        chartView: definition.chartView ?? {},
      };
      const columns = withGroupedParamColumns(startColumns, definition.columnsDefs);
      const columnDefs = compactColumnDefs(withExpressions(columns, sample, { cellExpressions: cellExpressionsOf(gridOptions, definition) }), sample);
      api = createGrid(gridEl, optionsFor({ model, definition, columnDefs, gridOptions, datasource, initialState: saved.grid, context }));
      detachParams = watchRowParams(model, () => {
        datasource.discardFirst();
        api.refreshServerSide({ purge: true });
      });
      const resize = () => api && !api.isDestroyed() && api.autoSizeAllColumns();
      for (const name of ["columnRowGroupChanged", "columnValueChanged", "columnPivotChanged", "columnPivotModeChanged"]) api.addEventListener(name, () => setTimeout(resize, 0));
      detach = tracker.attach(api);
      detachActions = attachCardActions(api, model);
      detachGridEvents = attachGridEvents(api, definition.gridEvents, { experimental });
      filterBar = mountFilterBar(api, root, { before: body, enabled: () => (model.get("config") || {}).filterBar !== false });
      const chartFirst = chartSetting() ?? definition.chartView?.enabled === true;
      if (chartsOn) chartView = mountPageChart({ api, gridEl, chartEl, chartView: definition.chartView ?? {}, saved: { ...(saved.chartView ?? {}), open: chartFirst }, model, tracker });
      if (chartView && chartFirst && chartSetting() === undefined) setChartSetting(true);
      tracker.gridRestored();
      say("");
    };
    say("Loading the columns…");
    if (table) startFromBackend();
    else start();
    model.on("change:data", start);

    const onTheme = () => {
      const mode = applyTheme(api, model, gridOptions);
      filterBar?.refresh();
      if (mode) chartView?.setMode(mode);
    };
    const onChartSetting = () => {
      if (!api) return;
      const on = chartSetting() === true;
      if (chartView) return chartView.show(on);
      if (!on) return;
      experimental?.invoke?.("core:ui:notify", { level: "info", text: "Charts are off for this widget." }).catch(() => {});
      setChartSetting(false);
    };
    const onEvent = (event) => {
      if (event?.kind !== "workspace-event" || !api) return;
      if (event.name === "refresh") api.refreshServerSide({ purge: true });
      if (event.name !== "stream" || !Array.isArray(event.messages)) return;
      for (const message of event.messages) {
        if (message?.op === "transaction") {
          const { route, add, update, remove, addIndex } = message;
          api.applyServerSideTransactionAsync({
            ...(Array.isArray(route) ? { route: route.map(String) } : {}),
            ...(Array.isArray(add) ? { add } : {}),
            ...(Array.isArray(update) ? { update } : {}),
            ...(Array.isArray(remove) ? { remove } : {}),
            ...(typeof addIndex === "number" ? { addIndex } : {}),
          });
        } else if (message?.op === "refresh") {
          api.refreshServerSide({ ...(Array.isArray(message.route) ? { route: message.route.map(String) } : {}), purge: message.purge === true });
        }
      }
    };
    model.on("change:theme", onTheme);
    model.on("change:config", onTheme);
    model.on("msg:custom", onEvent);
    model.on("change:config", onChartSetting);

    signal.addEventListener("abort", () => {
      model.off("change:data", start);
      model.off("change:theme", onTheme);
      model.off("change:config", onTheme);
      model.off("msg:custom", onEvent);
      model.off("change:config", onChartSetting);
      detach();
      detachActions();
      detachGridEvents();
      detachParams();
      filterBar?.destroy();
      chartView?.destroy();
      api?.destroy();
      api = null;
    });
  },
};
