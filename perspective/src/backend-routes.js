export const ENGINES = ["duckdb", "clickhouse"];

export const CALL_TIMEOUT = 35_000;

export const REFUSALS = {
  unavailable: "The server did not answer. An administrator may not have set up the plugin's backend, or mapped its data source to one of the organization's backends.",
  rate_limited: "Too many requests at once. Wait a moment.",
  timeout: "The server did not answer in time.",
  too_large: "The answer was too large to send. Show fewer columns or a smaller page.",
  invalid_args: "The request was refused.",
  not_granted: "This widget may no longer call its backend.",
  out_of_scope: "This widget may not call this route.",
};

export function refuse(error) {
  const known = REFUSALS[error?.name];
  return known ? new Error(known) : error;
}
