# Licence texts the npm packages do not carry

`@duckdb/duckdb-wasm` declares the MIT licence in its `package.json` but ships no licence
text, and its WebAssembly binary embeds DuckDB. The build copies these into the package's
`licenses/` beside the files of every other bundled package.

| File | From |
|---|---|
| `duckdb-wasm.LICENSE` | https://github.com/duckdb/duckdb-wasm, `LICENSE` |
| `duckdb.LICENSE` | https://github.com/duckdb/duckdb, `LICENSE` |

## DuckDB extensions

`duckdb-extensions/v1.5.4/` contains the `wasm_eh` builds for SQL completion. `duckdb-assets.mjs`
pins and verifies both SHA-256 hashes. The DuckDB licence above covers these extensions.

- [DuckDB autocomplete extension](https://extensions.duckdb.org/v1.5.4/wasm_eh/autocomplete.duckdb_extension.wasm)
- [DuckDB JSON extension](https://extensions.duckdb.org/v1.5.4/wasm_eh/json.duckdb_extension.wasm)
