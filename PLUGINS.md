# Plugin rules

Every plugin in this repository follows the same rules, so the shared tooling (`scripts/`), the
CI workflows and the release workflow work the same way for all of them. `node
scripts/check-plugins.mjs` checks the rules, and the **Plugin rules** workflow runs it on every
pull request. Its messages name the rule numbers below.

## Create a plugin

Start every plugin from the template:

```bash
node scripts/new-plugin.mjs <id> --name "<Name>" --type <widget type> --description "<one sentence>" [--publisher <github login>]
cd <id> && npm test && npm run build && npm run verify
```

This writes `<id>/` from [`template/`](template/), `.github/workflows/<id>.yml`, and a row in the
[README](README.md)'s plugin table. Then it runs `npm install` to write `package-lock.json` and
checks the new folder. The template is a working plugin that shows a backend's JSON as text.
Replace `src/entry.js` and the widget in `src/plugin.json` with your own, and keep the
scripts, the build and the workflow as they are.

## Put a plugin on a Workspace

Workspace has no upload. A plugin reaches it only through the directory that the API reads as
`WIDGET_PLUGINS_DIR`, one folder per version: `<plugins directory>/<plugin id>/<version>/`. A
local stack mounts the `widget-plugins/` folder of the Workspace checkout there.

1. **Build and check** the package, from the plugin's folder:

   ```bash
   npm ci && npm test && npm run build && npm run verify
   ```

2. **Place it** in the plugins directory.
   - Local stack: `WORKSPACE_PLUGINS_DIR=<workspace checkout>/widget-plugins npm run install:workspace`
   - Server: push a tag `<plugin folder>-v<version>` (see the [README](README.md#release-a-plugin)),
     then `PLUGINS_DIR=<plugins directory> GITHUB_REPO=<owner>/<repo> scripts/install-release.sh <plugin id> <version>`

   Both refuse a version folder that already exists with other files. To change a plugin, raise
   `version` in its `package.json` and place the new version next to the old one.

3. **Approve it**, as a superuser: **Admin → Widgets → Deployment → Rescan**, open the plugin,
   read its review, **Approve**, and enable it for the organizations under **Enabled for**. In the
   backend container, `python -m scripts.workspace_admin plugin rescan` and
   `plugin approve <id> <version> --acknowledge` do the same.

4. **Give it to people**, as an organization admin: enable it under **Admin → Widgets → Plugin
   widgets** and fill in its settings there (for `ag-grid`, the AG Grid Enterprise licence key),
   then grant it to roles under **Admin → Roles and Access** with the role's **Widget plugins**
   action. A role is the only way to a plugin, admins included.

While you develop on a local stack, start a development version with **Patch**, **Minor** or
**Major** on the plugin's Deployment page, then run
`WORKSPACE_PLUGINS_DIR=<dir> WORKSPACE_PLUGIN_DEV_VERSION=<x.y.z> npm run dev:workspace` after each
build: a dashboard picks the change up when its window gets focus. Never edit the files of an
approved version; Workspace blocks a version whose files change.

Test a plugin on a FINOS Workspace, which has no native widgets, before it is merged.

## The rules

### 1. Layout

A plugin is a top-level folder holding:

| Path | What it is |
|---|---|
| `package.json`, `package-lock.json` | The package. `npm ci` installs exactly the locked versions. |
| `README.md` | The reference for the plugin's widgets: what they accept, their options, the package. |
| `build.mjs` | Writes `dist/<id>/<version>/` with `plugin.json`'s `version` and `checksum`. |
| `src/plugin.json` | The manifest, without `version` and `checksum`. |
| `test/` or `tests/` | Tests that `npm test` runs. |

Optional: `e2e/` (Playwright, `npm run e2e`) and `backend/` (a Python data backend with
`requirements.txt`, `requirements-dev.txt` and `tests/`).

### 2. package.json

| Field | Value |
|---|---|
| `name` | `workspace-plugin-<name>` |
| `version` | `X.Y.Z`, the version of the package the build writes. Every change is a new version. |
| `private` | `true` |
| `type` | `"module"` |
| `engines.node` | `">=20"` |
| `scripts.build` | `node build.mjs` |
| `scripts.test` | Anything that runs the tests, such as `node --test` or `vitest run` |
| `scripts.verify` | `node ../scripts/verify.mjs` |
| `scripts.install:workspace` | `node ../scripts/install.mjs` |
| `scripts.dev:workspace` | `node ../scripts/sync-dev.mjs` |

`package-lock.json` carries the same `name` and `version`; `npm install` keeps them in step.
Pin dependencies to exact versions.

### 3. src/plugin.json

- `id` is the folder's name: `a-z`, `0-9` and `-`, 2 to 48 characters. The release tag
  `<folder>-v<version>` and the package path `dist/<id>/<version>/` both rely on it.
- `manifestVersion` is `1`, and `host` is `{ "api": 1, "afm": "0.11" }`.
- `name` is 1 to 80 characters and `description` at most 300.
- `entry.module` is `entry.js`, and `icon` is a file under `src/assets/`.
- No two plugins handle the same widget type.
- No `version` or `checksum`: the build writes both.

### 4. CI workflow

`.github/workflows/<folder>.yml`, made from [`template/workflow.yml`](template/workflow.yml):

- `name:` is the manifest's `name`.
- It runs on pushes to `main` and on pull requests, both with
  `paths: [<folder>/**, scripts/**, .github/workflows/<folder>.yml]`.
- `permissions: contents: read`.
- A job named `<folder>`, in `working-directory: <folder>`, on the Node version in
  [`.nvmrc`](.nvmrc), that runs `npm ci --ignore-scripts`, `npm test`, `npm run build` and
  then `npm run verify`. Further steps, such as `npm run typecheck`, are welcome.
- A plugin with a `backend/` also has a job in `working-directory: <folder>/backend` that runs
  its tests.

### 5. README

The plugin has a row in the root [README](README.md)'s plugin table.

## Versions

A new plugin starts at `1.0.0`. Raise `version` in `package.json` for each change you release
(`npm version <patch|minor|major> --no-git-tag-version`), then tag `<folder>-v<version>`. Workspace
blocks a version whose files change after it was discovered, so a released version is never
rebuilt with other contents.

## Changing these rules

Change a rule only in a way that keeps working plugins working. A new rule comes with a change
to every plugin that breaks it, to the template, to `scripts/check-plugins.mjs` and to this file,
all in the same pull request.
