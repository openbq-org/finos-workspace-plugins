// Checks that every plugin folder follows the repository's plugin rules (PLUGINS.md). Run it
// from the repository root, with no install:
//
//   node scripts/check-plugins.mjs            every plugin folder
//   node scripts/check-plugins.mjs <folder>…  only these folders
//
// A plugin folder is a top-level folder with a package.json. The rules are the ones the shared
// tooling and the release workflow depend on: a folder that breaks one would build, but fail to
// release, install or sync. Each failure names the rule's number in PLUGINS.md.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(process.argv[1], "../..");
const NOT_PLUGINS = new Set(["scripts", "template", "node_modules"]);

const PLUGIN_ID = /^[a-z][a-z0-9-]{1,47}$/;
const VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const ENGINES = ">=20";
const SCRIPTS = {
  build: "node build.mjs",
  verify: "node ../scripts/verify.mjs",
  "install:workspace": "node ../scripts/install.mjs",
  "dev:workspace": "node ../scripts/sync-dev.mjs",
};
const STEPS = ["npm ci --ignore-scripts", "npm test", "npm run build", "npm run verify"];

const read = (path) => readFileSync(join(root, path), "utf8");
const json = (path) => JSON.parse(read(path));
const nodeVersion = read(".nvmrc").trim();
const readme = read("README.md");

const folders = process.argv.slice(2).length
  ? process.argv.slice(2).map((name) => name.replace(/\/$/, ""))
  : readdirSync(root)
      .filter((name) => !name.startsWith(".") && !NOT_PLUGINS.has(name))
      .filter((name) => statSync(join(root, name)).isDirectory() && existsSync(join(root, name, "package.json")))
      .sort();

let failures = 0;
const owners = new Map();

for (const folder of folders) {
  const problems = [];
  const fail = (rule, message) => problems.push(`rule ${rule}: ${message}`);
  const has = (path) => existsSync(join(root, folder, path));

  /* 1. Layout */
  for (const path of ["package.json", "package-lock.json", "README.md", "build.mjs", "src/plugin.json"]) {
    if (!has(path)) fail(1, `${folder}/${path} is missing`);
  }
  if (!has("test") && !has("tests")) fail(1, `${folder}/ has no test/ or tests/ folder`);

  /* 2. package.json */
  let pkg = null;
  if (has("package.json")) {
    pkg = json(`${folder}/package.json`);
    if (!/^workspace-plugin-[a-z0-9-]+$/.test(pkg.name ?? "")) fail(2, `name "${pkg.name}" is not workspace-plugin-<name>`);
    if (!VERSION.test(pkg.version ?? "")) fail(2, `version "${pkg.version}" is not X.Y.Z`);
    if (pkg.private !== true) fail(2, `"private" is not true`);
    if (pkg.type !== "module") fail(2, `"type" is not "module"`);
    if (pkg.engines?.node !== ENGINES) fail(2, `engines.node is "${pkg.engines?.node}", not "${ENGINES}"`);
    for (const [script, command] of Object.entries(SCRIPTS)) {
      if (pkg.scripts?.[script] !== command) fail(2, `script "${script}" is "${pkg.scripts?.[script] ?? "missing"}", not "${command}"`);
    }
    if (!pkg.scripts?.test) fail(2, `script "test" is missing`);
    if (has("package-lock.json")) {
      const lock = json(`${folder}/package-lock.json`);
      if (lock.name !== pkg.name || lock.version !== pkg.version || lock.packages?.[""]?.version !== pkg.version) {
        fail(2, "package-lock.json does not match the name and version in package.json: run npm install");
      }
    }
  }

  /* 3. src/plugin.json */
  let manifest = null;
  if (has("src/plugin.json")) {
    manifest = json(`${folder}/src/plugin.json`);
    if (manifest.id !== folder) fail(3, `plugin id "${manifest.id}" differs from its folder "${folder}"`);
    if (!PLUGIN_ID.test(folder)) fail(3, `folder "${folder}" is not a plugin id (a-z, 0-9 and -, 2 to 48 characters)`);
    if (manifest.manifestVersion !== 1) fail(3, "manifestVersion is not 1");
    if ("version" in manifest || "checksum" in manifest) fail(3, "version and checksum are written by the build, not the source");
    if (manifest.host?.api !== 1 || manifest.host?.afm !== "0.11") fail(3, `host is not { "api": 1, "afm": "0.11" }`);
    if (typeof manifest.name !== "string" || !manifest.name.length || manifest.name.length > 80) fail(3, "name is not 1 to 80 characters");
    if (typeof manifest.description !== "string" || manifest.description.length > 300) fail(3, "description is over 300 characters");
    if (manifest.entry?.module !== "entry.js") fail(3, `entry.module is "${manifest.entry?.module}", not "entry.js"`);
    if (!manifest.icon?.startsWith("assets/") || !has(`src/${manifest.icon}`)) fail(3, `icon "${manifest.icon}" is not a file under src/assets/`);
    for (const widget of manifest.contributes?.widgets ?? []) {
      for (const { type } of widget.handles ?? []) {
        if (owners.has(type)) fail(3, `widget type "${type}" is also handled by ${owners.get(type)}`);
        else owners.set(type, folder);
      }
    }
  }

  /* 4. The CI workflow */
  const workflowPath = `.github/workflows/${folder}.yml`;
  if (!existsSync(join(root, workflowPath))) fail(4, `${workflowPath} is missing`);
  else {
    const workflow = read(workflowPath);
    const paths = `paths: [${folder}/**, scripts/**, ${workflowPath}]`;
    if (manifest && !workflow.startsWith(`name: ${manifest.name}\n`)) fail(4, `the workflow is not named "${manifest.name}", the plugin's name`);
    if (!/push:\n\s+branches: \[main\]\n/.test(workflow)) fail(4, "the workflow does not run on pushes to main");
    if (workflow.split(paths).length !== 3) fail(4, `push and pull_request do not both list ${paths}`);
    if (!/\npermissions:\n\s+contents: read\n/.test(workflow)) fail(4, "the workflow does not set permissions: contents: read");
    if (!new RegExp(`\\n  ${folder}:\\n`).test(workflow)) fail(4, `the workflow has no job "${folder}"`);
    if (!new RegExp(`working-directory: ${folder}\\n`).test(workflow)) fail(4, `the job does not run in ${folder}/`);
    if (!workflow.includes(`node-version: ${nodeVersion}\n`)) fail(4, `the job does not use Node ${nodeVersion} (.nvmrc)`);
    const steps = [...workflow.matchAll(/- run: (.+)\n/g)].map(([, step]) => step.trim());
    for (const step of STEPS) if (!steps.includes(step)) fail(4, `the job does not run "${step}"`);
    if (steps.includes("npm run verify") && steps.indexOf("npm run verify") < steps.indexOf("npm run build")) fail(4, `"npm run verify" runs before "npm run build"`);
    if (has("backend") && !workflow.includes(`working-directory: ${folder}/backend\n`)) fail(4, `${folder}/backend has no job in the workflow`);
  }

  /* 5. The root README lists the plugin */
  if (!readme.includes(`| [\`${folder}/\`](${folder}/README.md) |`)) fail(5, `README.md's plugin table has no row for ${folder}/`);

  if (problems.length) {
    failures += problems.length;
    console.log(`✗ ${folder}`);
    for (const problem of problems) console.log(`    ${problem}`);
  } else console.log(`✓ ${folder} ${pkg.version}`);
}

if (!folders.length) {
  console.log("no plugin folders");
  process.exit(1);
}
if (failures) {
  console.log(`\n${failures} problem${failures === 1 ? "" : "s"}: see PLUGINS.md`);
  process.exit(1);
}
console.log(`\n${folders.length} plugin${folders.length === 1 ? " follows" : "s follow"} the rules`);
