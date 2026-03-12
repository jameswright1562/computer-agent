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

run(process.execPath, ["scripts/build.mjs"]);
run(process.execPath, ["node_modules/electron/cli.js", "."]);
