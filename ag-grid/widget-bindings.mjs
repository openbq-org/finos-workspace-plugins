const WIDGET_TYPES = new Set([
  "aggrid-table",
  "aggrid-ssrm",
  "aggrid-infinite",
  "aggrid-streaming",
  "aggrid-file",
  "aggrid-sql",
]);
const REQUEST_FIELDS = ["startRow", "endRow", "offset", "limit", "sort", "order", "sortModel", "filterModel"];
const ADVANCING_FIELDS = new Set(["startRow", "endRow", "offset"]);

function pointerPart(value) {
  return value.replaceAll("~", "~0").replaceAll("/", "~1");
}

function parameterNames(params) {
  if (!Array.isArray(params)) return new Set();
  const names = params.flat()
    .filter((param) => param?.type !== "form" && typeof param?.paramName === "string" && param.paramName)
    .map((param) => param.paramName);
  return new Set(names);
}

function groupByProblems(columns, declared, pagingNames, pointer, problems) {
  if (!Array.isArray(columns)) return;
  for (const [index, column] of columns.entries()) {
    const renderers = Array.isArray(column?.renderFn) ? column.renderFn : [column?.renderFn];
    const action = column?.renderFnParams;
    if (!renderers.includes("cellOnClick") || action?.actionType !== "groupBy") continue;
    const param = action.groupBy?.paramName;
    if (declared.has(param) && !pagingNames?.has(param)) continue;
    problems.push({
      pointer: `${pointer}/${index}/renderFnParams/groupBy/paramName`,
      message: pagingNames?.has(param)
        ? `Choose a separate linked parameter. Infinite paging writes ${JSON.stringify(param)}.`
        : typeof param === "string" && param
        ? `Declare ${JSON.stringify(param)} as a widget request parameter in params.`
        : "Name the widget request parameter this click writes.",
    });
  }
}

function infiniteProblems(widget, definition, declared, pointer, problems) {
  const aliases = definition?.requestParams;
  const writtenFields = new Map();
  const explicitAliases = new Map();
  for (const field of REQUEST_FIELDS) {
    const alias = aliases?.[field];
    const name = typeof alias === "string" && alias ? alias : field;
    if (typeof alias === "string" && alias) explicitAliases.set(field, alias);
    if (declared.has(name)) writtenFields.set(name, field);
  }

  const directPost = widget.method === "POST" && writtenFields.size === 0;
  for (const [field, alias] of explicitAliases) {
    if (declared.has(alias) || (directPost && declared.has(field))) continue;
    problems.push({
      pointer: `${pointer}/data/aggrid-infinite/requestParams/${field}`,
      message: `Declare ${JSON.stringify(alias)} as a widget request parameter in params.`,
    });
  }

  const needsPagingParam = widget.method === undefined || widget.method === "GET" || writtenFields.size > 0;
  if (needsPagingParam && ![...writtenFields.values()].some((field) => ADVANCING_FIELDS.has(field))) {
    problems.push({
      pointer: `${pointer}/params`,
      message: "Declare a paging parameter that advances the block using offset, startRow, or endRow, directly or through requestParams.",
    });
  }
  return writtenFields;
}

export function widgetBindingProblems(catalog) {
  const problems = [];
  if (!catalog || typeof catalog !== "object" || Array.isArray(catalog)) return problems;
  for (const [id, widget] of Object.entries(catalog)) {
    const type = widget?.type;
    if (!WIDGET_TYPES.has(type)) continue;
    const pointer = `/${pointerPart(id)}`;
    const definition = widget.data?.[type];
    const declared = parameterNames(widget.params);
    const pagingNames = type === "aggrid-infinite" ? infiniteProblems(widget, definition, declared, pointer, problems) : undefined;
    groupByProblems(definition?.columnsDefs, declared, pagingNames, `${pointer}/data/${type}/columnsDefs`, problems);
  }
  return problems;
}
