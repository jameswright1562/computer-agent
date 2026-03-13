import { spawnSync } from "node:child_process";

function run(command, args) {
  const result = spawnSync(command, args, { stdio: "inherit" });

  if (typeof result.status === "number" && result.status !== 0) {
    process.exit(result.status);
  }

  if (result.error) {
    throw result.error;
  }
}

run(process.execPath, ["scripts/clean.mjs"]);
run(process.execPath, ["node_modules/typescript/bin/tsc", "-p", "tsconfig.main.json"]);
run(process.execPath, [
  "node_modules/typescript/bin/tsc",
  "-p",
  "tsconfig.renderer.json",
  "--noEmit"
]);
run(process.execPath, ["scripts/renderer-bundle.mjs"]);
run(process.execPath, ["scripts/copy-assets.mjs"]);
