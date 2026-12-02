import random
from collections import defaultdict
from datetime import date, timedelta

import geo
import trades

CATEGORY = "AgGrid chart types"
DESK_LIMITS = {"Rates": 17_500_000_000, "Credit": 15_000_000_000, "Equities": 14_000_000_000, "Commodities": 20_000_000_000, "FX": 16_000_000_000}
DESK_VAR = {"Rates": (18.4, 25.0), "Credit": (11.2, 15.0), "Equities": (21.7, 22.0), "Commodities": (9.3, 14.0), "FX": (12.8, 20.0)}
CENTRES = {
    "London": (-0.13, 51.51),
    "New York": (-74.01, 40.71),
    "Frankfurt": (8.68, 50.11),
    "Zurich": (8.54, 47.37),
    "Hong Kong": (114.17, 22.32),
    "Singapore": (103.82, 1.35),
    "Tokyo": (139.69, 35.69),
    "Sydney": (151.21, -33.87),
    "Toronto": (-79.38, 43.65),
}
ROUTES = [
    ("London", "New York", 42.6),
    ("London", "Frankfurt", 18.3),
    ("London", "Zurich", 9.7),
    ("London", "Hong Kong", 21.4),
    ("London", "Singapore", 15.8),
    ("New York", "Toronto", 12.1),
    ("Hong Kong", "Tokyo", 16.9),
    ("Hong Kong", "Singapore", 11.2),
    ("Singapore", "Sydney", 7.4),
    ("Frankfurt", "Zurich", 5.6),
]
OFFICES = [
    ("London", 1840),
    ("New York", 2210),
    ("Frankfurt", 430),
    ("Zurich", 260),
    ("Hong Kong", 980),
    ("Singapore", 640),
    ("Tokyo", 520),
    ("Sydney", 310),
    ("Toronto", 280),
]
CLIENTS = [
    ("United States", "USA", 1240),
    ("United Kingdom", "GBR", 860),
    ("Germany", "DEU", 540),
    ("France", "FRA", 410),
    ("Switzerland", "CHE", 330),
    ("Netherlands", "NLD", 220),
    ("Italy", "ITA", 190),
    ("Spain", "ESP", 170),
    ("Sweden", "SWE", 120),
    ("Canada", "CAN", 380),
    ("Brazil", "BRA", 160),
    ("Mexico", "MEX", 90),
    ("Japan", "JPN", 470),
    ("China", "CHN", 520),
    ("India", "IND", 310),
    ("South Korea", "KOR", 150),
    ("Australia", "AUS", 260),
    ("South Africa", "ZAF", 70),
    ("Saudi Arabia", "SAU", 110),
    ("United Arab Emirates", "ARE", 140),
]


def widget(name: str, description: str, endpoint: str, chart_view: dict, columns: list[dict], h: int = 20) -> dict:
    return {
        "name": name,
        "description": description,
        "category": CATEGORY,
        "type": "aggrid-table",
        "endpoint": f"/ag-grid/charts/{endpoint}",
        "gridData": {"w": 40, "h": h},
        "data": {"aggrid-table": {"enableCharts": True, "chartView": {"enabled": True, **chart_view}, "columnsDefs": columns}},
    }


def column(field: str, header: str, **extra) -> dict:
    return {"field": field, "headerName": header, **extra}


PRICE_COLUMNS = [
    column("date", "Date", chartDataType="time"),
    column("open", "Open", decimalPlaces=2),
    column("high", "High", decimalPlaces=2),
    column("low", "Low", decimalPlaces=2),
    column("close", "Close", decimalPlaces=2),
    column("volume", "Volume", formatterFn="compact"),
]
OHLC = ["date", "open", "high", "low", "close"]


def routes() -> dict:
    features = [
        {"type": "Feature", "properties": {"name": f"{a} – {b}"}, "geometry": {"type": "LineString", "coordinates": geo.great_circle(CENTRES[a], CENTRES[b])}}
        for a, b, _ in ROUTES
    ]
    world = geo.countries()
    return {"type": "FeatureCollection", "features": [*world["features"], *features]}


def widgets() -> dict:
    return {
        "aggrid_chart_candlestick": widget(
            "Apple daily prices",
            "candlestick: Apple's daily open, high, low and close as candles, with the volume in the table",
            "apple-daily",
            {"chartType": "candlestick", "cellRangeCols": {"candlestick": OHLC}},
            PRICE_COLUMNS,
        ),
        "aggrid_chart_ohlc": widget(
            "Microsoft weekly prices",
            "ohlc: Microsoft's weekly open, high, low and close as OHLC bars",
            "microsoft-weekly",
            {"chartType": "ohlc", "cellRangeCols": {"ohlc": OHLC}},
            PRICE_COLUMNS,
        ),
        "aggrid_chart_sankey": widget(
            "Notional from desks to regions",
            "sankey: the trades' notional flowing from each desk to the region it was booked in",
            "desk-region-flows",
            {"chartType": "sankey", "cellRangeCols": {"sankey": ["desk", "region", "notional"]}},
            [column("desk", "Desk"), column("region", "Region"), column("notional", "Notional (USD)", formatterFn="compact")],
        ),
        "aggrid_chart_chord": widget(
            "Notional between regions and currencies",
            "chord: the trades' notional between the region they were booked in and their currency",
            "region-currency-flows",
            {"chartType": "chord", "cellRangeCols": {"chord": ["region", "currency", "notional"]}},
            [column("region", "Region"), column("currency", "Currency"), column("notional", "Notional (USD)", formatterFn="compact")],
        ),
        "aggrid_chart_radial_gauge": widget(
            "Rates desk: limit used",
            "radialGauge: the share of its notional limit that the first desk uses, 0 to 100%; the table lists every desk",
            "desk-limits",
            {"chartType": "radialGauge", "cellRangeCols": {"radialGauge": ["used", "limit"]}},
            [column("desk", "Desk"), column("used", "Limit used (%)", decimalPlaces=1), column("limit", "Limit (%)", decimalPlaces=0), column("notional", "Notional (USD)", formatterFn="compact")],
        ),
        "aggrid_chart_linear_gauge": widget(
            "Value at risk against its limit",
            "linearGauge: the first desk's one-day value at risk on a scale up to its limit; the table lists every desk",
            "desk-var",
            {"chartType": "linearGauge", "cellRangeCols": {"linearGauge": ["var", "limit"]}},
            [column("desk", "Desk"), column("var", "VaR, 1 day (USD m)", decimalPlaces=1), column("limit", "VaR limit (USD m)", decimalPlaces=1)],
        ),
        "aggrid_chart_map_shape": widget(
            "Clients by country",
            "mapShape: active clients in each country, on Natural Earth's world map",
            "clients-by-country",
            {"chartType": "mapShape", "cellRangeCols": {"mapShape": ["iso3", "clients"]}, "topology": geo.countries(), "topologyIdKey": "iso3"},
            [column("country", "Country"), column("iso3", "ISO code"), column("clients", "Active clients", formatterFn="int")],
            h=24,
        ),
        "aggrid_chart_map_line": widget(
            "Settlement flows between financial centres",
            "mapLine: the settled notional between the firm's financial centres, as great-circle lines over the world map",
            "settlement-routes",
            {"chartType": "mapLine", "cellRangeCols": {"mapLine": ["route", "notional"]}, "topology": routes(), "topologyIdKey": "name"},
            [column("route", "Route"), column("notional", "Settled (USD bn)", decimalPlaces=1)],
            h=24,
        ),
        "aggrid_chart_map_marker": widget(
            "Offices",
            "mapMarker: the firm's offices at their coordinates, sized by headcount",
            "offices",
            {"chartType": "mapMarker", "cellRangeCols": {"mapMarker": ["latitude", "longitude", "headcount"]}, "topology": geo.countries()},
            [column("city", "Office"), column("latitude", "Latitude", decimalPlaces=2), column("longitude", "Longitude", decimalPlaces=2), column("headcount", "Headcount", formatterFn="int")],
            h=24,
        ),
    }


def _sessions(start: date, count: int) -> list[date]:
    days = []
    day = start
    while len(days) < count:
        if day.weekday() < 5:
            days.append(day)
        day += timedelta(days=1)
    return days


def _candles(seed: int, price: float, days: list[date], volume: float) -> list[dict]:
    rng = random.Random(seed)
    rows = []
    for day in days:
        open_ = price * (1 + rng.gauss(0, 0.004))
        close = open_ * (1 + rng.gauss(0.0006, 0.014))
        high = max(open_, close) * (1 + abs(rng.gauss(0, 0.005)))
        low = min(open_, close) * (1 - abs(rng.gauss(0, 0.005)))
        rows.append({"date": day.isoformat(), "open": round(open_, 2), "high": round(high, 2), "low": round(low, 2), "close": round(close, 2), "volume": round(volume * (0.7 + rng.random() * 0.6))})
        price = close
    return rows


def apple_daily() -> list[dict]:
    return _candles(11, 227.5, _sessions(date(2026, 7, 1), 90), 52_000_000)


def microsoft_weekly() -> list[dict]:
    days = _candles(23, 415.2, _sessions(date(2025, 12, 1), 260), 21_000_000)
    weeks: dict[str, list[dict]] = defaultdict(list)
    for row in days:
        monday = date.fromisoformat(row["date"])
        weeks[(monday - timedelta(days=monday.weekday())).isoformat()].append(row)
    return [
        {
            "date": week,
            "open": rows[0]["open"],
            "high": max(r["high"] for r in rows),
            "low": min(r["low"] for r in rows),
            "close": rows[-1]["close"],
            "volume": sum(r["volume"] for r in rows),
        }
        for week, rows in sorted(weeks.items())
    ]


def _notional_by(first: str, second: str) -> list[dict]:
    totals: dict[tuple[str, str], float] = defaultdict(float)
    for trade in trades.TRADES:
        totals[(trade[first], trade[second])] += trade["notional"]
    return [{first: a, second: b, "notional": round(total, 2)} for (a, b), total in sorted(totals.items(), key=lambda item: -item[1])]


def desk_region_flows() -> list[dict]:
    return _notional_by("desk", "region")


def region_currency_flows() -> list[dict]:
    return _notional_by("region", "currency")


def desk_limits() -> list[dict]:
    notional: dict[str, float] = defaultdict(float)
    for trade in trades.TRADES:
        notional[trade["desk"]] += trade["notional"]
    rows = [{"desk": desk, "used": round(100 * notional[desk] / limit, 1), "limit": 100, "notional": round(notional[desk], 2)} for desk, limit in DESK_LIMITS.items()]
    return sorted(rows, key=lambda r: r["desk"] != "Rates")


def desk_var() -> list[dict]:
    return [{"desk": desk, "var": var, "limit": limit} for desk, (var, limit) in DESK_VAR.items()]


def clients_by_country() -> list[dict]:
    return [{"country": name, "iso3": iso3, "clients": clients} for name, iso3, clients in CLIENTS]


def settlement_routes() -> list[dict]:
    return [{"route": f"{a} – {b}", "notional": notional} for a, b, notional in ROUTES]


def offices() -> list[dict]:
    return [{"city": city, "latitude": CENTRES[city][1], "longitude": CENTRES[city][0], "headcount": headcount} for city, headcount in OFFICES]


TABLES = {
    "apple-daily": apple_daily,
    "microsoft-weekly": microsoft_weekly,
    "desk-region-flows": desk_region_flows,
    "region-currency-flows": region_currency_flows,
    "desk-limits": desk_limits,
    "desk-var": desk_var,
    "clients-by-country": clients_by_country,
    "settlement-routes": settlement_routes,
    "offices": offices,
}
