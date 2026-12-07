import json

FLAGS = ("group_by", "split_by", "sort", "expressions", "on_update", "view_derivations", "expand_collapse", "update")
MODES = ("group_rollup_mode", "split_rollup_mode")
BY_TYPE = ("filter_ops", "aggregates", "window_aggregates")
MIN_PAGE = 10
MAX_PAGE = 2000


def name_of(item) -> object:
    if isinstance(item, dict):
        return item.get("name")
    if isinstance(item, (list, tuple)):
        return item[0] if item else None
    return item


def narrow(offered: dict, wanted: dict) -> dict:
    out = dict(offered)
    for key in FLAGS:
        if key in wanted and key in offered:
            out[key] = bool(offered[key]) and bool(wanted[key])
    for key in MODES:
        if key in wanted:
            out[key] = [mode for mode in offered.get(key) or [] if mode in wanted[key]]
    for key in BY_TYPE:
        if key in wanted:
            kept = dict(offered.get(key) or {})
            for kind, names in wanted[key].items():
                kept[kind] = [item for item in kept.get(kind) or [] if name_of(item) in names]
            out[key] = kept
    return out


def parse_features(text: object) -> dict:
    if text is None or text == "":
        return {}
    try:
        wanted = json.loads(text)
    except (TypeError, ValueError) as error:
        raise ValueError("features is a JSON object") from error
    if not isinstance(wanted, dict):
        raise ValueError("features is a JSON object")
    unknown = set(wanted) - {*FLAGS, *MODES, *BY_TYPE}
    if unknown:
        raise ValueError(f"features names no {', '.join(sorted(unknown))}")
    for key in FLAGS:
        if key in wanted and not isinstance(wanted[key], bool):
            raise ValueError(f"features.{key} is true or false")
    for key in MODES:
        if key in wanted and not (isinstance(wanted[key], list) and all(isinstance(mode, str) for mode in wanted[key])):
            raise ValueError(f"features.{key} is a list of names")
    for key in BY_TYPE:
        if key in wanted and not (
            isinstance(wanted[key], dict) and all(isinstance(names, list) and all(isinstance(name, str) for name in names) for names in wanted[key].values())
        ):
            raise ValueError(f"features.{key} maps a column type to a list of names")
    return wanted


def parse_page_size(value: object) -> int | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value != int(value) or not MIN_PAGE <= value <= MAX_PAGE:
        raise ValueError(f"page_size is a whole number from {MIN_PAGE} to {MAX_PAGE}")
    return int(value)


class Limited:
    def __init__(self, handler, features: dict | None = None, page_size: int | None = None) -> None:
        self.handler = handler
        self.features = features or {}
        self.page_size = page_size

    def __getattr__(self, name: str):
        return getattr(self.handler, name)

    def get_features(self):
        return narrow(self.handler.get_features(), self.features)

    def view_get_data(self, view_name, config, schema, viewport, data):
        if self.page_size:
            viewport = dict(viewport)
            start = viewport.get("start_row") or 0
            end = viewport.get("end_row")
            if end is None or end - start > self.page_size:
                viewport["end_row"] = start + self.page_size
        return self.handler.view_get_data(view_name, config, schema, viewport, data)
