import os

import httpx

API = os.environ.get("AG_GRID_API", "http://backend:8000")
ORIGIN = os.environ.get("AG_GRID_ORIGIN", "http://localhost:1420")
CALL_HEADER = "X-Workspace-Call"
DATA_SOURCE = "sql"
PATH = "/sql"
BROKER_SECONDS = 35.0


class SourceError(Exception): ...


class Source:
    def __init__(self, token: str, client: httpx.Client) -> None:
        self.token = token
        self.client = client

    def ask(self, sql: str) -> dict:
        try:
            response = self.client.post(
                f"{API}/internal/plugin-broker/data/{DATA_SOURCE}",
                headers={CALL_HEADER: self.token, "Origin": ORIGIN},
                json={"path": PATH, "method": "POST", "query": {}, "body": {"sql": sql}},
            )
        except httpx.HTTPError as error:
            raise SourceError("Workspace could not be reached to read the sql data source.") from error
        if response.status_code != 200:
            detail = response.json().get("detail") if response.headers.get("content-type", "").startswith("application/json") else None
            message = detail.get("message") if isinstance(detail, dict) else detail
            raise SourceError(f"The sql data source could not be read: {message or response.status_code}.")
        answer = response.json()
        body = answer.get("body")
        if not 200 <= answer.get("status", 0) < 300 or not isinstance(body, dict):
            raise SourceError(f"The sql data source answered {answer.get('status')} without a result.")
        if isinstance(body.get("error"), str):
            raise SourceError(body["error"])
        return body

    def schema(self) -> dict:
        schema = self.ask("").get("schema")
        if not isinstance(schema, dict) or not isinstance(schema.get("tables"), list):
            raise SourceError("The sql data source answered no schema.")
        return schema

    def rows(self, sql: str) -> list[list]:
        rows = self.ask(sql).get("rows")
        if not isinstance(rows, list):
            raise SourceError("The sql data source answered no rows.")
        return rows


def client() -> httpx.Client:
    return httpx.Client(timeout=BROKER_SECONDS, follow_redirects=False)
