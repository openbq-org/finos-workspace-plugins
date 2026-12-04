import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ARTIFACT_VIEW } from "./definition.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export function composeManifest(directory = root) {
  const manifest = JSON.parse(readFileSync(join(directory, "src/plugin.json"), "utf8"));
  const definitions = JSON.parse(readFileSync(join(directory, "src/definitions.json"), "utf8"));
  for (const widget of manifest.contributes.widgets) {
    if (!definitions[widget.id]) throw new Error(`src/definitions.json has no definition for the widget ${widget.id}; run npm run schema.`);
    widget.handles[0].definition = definitions[widget.id];
  }
  const { $defs, ...view } = definitions[ARTIFACT_VIEW];
  const artifact = manifest.contributes.widgets.find((widget) => widget.artifact).artifact.data;
  artifact.$defs = $defs;
  artifact.properties.view = view;
  return manifest;
}
