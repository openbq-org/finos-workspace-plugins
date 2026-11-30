import json
import math
from functools import cache
from pathlib import Path

WORLD = Path(__file__).resolve().parents[1] / "node_modules" / "sane-topojson" / "dist" / "world_110m.json"
DECIMALS = 2


def _arc(topology: dict, index: int) -> list[list[float]]:
    (sx, sy), (tx, ty) = topology["transform"]["scale"], topology["transform"]["translate"]
    x = y = 0
    points = []
    for dx, dy in topology["arcs"][index if index >= 0 else ~index]:
        x += dx
        y += dy
        points.append([round(x * sx + tx, DECIMALS), round(y * sy + ty, DECIMALS)])
    return points if index >= 0 else points[::-1]


def _line(topology: dict, indexes: list[int]) -> list[list[float]]:
    points: list[list[float]] = []
    for i, index in enumerate(indexes):
        arc = _arc(topology, index)
        points.extend(arc if i == 0 else arc[1:])
    return points


def _geometry(topology: dict, geometry: dict) -> dict | None:
    kind, arcs = geometry.get("type"), geometry.get("arcs")
    if kind == "Polygon":
        return {"type": kind, "coordinates": [_line(topology, ring) for ring in arcs]}
    if kind == "MultiPolygon":
        return {"type": kind, "coordinates": [[_line(topology, ring) for ring in polygon] for polygon in arcs]}
    return None


@cache
def countries() -> dict:
    if not WORLD.is_file():
        raise FileNotFoundError(f"{WORLD} is missing: run npm ci in the ag-grid folder, which installs sane-topojson")
    topology = json.loads(WORLD.read_text(encoding="utf-8"))
    features = []
    for geometry in topology["objects"]["countries"]["geometries"]:
        shape = _geometry(topology, geometry)
        if shape and geometry.get("id"):
            features.append({"type": "Feature", "properties": {"iso3": geometry["id"]}, "geometry": shape})
    return {"type": "FeatureCollection", "features": features}


def great_circle(start: tuple[float, float], end: tuple[float, float], steps: int = 24) -> list[list[float]]:
    (lon1, lat1), (lon2, lat2) = (tuple(map(math.radians, point)) for point in (start, end))
    to_xyz = lambda lon, lat: (math.cos(lat) * math.cos(lon), math.cos(lat) * math.sin(lon), math.sin(lat))
    a, b = to_xyz(lon1, lat1), to_xyz(lon2, lat2)
    angle = math.acos(max(-1.0, min(1.0, sum(p * q for p, q in zip(a, b, strict=True)))))
    points = []
    for i in range(steps + 1):
        t = i / steps
        if angle == 0:
            x, y, z = a
        else:
            wa, wb = math.sin((1 - t) * angle) / math.sin(angle), math.sin(t * angle) / math.sin(angle)
            x, y, z = (wa * p + wb * q for p, q in zip(a, b, strict=True))
        points.append([round(math.degrees(math.atan2(y, x)), DECIMALS), round(math.degrees(math.atan2(z, math.hypot(x, y))), DECIMALS)])
    return points
