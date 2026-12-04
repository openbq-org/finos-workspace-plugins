import { sameIndex, sameSchema, tableCreateOptions } from "./rows.js";

const sameLimit = (a, b) => (a ?? null) === (b ?? null);
const sameJoin = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function createTables({ client }) {
  const tables = new Map();
  const joins = new Map();

  const make = async (name, spec) => {
    const table = await client.table(spec.schema, tableCreateOptions(name, spec));
    if (spec.rows.length) await table.update(spec.rows);
    tables.set(name, { table, schema: spec.schema, index: spec.index, limit: spec.limit });
  };

  const makeJoin = async (spec) => {
    const options = { name: spec.name, join_type: spec.join_type, ...(spec.right_on ? { right_on: spec.right_on } : {}) };
    const table = await client.join(spec.left, spec.right, spec.on, options);
    joins.set(spec.name, { table, spec });
  };

  const dropJoins = async (names) => {
    for (const name of names) {
      const held = joins.get(name);
      if (!held) continue;
      joins.delete(name);
      await held.table.delete();
    }
  };

  const dependents = (names) => {
    const found = new Set(names);
    let grew = true;
    while (grew) {
      grew = false;
      for (const [name, { spec }] of joins) {
        if (!found.has(name) && (found.has(spec.left) || found.has(spec.right))) {
          found.add(name);
          grew = true;
        }
      }
    }
    return [...joins.keys()].filter((name) => found.has(name));
  };

  const diff = (parsed) => {
    const changed = [];
    const added = [];
    for (const [name, spec] of parsed.tables) {
      const held = tables.get(name);
      if (!held) added.push(name);
      else if (!sameSchema(held.schema, spec.schema) || !sameIndex(held.index, spec.index) || !sameLimit(held.limit, spec.limit)) changed.push(name);
    }
    const removed = [...tables.keys()].filter((name) => !parsed.tables.has(name));
    const wanted = new Map(parsed.joins.map((spec) => [spec.name, spec]));
    const joinChanged = [...joins].filter(([name, { spec }]) => !wanted.has(name) || !sameJoin(spec, wanted.get(name))).map(([name]) => name);
    const joinAdded = parsed.joins.filter((spec) => !joins.has(spec.name)).map((spec) => spec.name);
    return { changed, added, removed, joinChanged, joinAdded };
  };

  const apply = async (parsed, { release } = {}) => {
    const plan = diff(parsed);
    const rebuilt = [...plan.changed, ...plan.removed];
    const structural = rebuilt.length > 0 || plan.joinChanged.length > 0;
    if (structural) await release?.(plan);
    const doomed = new Set([...dependents(rebuilt), ...plan.joinChanged]);
    for (const name of dependents([...doomed])) doomed.add(name);
    await dropJoins([...joins.keys()].reverse().filter((name) => doomed.has(name)));
    for (const name of rebuilt) {
      const held = tables.get(name);
      tables.delete(name);
      await held.table.delete();
    }
    for (const [name, spec] of parsed.tables) {
      if (plan.changed.includes(name) || plan.added.includes(name)) await make(name, spec);
      else {
        const held = tables.get(name);
        await held.table.replace(spec.rows);
      }
    }
    for (const spec of parsed.joins) if (!joins.has(spec.name)) await makeJoin(spec);
    return { ...plan, structural };
  };

  const dispose = async () => {
    await dropJoins([...joins.keys()].reverse());
    for (const name of [...tables.keys()].reverse()) {
      const held = tables.get(name);
      tables.delete(name);
      await held.table.delete().catch(() => {});
    }
  };

  const add = async (name, spec) => {
    if (tables.has(name) || joins.has(name)) return false;
    await make(name, spec);
    return true;
  };

  const operate = async (operation) => {
    const held = tables.get(operation.table);
    if (!held) return false;
    if (operation.op === "snapshot") await held.table.replace(operation.rows);
    else if (operation.op === "upsert") await held.table.update(operation.rows);
    else if (held.index !== undefined) await held.table.remove(operation.ids);
    return true;
  };

  return {
    add,
    apply,
    diff,
    dispose,
    operate,
    names: () => [...tables.keys(), ...joins.keys()],
    joinSpecs: () => [...joins.values()].map(({ spec }) => spec),
    tableNames: () => [...tables.keys()],
    schemaOf: (name) => tables.get(name)?.schema ?? null,
    has: (name) => tables.has(name) || joins.has(name),
    get: (name) => tables.get(name)?.table ?? joins.get(name)?.table ?? null,
    index: (name) => tables.get(name)?.index,
  };
}
