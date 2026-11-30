# __NAME__

__DESCRIPTION__

The plugin renders the `__TYPE__` widget type. A backend widget whose type is `__TYPE__` returns any
JSON value, and the card shows it as text.

## Build

```bash
npm ci          # exact versions from package-lock.json
npm test        # unit tests
npm run build   # writes dist/__ID__/<version>/
npm run verify  # checks the package as Workspace's discovery does, and prints the version digest
```

`npm run install:workspace` copies the package into a local plugins directory, and
`npm run dev:workspace` replaces the files of a development version with the build. Both are
described in the repository's [README](../README.md).

## Package

```
dist/__ID__/<version>/
  plugin.json      manifest; version and checksum written by the build
  entry.js         the AFM module (entry.module)
  entry.css        the styles (entry.styles)
  assets/          the icon, and the licences of bundled dependencies
```

Every change is a new version: raise `version` in `package.json` and build again.
