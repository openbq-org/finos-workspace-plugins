# Mermaid diagrams for Workspace

A Workspace widget plugin that draws the `mermaid` widget type with [Mermaid](https://mermaid.js.org/)
12.3. Any backend whose `widgets.json` declares a widget of type `mermaid`, and whose endpoint
returns Mermaid text, is drawn by this plugin once a Workspace deployment has approved and enabled
it. The plugin has no plugin backend, no proxy and no secret, and its frame reaches no host.

Nothing in the plugin imports Workspace code. It talks to Workspace only through the widget plugin
contract: `plugin.json`, the AFM module in `entry.js`, traits and host commands. The same built
package serves FINOS Workspace and BQ Workspace.

## The contract

The widget's endpoint returns the diagram as a JSON string, or as an object with the key `diagram`:

```json
{ "diagram": "flowchart LR\n  A[Request] --> B{Valid?}\n  B -- yes --> C[Process]\n  B -- no --> D[Reject]" }
```

A code fence around the text (```` ```mermaid ````) is taken off. A backend declares the widget with
its type and endpoint:

```json
{
  "orders-flow": {
    "name": "Order flow",
    "type": "mermaid",
    "endpoint": "/orders-flow"
  }
}
```

### Options for each diagram type

A widget can also set Mermaid's options for each diagram type in `data.mermaid`. The manifest
declares them as the handle's `definition`, so they are part of the organization's `widgets.json`
schema, and Workspace refuses a widget whose `data.mermaid` does not follow it:

```json
{
  "release-plan": {
    "name": "Release plan",
    "type": "mermaid",
    "endpoint": "/release-plan",
    "data": { "mermaid": { "gantt": { "axisFormat": "%b %d", "tickInterval": "1week", "weekday": "monday" } } }
  }
}
```

| Section | Options |
|---|---|
| `flowchart` | `wrappingWidth` (50 to 1000), `diagramPadding` (0 to 200) |
| `sequence` | `showSequenceNumbers`, `mirrorActors`, `hideUnusedParticipants`, `rightAngles`, `messageAlign` (`left`, `center`, `right`) |
| `gantt` | `axisFormat` (d3-time-format, such as `%b %d`), `tickInterval` (such as `1week`), `topAxis`, `displayMode` (`""`, `compact`), `weekday` |
| `gitGraph` | `showBranches`, `showCommitLabel`, `rotateCommitLabel`, `parallelCommits`, `mainBranchName` |
| `class` | `hideEmptyMembersBox` |
| `mindmap` | `colorBy` (`branch`, `depth`), `maxNodeWidth` (50 to 1000) |
| `timeline` | `disableMulticolor` |
| `xyChart` | `chartOrientation` (`vertical`, `horizontal`), `showDataLabel`, `showLegend` |

The endpoint's answer can carry the same sections next to `diagram`, for that answer only, and they
win over `data.mermaid` option by option. The AI agent puts them in the data of a diagram it shows in
the chat. The pie, which the plugin draws itself, takes none of them.

### Settings

Each card also has settings, which the user edits in the card's settings form and the AI agent
reads and sets with `update_widget`'s `ui_args.config`. They are the organization's
`PluginConfig_mermaid` in the `widgets.json` schema, so an `apps.json` template can set them too.

| Setting | Values | What it does |
|---|---|---|
| `diagram` | Mermaid text, at most 20,000 characters | Drawn instead of the endpoint's or the card's diagram. Empty draws the data again. |
| `look` | `classic`, `handDrawn`, `neo` | How shapes and lines are drawn. Unset is `classic`. |
| `curve` | `basis`, `bumpX`, `bumpY`, `cardinal`, `catmullRom`, `linear`, `monotoneX`, `monotoneY`, `natural`, `step`, `stepAfter`, `stepBefore`, `rounded` | The lines between a flowchart's nodes. Unset is `basis`. |
| `fontSize` | 8 to 32 | The size of the text, in pixels. Unset is 14. |
| `wrap` | `true`, `false` | Wraps long messages, notes and names in a sequence diagram. |
| `nodeSpacing` | 10 to 300 | The space between nodes side by side, in flowchart, class, state and entity-relationship diagrams. |
| `rankSpacing` | 10 to 300 | The space between one level of nodes and the next, in the same diagrams. |

A setting is applied on top of the options. A diagram's own front matter (`config:`) or directive
still wins for any option that is not in Mermaid's `secure` list (see [Security](#security)), as it
does in Mermaid. Workspace's settings form edits a text setting in a one-line field, which drops
the line breaks most diagrams need, so change `diagram` through the agent rather than by hand.

Workspace adds `theme=dark` or `theme=light` to the endpoint's query, the site's mode, and asks
again when the user switches it. The plugin draws the diagram in that mode's colours, and draws it
again when the mode changes. An endpoint can ignore `theme`:

```python
from fastapi import FastAPI

app = FastAPI()

@app.get("/orders-flow")
def orders_flow(theme: str = "dark") -> dict:
    return {"diagram": "flowchart LR\n  A[Request] --> B{Valid?}\n  B -- yes --> C[Process]\n  B -- no --> D[Reject]"}
```

An answer that holds no text shows "The endpoint did not return a Mermaid diagram.", and a diagram
that Mermaid refuses shows Mermaid's message on the card, with the line of the error.

## What it draws

Every diagram type of Mermaid 12.3, as the text declares it: flowchart, sequence, class, state,
entity-relationship, Gantt, pie, mindmap, timeline, git graph, user journey, quadrant chart, Sankey,
XY chart, block, kanban, requirement, architecture, C4, packet, radar and treemap. 

### Pie charts

A `pie` diagram is not drawn by Mermaid, whose pie has a fixed size and a legend that cannot be
styled. The plugin reads the same text, `pie [showData] [title …]` and one `"label" : value` line
for each positive slice, and draws a donut itself, in `src/pie.js`. The donut fills the card, with
the total in the centre and a legend of each slice's share, and of its value with `showData`.
Slices run from the largest to the smallest. Pointing at a slice or a legend row dims the others
and shows that slice's label and value in the centre. A legend longer than the card ends in
"+N more". A pie with no positive slice is passed to Mermaid, which reports the error. The pie's
SVG and PNG exports are drawn at 900 by 540. Its colours are the `--mm-series-*` colours, and its
text and surfaces come from the same stylesheet.

The plugin sets these Mermaid options. A diagram's own `%%{init: …}%%` directive or front matter
cannot change any of them, nor `themeCSS`, `maxTextSize`, `maxEdges` or `startOnLoad` (see
[Security](#security)). A pie ignores them:

| Option | Value | Why |
|---|---|---|
| `securityLevel` | `strict` | Mermaid sanitizes labels with DOMPurify and drops `click` callbacks. |
| `htmlLabels` | `false` | Labels are SVG text, so an exported SVG shows the same text in any viewer. |
| `layout` | `dagre` | The default layout of the diagrams that have a choice. See [Not included](#not-included). |
| `theme` | `base` | Every colour comes from `entry.css`. See [Colours](#colours). |
| `fontFamily` | the site's font | From the `theme` trait's `font-family` token, when the host gives one. |

## Colours

All colours are in `src/entry.css`, for each mode, as custom properties. The module sets the card's
`data-mode` and copies the host's colour tokens (`background`, `foreground`, `card`,
`card-foreground`, `border`, `accent`, `brand-main`, `brand-lighter`, `brand-darker` and the four
`alert-*` colours) to `--ws-<token>` properties, and the stylesheet gives each mode its defaults
for any token the host leaves out. It then reads the custom properties `--mm-<name>`, where
`<name>` is the kebab-case name of a Mermaid theme variable (`--mm-primary-color` is
`primaryColor`), and passes them to Mermaid's `base` theme. The twelve colours
`--mm-series-1` to `--mm-series-12` colour the slices of a pie, the sections of a timeline,
mindmap and journey, the branches of a git graph and the series of an XY chart.

To change how diagrams look, edit `entry.css` and nothing else. No colour is written in
`entry.js` or `diagram.js`. A diagram's own `themeVariables` and `themeCSS` are ignored. Its
`style`, `classDef` and `linkStyle` statements still colour its nodes and links.

## What every card has

- **Fit, zoom and pan.** A diagram is fitted to the card, and shown at its own size when it is
  smaller than the card. Holding Ctrl or ⌘ while turning the mouse wheel, or pinching on a trackpad, zooms around the
  pointer. A plain wheel scrolls the dashboard. Dragging pans, and a double click fits the diagram again. A card that is resized keeps a fitted diagram fitted.
- **Links.** A link that the diagram declares, `click A href "https://example.com"`, is opened with
  the host command `core:ui:open-link`, which opens only `https:` and `mailto:` links, after the
  user confirms. The plugin keeps only those two kinds of link, and links to a place in the
  diagram itself, and removes every other `href`. `click` callbacks and HTML in labels are switched off.
- **Exports.** The card's Export entry offers *Diagram (SVG)*, *Diagram (PNG)* at twice the
  diagram's size (at most 8,192 pixels on a side), and *Source (Mermaid)* as an `.mmd` file. The SVG
  and the PNG are drawn on the stylesheet's `--mm-background`, in the mode that is showing. The source is
  offered even when the diagram could not be drawn.
- **Copilot context.** The AI agent reads the diagram's type, as Mermaid names it (`flowchart-v2`,
  `pie`), its text, the settings and options in force, `sourceFrom: "setting"` when the text is the
  `diagram` setting's, and the error when the diagram could not be drawn.
- **The diagram in the chat.** The widget is also an agent component. The AI agent shows a diagram
  under its answer from the text it writes (`diagram`, at most 20,000 characters) and any options
  for its type, with settings in the artifact's `config`, and the user can add the card to a
  dashboard. There the card keeps that data, and the agent changes the diagram through the
  `diagram` setting. The plugin's skill, `skills/mermaid.md`, tells the agent which diagram type
  fits a question, the syntax that draws reliably, and how to change a card.

## Security

The diagram text comes from a backend or from the AI agent, so the plugin treats it as untrusted.
The frame has no network access and its opaque origin has no access to the host's storage. These
steps stand between the text and the card inside that frame.

- **Mermaid runs at `securityLevel: strict`, with `htmlLabels: false`.** Mermaid's `secure` list
  names the options a diagram's own directive or front matter may not change: `securityLevel`,
  `secure`, `startOnLoad`, `maxTextSize`, `maxEdges`, `suppressErrorRendering`, `htmlLabels`,
  `themeCSS`, `themeVariables`, `fontFamily`, `fontSize` and `layout`.
- **Options and settings are checked in the frame as well.** An endpoint's answer reaches the
  module unchecked, and Workspace checks settings for type and enum but not for range. So
  `src/diagram.js` keeps only the options and settings its own schema names, each of the right type,
  within its range and length, and matching its pattern, and drops every other key. No option or
  setting is one of the `secure` keys, except `fontSize`, which only the `fontSize` setting sets.
- **The text is bounded.** A diagram of more than 50,000 characters or 300 edges is refused with a
  message, a drawing that takes more than 12 seconds is abandoned, and the message on the card is
  cut at 2,000 characters. A pie has at most 200 slices, labels of at most 80 characters, and a
  value of at most 10¹⁵.
- **Every drawing is sanitized again.** The SVG that Mermaid returns, the SVG of a pie, and each
  exported SVG go through DOMPurify with the SVG and SVG filter profiles, and then through a
  stricter pass in `src/sanitize.js`. That pass removes `script`, `foreignObject` and the HTML
  inside it, `iframe`, `object`, `embed`, `form`, media and `image` elements, and animation
  elements (`animate`, `set`). It removes `srcdoc`, `src`, `data`, `action`, `ping` and similar
  attributes, and every `href` or `xlink:href` that is not an `https:` URL, a `mailto:` address or
  a `#` fragment, or that holds whitespace, a control character, or more than 2,000 characters.
  It removes `@import`, `expression(`, `behavior`, `-moz-binding` and every `url()` that is not a
  `#` reference from each `<style>` element and `style` attribute. It refuses a result that is not
  exactly one `<svg>` element.
- **Text is text.** The pie's own SVG escapes every label, and the centre of the donut is set with
  `textContent`.
- **A link opens only through the host.** The click handler passes `core:ui:open-link` a link that
  passes the same check, and does nothing for a `#` fragment.

`test/sanitize.test.mjs` covers the sanitizing pass with hostile markup.

## Not included

- **The ELK layout.** Mermaid 12.3 can lay out flowcharts, class, state and entity-relationship
  diagrams with ELK, and it defaults to it. The `elkjs` package is licensed EPL-2.0 or
  GPL-3.0-or-later, and this plugin bundles only permissive dependencies, so the build replaces the
  ELK code with a stub. The plugin sets `layout: dagre`, and a diagram's own `layout` setting is
  ignored.
- **Icon packs.** An architecture diagram draws Mermaid's built-in icons. Registering an icon pack
  means fetching it, and the frame reaches no host.
- **A table of rows.** A widget that sets `raw` has no table view in this plugin, which draws
  diagrams only. Leave `raw` off.

## Model traits

The manifest declares no `model`, so the widget has the host's default traits. The module reads four,
and draws the diagram again when any of them changes:

| Trait | Purpose |
|---|---|
| `data` | The endpoint's answer, or the card's data: the diagram's text, or an object with `diagram` and options. |
| `definition` | The widget's `data.mermaid` from `widgets.json`: the options for each diagram type. |
| `config` | The card's settings, over the manifest's defaults. |
| `theme` | The site's mode, its colour tokens and its `font-family`. |

The module only reads the settings. The agent and the settings form write them through Workspace, so
the widget needs no `core:config:write`.

## Permissions

| Permission | Used for |
|---|---|
| `core:data:read` | Reading the endpoint's answer. |
| `core:export:provide` | The Export entry. |
| `core:copilot:context` | The diagram's type and text for the AI agent. |
| `core:ui:open-link` | Opening a diagram's links after the user confirms. |

The manifest adds nothing to the frame's CSP. Mermaid runs without `eval`: the build replaces the
one `new Function` in Mermaid's d3-dsv dependency, which builds row objects for CSV parsing that
Mermaid never calls, with an equivalent function, and it fails when `entry.js` still contains
`eval(` or `new Function(`.

## Build

```bash
npm ci          # exact versions from package-lock.json
npm run build   # writes dist/mermaid/<version>/
npm run verify  # checks the package as Workspace's discovery does, prints its digest
```

The build bundles the plugin and Mermaid with its dependencies into the one module `entry.js`,
because a plugin frame loads a single module. It copies `entry.css`, the icon and the skill, writes
the licence of every bundled package into `assets/THIRD-PARTY-LICENSES.txt`, computes the checksum,
and writes `plugin.json` with `version` and `checksum`. It stops when a bundled package has a
licence that `build.mjs` has not cleared (MIT, ISC, BSD-2-Clause, BSD-3-Clause, Apache-2.0, 0BSD and
DOMPurify's `MPL-2.0 OR Apache-2.0`), or no licence file.

The package Workspace consumes is the folder `dist/mermaid/<version>/`:

```
dist/mermaid/0.2.0/
  plugin.json                      manifest; version and checksum written by the build
  entry.js                         the AFM module (entry.module)
  entry.css                        the styles (entry.styles)
  assets/icon.svg                  the icon
  assets/THIRD-PARTY-LICENSES.txt  the licence of every bundled package
  skills/mermaid.md                the agent's skill
```

`npm run verify` prints the version digest a deployer pins in `WIDGET_PLUGINS_PINS`. Workspace's own
validator stays the authority, from a Workspace checkout's `backend-api/backend`:

```bash
python -m scripts.plugin_check <path>/dist/mermaid/<version>          # full check
python -m scripts.plugin_check --digest <path>/dist/mermaid/<version> # checksum and digest
```

Every change is a new version: raise `version` in `package.json` and build again. Workspace blocks a
version whose files change after it was discovered, and keeps it blocked.

## Test

```bash
npm test
```

The tests run in Node. `diagram.test.mjs` covers reading the diagram from an answer or the
`diagram` setting, checking and merging the options and settings, the Mermaid configuration,
fitting, zooming and the export size. `pie.test.mjs` covers the pie's parser, its limits and its
SVG, and `sanitize.test.mjs` the sanitizing of hostile markup, styles and links. `widget.test.mjs`
covers the exports and the agent's context, and `manifest.test.mjs` the manifest: that its
`definition`, artifact data and settings are the schemas `src/diagram.js` reads, closed and bounded
as Workspace requires. Drawing needs a browser, so the next section tests it on a real Workspace.

### End-to-end test on a real Workspace

`npm run e2e` runs `e2e/mermaid.spec.mjs` with Playwright against a running Workspace, in its real
sandboxed frame, with the host's real Content Security Policy, the real data proxy, the real card
menu and the real export dialog. Nothing in it is simulated. It needs:

- The `local/` stack of the Workspace repository, started as that repository's `install-locally`
  skill says, and a seeded development administrator (`workspace-dev1@example.com`).
- The plugin approved and enabled on that stack (the `develop-plugins` skill), and the build under test
  served by it: `npm run build`, then `npm run dev:workspace` into a development version. The first
  test fails unless the file the stack serves is byte for byte `dist/mermaid/<version>/entry.js`.
- A Chromium for Playwright (`npx playwright install chromium`), or `E2E_CHROMIUM` set to the path of
  one that is already installed.

```bash
E2E_USER_EMAIL=workspace-dev1@example.com E2E_USER_PASSWORD='WorkspaceDev!1' npm run e2e
```

The test starts a data backend of its own on port 8011 (`E2E_BACKEND_PORT`), which the API reaches
as `host.docker.internal` (`E2E_BACKEND_HOST`). It creates a role, a data backend and a dashboard
on the stack, and deletes them when it ends. The stack's address is `http://localhost:1420`
(`E2E_BASE_URL`) and its API's `http://localhost:8000` (`E2E_API_URL`).

For each diagram in `e2e/hostile.mjs` the backend returns that diagram, the page is reloaded so the
card starts a new frame, and the test checks, in the frame and in the host:

- no script ran (`window.__pwned`, which every payload sets, is unset in the frame and in the host);
- the drawing holds no script, event handler, unsafe link, embedded document, `foreignObject`,
  `@import` or external `url()` (`e2e/audit.mjs`);
- the frame's CSP never had to block a request to the canary host `evil.example`, which means the
  plugin removed it first, and the host's own policy report names no such request;
- a refused diagram (too long, too many edges, too many pie slices, a syntax error) shows its
  message, at most 2,000 characters;
- clicking each link in the drawing opens the host's "Opening External Link" dialog for `https:`
  and `mailto:` links only, and nothing for the others;
- the SVG and the PNG that the card's Export entry downloads are clean, and the PNG is a PNG.

It also checks, with a real mouse, that a drag that starts on a link pans the diagram and opens
nothing, that a click on the link opens it, and that Ctrl with the wheel zooms while a plain wheel
does not. The chat path of the agent is not in this test: it needs a language model, and it draws
with the same module and the same checks.

## Deploy

1. Copy `dist/mermaid/<version>/` into the plugins directory (`WIDGET_PLUGINS_DIR`), as
   `mermaid/<version>/`.
2. Where versions must be pinned, add the digest to `WIDGET_PLUGINS_PINS` as
   `"mermaid@<version>": "<digest>"`.
3. Admin, Widgets, Deployment: Rescan, review, approve, and enable the plugin. Grant it to the roles
   that may use it.
4. Add the data backend under Connections, and put its widgets on a dashboard.

## Try it on a local Workspace

```bash
npm ci && npm run build
WORKSPACE_PLUGINS_DIR=<plugins directory> npm run install:workspace
```

`install:workspace` runs `verify`, then copies `dist/mermaid/<version>/` to
`<plugins directory>/mermaid/<version>/`, next to the versions already there. It does nothing when
that version is already there with the same files, and refuses when its files differ: raise the
version instead. Then rescan and approve in Admin, Widgets, Deployment.

### Develop against a local Workspace

A local stack runs with `MODE=local`. On the plugin's Deployment page, **Patch**, **Minor** or
**Major** copies the active version to the next version number and marks the copy `development`.
The app serves that directory as it is, so a change needs no new version and no approval:

```bash
npm run build
WORKSPACE_PLUGINS_DIR=<plugins directory> WORKSPACE_PLUGIN_DEV_VERSION=<development version> npm run dev:workspace
```

`dev:workspace` replaces the files of the development version with the build and writes that
version into its `plugin.json`. A dashboard reads the plugin list when its window gets focus and
every minute, and a frame restarts when its files changed. When the version is ready, raise
`version` in `package.json` and install it as in the section above.
