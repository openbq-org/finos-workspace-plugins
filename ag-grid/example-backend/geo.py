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


def _jumps(ring: list[list[float]]) -> int:
    return sum(1 for a, b in zip(ring, ring[1:], strict=False) if abs(a[0] - b[0]) > 180)


def _unwrap(ring: list[list[float]]) -> list[list[float]]:
    out = [list(ring[0])]
    for lon, lat in ring[1:]:
        previous = out[-1][0]
        while lon - previous > 180:
            lon -= 360
        while previous - lon > 180:
            lon += 360
        out.append([lon, lat])
    return out


def _clamped(ring: list[list[float]], shift: float) -> list[list[float]]:
    return [[min(180.0, max(-180.0, round(lon + shift, DECIMALS))), lat] for lon, lat in ring]


def _split(polygon: list[list[list[float]]]) -> list[list[list[list[float]]]]:
    if not any(_jumps(ring) >= 2 for ring in polygon):
        return [polygon]
    unwrapped = [_unwrap(ring) for ring in polygon]
    east = max(lon for ring in unwrapped for lon, _ in ring) > 180
    return [[_clamped(ring, 0) for ring in unwrapped], [_clamped(ring, -360 if east else 360) for ring in unwrapped]]


def _geometry(topology: dict, geometry: dict) -> dict | None:
    kind, arcs = geometry.get("type"), geometry.get("arcs")
    if kind == "Polygon":
        polygons = _split([_line(topology, ring) for ring in arcs])
    elif kind == "MultiPolygon":
        polygons = [part for polygon in arcs for part in _split([_line(topology, ring) for ring in polygon])]
    else:
        return None
    return {"type": "Polygon", "coordinates": polygons[0]} if len(polygons) == 1 else {"type": "MultiPolygon", "coordinates": polygons}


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
