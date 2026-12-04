import { insideMap } from "~/components/Geo/mapInside";
import { EXPORT_MIME } from "~/lib/geo/files/export";
import type { MapExportFormat } from "~/lib/geo/files/exportModel";
import { layerName } from "~/lib/geo/mapLayers";
import { mapRows, specText } from "~/lib/geo/mapRows";
import { type DrawnShape, shapeFeature, shapeName } from "~/lib/geo/mapShapes";
import { layerVisible, mapViewState } from "~/lib/geo/mapViewState";
import { getShown, type Shown } from "./widget";

const FORMATS: readonly [MapExportFormat, string][] = [
  ["kml", "Map (KML)"],
  ["kmz", "Map (KMZ)"],
  ["geojson", "Map (GeoJSON)"],
];

const FIXED_COLUMNS = ["place", "label", "value", "tag"];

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
  const layers = shown.spec.layers ?? [];
  const visible = shown.spec.layers
    ? { ...shown.spec, layers: layers.filter((layer) => layerVisible(layer, view)) }
    : shown.spec;
  const hidden = layers.filter((layer) => !layerVisible(layer, view)).map(layerName);
  const chosen = shown.shapes.filter((shape) => view.inside?.includes(shape.id));
  const by = new Map<object, DrawnShape[]>();
  const made = insideMap(visible, chosen, by);
  const filter =
    made.spec === visible
      ? null
      : {
          shapes: chosen.map((shape) => shapeName(shape, shown.shapes)),
          marks_inside: made.kept,
          marks_in_all: made.total,
        };
  return { spec: made.spec, filter, by, hidden, view };
}

export async function copilotContext() {
  const shown = getShown();
  if (!shown) return null;
  const { spec, filter, hidden, view } = seen(shown);
  const { inside: _inside, ...unfiltered } = view;
  return {
    map: JSON.parse(specText(spec, shown.shapes, unfiltered)),
    ...(hidden.length ? { hidden_layers: hidden } : {}),
    ...(filter ? { filtered_by: filter } : {}),
    ...(shown.shapes.length
      ? { shapes: shown.shapes.map((shape) => shapeFeature(shape, shown.shapes)) }
      : {}),
  };
}

export async function copilotRows() {
  const shown = getShown();
  if (!shown) return [];
  const { spec, by } = seen(shown);
  const { shapes } = shown;
  const rows = mapRows(spec, undefined, (mark) => ({
    ...mark.props,
    ...(mark.lat === undefined ? {} : { lat: mark.lat, lon: mark.lon }),
    ...(mark.category === undefined ? {} : { category: mark.category }),
    ...(mark.size === undefined ? {} : { size: mark.size }),
    ...(mark.time === undefined ? {} : { time: mark.time }),
    ...(by.has(mark)
      ? {
          inside_drawn_shape: (by.get(mark) ?? [])
            .map((shape) => shapeName(shape, shapes))
            .join(", "),
        }
      : {}),
  }));
  const others = new Set(rows.flatMap((row) => Object.keys(row)));
  for (const name of FIXED_COLUMNS) others.delete(name);
  const columns = [...FIXED_COLUMNS, ...others];
  return rows.map((row) =>
    Object.fromEntries(columns.map((name) => [name, row[name] ?? null])),
  );
}
