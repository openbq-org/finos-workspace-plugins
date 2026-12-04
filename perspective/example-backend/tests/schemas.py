import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def manifest() -> dict:
    composed = json.loads((ROOT / "src" / "plugin.json").read_text(encoding="utf-8"))
    definitions = json.loads((ROOT / "src" / "definitions.json").read_text(encoding="utf-8"))
    for widget in composed["contributes"]["widgets"]:
        widget["handles"][0]["definition"] = definitions[widget["id"]]
    view = dict(definitions["artifact_view"])
    artifact = next(widget["artifact"]["data"] for widget in composed["contributes"]["widgets"] if widget.get("artifact"))
    artifact["$defs"] = view.pop("$defs")
    artifact["properties"]["view"] = view
    return composed
