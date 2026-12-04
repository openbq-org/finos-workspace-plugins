import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applySkill, buildDefinitions } from "./definition.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");
const json = (path) => JSON.parse(read(path));

export function generate() {
  const meta = json("src/plugins.meta.json");
  const base = json("schema/properties.json");
  return {
    definitions: `${JSON.stringify(buildDefinitions(meta, base))}\n`,
    skill: applySkill(read("src/skills/perspective.md"), meta),
  };
}

const FILES = { definitions: "src/definitions.json", skill: "src/skills/perspective.md" };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const made = generate();
  const stale = Object.entries(FILES).filter(([name, path]) => {
    try {
      return read(path) !== made[name];
    } catch {
      return true;
    }
  });
  if (process.argv.includes("--check")) {
    if (stale.length) {
      console.error(`out of date: ${stale.map(([, path]) => path).join(", ")}; run npm run schema`);
      process.exit(1);
    }
    console.log("the definitions and the skill are what the plugins declare");
  } else {
    for (const [name, path] of stale) writeFileSync(join(root, path), made[name]);
    console.log(stale.length ? `wrote ${stale.map(([, path]) => path).join(", ")}` : "nothing to change");
  }
}
