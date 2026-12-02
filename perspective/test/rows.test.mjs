import assert from "node:assert/strict";
import { test } from "node:test";
import { flattenRow, inferSchema, isRowsView, kindOf, parseData, recordsOf, sameSchema, splitArtifact, tableCreateOptions, validateJoins } from "../src/rows.js";

test("a number is typed by what it holds", () => {
  assert.equal(kindOf(3), "integer");
  assert.equal(kindOf(2147483648), "float");
  assert.equal(kindOf(1.5), "float");
  assert.equal(kindOf(Number.NaN), null);
  assert.equal(kindOf(true), "boolean");
  assert.equal(kindOf("2026-11-24"), "date");
  assert.equal(kindOf("2026-11-24T14:30:00Z"), "datetime");
  assert.equal(kindOf("2026-11-24 14:30"), "datetime");
  assert.equal(kindOf("AAPL"), "string");
  assert.equal(kindOf(null), null);
});

test("rows come from records, columns and pandas split", () => {
  const records = [{ a: 1, b: "x" }, { a: 2, b: "y" }];
  assert.deepEqual(recordsOf(records), records);
  assert.deepEqual(recordsOf({ a: [1, 2], b: ["x", "y"] }), records);
  assert.deepEqual(recordsOf({ columns: ["a", "b"], data: [[1, "x"], [2, "y"]] }), records);
  assert.equal(recordsOf({ a: [1, 2], b: ["x"] }), null);
  assert.equal(recordsOf([1, 2]), null);
  assert.deepEqual(recordsOf([]), []);
});

test("nested objects become dotted columns and arrays become text", () => {
  assert.deepEqual(flattenRow({ id: 1, quote: { bid: 1, ask: 2, venue: { code: "X" } }, tags: ["a", "b"], gone: undefined }), {
    id: 1,
    "quote.bid": 1,
    "quote.ask": 2,
    "quote.venue.code": "X",
    tags: '["a","b"]',
    gone: null,
  });
  const deep = flattenRow({ a: { b: { c: { d: { e: 1 } } } } });
  assert.deepEqual(Object.keys(deep), ["a.b.c.d"]);
  assert.equal(deep["a.b.c.d"], '{"e":1}');
});

test("the schema is inferred over every row, with the declared types winning", () => {
  const rows = [{ id: 1, price: 10, when: "2026-11-24", flag: true, note: null }, { id: 2, price: 10.5, when: "2026-11-24T10:00:00Z", flag: false, note: null }, { id: 3, price: 11, when: "2026-11-25", flag: true, note: null }];
  assert.deepEqual(inferSchema(rows), { id: "integer", price: "float", when: "datetime", flag: "boolean", note: "string" });
  assert.equal(inferSchema(rows, { id: "float" }).id, "float");
  assert.equal(inferSchema(rows, { id: "nonsense" }).id, "integer");
  assert.equal(inferSchema([{ x: 1 }, { x: "a" }]).x, "string");
  assert.equal(inferSchema([{ x: 5000000000 }, { x: 1 }]).x, "float");
});

test("schemas are compared by column and type", () => {
  assert.ok(sameSchema({ a: "integer" }, { a: "integer" }));
  assert.ok(!sameSchema({ a: "integer" }, { a: "float" }));
  assert.ok(!sameSchema({ a: "integer" }, { a: "integer", b: "string" }));
});

test("one table is named data and takes the definition's options", () => {
  const parsed = parseData([{ k: "a", v: 1 }], { index: "k", schema: { v: "float" } });
  assert.deepEqual([...parsed.tables.keys()], ["data"]);
  assert.deepEqual(parsed.tables.get("data").schema, { k: "string", v: "float" });
  assert.equal(parsed.tables.get("data").index, "k");
});

test("a table with an index and a limit is refused", () => {
  assert.match(parseData([{ k: 1 }], { index: "k", limit: 10 }).error, /index and a limit/);
});

test("empty data is waiting, bad data is an error", () => {
  assert.equal(parseData(null).empty, true);
  assert.match(parseData("text").error, /did not return rows/);
  assert.match(parseData({ tables: { "bad/name": [] } }).error, /not a table name/);
  assert.match(parseData({ tables: { t: 5 } }).error, /has no rows/);
});

test("the entry form carries rows with their own options", () => {
  const parsed = parseData({ rows: { id: [1, 2], v: [1, 2] }, index: "id", schema: { v: "float" } });
  assert.deepEqual(parsed.tables.get("data").schema, { id: "integer", v: "float" });
  assert.equal(parsed.tables.get("data").rows.length, 2);
});

test("several tables and joins are validated and typed", () => {
  const parsed = parseData({
    tables: { orders: { rows: [{ id: 1, product: "a", qty: 2 }], index: "id" }, products: { rows: [{ product: "a", name: "Widget" }] } },
    joins: [{ name: "joined", left: "orders", right: "products", on: "product", join_type: "left" }],
  });
  assert.deepEqual([...parsed.tables.keys()], ["orders", "products"]);
  assert.deepEqual(parsed.joins, [{ name: "joined", left: "orders", right: "products", on: "product", right_on: undefined, join_type: "left" }]);
  assert.deepEqual(parsed.schemas.get("joined"), { id: "integer", product: "string", qty: "integer", name: "string" });
});

test("joins that cannot be built say why", () => {
  const schemas = [["a", { k: "string" }], ["b", { k: "string", v: "integer" }]];
  assert.match(validateJoins([{ name: "j", left: "a", right: "zzz", on: "k" }], schemas).error, /not a table or an earlier join/);
  assert.match(validateJoins([{ name: "a", left: "a", right: "b", on: "k" }], schemas).error, /already a table/);
  assert.match(validateJoins([{ name: "j", left: "a", right: "b", on: "nope" }], schemas).error, /no column "nope"/);
  assert.match(validateJoins([{ name: "j", left: "a", right: "b", on: "k", join_type: "cross" }], schemas).error, /join_type/);
  assert.match(validateJoins([{ name: "j", left: "a", right: "b" }], schemas).error, /key column/);
  const chained = validateJoins([{ name: "j1", left: "a", right: "b", on: "k" }, { name: "j2", left: "j1", right: "b", on: "k" }], schemas);
  assert.equal(chained.joins.length, 2);
  assert.deepEqual(chained.schemas.get("j2"), { k: "string", v: "integer" });
});

test("an artifact's title and view are split from its rows", () => {
  const { data, view } = splitArtifact({ title: "Desks", rows: [{ a: 1 }], view: { plugin: "Y Bar" } });
  assert.deepEqual(data, { rows: [{ a: 1 }] });
  assert.deepEqual(view, { plugin: "Y Bar", title: "Desks" });
  assert.deepEqual(splitArtifact([{ a: 1 }]), { data: [{ a: 1 }], view: null });
  assert.deepEqual(splitArtifact({ tables: { t: [] } }).view, null);
  assert.deepEqual(splitArtifact({ a: [1], title: [2] }).view, null);
});

test("table options carry the index or the limit and the flatten rules", () => {
  assert.deepEqual(tableCreateOptions("t", { index: "id" }), { name: "t", index: "id", list_flatten: "stringify", struct_flatten: "pivot" });
  assert.deepEqual(tableCreateOptions("t", { limit: 5 }), { name: "t", limit: 5, list_flatten: "stringify", struct_flatten: "pivot" });
});

test("a list in place of what a type normally answers is its rows view", () => {
  const list = [{ a: 1 }];
  assert.equal(isRowsView("virtual", list, {}), true);
  assert.equal(isRowsView("websocket", list, {}), true);
  assert.equal(isRowsView("virtual", {}, {}), false);
  assert.equal(isRowsView("websocket", { url: "wss://x" }, {}), false);
  assert.equal(isRowsView("table", list, { table: "trades" }), true);
  assert.equal(isRowsView("streaming", list, { table: "orders" }), true);
  assert.equal(isRowsView("streaming", list, { index: "symbol" }), false);
  assert.equal(isRowsView("streaming", list, { table: "data" }), false);
  assert.equal(isRowsView("table", { tables: {} }, { table: "trades" }), false);
});
