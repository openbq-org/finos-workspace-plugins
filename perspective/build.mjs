import { composeManifest } from "./schema/compose.mjs";
import { createHash } from "node:crypto";
import { build } from "esbuild";
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

const root = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const manifest = composeManifest(root);
const require = createRequire(import.meta.url);
const packageDir = (name) => dirname(require.resolve(`${name}/package.json`));

const SINGLE_THREAD = /Function\("const self = arguments\[0\];"\s*\+\s*[\w$]+\)\([\w$.]+\)/g;
const NO_WORKER = '(()=>{throw new Error("The engine worker could not be started")})()';
const FROM_STRING = /new Function\(([\w$]+)\)/g;
const NO_CODE = '(()=>{throw new Error("Dynamic code is not allowed")})()';
const DYNAMIC_CODE = /\beval\s*\(|\bnew\s+Function\s*\(|(?<![\w$.`])Function\s*\(\s*["'`]/;

function withoutDynamicCode(source, what) {
  let found = 0;
  const out = source.replace(SINGLE_THREAD, () => {
    found += 1;
    return NO_WORKER;
  });
  if (found > 1) throw new Error(`expected at most one single-threaded fallback in ${what}, found ${found}`);
  let constructed = 0;
  const safe = out.replace(FROM_STRING, () => {
    constructed += 1;
    return NO_CODE;
  });
  if (constructed > 4) throw new Error(`expected at most four Function constructors in ${what}, found ${constructed}`);
  if (DYNAMIC_CODE.test(safe)) throw new Error(`${what} still has dynamic code after the build`);
  return safe;
}

const result = await build({
  entryPoints: [join(root, "src/entry.js")],
  bundle: true,
  format: "esm",
  write: false,
  metafile: true,
  legalComments: "none",
  minify: true,
  target: "es2022",
});
const FILE_NOTICE = '"file:// protocol';
const bundled = withoutDynamicCode(result.outputFiles[0].text, "entry.js");
if (bundled.split(FILE_NOTICE).length !== 2) throw new Error("expected the file:// worker notice once in entry.js");
const entry = bundled.replace(FILE_NOTICE, '"file: protocol');
if (/\bimport\.meta\b/.test(entry)) throw new Error("entry.js reads import.meta, which has no URL in the frame");

const worker = withoutDynamicCode(readFileSync(join(packageDir("@perspective-dev/client"), "dist/cdn/perspective-server.worker.js"), "utf8").replace(/\n\/\/# sourceMappingURL=.*$/, "\n"), "the engine worker");

function chartsWorkerSource() {
  const file = join(packageDir("@perspective-dev/viewer-charts"), "dist/esm/perspective-viewer-charts.js");
  const line = readFileSync(file, "utf8")
    .split("\n")
    .find((text) => /^var [\w$]+ = '/.test(text) && text.includes("WorkerRenderer"));
  if (!line) throw new Error("the chart renderer's worker source was not found in @perspective-dev/viewer-charts");
  const module = runInNewContext(line.replace(/^var [\w$]+ = /, "").replace(/;\s*$/, ""));
  const EXPORTS = /\bexport\s*\{[^}]*\};?\s*$/;
  if (typeof module !== "string" || !EXPORTS.test(module)) throw new Error("the chart renderer's worker no longer ends in a single export");
  const classic = module.replace(EXPORTS, "");
  if (/\bimport\.meta\b|(^|[;}\s])export\s*[{a-z*]/.test(classic)) throw new Error("the chart renderer's worker still has module syntax");
  if ((classic.match(/\bimport\s*\(/g) ?? []).length !== 1) throw new Error("expected one dynamic import in the chart renderer's worker");
  return withoutDynamicCode(classic, "the chart renderer's worker");
}

const chartsWorker = chartsWorkerSource();
const chartsClient = withoutDynamicCode(
  (
    await build({
      entryPoints: [join(packageDir("@perspective-dev/viewer"), "dist/wasm/perspective-viewer.js")],
      bundle: true,
      format: "esm",
      write: false,
      legalComments: "none",
      minify: true,
      target: "es2022",
    })
  ).outputFiles[0].text,
  "the chart renderer's client module",
);

const out = join(root, "dist", manifest.id, pkg.version);
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "assets"), { recursive: true });
writeFileSync(join(out, "entry.js"), entry);

const css = readFileSync(join(packageDir("@perspective-dev/viewer"), "dist/css/pro.css"), "utf8");
writeFileSync(join(out, "entry.css"), `${css}\n${readFileSync(join(root, "src/entry.css"), "utf8")}`);

for (const name of ["icon", "static"]) copyFileSync(join(root, `src/assets/${name}.svg`), join(out, `assets/${name}.svg`));
copyFileSync(join(packageDir("@perspective-dev/server"), "dist/wasm/perspective-server.wasm"), join(out, "assets/perspective-server.wasm"));
copyFileSync(join(packageDir("@perspective-dev/viewer"), "dist/wasm/perspective-viewer.wasm"), join(out, "assets/perspective-viewer.wasm"));
copyFileSync(join(packageDir("@perspective-dev/client"), "dist/wasm/perspective-migrate.wasm"), join(out, "assets/perspective-migrate.wasm"));
writeFileSync(join(out, "assets/perspective-server.worker.js"), worker);
writeFileSync(join(out, "assets/perspective-charts.worker.js"), chartsWorker);
writeFileSync(join(out, "assets/perspective-charts.client.js"), chartsClient);
cpSync(join(root, "src/skills"), join(out, "skills"), { recursive: true });

const NOT_SHIPPED = new Set(["README.md", "requirements-dev.txt", "tests", "__pycache__", ".venv", ".pytest_cache"]);
const shipped = readdirSync(join(root, "backend")).filter((name) => !NOT_SHIPPED.has(name));
for (const name of shipped) if (!/\.py$|^requirements\.txt$/.test(name)) throw new Error(`backend/${name} is neither a Python module nor the requirements, and would change the version's digest`);
mkdirSync(join(out, "backend"));
for (const name of shipped) copyFileSync(join(root, "backend", name), join(out, "backend", name));

function packagesOf(metafile) {
  const found = new Set(["@perspective-dev/server", "@perspective-dev/client", "@perspective-dev/viewer"]);
  for (const input of Object.keys(metafile.inputs)) {
    const parts = resolve(root, input).split(sep);
    const at = parts.lastIndexOf("node_modules");
    if (at < 0) continue;
    found.add(parts[at + 1].startsWith("@") ? `${parts[at + 1]}/${parts[at + 2]}` : parts[at + 1]);
  }
  return [...found].sort();
}

function licenseOf(directory) {
  const names = readdirSync(directory).filter((name) => /^(licen[sc]e|copying|notice)/i.test(name));
  return names.map((name) => readFileSync(join(directory, name), "utf8").trim()).join("\n\n");
}

const notices = packagesOf(result.metafile).map((name) => {
  const directory = packageDir(name);
  const meta = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
  const license = licenseOf(directory);
  if (!license) throw new Error(`${name} ships no licence file`);
  return `${name} ${meta.version} (${meta.license})\n\n${license}\n`;
});
writeFileSync(join(out, "assets/THIRD-PARTY-LICENSES.txt"), notices.join(`\n${"-".repeat(78)}\n\n`));

function files(directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

function listingDigest(paths) {
  const lines = paths
    .map((path) => relative(out, path).split("\\").join("/"))
    .sort()
    .map((name) => `${name}\0${createHash("sha256").update(readFileSync(join(out, name))).digest("hex")}\n`)
    .join("");
  return `sha256-${createHash("sha256").update(lines).digest("base64url")}`;
}

const checksum = listingDigest(files(out));
writeFileSync(join(out, "plugin.json"), `${JSON.stringify({ ...manifest, version: pkg.version, checksum })}\n`);

console.log(`built ${relative(root, out)}`);
console.log(`checksum ${checksum}`);
console.log(`version digest ${listingDigest(files(out))}`);
