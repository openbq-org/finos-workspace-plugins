import { createHash } from "node:crypto";
import { copyFileSync, cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { copyLicenses, duckdbExtensionFiles } from "./duckdb-assets.mjs";
import { widgetsSchemaOf } from "./widgets-schema.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const manifest = JSON.parse(readFileSync(join(root, "src/plugin.json"), "utf8"));
const duckdbDist = join(root, "node_modules/@duckdb/duckdb-wasm/dist");

const FILES = {
  "assets/icon.svg": join(root, "src/assets/icon.svg"),
  "assets/autosize.svg": join(root, "src/assets/autosize.svg"),
  "assets/transpose.svg": join(root, "src/assets/transpose.svg"),
  "entry.css": join(root, "src/entry.css"),
  "assets/duckdb-eh.wasm": join(duckdbDist, "duckdb-eh.wasm"),
  "assets/duckdb-browser-eh.worker.js": join(duckdbDist, "duckdb-browser-eh.worker.js"),
};

const extensions = duckdbExtensionFiles();
const out = join(root, "dist", manifest.id, pkg.version);
rmSync(out, { recursive: true, force: true });
for (const [target, source] of Object.entries(FILES)) {
  mkdirSync(dirname(join(out, target)), { recursive: true });
  copyFileSync(source, join(out, target));
}
for (const [name, bytes] of Object.entries(extensions)) {
  writeFileSync(join(out, "assets", name), bytes, { flag: "wx" });
}
writeFileSync(join(out, "assets", "widgets.schema.json"), `${JSON.stringify(widgetsSchemaOf(manifest), null, 2)}\n`);
cpSync(join(root, "src/skills"), join(out, "skills"), { recursive: true });

const NOT_SHIPPED = new Set(["README.md", "requirements-dev.txt", "tests", "__pycache__", ".venv", ".pytest_cache"]);
const shipped = readdirSync(join(root, "backend")).filter((name) => !NOT_SHIPPED.has(name));
for (const name of shipped) if (!/\.py$|^requirements\.txt$/.test(name)) throw new Error(`backend/${name} is neither a Python module nor the requirements, and would change the version's digest`);
mkdirSync(join(out, "backend"));
for (const name of shipped) copyFileSync(join(root, "backend", name), join(out, "backend", name));

const bundled = await build({
  entryPoints: [join(root, "src/entry.js")],
  outfile: join(out, "entry.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  legalComments: "eof",
  metafile: true,
  logLevel: "warning",
});

copyLicenses(out, bundled.metafile, duckdbDist);

function files(directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

function listingDigest(paths) {
  const lines = paths
    .map((path) => relative(out, path).split(sep).join("/"))
    .sort()
    .map((name) => `${name}\0${createHash("sha256").update(readFileSync(join(out, name))).digest("hex")}\n`)
    .join("");
  return `sha256-${createHash("sha256").update(lines).digest("base64url")}`;
}

const checksum = listingDigest(files(out));
writeFileSync(join(out, "plugin.json"), `${JSON.stringify({ ...manifest, version: pkg.version, checksum })}\n`);

console.log(`built ${relative(root, out)}: entry.js ${(statSync(join(out, "entry.js")).size / 1024).toFixed(0)} KiB`);
console.log(`checksum ${checksum}`);
console.log(`version digest ${listingDigest(files(out))}`);
