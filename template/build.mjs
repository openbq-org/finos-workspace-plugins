// Builds the package Workspace consumes, dist/<plugin id>/<version>/: bundles src/entry.js,
// copies the stylesheet, the assets and the skills, ships the licences of every bundled
// dependency, then writes plugin.json with the version from package.json and the checksum.

import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const manifest = JSON.parse(readFileSync(join(root, "src/plugin.json"), "utf8"));

// Licences a bundled dependency may carry. Add one only once it has been cleared.
const LICENSES = new Set(["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "0BSD"]);

function licenseNotices(metafile) {
  const directories = new Set();
  for (const input of Object.keys(metafile.inputs)) {
    const parts = resolve(input).split(sep);
    const at = parts.lastIndexOf("node_modules");
    if (at < 0) continue;
    const name = parts[at + 1].startsWith("@") ? `${parts[at + 1]}/${parts[at + 2]}` : parts[at + 1];
    directories.add([...parts.slice(0, at + 1), ...name.split("/")].join(sep));
  }
  return [...directories].sort().map((directory) => {
    const about = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
    if (!LICENSES.has(about.license)) throw new Error(`${about.name} ${about.version} is under ${about.license}, which this plugin has not cleared`);
    const files = readdirSync(directory).filter((name) => /^(licen[cs]e|notice|copying)/i.test(name));
    if (!files.length) throw new Error(`${about.name} ${about.version} has no licence file to ship`);
    const text = files.map((name) => readFileSync(join(directory, name), "utf8").trim()).join("\n\n");
    console.log(`bundled ${about.name} ${about.version} (${about.license})`);
    return `${about.name} ${about.version} (${about.license})\n\n${text}\n`;
  });
}

const out = join(root, "dist", manifest.id, pkg.version);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(join(root, "src/assets"), join(out, "assets"), { recursive: true });
for (const style of manifest.entry.styles ?? []) cpSync(join(root, "src", style), join(out, style));
if (existsSync(join(root, "src/skills"))) cpSync(join(root, "src/skills"), join(out, "skills"), { recursive: true });

const bundled = await build({
  entryPoints: [join(root, "src/entry.js")],
  outfile: join(out, "entry.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  legalComments: "none",
  metafile: true,
  logLevel: "warning",
});

const code = readFileSync(join(out, "entry.js"), "utf8");
if (/\beval\s*\(|\bnew\s+Function\s*\(/.test(code)) throw new Error("entry.js has dynamic code, which the frame's CSP blocks");
if (/\bimport\s*\(\s*["'`](?:https?:)?\/\//.test(code)) throw new Error("entry.js imports a remote module");

const notices = licenseNotices(bundled.metafile);
if (notices.length) writeFileSync(join(out, "assets/THIRD-PARTY-LICENSES.txt"), notices.join(`\n${"-".repeat(78)}\n\n`));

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
writeFileSync(join(out, "plugin.json"), `${JSON.stringify({ ...manifest, version: pkg.version, checksum }, null, 2)}\n`);

console.log(`built ${relative(root, out)}: entry.js ${(statSync(join(out, "entry.js")).size / 1024).toFixed(0)} KiB`);
console.log(`checksum ${checksum}`);
console.log(`version digest ${listingDigest(files(out))}`);
