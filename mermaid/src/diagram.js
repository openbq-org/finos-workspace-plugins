const FENCE = /^\s*```[^\n]*\n([\s\S]*?)\n?```\s*$/;

export const MAX_SOURCE = 50_000;
export const MAX_EDGES = 300;
export const RENDER_TIMEOUT_MS = 12_000;

export const SECURE_KEYS = [
  "secure",
  "securityLevel",
  "startOnLoad",
  "maxTextSize",
  "maxEdges",
  "suppressErrorRendering",
  "htmlLabels",
  "themeCSS",
  "themeVariables",
  "fontFamily",
  "fontSize",
  "layout",
];

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 20;

export function sourceOf(response) {
  const text = typeof response === "string" ? response : response && typeof response === "object" ? response.diagram : null;
  if (typeof text !== "string") return null;
  const source = (FENCE.exec(text)?.[1] ?? text).trim();
  return source || null;
}

export const MAX_DIAGRAM_SETTING = 20_000;

const flag = (description) => ({ type: "boolean", description });
const choice = (values, description) => ({ type: "string", enum: values, description });
const pixels = (minimum, maximum, description) => ({ type: "number", minimum, maximum, description });
const section = (description, properties) => ({ type: "object", additionalProperties: false, description, properties });

export const CURVES = ["basis", "bumpX", "bumpY", "cardinal", "catmullRom", "linear", "monotoneX", "monotoneY", "natural", "step", "stepAfter", "stepBefore", "rounded"];

export const DIAGRAM_OPTIONS = {
  flowchart: section("Options for a flowchart", {
    wrappingWidth: pixels(50, 1000, "The width at which a node's label wraps, in pixels. Mermaid's default is 120."),
    diagramPadding: pixels(0, 200, "The space around the diagram, in pixels. Mermaid's default is 8."),
  }),
  sequence: section("Options for a sequenceDiagram", {
    showSequenceNumbers: flag("Number every message."),
    mirrorActors: flag("Repeat the participants below the diagram. Mermaid's default is true."),
    hideUnusedParticipants: flag("Leave out participants that send and receive no message."),
    messageAlign: choice(["left", "center", "right"], "Where a message's text sits along its arrow. Mermaid's default is center."),
    rightAngles: flag("Draw a message a participant sends to itself as a right-angled loop."),
  }),
  gantt: section("Options for a gantt chart", {
    axisFormat: {
      type: "string",
      maxLength: 40,
      pattern: "^[%A-Za-z0-9 .,:/_-]+$",
      description: "The date format of the axis, in d3-time-format, such as %Y-%m-%d or %b %d. Mermaid's default is %Y-%m-%d.",
    },
    tickInterval: {
      type: "string",
      maxLength: 16,
      pattern: "^[1-9][0-9]{0,3}(millisecond|second|minute|hour|day|week|month)$",
      description: "The step between ticks on the axis, such as 1week or 2day.",
    },
    topAxis: flag("Draw the date axis at the top as well as at the bottom."),
    displayMode: choice(["", "compact"], "compact puts the tasks of a section on one row when they do not overlap."),
    weekday: choice(
      ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"],
      "The first day of the week, for a weekly tick interval. Mermaid's default is sunday.",
    ),
  }),
  gitGraph: section("Options for a gitGraph", {
    showBranches: flag("Draw the branch names and lines. Mermaid's default is true."),
    showCommitLabel: flag("Draw each commit's id. Mermaid's default is true."),
    rotateCommitLabel: flag("Turn the commit labels so long ones do not overlap. Mermaid's default is true."),
    mainBranchName: { type: "string", minLength: 1, maxLength: 60, description: "The name of the first branch. Mermaid's default is main." },
    parallelCommits: flag("Draw commits made at the same time side by side."),
  }),
  class: section("Options for a classDiagram", {
    hideEmptyMembersBox: flag("Draw a class with no members as a box with its name only."),
  }),
  mindmap: section("Options for a mindmap", {
    colorBy: choice(["branch", "depth"], "Give each branch its own colour, or each level. Mermaid's default is branch."),
    maxNodeWidth: pixels(50, 1000, "The width at which a node's text wraps, in pixels. Mermaid's default is 200."),
  }),
  timeline: section("Options for a timeline", {
    disableMulticolor: flag("Draw every section in the same colour."),
  }),
  xyChart: section("Options for an xychart", {
    chartOrientation: choice(["vertical", "horizontal"], "Draw the bars upright or on their side. Mermaid's default is vertical."),
    showDataLabel: flag("Write each bar's value on it."),
    showLegend: flag("Draw the legend. Mermaid's default is true."),
  }),
};

export const SETTINGS = {
  diagram: {
    type: "string",
    maxLength: MAX_DIAGRAM_SETTING,
    title: "Diagram",
    description:
      "Mermaid text drawn instead of the endpoint's or the card's diagram. The AI agent reads and sets it. Empty means the diagram from the data.",
  },
  look: { type: "string", enum: ["classic", "handDrawn", "neo"], title: "Look", description: "How shapes and lines are drawn. Unset is classic." },
  curve: { type: "string", enum: CURVES, title: "Edge curve", description: "The shape of the lines between the nodes of a flowchart. Unset is basis." },
  fontSize: { type: "number", minimum: 8, maximum: 32, title: "Font size", description: "The size of the text, in pixels. Unset is 14." },
  wrap: { type: "boolean", title: "Wrap text", description: "Wrap long messages, notes and names in a sequence diagram onto more lines." },
  nodeSpacing: {
    type: "number",
    minimum: 10,
    maximum: 300,
    title: "Node spacing",
    description: "The space between nodes side by side, in pixels, in flowchart, class, state and entity-relationship diagrams.",
  },
  rankSpacing: {
    type: "number",
    minimum: 10,
    maximum: 300,
    title: "Rank spacing",
    description: "The space between one level of nodes and the next, in pixels, in the same diagrams.",
  },
};

const SPACED = ["flowchart", "class", "state", "er"];
const OPTIONS_SCHEMA = { type: "object", properties: DIAGRAM_OPTIONS };
const SETTINGS_SCHEMA = { type: "object", properties: SETTINGS };
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const own = (value, key) => (Object.hasOwn(value, key) ? value[key] : undefined);

function accepted(schema, value) {
  if (schema.enum) return schema.enum.includes(value) ? value : undefined;
  switch (schema.type) {
    case "boolean":
      return typeof value === "boolean" ? value : undefined;
    case "number":
      return typeof value === "number" && value >= schema.minimum && value <= schema.maximum ? value : undefined;
    case "string":
      return typeof value === "string" &&
        value.length >= (schema.minLength ?? 0) &&
        value.length <= schema.maxLength &&
        (!schema.pattern || new RegExp(schema.pattern).test(value))
        ? value
        : undefined;
    case "object": {
      if (!isRecord(value)) return undefined;
      const kept = Object.entries(schema.properties).flatMap(([key, child]) => {
        const item = accepted(child, own(value, key));
        return item === undefined ? [] : [[key, item]];
      });
      return kept.length ? Object.fromEntries(kept) : undefined;
    }
    default:
      return undefined;
  }
}

export function optionsOf(definition, data) {
  const base = accepted(OPTIONS_SCHEMA, definition) ?? {};
  const given = accepted(OPTIONS_SCHEMA, data) ?? {};
  return Object.fromEntries(
    Object.keys(DIAGRAM_OPTIONS)
      .map((name) => [name, { ...base[name], ...given[name] }])
      .filter(([, values]) => Object.keys(values).length),
  );
}

export function settingsOf(config) {
  return accepted(SETTINGS_SCHEMA, config) ?? {};
}

export function sourceFor(data, settings) {
  return sourceOf(settings?.diagram) ?? sourceOf(data);
}

export const modeOf = (theme) => (theme?.mode === "light" ? "light" : "dark");

export const TOKENS = [
  "background",
  "foreground",
  "card",
  "card-foreground",
  "border",
  "accent",
  "brand-main",
  "brand-lighter",
  "brand-darker",
  "alert-error",
  "alert-success",
  "alert-warning",
  "alert-informative",
];

export const SERIES = 12;

export const VARIABLES = [
  "fontFamily",
  "fontSize",
  "background",
  "textColor",
  "titleColor",
  "lineColor",
  "primaryColor",
  "primaryTextColor",
  "primaryBorderColor",
  "secondaryColor",
  "secondaryTextColor",
  "secondaryBorderColor",
  "tertiaryColor",
  "tertiaryTextColor",
  "tertiaryBorderColor",
  "mainBkg",
  "nodeBorder",
  "nodeTextColor",
  "clusterBkg",
  "clusterBorder",
  "edgeLabelBackground",
  "noteBkgColor",
  "noteTextColor",
  "noteBorderColor",
  "actorBkg",
  "actorBorder",
  "actorTextColor",
  "actorLineColor",
  "signalColor",
  "signalTextColor",
  "labelBoxBkgColor",
  "labelBoxBorderColor",
  "labelTextColor",
  "loopTextColor",
  "activationBkgColor",
  "activationBorderColor",
  "sequenceNumberColor",
  "errorBkgColor",
  "errorTextColor",
  "taskBkgColor",
  "taskBorderColor",
  "taskTextColor",
  "taskTextLightColor",
  "taskTextDarkColor",
  "taskTextOutsideColor",
  "activeTaskBkgColor",
  "activeTaskBorderColor",
  "doneTaskBkgColor",
  "doneTaskBorderColor",
  "critBkgColor",
  "critBorderColor",
  "gridColor",
  "sectionBkgColor",
  "altSectionBkgColor",
  "sectionBkgColor2",
  "todayLineColor",
  "attributeBackgroundColorOdd",
  "attributeBackgroundColorEven",
  "classText",
];

const XY_CHART = {
  backgroundColor: "--mm-xy-background-color",
  titleColor: "--mm-xy-title-color",
  xAxisLabelColor: "--mm-xy-label-color",
  xAxisTitleColor: "--mm-xy-label-color",
  xAxisTickColor: "--mm-xy-line-color",
  xAxisLineColor: "--mm-xy-line-color",
  yAxisLabelColor: "--mm-xy-label-color",
  yAxisTitleColor: "--mm-xy-label-color",
  yAxisTickColor: "--mm-xy-line-color",
  yAxisLineColor: "--mm-xy-line-color",
};

const kebab = (name) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

function chosen(options, settings, variables) {
  const config = Object.fromEntries(Object.entries(options).map(([name, values]) => [name, { ...values }]));
  const into = (name, values) => (config[name] = { ...config[name], ...values });
  if (settings.look) config.look = settings.look;
  if (settings.curve) into("flowchart", { curve: settings.curve });
  if (settings.fontSize !== undefined) {
    config.fontSize = settings.fontSize;
    variables.fontSize = `${settings.fontSize}px`;
  }
  if (settings.wrap !== undefined) {
    config.wrap = settings.wrap;
    into("sequence", { wrap: settings.wrap });
  }
  for (const key of ["nodeSpacing", "rankSpacing"]) {
    if (settings[key] !== undefined) for (const name of SPACED) into(name, { [key]: settings[key] });
  }
  return config;
}

export function configFor(theme, read, options = {}, settings = {}) {
  const value = (name) => String(read(name) ?? "").trim();
  const variables = { darkMode: modeOf(theme) === "dark" };
  for (const name of VARIABLES) {
    const color = value(`--mm-${kebab(name)}`);
    if (color) variables[name] = color;
  }
  const series = Array.from({ length: SERIES }, (_, i) => value(`--mm-series-${i + 1}`)).filter(Boolean);
  const label = value("--mm-series-label");
  series.forEach((color, i) => {
    variables[`cScale${i}`] = color;
    if (label) variables[`cScaleLabel${i}`] = label;
    if (i < 6) variables[`actor${i}`] = color;
    if (i < 8) {
      variables[`git${i}`] = color;
      if (label) variables[`gitBranchLabel${i}`] = label;
    }
  });
  const xyChart = Object.fromEntries(Object.entries(XY_CHART).map(([key, name]) => [key, value(name)]).filter(([, color]) => color));
  if (series.length) xyChart.plotColorPalette = series.join(",");
  if (Object.keys(xyChart).length) variables.xyChart = xyChart;
  const font = value("--mm-font-family");
  return {
    ...chosen(options, settings, variables),
    startOnLoad: false,
    securityLevel: "strict",
    secure: SECURE_KEYS,
    maxTextSize: MAX_SOURCE,
    maxEdges: MAX_EDGES,
    suppressErrorRendering: true,
    htmlLabels: false,
    layout: "dagre",
    theme: "base",
    ...(font ? { fontFamily: font } : {}),
    themeVariables: variables,
  };
}

export function fit(content, area) {
  const k = Math.min(area.w / content.w, area.h / content.h, 1);
  return { k, x: (area.w - content.w * k) / 2, y: (area.h - content.h * k) / 2 };
}

export function zoomAt(view, factor, px, py) {
  const k = Math.min(MAX_SCALE, Math.max(MIN_SCALE, view.k * factor));
  const ratio = k / view.k;
  return { k, x: px - (px - view.x) * ratio, y: py - (py - view.y) * ratio };
}

export function boxOf(viewBox) {
  const [x, y, w, h] = String(viewBox ?? "")
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  return [x, y, w, h].every(Number.isFinite) && w > 0 && h > 0 ? { x, y, w, h } : null;
}

export function exportSize(box, limit = 8192, scale = 2) {
  const factor = Math.min(scale, limit / Math.max(box.w, box.h));
  return { width: Math.round(box.w * factor), height: Math.round(box.h * factor) };
}
