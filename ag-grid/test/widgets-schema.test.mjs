import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { widgetCatalogProblems, widgetsSchemaOf } from "../widgets-schema.mjs";

const manifest = JSON.parse(readFileSync(new URL("../src/plugin.json", import.meta.url), "utf8"));
const schema = widgetsSchemaOf(manifest);

const param = (paramName, type = "text", fields = {}) => ({ paramName, type, ...fields });
const widget = (id, fields = {}, definition = {}) => {
  const type = `aggrid-${id}`;
  return { name: `${id} data`, description: `Data for ${id}`, endpoint: `/${id}`, type, ...fields,
    data: { ...fields.data, [type]: definition } };
};
const click = (paramName) => ({ field: "id", renderFn: "cellOnClick", renderFnParams: { actionType: "groupBy", groupBy: { paramName } } });
const issues = (definition) => widgetCatalogProblems(schema, { example: definition });

function rejects(definition, reason) {
  const problems = issues(definition);
  assert.ok(problems.some(({ pointer, message }) => reason.test(`${pointer} ${message}`)), JSON.stringify(problems));
}

test("the composed catalog accepts the six AG Grid types and native parameter rows", () => {
  const event = param("event_id", "endpoint", { optionsEndpoint: "/events", value: "first" });
  assert.deepEqual(widgetCatalogProblems(schema, {
    table: widget("table", { params: [[event, param("minimum", "number")]] }, { columnsDefs: [click("event_id")] }),
    ssrm: widget("ssrm", { method: "POST", params: [event] }),
    infinite: widget("infinite", { params: [param("offset", "number", { value: 0 }), param("limit", "number", { value: 20 })] }),
    streaming: widget("streaming", { params: [event], data: { streamEndpoint: "/stream" } }),
    file: widget("file", { params: [event] }, { sheet: "Events" }),
    sql: widget("sql", { method: "POST", params: [param("sql", "text", { in: "body", show: false }), event] }, { serverSide: true }),
  }), []);
});

test("the composed catalog retains base Workspace validation and plugin definition validation", () => {
  rejects(widget("table", { method: "PATCH" }), /method/i);
  assert.notDeepEqual(issues(widget("table", { params: [param("theme")] })), []);
  rejects(widget("file", {}, { sheet: 1 }), /sheet/i);
});

test("SSRM, paged SQL, and nonempty grid events need POST", () => {
  rejects(widget("ssrm"), /method|POST/i);
  rejects(widget("sql", { params: [param("sql")] }, { serverSide: true }), /method|POST/i);
  for (const id of ["table", "infinite", "streaming", "file", "sql"]) {
    const params = id === "sql" ? [param("query")] : id === "infinite" ? [param("offset", "number")] : [];
    assert.deepEqual(issues(widget(id, { params }, { gridEvents: [] })), [], id);
    rejects(widget(id, { params }, { gridEvents: ["cellClicked"] }), /method|POST/i);
    assert.deepEqual(issues(widget(id, { method: "POST", params }, { gridEvents: ["cellClicked"] })), [], id);
  }
  assert.deepEqual(issues(widget("ssrm", { method: "POST" }, { gridEvents: ["cellClicked"] })), []);
});

test("client SQL can use GET with its declared statement parameter", () => {
  for (const name of ["sql", "query"]) {
    assert.deepEqual(issues(widget("sql", { params: [[param(name, "text", { value: "SELECT 1" })]] })), [], name);
    for (const property of ["multiple", "multiSelect"]) {
      rejects(widget("sql", { params: [param(name, "text", { [property]: true })] }), /\/params|single/i);
    }
  }
  rejects(widget("sql", { method: "POST", params: [param("statement")] }), /\/params|sql|query/i);
});

test("Infinite accepts an advancing parameter or direct POST paging", () => {
  const requestParams = { offset: "skip", limit: "top" };
  const declared = [param("skip", "number", { value: 0 }), param("top", "number", { value: 20 })];
  for (const name of ["startRow", "endRow", "offset"]) {
    assert.deepEqual(issues(widget("infinite", { params: [param(name, "number")] })), [], name);
  }
  assert.deepEqual(issues(widget("infinite", { params: [declared] }, { requestParams })), []);
  assert.deepEqual(issues(widget("infinite", { method: "POST", params: declared }, { requestParams })), []);
  assert.deepEqual(issues(widget("infinite", { method: "POST", params: [param("event_id")] })), []);
  assert.deepEqual(issues(widget("infinite", { method: "POST", params: [param("sort")] }, {
    requestParams: { sort: "grid_sort" }, columnsDefs: [click("sort")],
  })), []);
  rejects(widget("infinite"), /params|offset|startRow|endRow|paging|block/i);
  rejects(widget("infinite", { params: [param("sort"), param("limit", "number")] }), /\/params|offset|startRow|endRow|paging|block/i);
  rejects(widget("infinite", { method: "POST", params: [declared[1]] }, { requestParams }), /offset|startRow|endRow|paging|block/i);
  rejects(widget("infinite", { params: [declared[0]] }, { requestParams }), /requestParams\/limit/i);
});

test("linked cells require a declared target outside the grid's transport parameters", () => {
  rejects(widget("table", { params: [param("event_id")] }, { columnsDefs: [click("missing")] }), /missing|groupBy/i);
  rejects(widget("sql", { params: [param("query")] }, { columnsDefs: [click("query")] }), /query|groupBy/i);
  const requestParams = { offset: "skip" };
  const params = [param("skip", "number"), param("event_id")];
  assert.deepEqual(issues(widget("infinite", { params }, { requestParams, columnsDefs: [click("event_id")] })), []);
  rejects(widget("infinite", { params }, { requestParams, columnsDefs: [click("skip")] }), /skip|groupBy/i);
  assert.deepEqual(issues(widget("table", {
    endpoint: "/events/{event_id}", params: [param("event_id")],
  }, { columnsDefs: [click("event_id"), { ...click("missing"), renderFn: "greenRed" }] })), []);
});

test("form fields cannot receive a linked click, and reports escape widget IDs", () => {
  const form = param("choose", "form", { endpoint: "/choose", inputParams: [param("event_id")] });
  for (const name of ["choose", "event_id"]) {
    const definition = widget("table", { params: [[form]] }, { columnsDefs: [click(name)] });
    const problems = widgetCatalogProblems(schema, { "source/tilde~name": definition });
    assert.ok(problems.some(({ pointer }) => pointer.startsWith("/source~1tilde~0name/") && pointer.endsWith("/groupBy/paramName")), JSON.stringify(problems));
  }
});
