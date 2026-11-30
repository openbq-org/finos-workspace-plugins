import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import Ajv from "ajv";
import { widgetBindingProblems } from "./widget-bindings.mjs";

const workspace = JSON.parse(readFileSync(new URL("./schema/workspace.json", import.meta.url), "utf8"));
const baseType = "ag-grid-base";
const ref = (name) => ({ $ref: `#/definitions/${name}` });
const post = {
  description: "Use POST for server-side paging or grid event delivery.",
  required: ["method"],
  properties: { method: { const: "POST" } },
};
const requires = (properties) => ({ required: Object.keys(properties), properties });
const optionsOf = (type, properties) => requires({ data: requires({ [type]: requires(properties) }) });

function hasParam(properties, description, optional = {}) {
  const annotation = description ? { description } : {};
  const parameter = { type: "object", required: Object.keys(properties), properties: { ...properties, ...optional } };
  return {
    ...annotation,
    ...requires({ params: { ...annotation, contains: { anyOf: [parameter, { type: "array", contains: parameter }] } } }),
  };
}

function addFragment(definitions, prefix, fragment) {
  const rewrite = (value) => {
    if (Array.isArray(value)) return value.map(rewrite);
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [
      key, key === "$ref" && child.startsWith("#/$defs/") ? ref(prefix + child.slice(8)).$ref : rewrite(child),
    ]));
  };
  const { $defs = {}, ...root } = fragment;
  for (const [name, schema] of Object.entries($defs)) definitions[prefix + name] = rewrite(schema);
  return rewrite(root);
}

export function widgetsSchemaOf(manifest) {
  const { [`Widget_${baseType}`]: baseWidget, [`Data_${baseType}`]: baseData, ...definitions } = structuredClone(workspace.definitions);
  const types = [];
  for (const widget of manifest.contributes.widgets) {
    for (const handle of widget.handles) {
      const { type, definition, response } = handle;
      const dataName = `Data_${type}`;
      const branch = structuredClone(baseWidget);
      branch.properties.type = { ...branch.properties.type, const: type, description: `The widget's type, ${type}` };
      branch.properties.data = { ...branch.properties.data, ...ref(dataName) };
      branch.allOf.push({ if: optionsOf(type, { gridEvents: { minItems: 1 } }), then: post });
      if (type === "aggrid-ssrm") branch.allOf.push(post);
      if (type === "aggrid-sql") {
        const sql = { paramName: { const: "sql" } };
        const single = { multiple: { const: false }, multiSelect: { const: false } };
        branch.allOf.push({
          if: hasParam(sql),
          then: hasParam({ ...sql, type: { const: "text" } }, "Declare sql as a single-value text parameter.", single),
          else: hasParam({ paramName: { const: "query" }, type: { const: "text" } }, "Declare sql or query as a single-value text parameter.", single),
        }, { if: optionsOf(type, { serverSide: { const: true } }), then: post });
      }
      if (type === "aggrid-infinite") branch.allOf.push({
        if: { not: post },
        then: { anyOf: [
          hasParam({ paramName: { enum: ["startRow", "endRow", "offset"] } }, "Declare an advancing paging parameter such as offset or startRow."),
          { allOf: [optionsOf(type, { requestParams: { minProperties: 1 } }), hasParam({ paramName: { type: "string" } })] },
        ] },
      });
      definitions[`Widget_${type}`] = branch;
      definitions[dataName] = {
        ...baseData,
        properties: { ...baseData.properties, [type]: addFragment(definitions, `Plugin_${type}_`, definition) },
      };
      if (response?.schema) definitions[`Response_${type}`] = addFragment(definitions, `Response_${type}_`, response.schema);
      types.push(type);
    }
  }
  definitions.Widget = {
    type: "object",
    discriminator: { propertyName: "type" },
    oneOf: types.map((type) => ref(`Widget_${type}`)),
  };
  return { ...workspace, $id: "urn:workspace:widgets-json:ag-grid", "x-types": types, definitions };
}

const validators = new WeakMap();

export function widgetCatalogProblems(schema, catalog) {
  let validate = validators.get(schema);
  if (!validate) {
    validate = new Ajv({ allErrors: true, discriminator: true, strict: false, verbose: true }).compile(schema);
    validators.set(schema, validate);
  }
  if (validate(catalog)) return widgetBindingProblems(catalog);
  return validate.errors.filter(({ keyword }) => keyword !== "if").map(({ instancePath, message, params, keyword, parentSchema }) => ({
    pointer: instancePath,
    message: ["required", "not", "contains"].includes(keyword) && parentSchema.description
      ? parentSchema.description
      : keyword === "required" ? `missing ${params.missingProperty}` : message,
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const manifest = JSON.parse(readFileSync(new URL("./src/plugin.json", import.meta.url), "utf8"));
  const schema = widgetsSchemaOf(manifest);
  const [, , action, file, ...rest] = process.argv;
  if (action === undefined) {
    process.stdout.write(`${JSON.stringify(schema, null, 2)}\n`);
  } else if (action === "--check" && file && !rest.length) {
    const catalog = JSON.parse(readFileSync(file, "utf8"));
    const problems = widgetCatalogProblems(schema, catalog);
    for (const { pointer, message } of problems) console.error(`${pointer || "/"}: ${message}`);
    if (problems.length) process.exitCode = 1;
    else console.log(`${file}: AG Grid widget catalog is valid`);
  } else {
    console.error("Usage: node widgets-schema.mjs [--check widgets.json]");
    process.exitCode = 1;
  }
}
