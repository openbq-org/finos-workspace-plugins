import json
import math
import re

from broker import Source

MAX_PAGE = 1_000
MAX_LIST = 32
MAX_CONDITIONS = 8
MAX_ADVANCED_DEPTH = 8
MAX_ADVANCED_CONDITIONS = 50
MAX_PIVOT_VALUES = 100
SEPARATOR = "|"
AUTO_GROUP = "ag-Grid-AutoColumn"
AGGREGATES = {"sum", "avg", "min", "max", "count"}
COMPARISONS = {
    "equals": "=",
    "notEqual": "<>",
    "lessThan": "<",
    "lessThanOrEqual": "<=",
    "greaterThan": ">",
    "greaterThanOrEqual": ">=",
}
NUMBER_TYPE = re.compile(r"^(u?(tiny|small|big|huge)?int(eger)?\d*|real|float\d*|double( precision)?|decimal|numeric|number|money)\b", re.I)
DATE_TYPE = re.compile(r"^(date|datetime|timestamp|time)", re.I)
BOOLEAN_TYPE = re.compile(r"^bool", re.I)
DAY = re.compile(r"^\d{4}-\d{2}-\d{2}")


class QueryError(ValueError): ...


def kind_of(data_type: object) -> str:
    text = str(data_type or "").strip()
    if BOOLEAN_TYPE.match(text):
        return "boolean"
    if DATE_TYPE.match(text):
        return "date"
    if NUMBER_TYPE.match(text):
        return "number"
    return "text"


def quoted(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def text(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def number(value: object) -> str:
    if isinstance(value, bool):
        raise QueryError("A number filter needs a number.")
    if isinstance(value, str) and value.strip():
        try:
            value = float(value)
        except ValueError:
            raise QueryError("A number filter needs a number.") from None
    if not isinstance(value, (int, float)) or not math.isfinite(value):
        raise QueryError("A number filter needs a number.")
    return repr(int(value)) if isinstance(value, int) or value.is_integer() and abs(value) < 2**53 else repr(float(value))


def day(value: object) -> str:
    if not isinstance(value, str) or not DAY.match(value):
        raise QueryError("A date filter needs a date as YYYY-MM-DD.")
    return text(value[:10])


def like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _table(schema: dict, name: object) -> tuple[str, list[dict]]:
    if not isinstance(name, str) or not name or len(name) > 128:
        raise QueryError("The widget names no table.")
    for table in schema.get("tables", []):
        if not isinstance(table, dict) or not isinstance(table.get("name"), str):
            continue
        owner = table.get("schema") if isinstance(table.get("schema"), str) else None
        if name in {table["name"], f"{owner}.{table['name']}" if owner else table["name"]}:
            found = [c for c in table.get("columns", []) if isinstance(c, dict) and isinstance(c.get("name"), str)]
            if not found:
                raise QueryError(f"The table {name} has no columns.")
            sql = f"{quoted(owner)}.{quoted(table['name'])}" if owner and owner not in {"main", "public"} else quoted(table["name"])
            return sql, found
    raise QueryError(f"The data source has no table {name}.")


def table_of(schema: dict, name: object) -> tuple[str, dict[str, str]]:
    sql, found = _table(schema, name)
    return sql, {c["name"]: kind_of(c.get("type")) for c in found}


def columns(source: Source, args: dict) -> dict:
    schema = source.schema()
    _, found = _table(schema, args.get("table"))
    return {
        "engine": str(schema.get("engine") or ""),
        "table": args["table"],
        "columns": [{"name": c["name"], "type": str(c.get("type") or ""), "kind": kind_of(c.get("type"))} for c in found],
    }


def _field(known: dict[str, str], name: object) -> str:
    if not isinstance(name, str) or name not in known:
        raise QueryError(f"The table has no column {name!r}.")
    return name


def _text(target: str, op: object, value: object) -> str:
    if op == "blank":
        return f"({target} IS NULL OR CAST({target} AS TEXT) = '')"
    if op == "notBlank":
        return f"({target} IS NOT NULL AND CAST({target} AS TEXT) <> '')"
    if not isinstance(value, str):
        raise QueryError("A text filter needs a text.")
    lowered = f"LOWER(CAST({target} AS TEXT))"
    wanted = value.lower()
    shapes = {
        "equals": f"{lowered} = {text(wanted)}",
        "notEqual": f"({lowered} <> {text(wanted)} OR {target} IS NULL)",
        "contains": f"{lowered} LIKE {text('%' + like(wanted) + '%')} ESCAPE '\\'",
        "notContains": f"({lowered} NOT LIKE {text('%' + like(wanted) + '%')} ESCAPE '\\' OR {target} IS NULL)",
        "startsWith": f"{lowered} LIKE {text(like(wanted) + '%')} ESCAPE '\\'",
        "endsWith": f"{lowered} LIKE {text('%' + like(wanted))} ESCAPE '\\'",
    }
    if op not in shapes:
        raise QueryError(f"The text filter {op} is not supported.")
    return shapes[op]


def _ordered(left: str, op: object, low: str | None, high: str | None, null_check: str) -> str:
    if op == "blank":
        return f"{null_check} IS NULL"
    if op == "notBlank":
        return f"{null_check} IS NOT NULL"
    if low is None:
        raise QueryError("The filter needs a value.")
    if op in COMPARISONS:
        return f"{left} {COMPARISONS[op]} {low}"
    if op == "inRange":
        if high is None:
            raise QueryError("A range filter needs two values.")
        return f"({left} >= {low} AND {left} <= {high})"
    raise QueryError(f"The filter {op} is not supported.")


def _present(value: object) -> bool:
    return value is not None and value != ""


def _condition(target: str, model: object) -> str:
    if not isinstance(model, dict):
        raise QueryError("A filter is not an object.")
    kind, op = model.get("filterType"), model.get("type")
    if kind == "text":
        return _text(target, op, model.get("filter"))
    if kind == "number":
        low = number(model.get("filter")) if _present(model.get("filter")) else None
        high = number(model.get("filterTo")) if _present(model.get("filterTo")) else None
        return _ordered(target, op, low, high, target)
    if kind in ("date", "dateString"):
        start = model.get("dateFrom", model.get("filter"))
        end = model.get("dateTo", model.get("filterTo"))
        return _ordered(f"SUBSTR(CAST({target} AS TEXT), 1, 10)", op, day(start) if _present(start) else None, day(end) if _present(end) else None, target)
    if kind == "set" and isinstance(model.get("values"), list):
        values = model["values"][:1000]
        wanted = [text(str(v)) for v in values if v is not None]
        parts = [f"CAST({target} AS TEXT) IN ({', '.join(wanted)})"] if wanted else []
        if any(v is None for v in values):
            parts.append(f"{target} IS NULL")
        return f"({' OR '.join(parts)})" if parts else "1 = 0"
    raise QueryError("The filter is not one the grid sends for this table.")


def _column_filter(target: str, model: object) -> str:
    if not isinstance(model, dict):
        raise QueryError("A filter is not an object.")
    joiner = " OR " if model.get("operator") == "OR" else " AND "
    if isinstance(model.get("conditions"), list):
        parts = [_condition(target, m) for m in model["conditions"][:MAX_CONDITIONS]]
        return f"({joiner.join(parts)})" if parts else "1 = 1"
    if "condition1" in model:
        parts = [_condition(target, model["condition1"])]
        if "condition2" in model:
            parts.append(_condition(target, model["condition2"]))
        return f"({joiner.join(parts)})"
    return _condition(target, model)


def _advanced(known: dict[str, str], model: object, depth: int = 0) -> str:
    if not isinstance(model, dict):
        raise QueryError("The advanced filter holds a condition that is not an object.")
    if depth > MAX_ADVANCED_DEPTH:
        raise QueryError(f"The advanced filter is nested deeper than {MAX_ADVANCED_DEPTH} levels.")
    if model.get("filterType") == "join":
        conditions = model.get("conditions")
        if not isinstance(conditions, list) or not conditions or len(conditions) > MAX_ADVANCED_CONDITIONS:
            raise QueryError(f"An advanced filter join holds 1 to {MAX_ADVANCED_CONDITIONS} conditions.")
        joiner = " OR " if model.get("type") == "OR" else " AND "
        return "(" + joiner.join(_advanced(known, c, depth + 1) for c in conditions) + ")"
    return _condition(quoted(_field(known, model.get("colId"))), model)


def _where(request: dict, known: dict[str, str], levels: list[str]) -> str:
    clauses = []
    for key, field in zip(request["groupKeys"], levels, strict=False):
        target = quoted(field)
        clauses.append(f"{target} IS NULL" if key is None or key == "" else f"CAST({target} AS TEXT) = {text(str(key))}")
    model = request["filterModel"]
    if model.get("filterType") == "join" or "colId" in model:
        clauses.append(_advanced(known, model))
    else:
        for field, one in model.items():
            clauses.append(_column_filter(quoted(_field(known, field)), one))
    return f" WHERE {' AND '.join(clauses)}" if clauses else ""


def _list(request: dict, name: str) -> list:
    value = request.get(name) or []
    if not isinstance(value, list) or len(value) > MAX_LIST:
        raise QueryError(f"{name} is not a list of at most {MAX_LIST} items.")
    return value


def clean(request: object) -> dict:
    if not isinstance(request, dict):
        raise QueryError("The request is not an object.")
    start, end = request.get("startRow", 0), request.get("endRow", 0)
    if not (isinstance(start, int) and isinstance(end, int) and not isinstance(start, bool) and not isinstance(end, bool) and 0 <= start < end <= start + MAX_PAGE):
        raise QueryError(f"A request covers 1 to {MAX_PAGE} rows.")
    cleaned: dict = {"startRow": start, "endRow": end, "pivotMode": request.get("pivotMode") is True}
    for name in ("rowGroupCols", "valueCols", "pivotCols", "groupKeys", "sortModel"):
        cleaned[name] = _list(request, name)
    if any(not isinstance(key, (str, int, float)) and key is not None for key in cleaned["groupKeys"]):
        raise QueryError("groupKeys holds a value that is not a text or a number.")
    cleaned["filterModel"] = request.get("filterModel") or {}
    if not isinstance(cleaned["filterModel"], dict):
        raise QueryError("filterModel is not an object.")
    return cleaned


def _order(sort_model: list, positions: dict[str, int]) -> list[str]:
    parts = []
    for item in sort_model:
        position = positions.get(item.get("colId")) if isinstance(item, dict) and isinstance(item.get("colId"), str) else None
        if position:
            parts.append(f"{position} {'DESC' if item.get('sort') == 'desc' else 'ASC'}")
    return parts


def _page(request: dict) -> str:
    return f" LIMIT {request['endRow'] - request['startRow']} OFFSET {request['startRow']}"


def _leaf(source: Source, table: str, known: dict[str, str], request: dict) -> dict:
    names = list(known)
    where = _where(request, known, request["levels"])
    order = [*_order(request["sortModel"], {n: i + 1 for i, n in enumerate(names)}), *(str(i + 1) for i in range(len(names)))]
    rows = source.rows(f"SELECT {', '.join(map(quoted, names))} FROM {table}{where} ORDER BY {', '.join(order)}{_page(request)}")
    total = source.rows(f"SELECT COUNT(*) FROM {table}{where}")[0][0]
    return {"rows": [dict(zip(names, row, strict=True)) for row in rows], "rowCount": total}


def _aggregates(request: dict, known: dict[str, str]) -> list[tuple[str, str]]:
    chosen = []
    for item in request["valueCols"]:
        if not isinstance(item, dict):
            raise QueryError("A value column is not an object.")
        field = _field(known, item.get("field") or item.get("id"))
        func = item.get("aggFunc") or "sum"
        if func not in AGGREGATES:
            raise QueryError(f"The aggregation {func!r} is not supported.")
        if func != "count" and known[field] != "number":
            raise QueryError(f"{field} is not a number and cannot be aggregated with {func}.")
        chosen.append((field, func))
    return chosen


def _pivot_values(source: Source, table: str, known: dict[str, str], request: dict, pivots: list[str]) -> list[list]:
    where = _where(request, known, request["levels"])
    casts = ", ".join(f"CAST({quoted(p)} AS TEXT)" for p in pivots)
    found = source.rows(f"SELECT DISTINCT {casts} FROM {table}{where} LIMIT {MAX_PIVOT_VALUES + 1}")
    if len(found) > MAX_PIVOT_VALUES:
        raise QueryError(f"Pivoting on {', '.join(pivots)} would make more than {MAX_PIVOT_VALUES} columns.")
    return sorted(found, key=lambda combo: [(value is None, value or "") for value in combo])


def _grouped(source: Source, table: str, known: dict[str, str], request: dict) -> dict:
    levels = request["levels"]
    here = levels[len(request["groupKeys"])] if len(request["groupKeys"]) < len(levels) else None
    aggregates = _aggregates(request, known)
    pivots = [_field(known, p.get("field") or p.get("id")) if isinstance(p, dict) else _field(known, None) for p in request["pivotCols"]] if request["pivotMode"] else []
    select: list[str] = []
    names: list[str] = []
    positions: dict[str, int] = {}
    if here:
        select.append(f"CAST({quoted(here)} AS TEXT)")
        names.append(here)
        positions[here] = positions[AUTO_GROUP] = 1
    pivot_fields: list[str] | None = None
    if pivots and aggregates:
        pivot_fields = []
        for combo in _pivot_values(source, table, known, request, pivots):
            matches = " AND ".join(f"CAST({quoted(p)} AS TEXT) IS NULL" if v is None else f"CAST({quoted(p)} AS TEXT) = {text(str(v))}" for p, v in zip(pivots, combo, strict=True))
            for field, func in aggregates:
                select.append(f"{func.upper()}(CASE WHEN {matches} THEN {quoted(field)} END)")
                key = SEPARATOR.join([*("" if v is None else str(v).replace(SEPARATOR, " ") for v in combo), field])
                names.append(key)
                pivot_fields.append(key)
    else:
        for field, func in aggregates:
            select.append(f"{func.upper()}({quoted(field)})")
            names.append(field)
            positions[field] = len(select)
    if levels and not here:
        answer: dict = {"rows": [], "rowCount": 0}
        if pivot_fields is not None:
            answer["pivotResultFields"] = pivot_fields
        return answer
    if not select:
        select.append("COUNT(*)")
        names.append("count")
    where = _where(request, known, levels)
    group_by = " GROUP BY 1" if here else ""
    order = _order(request["sortModel"], positions)
    if here and "1 ASC" not in order and "1 DESC" not in order:
        order.append("1")
    ordered = f" ORDER BY {', '.join(order)}" if order else ""
    rows = source.rows(f"SELECT {', '.join(select)} FROM {table}{where}{group_by}{ordered}{_page(request)}")
    total = len(rows)
    if here:
        total = source.rows(f"SELECT COUNT(*) FROM (SELECT 1 AS one FROM {table}{where} GROUP BY CAST({quoted(here)} AS TEXT)) AS g")[0][0]
    answer = {"rows": [dict(zip(names, row, strict=True)) for row in rows], "rowCount": total}
    if pivot_fields is not None:
        answer["pivotResultFields"] = pivot_fields
    return answer


def rows(source: Source, args: dict) -> dict:
    try:
        request = clean(json.loads(args.get("request") or "null"))
    except ValueError as error:
        if isinstance(error, QueryError):
            raise
        raise QueryError("The request is not JSON.") from error
    table, known = table_of(source.schema(), args.get("table"))
    request["levels"] = [_field(known, g.get("field") or g.get("id") if isinstance(g, dict) else None) for g in request["rowGroupCols"]]
    grouping = len(request["groupKeys"]) < len(request["levels"])
    pivoting = request["pivotMode"] and bool(request["valueCols"])
    return (_grouped if grouping or pivoting else _leaf)(source, table, known, request)
