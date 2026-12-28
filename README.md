<h1 align="center">
  <img alt="FINOS Workspace" src=".github/assets/finos-workspace.svg" width="220"><br>
  OpenBQ plugins for FINOS Workspace
</h1>

<p align="center">
  Free, open-source widgets that add grids, charts, maps, diagrams and tickers to your Workspace dashboards.
</p>

<p align="center">
  <a href="https://github.com/openbq-org/finos-workspace-plugins/actions/workflows/plugin-rules.yml"><img alt="Plugin rules" src="https://github.com/openbq-org/finos-workspace-plugins/actions/workflows/plugin-rules.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="License: Apache 2.0" src="https://img.shields.io/badge/license-Apache%202.0-00b5e3"></a>
</p>

<p align="center">
  <a href="#plugins">Plugins</a> ·
  <a href="#install-a-plugin">Install</a> ·
  <a href="#add-a-plugin">Build your own</a> ·
  <a href="https://github.com/openbq-org/finos-workspace-plugins/releases">Releases</a> ·
  <a href="https://workspace.finos.org/features/plugins">Workspace docs</a>
</p>

<p align="center">
  <a href="marquee/README.md"><img alt="The Marquee plugin: a scrolling strip of prices with sparklines" src=".github/assets/marquee.png" width="100%"></a>
</p>

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="plotly-charts/README.md"><img src=".github/assets/plotly-charts.png" alt="Plotly charts"></a>
      <p><strong><a href="plotly-charts/README.md">Plotly charts</a></strong><br>Any Plotly figure your backend returns, interactive on a card.</p>
    </td>
    <td width="50%" valign="top">
      <a href="map-widget/README.md"><img src=".github/assets/map-widget.png" alt="Map"></a>
      <p><strong><a href="map-widget/README.md">Map</a></strong><br>Points, regions, shapes and flows, with layers, drawing and measuring.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="perspective/README.md"><img src=".github/assets/perspective.png" alt="Perspective"></a>
      <p><strong><a href="perspective/README.md">Perspective</a></strong><br>Pivot grids and charts over tables, live feeds and databases.</p>
    </td>
    <td width="50%" valign="top">
      <a href="mermaid/README.md"><img src=".github/assets/mermaid.png" alt="Mermaid"></a>
      <p><strong><a href="mermaid/README.md">Mermaid</a></strong><br>Flowcharts, sequence, Gantt and other diagrams from plain text.</p>
    </td>
  </tr>
</table>

<p align="center">
  <a href="react-flow/README.md"><img alt="The React Flow plugin: an order-handling flow diagram" src=".github/assets/react-flow.png" width="100%"></a>
</p>

<p align="center"><sub>Drawn by the plugins in this repository, from sample data.</sub></p>

## What is this?

[FINOS Workspace](https://github.com/finos-labs/finos-workspace) is an open, self-hosted analytics
workspace: you connect your own data, put it on dashboards, and ask an AI agent about what you see.
The plugins here give it more kinds of widget. Your backend names a widget type in `widgets.json`,
and the plugin draws it. The same package works on FINOS Workspace and BQ Workspace.

## Plugins

Each plugin has its own folder, version and README, which covers its options and data format.

| Folder | Plugin | Widget types |
|---|---|---|
| [`ag-grid/`](ag-grid/README.md) | AgGrid | `aggrid-table`, `aggrid-ssrm`, `aggrid-infinite`, `aggrid-streaming`, `aggrid-file`, `aggrid-sql`: AG Grid Enterprise with integrated charts |
| [`map-widget/`](map-widget/README.md) | Map | `map`: points, regions, shapes and flows from a backend's rows, GeoJSON or KML, on a MapLibre GL JS map with layers, a legend, drawing and measuring |
| [`marquee/`](marquee/README.md) | Marquee | `marquee`: scrolling text, headlines and prices in four directions and four behaviors, kept current by a WebSocket stream, a refreshed endpoint or the AI agent |
| [`mermaid/`](mermaid/README.md) | Mermaid | `mermaid`: flowcharts, sequence, class, state, ER, Gantt and the other Mermaid diagrams, with zoom, pan and SVG and PNG export, options for each diagram type in `widgets.json`, and card settings through which the user and the AI agent restyle or rewrite a diagram; pies drawn as a donut |
| [`perspective/`](perspective/README.md) | Perspective | `perspective`, `perspective-streaming`, `perspective-virtual`, `perspective-websocket`: a backend's tables, a live feed, a table that stays in a database or a Perspective server's own tables, as a pivot grid and 16 chart types with computed columns, joins and multi-panel layouts |
| [`plotly-charts/`](plotly-charts/README.md) | Plotly charts | `plotly`: any backend's Plotly figure, drawn with plotly.js, with a data table, a modebar toggle, a saved zoom and static copies |
| [`react-flow/`](react-flow/README.md) | React Flow | `reactflow`: editable flow diagrams of nodes and edges, laid out automatically, which the user rearranges and the AI agent reads and rewrites |

AgGrid uses AG Grid Enterprise, which needs [your own licence key](ag-grid/README.md#licence-key).
Without a key it runs with a watermark.

## Install a plugin

You need a running [FINOS Workspace](https://workspace.finos.org/quick-start), access to its
plugins directory, and the [GitHub CLI](https://cli.github.com/). Pick a plugin and version from the
[releases](https://github.com/openbq-org/finos-workspace-plugins/releases), then, from a clone of
this repository:

```bash
PLUGINS_DIR=/srv/workspace-plugins GITHUB_REPO=openbq-org/finos-workspace-plugins \
  scripts/install-release.sh mermaid 0.2.0
```

The script checks the download before it places the files. Then, in Workspace:

1. A superuser rescans, reviews and approves the plugin under **Admin → Widgets → Deployment**, and
   enables it for the organization.
2. An organization admin enables it under **Admin → Widgets → Plugin widgets**, and grants it to
   roles under **Admin → Roles and Access**.

[Put a plugin on a Workspace](PLUGINS.md#put-a-plugin-on-a-workspace) has the full steps, including
building from source for a local stack.

## Add a plugin

Every plugin follows the same [plugin rules](PLUGINS.md). Start a new one from the template, which
writes the folder, its CI workflow and its row in the table above:

```bash
node scripts/new-plugin.mjs <id> --name "<Name>" --type <widget type> --description "<one sentence>" [--publisher <github login>]
```

Use the Node version in [`.nvmrc`](.nvmrc), the one CI uses (`nvm use` or `fnm use`).

[Put a plugin on a Workspace](PLUGINS.md#put-a-plugin-on-a-workspace) covers placing a built
package in a Workspace's plugins directory, approving it, and giving it to people.

New to plugins? Start with
[Build a plugin](https://workspace.finos.org/tutorials/plugins/build-a-plugin) in the Workspace docs.

## Get help

Found a bug, or want a plugin that isn't here?
[Open an issue](https://github.com/openbq-org/finos-workspace-plugins/issues).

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

## License

[Apache License 2.0](LICENSE). The libraries that the plugins bundle keep their own licenses.
