// Creates a plugin folder from template/ that follows the plugin rules (PLUGINS.md) from its
// first commit. Run it from the repository root:
//
//   node scripts/new-plugin.mjs <id> --name "<Name>" --type <widget type> [--description "<one sentence>"] [--publisher <github login>] [--no-install]
//
// The publisher defaults to the GitHub user signed in to the gh CLI, then to git config github.user.
// It writes <id>/, .github/workflows/<id>.yml and a row in README.md's plugin table, runs
// npm install to write package-lock.json, then checks the folder with check-plugins.mjs.

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const root = resolve(process.argv[1], "../..");
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    name: { type: "string" },
    type: { type: "string" },
    description: { type: "string" },
    publisher: { type: "string" },
    "no-install": { type: "boolean", default: false },
  },
});

const PLUGIN_ID = /^[a-z][a-z0-9-]{1,47}$/;
const VIZ_TYPE = /^[a-z][a-z0-9_-]{1,31}$/;
const BUILT_IN_TYPES = new Set(["markdown", "html", "iframe", "newsfeed", "pdf"]);
const RESERVED = new Set(["scripts", "template", "node_modules"]);
const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

const [id] = positionals;
const name = values.name?.trim();
const type = values.type ?? id;
const description = (values.description ?? `Renders the ${type} widget type.`).trim();

function run(command, args) {
  try {
    return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}
const publisher = values.publisher?.trim() || run("gh", ["api", "user", "--jq", ".login"]) || run("git", ["config", "github.user"]);

function stop(message) {
  console.error(message);
  console.error('usage: node scripts/new-plugin.mjs <id> --name "<Name>" --type <widget type> [--description "<one sentence>"] [--publisher <github login>] [--no-install]');
  process.exit(2);
}

if (!id || !PLUGIN_ID.test(id)) stop(`the id "${id ?? ""}" is not a plugin id: a-z, 0-9 and -, 2 to 48 characters, starting with a letter`);
if (RESERVED.has(id)) stop(`"${id}" is a reserved folder name`);
if (existsSync(join(root, id))) stop(`${id}/ already exists`);
if (!name || name.length > 80) stop("--name is required, 1 to 80 characters");
if (!VIZ_TYPE.test(type) || BUILT_IN_TYPES.has(type)) stop(`the widget type "${type}" is not allowed: a-z, 0-9, _ and -, 2 to 32 characters, and not a built-in type`);
if (description.length > 300) stop("--description is over 300 characters");
if (!publisher) stop("could not find your GitHub user: sign in with gh auth login, set git config github.user, or pass --publisher");
if (!GITHUB_LOGIN.test(publisher)) stop(`the publisher "${publisher}" is not a GitHub login`);
if (/["\\\n]/.test(name + description)) stop("--name and --description cannot contain quotes, backslashes or line breaks");

for (const folder of readdirSync(root)) {
  const manifestPath = join(root, folder, "src/plugin.json");
  if (RESERVED.has(folder) || !existsSync(manifestPath)) continue;
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  for (const widget of manifest.contributes?.widgets ?? []) {
    if ((widget.handles ?? []).some((handle) => handle.type === type)) stop(`the widget type "${type}" is already handled by ${folder}/`);
  }
}

const nodeVersion = readFileSync(join(root, ".nvmrc"), "utf8").trim();
const fill = (text) =>
  text.replaceAll("__ID__", id).replaceAll("__NAME__", name).replaceAll("__TYPE__", type).replaceAll("__DESCRIPTION__", description).replaceAll("__NODE__", nodeVersion).replaceAll("__PUBLISHER__", publisher);

/* The folder */
const target = join(root, id);
cpSync(join(root, "template"), target, { recursive: true, filter: (source) => !source.endsWith("workflow.yml") && !source.includes("node_modules") && !source.includes(`${"/"}dist`) });
function fillAll(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) fillAll(path);
    else if (entry.isFile() && /\.(json|mjs|js|css|md)$/.test(entry.name)) writeFileSync(path, fill(readFileSync(path, "utf8")));
  }
}
fillAll(target);
console.log(`wrote ${id}/`);

/* The workflow */
writeFileSync(join(root, ".github/workflows", `${id}.yml`), fill(readFileSync(join(root, "template/workflow.yml"), "utf8")));
console.log(`wrote .github/workflows/${id}.yml`);

/* The README row, in folder order */
const readmePath = join(root, "README.md");
const lines = readFileSync(readmePath, "utf8").split("\n");
const header = lines.findIndex((line) => line.startsWith("| Folder | Plugin |"));
if (header < 0) stop("README.md has no plugin table");
let at = header + 2;
while (at < lines.length && lines[at].startsWith("| [`") && lines[at].slice(4) < `${id}/`) at += 1;
lines.splice(at, 0, `| [\`${id}/\`](${id}/README.md) | ${name} | \`${type}\`: ${description} |`);
writeFileSync(readmePath, lines.join("\n"));
console.log("added the plugin to README.md");

/* The lockfile, then the rules */
if (!values["no-install"]) execFileSync("npm", ["install", "--ignore-scripts"], { cwd: target, stdio: "inherit" });
if (existsSync(join(target, "package-lock.json"))) execFileSync(process.execPath, [join(root, "scripts/check-plugins.mjs"), id], { cwd: root, stdio: "inherit" });

console.log(`\nnext: cd ${id} && npm test && npm run build && npm run verify`);
