// Copies the root version to every package. Runs automatically as part of `npm version`.
import { readFileSync, writeFileSync } from "node:fs";

const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const { version, workspaces } = read("package.json");

const packages = new Set(workspaces.map((workspace) => read(`${workspace}/package.json`).name));

for (const workspace of workspaces) {
  const path = `${workspace}/package.json`;
  const pkg = read(path);
  pkg.version = version;
  for (const name of Object.keys(pkg.dependencies ?? {})) if (packages.has(name)) pkg.dependencies[name] = version;
  writeFileSync(path, `${JSON.stringify(pkg, null, 2)}\n`);
}
