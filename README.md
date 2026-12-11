# Workspace plugins

Widget plugins for FINOS Workspace and BQ Workspace, one folder each. Every folder builds its own
package, `dist/<plugin id>/<version>/`, which a deployment places in its plugins directory.

| Folder | Plugin | Widget types |
|---|---|---|
| [`ag-grid/`](ag-grid/README.md) | AgGrid | `aggrid-table`, `aggrid-ssrm`, `aggrid-infinite`, `aggrid-streaming`, `aggrid-file`, `aggrid-sql`: AG Grid Enterprise with integrated charts |
| [`map-widget/`](map-widget/README.md) | Map | `map`: points, regions, shapes and flows from a backend's rows, GeoJSON or KML, on a MapLibre GL JS map with layers, a legend, drawing and measuring |
| [`marquee/`](marquee/README.md) | Marquee | `marquee`: scrolling text, headlines and prices in four directions and four behaviors, kept current by a WebSocket stream, a refreshed endpoint or the AI agent |
| [`mermaid/`](mermaid/README.md) | Mermaid | `mermaid`: flowcharts, sequence, class, state, ER, Gantt and the other Mermaid diagrams, with zoom, pan and SVG and PNG export, options for each diagram type in `widgets.json`, and card settings through which the user and the AI agent restyle or rewrite a diagram; pies drawn as a donut |
| [`perspective/`](perspective/README.md) | Perspective | `perspective`, `perspective-streaming`, `perspective-virtual`, `perspective-websocket`: a backend's tables, a live feed, a table that stays in a database or a Perspective server's own tables, as a pivot grid and 16 chart types with computed columns, joins and multi-panel layouts |
| [`plotly-charts/`](plotly-charts/README.md) | Plotly charts | `plotly`: any backend's Plotly figure, drawn with plotly.js, with a data table, a modebar toggle, a saved zoom and static copies |
| [`react-flow/`](react-flow/README.md) | React Flow | `reactflow`: editable flow diagrams of nodes and edges, laid out automatically, which the user rearranges and the AI agent reads and rewrites |

## Add a plugin

Every plugin follows the same [plugin rules](PLUGINS.md). Start a new one from the template, which
writes the folder, its CI workflow and its row in the table above:

```bash
node scripts/new-plugin.mjs <id> --name "<Name>" --type <widget type> --description "<one sentence>" [--publisher <github login>]
```

Use the Node version in [`.nvmrc`](.nvmrc), the one CI uses (`nvm use` or `fnm use`).

[Put a plugin on a Workspace](PLUGINS.md#put-a-plugin-on-a-workspace) covers placing a built
package in a Workspace's plugins directory, approving it, and giving it to people.

## Shared tooling

| Path | What it does |
|---|---|
| `scripts/verify.mjs` | `npm run verify` in a plugin folder: checks the built package as Workspace's discovery does, and prints the version digest. |
| `scripts/install.mjs` | `npm run install:workspace` in a plugin folder: copies the package into a local plugins directory. |
| `scripts/sync-dev.mjs` | `npm run dev:workspace` in a plugin folder: replaces the files of a development version, started with Patch, Minor or Major on a `MODE=local` stack, with the build. |
| `scripts/new-plugin.mjs` | Creates a plugin folder from [`template/`](template/), with its CI workflow and README row. |
| `scripts/check-plugins.mjs` | Checks that every plugin folder follows the [plugin rules](PLUGINS.md). |
| `scripts/install-release.sh` | On a server: downloads one plugin's GitHub Release, checks it, and places it in the plugins directory. |
| `.github/workflows/<plugin>.yml` | Tests and builds a plugin when its folder changes. |
| `.github/workflows/plugin-rules.yml` | Checks the plugin rules, and builds a plugin made from the template, on every pull request. |
| `.github/workflows/release.yml` | Publishes one plugin's package for a tag `<plugin folder>-v<version>`. |

## Release a plugin

Raise `version` in the plugin's `package.json`, then push a tag. The release workflow runs the folder's `npm ci`, `npm test`, `npm run build` and `npm run verify`, so the folder needs those scripts.

```bash
git tag <plugin folder>-v<version> && git push origin <plugin folder>-v<version>
```

On a server:

```bash
PLUGINS_DIR=/srv/workspace-plugins GITHUB_REPO=openbq-org/finos-workspace-plugins \
  scripts/install-release.sh <plugin id> <version>
```
