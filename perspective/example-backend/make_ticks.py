import argparse
from pathlib import Path

import duckdb
import market

ROWS = 2_000_000


def write(path: Path, rows: int = ROWS) -> None:
    values = ", ".join(f"({i}, '{symbol}', '{exchange}', {reference})" for i, (symbol, _name, _sector, exchange, reference) in enumerate(market.SECURITIES))
    connection = duckdb.connect()
    connection.execute(
        f"""
        COPY (
            SELECT
                CAST(r.i AS INTEGER) AS tick_id,
                s.symbol AS symbol,
                s.exchange AS exchange,
                CASE WHEN hash(r.i * 11) % 100 < 52 THEN 'BUY' ELSE 'SELL' END AS side,
                CAST(100 * (1 + hash(r.i * 3) % 50) AS INTEGER) AS size,
                round(s.reference * (0.97 + (hash(r.i * 7) % 6000) / 100000.0), 2) AS price,
                round(100 * (1 + hash(r.i * 3) % 50) * round(s.reference * (0.97 + (hash(r.i * 7) % 6000) / 100000.0), 2), 2) AS notional,
                TIMESTAMP '2026-01-05 14:30:00' + to_seconds(CAST(r.i * 9 AS BIGINT)) AS traded_at,
                CAST(TIMESTAMP '2026-01-05 14:30:00' + to_seconds(CAST(r.i * 9 AS BIGINT)) AS DATE) AS trade_date
            FROM range({rows}) AS r(i)
            JOIN (VALUES {values}) AS s(k, symbol, exchange, reference) ON s.k = CAST(hash(r.i) % {len(market.SECURITIES)} AS INTEGER)
            ORDER BY r.i
        ) TO '{path}' (FORMAT parquet, ROW_GROUP_SIZE 122880)
        """
    )
    connection.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Writes ticks.parquet, the table that the Perspective server widget reads from files.")
    parser.add_argument("directory", type=Path)
    parser.add_argument("--rows", type=int, default=ROWS)
    arguments = parser.parse_args()
    arguments.directory.mkdir(parents=True, exist_ok=True)
    write(arguments.directory / "ticks.parquet", arguments.rows)
    print(f"wrote {arguments.directory / 'ticks.parquet'} with {arguments.rows} rows")
