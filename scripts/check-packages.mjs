// Verifies the built packages the way a consumer sees them: metadata, types and plain Node imports.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";

const run = promisify(execFile);
const { workspaces } = JSON.parse(readFileSync("package.json", "utf8"));

const checks = [
  ...workspaces.map((path) => ["publint", [path, "--strict"]]),
  // The packages are ESM-only: `require()` works too, since Node 22.12, but attw reports it.
  ...workspaces.map((path) => ["attw", ["--pack", path, "--profile", "esm-only"]]),
  ["node", ["--input-type=module", "-e", 'await import("nica"); await import("nica/node"); await import("nica-react");']],
];

const results = await Promise.allSettled(checks.map(([command, args]) => run(command, args)));

results.forEach((result, index) => {
  const label = checks[index].flat().join(" ");
  console.log(`${result.status === "fulfilled" ? "ok  " : "FAIL"} ${label}`);
  if (result.status === "rejected") {
    console.log(result.reason.stdout, result.reason.stderr);
    process.exitCode = 1;
  }
});
