import { openClient } from "./engine.js";
import { createTables } from "./tables.js";

export async function engineSource() {
  let tables = null;
  let schemas = new Map();
  const source = {
    tables: null,
    open: (invoke) => openClient(invoke),
    attach(client) {
      tables = createTables({ client });
      source.tables = tables;
    },
    hosted: () => (tables ? tables.names() : []),
    schemas: () => schemas,
    setSchemas(next) {
      schemas = next;
    },
    tableOf: async (name) => tables?.get(name) ?? null,
    dispose: () => tables?.dispose(),
  };
  return source;
}
