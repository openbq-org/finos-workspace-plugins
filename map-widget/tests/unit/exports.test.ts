import { afterEach, describe, expect, it } from "vitest";
import { copilotContext, copilotRows, exportData, exportOptions } from "~/exports";
import { mapSpec } from "~/lib/geo/mapSpec";
import { setShown } from "~/widget";

const spec = mapSpec({
  title: "Offices",
  points: [
    { lat: 40.7, lon: -74, label: "New York", value: 120 },
    { lat: 51.5, lon: -0.1, label: "London", value: 85 },
  ],
});

const show = () =>
  setShown({ spec, name: "Offices", notes: {}, shapes: [], view: undefined });

const aroundLondon = {
  id: "shape-1",
  kind: "rectangle" as const,
  geometry: {
    type: "Polygon" as const,
    coordinates: [
      [
        [-1, 51],
        [1, 51],
        [1, 52],
        [-1, 52],
        [-1, 51],
      ],
    ] as [[number, number][]],
  },
};

const showDrawn = (inside?: string[]) =>
  setShown({
    spec,
    name: "Offices",
    notes: {},
    shapes: [aroundLondon],
    view: inside ? { inside } : undefined,
  });

afterEach(() => setShown(null));

describe("the exports of a map", () => {
  it("offer nothing until a map is drawn", async () => {
    expect(await exportOptions()).toEqual([]);
    expect(await exportData("kml")).toBeNull();
    expect(await copilotContext()).toBeNull();
    expect(await copilotRows()).toEqual([]);
  });

  it("are KML, KMZ and GeoJSON of the map that is drawn", async () => {
    show();
    const options = await exportOptions();
    expect(options.map((option) => option.id)).toEqual(["kml", "kmz", "geojson"]);
    expect(options.map((option) => option.extension)).toEqual([
      "kml",
      "kmz",
      "geojson",
    ]);
    const geojson = JSON.parse(String(await exportData("geojson")));
    expect(
      geojson.features.map(
        (feature: { properties: { name: string } }) => feature.properties.name,
      ),
    ).toEqual(["New York", "London"]);
    expect(String(await exportData("kml"))).toContain("<kml");
    expect(await exportData("kmz")).toBeInstanceOf(Uint8Array);
    expect(await exportData("pdf")).toBeNull();
  });

  it("give the agent what the map is and its rows", async () => {
    show();
    const context = await copilotContext();
    expect(context?.map.map.points).toBe(2);
    expect(context?.map.rows).toHaveLength(2);
  });

  it("give the agent every mark as rows when nothing filters the map", async () => {
    showDrawn();
    const rows = await copilotRows();
    expect(rows.map((row) => row.label)).toEqual(["New York", "London"]);
    expect(rows[0]).not.toHaveProperty("inside_drawn_shape");
    const context = await copilotContext();
    expect(context?.filtered_by).toBeUndefined();
    expect(context?.shapes?.[0]).toMatchObject({
      properties: { id: "shape-1", name: "Rectangle 1", kind: "rectangle" },
      geometry: { type: "Polygon" },
    });
  });

  it("give the agent only the marks inside the shapes that filter the map", async () => {
    showDrawn(["shape-1"]);
    expect(await copilotRows()).toEqual([
      {
        place: "51.5000, -0.1000",
        label: "London",
        value: 85,
        tag: "",
        lat: 51.5,
        lon: -0.1,
        inside_drawn_shape: "Rectangle 1",
      },
    ]);
    const context = await copilotContext();
    expect(context?.filtered_by).toEqual({
      shapes: ["Rectangle 1"],
      marks_inside: 1,
      marks_in_all: 2,
    });
    expect(context?.map.map.points).toBe(1);
    expect(context?.map.rows.map((row: { label: string }) => row.label)).toEqual([
      "London",
    ]);
    expect(context?.map.shows.notes.join(" ")).not.toContain("counts are of all marks");
  });

  it("name for each mark the shapes that hold it", async () => {
    const wide = {
      ...aroundLondon,
      id: "shape-2",
      geometry: {
        type: "Polygon" as const,
        coordinates: [
          [
            [-80, 40],
            [0, 40],
            [0, 52],
            [-80, 52],
            [-80, 40],
          ],
        ] as [[number, number][]],
      },
    };
    setShown({
      spec,
      name: "Offices",
      notes: {},
      shapes: [aroundLondon, wide],
      view: { inside: ["shape-1", "shape-2"] },
    });
    const rows = await copilotRows();
    expect(rows.map((row) => [row.label, row.inside_drawn_shape])).toEqual([
      ["New York", "Rectangle 2"],
      ["London", "Rectangle 1, Rectangle 2"],
    ]);
  });

  it("keep every column of a mark, with the same columns in every row", async () => {
    const full = mapSpec({
      points: [
        {
          lat: 40.7,
          lon: -74,
          label: "New York",
          value: 8,
          category: "Northeast",
          size: 3,
          time: "2020",
          props: { state: "NY", label: "ignored" },
        },
        { lat: 34, lon: -118, label: "Los Angeles" },
      ],
    });
    setShown({ spec: full, name: "Cities", notes: {}, shapes: [], view: undefined });
    const rows = await copilotRows();
    expect(rows).toEqual([
      {
        place: "40.7000, -74.0000",
        label: "New York",
        value: 8,
        tag: "",
        state: "NY",
        lat: 40.7,
        lon: -74,
        category: "Northeast",
        size: 3,
        time: "2020",
      },
      {
        place: "34.0000, -118.0000",
        label: "Los Angeles",
        value: null,
        tag: "",
        state: null,
        lat: 34,
        lon: -118,
        category: null,
        size: null,
        time: null,
      },
    ]);
  });

  it("do not cut the rows of a large map", async () => {
    const many = mapSpec({
      points: Array.from({ length: 12_000 }, (_, at) => ({
        lat: 40 + (at % 100) / 100,
        lon: -74 + Math.floor(at / 100) / 1000,
        value: at % 10,
      })),
    });
    setShown({ spec: many, name: "Sites", notes: {}, shapes: [], view: undefined });
    expect(await copilotRows()).toHaveLength(12_000);
  });

  it("leave out the layers the reader has hidden", async () => {
    const layered = mapSpec({
      layers: [
        {
          id: "heat",
          kind: "heat",
          points: [
            { lat: 52.5, lon: 13.4, label: "Hallo from Berlin" },
            { lat: 48.9, lon: 2.4, label: "Bonjour from Paris" },
          ],
        },
        {
          id: "clusters",
          kind: "clusters",
          visible: false,
          points: [
            { lat: 52.5, lon: 13.4, label: "Hallo from Berlin" },
            { lat: 48.9, lon: 2.4, label: "Bonjour from Paris" },
          ],
        },
      ],
    });
    const at = (view: unknown) =>
      setShown({ spec: layered, name: "Hellos", notes: {}, shapes: [], view });
    at(undefined);
    expect((await copilotRows()).map((row) => row.label)).toEqual([
      "Hallo from Berlin",
      "Bonjour from Paris",
    ]);
    at({ shown: ["clusters"], hidden: ["heat"] });
    expect(await copilotRows()).toHaveLength(2);
    at({ shown: ["clusters"] });
    expect(await copilotRows()).toHaveLength(4);
  });

  it("name the layers the reader has hidden", async () => {
    const layered = mapSpec({
      layers: [
        { id: "heat", name: "Hellos heat", kind: "heat", points: [{ lat: 52.5, lon: 13.4 }] },
        {
          id: "clusters",
          name: "Hello clusters",
          kind: "clusters",
          visible: false,
          points: [{ lat: 52.5, lon: 13.4 }],
        },
      ],
    });
    setShown({ spec: layered, name: "Hellos", notes: {}, shapes: [], view: undefined });
    expect((await copilotContext())?.hidden_layers).toEqual(["Hello clusters"]);
    setShown({
      spec: layered,
      name: "Hellos",
      notes: {},
      shapes: [],
      view: { shown: ["clusters"] },
    });
    expect((await copilotContext())?.hidden_layers).toBeUndefined();
  });
});
