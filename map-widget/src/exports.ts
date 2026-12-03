import { insideMap } from "~/components/Geo/mapInside";
import { EXPORT_MIME } from "~/lib/geo/files/export";
import type { MapExportFormat } from "~/lib/geo/files/exportModel";
import { mapRows, specText } from "~/lib/geo/mapRows";
import { shapeFeature, shapeName } from "~/lib/geo/mapShapes";
import { layerVisible, mapViewState } from "~/lib/geo/mapViewState";
import { getShown, type Shown } from "./widget";

const FORMATS: readonly [MapExportFormat, string][] = [
  ["kml", "Map (KML)"],
  ["kmz", "Map (KMZ)"],
  ["geojson", "Map (GeoJSON)"],
];

export const COPILOT_ROWS = 10_000;

export async function exportOptions() {
  return getShown()
    ? FORMATS.map(([id, label]) => ({
        id,
        label,
        extension: id,
        mime: EXPORT_MIME[id],
      }))
    : [];
}

export async function exportData(id: string) {
  const shown = getShown();
  const format = FORMATS.find(([candidate]) => candidate === id)?.[0];
  if (!shown || !format) return null;
  const exporter = await import("~/lib/geo/mapExport");
  const regions = await exporter.exportShapes(shown.spec);
  return exporter.writeMap(shown.spec, format, {
    notes: shown.notes,
    name: shown.name,
    shapes: shown.shapes,
    ...regions,
  }).content;
}

function seen(shown: Shown) {
  const view = mapViewState(shown.view);
  const visible = shown.spec.layers
    ? {
        ...shown.spec,
        layers: shown.spec.layers.filter((layer) => layerVisible(layer, view)),
      }
    : shown.spec;
  const ids = view.inside ?? [];
  const chosen = shown.shapes.filter((shape) => ids.includes(shape.id));
  const made = insideMap(visible, chosen);
  if (made.spec === visible) return { spec: visible, filter: null };
  return {
    spec: made.spec,
    filter: {
      shapes: chosen.map((shape) => shapeName(shape, shown.shapes)),
      marks_inside: made.kept,
      marks_in_all: made.total,
    },
  };
}

export async function copilotContext() {
  const shown = getShown();
  if (!shown) return null;
  const { spec, filter } = seen(shown);
  return {
    map: JSON.parse(specText(spec, shown.shapes, shown.view)),
    ...(filter ? { filtered_by: filter } : {}),
    ...(shown.shapes.length
      ? { shapes: shown.shapes.map((shape) => shapeFeature(shape, shown.shapes)) }
      : {}),
  };
}

export async function copilotRows() {
  const shown = getShown();
  if (!shown) return [];
  const { spec, filter } = seen(shown);
  const rows = mapRows(spec, COPILOT_ROWS);
  if (!filter) return rows;
  const inside = filter.shapes.join(", ");
  return rows.map((row) => ({ ...row, inside_drawn_shape: inside }));
}
