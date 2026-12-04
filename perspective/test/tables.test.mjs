import assert from "node:assert/strict";
import { test } from "node:test";
import { parseData } from "../src/rows.js";
import { createTables } from "../src/tables.js";

function fakeClient(log) {
  const make = (name, kind, extra = {}) => ({
    kind,
    name,
    ...extra,
    update: async (rows) => log.push(`update ${name} ${rows.length}`),
    replace: async (rows) => log.push(`replace ${name} ${rows.length}`),
    remove: async (ids) => log.push(`remove ${name} ${ids.join(",")}`),
    delete: async () => log.push(`delete ${name}`),
  });
  return {
    table: async (schema, options) => (log.push(`table ${options.name} ${JSON.stringify(options.index ?? null)} ${Object.keys(schema).join(",")}`), make(options.name, "table")),
    join: async (left, right, on, options) => (log.push(`join ${options.name} ${left}+${right} on ${on} ${options.join_type}`), make(options.name, "join")),
  };
}

const multi = (extra = {}) =>
  parseData({
    tables: {
      orders: { rows: [{ id: 1, product: "a", qty: 2 }], index: "id" },
      products: { rows: [{ product: "a", name: "Widget" }] },
      ...extra,
    },
    joins: [{ name: "joined", left: "orders", right: "products", on: "product", join_type: "left" }],
  });

test("tables are made, then joined", async () => {
  const log = [];
  const tables = createTables({ client: fakeClient(log) });
  const plan = await tables.apply(multi());
  assert.deepEqual(log, ["table orders \"id\" id,product,qty", "update orders 1", "table products null product,name", "update products 1", "join joined orders+products on product left"]);
  assert.deepEqual(plan.added, ["orders", "products"]);
  assert.equal(plan.structural, false);
  assert.deepEqual(tables.names(), ["orders", "products", "joined"]);
  assert.deepEqual(tables.tableNames(), ["orders", "products"]);
  assert.equal(tables.index("orders"), "id");
  assert.equal(tables.joinSpecs()[0].name, "joined");
});

test("an unchanged schema replaces the rows and leaves the joins alone", async () => {
  const log = [];
  const tables = createTables({ client: fakeClient(log) });
  await tables.apply(multi());
  log.length = 0;
  const plan = await tables.apply(multi());
  assert.deepEqual(log, ["replace orders 1", "replace products 1"]);
  assert.equal(plan.structural, false);
});

test("a changed schema releases the viewer, drops the join first, and rebuilds both", async () => {
  const log = [];
  const tables = createTables({ client: fakeClient(log) });
  await tables.apply(multi());
  log.length = 0;
  const next = parseData({
    tables: { orders: { rows: [{ id: 1, product: "a", qty: 2, venue: "X" }], index: "id" }, products: { rows: [{ product: "a", name: "Widget" }] } },
    joins: [{ name: "joined", left: "orders", right: "products", on: "product", join_type: "left" }],
  });
  let released = null;
  const plan = await tables.apply(next, { release: async (info) => { released = info; log.push("release"); } });
  assert.deepEqual(plan.changed, ["orders"]);
  assert.equal(plan.structural, true);
  assert.deepEqual(released.changed, ["orders"]);
  assert.deepEqual(log, ["release", "delete joined", "delete orders", "table orders \"id\" id,product,qty,venue", "update orders 1", "replace products 1", "join joined orders+products on product left"]);
});

test("a vanished table goes after the join that reads it", async () => {
  const log = [];
  const tables = createTables({ client: fakeClient(log) });
  await tables.apply(multi());
  log.length = 0;
  await tables.apply(parseData({ tables: { orders: { rows: [{ id: 1, product: "a", qty: 2 }], index: "id" } } }));
  assert.deepEqual(log, ["delete joined", "delete products", "replace orders 1"]);
  assert.deepEqual(tables.names(), ["orders"]);
});

test("streamed operations reach their table, and removing needs a key", async () => {
  const log = [];
  const tables = createTables({ client: fakeClient(log) });
  await tables.apply(multi());
  log.length = 0;
  assert.equal(await tables.operate({ op: "upsert", table: "orders", rows: [{ id: 2 }] }), true);
  assert.equal(await tables.operate({ op: "remove", table: "orders", ids: [1] }), true);
  assert.equal(await tables.operate({ op: "remove", table: "products", ids: ["a"] }), true);
  assert.equal(await tables.operate({ op: "snapshot", table: "orders", rows: [] }), true);
  assert.equal(await tables.operate({ op: "upsert", table: "ghost", rows: [] }), false);
  assert.deepEqual(log, ["update orders 1", "remove orders 1", "replace orders 0"]);
});

test("a table can be added without touching the rest, and everything is deleted dependents first", async () => {
  const log = [];
  const tables = createTables({ client: fakeClient(log) });
  await tables.apply(multi());
  log.length = 0;
  assert.equal(await tables.add("extra", { rows: [{ k: 1 }], schema: { k: "integer" } }), true);
  assert.equal(await tables.add("extra", { rows: [], schema: { k: "integer" } }), false);
  await tables.dispose();
  assert.deepEqual(log.slice(-4), ["delete joined", "delete extra", "delete products", "delete orders"]);
  assert.deepEqual(tables.names(), []);
});
