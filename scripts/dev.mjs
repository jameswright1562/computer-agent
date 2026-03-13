import { spawn, spawnSync } from "node:child_process";
import { watch } from "node:fs";

const ELECTRON_ENTRY = "node_modules/electron/cli.js";
const MAIN_TSC_ARGS = [
  "node_modules/typescript/bin/tsc",
  "-p",
  "tsconfig.main.json",
  "--watch",
  "--preserveWatchOutput"
];
const RENDERER_TSC_ARGS = [
  "node_modules/typescript/bin/tsc",
  "-p",
  "tsconfig.renderer.json",
  "--noEmit",
  "--watch",
  "--preserveWatchOutput"
];
const RENDERER_BUNDLE_ARGS = [
  "scripts/renderer-bundle.mjs",
  "--watch"
];
const ASSET_PATHS = new Set([
  "index.html",
  "styles.css"
]);

let electronProcess = null;
let restartTimer = null;
let shuttingDown = false;

function run(command, args) {
  const result = spawnSync(command, args, { stdio: "inherit" });

  if (typeof result.status === "number" && result.status !== 0) {
    process.exit(result.status);
  }

  if (result.error) {
    throw result.error;
  }
}

function scheduleElectronRestart(reason) {
  if (shuttingDown) {
    return;
  }

  if (restartTimer) {
    clearTimeout(restartTimer);
  }

  restartTimer = setTimeout(() => {
    restartTimer = null;
    restartElectron(reason);
  }, 250);
}

function stopElectron() {
  if (!electronProcess || electronProcess.exitCode !== null) {
    electronProcess = null;
    return;
  }

  electronProcess.kill();
}

function startElectron(reason = "initial start") {
  console.log(`[dev] Starting Electron (${reason})...`);
  electronProcess = spawn(process.execPath, [ELECTRON_ENTRY, "."], {
    stdio: "inherit",
    env: process.env
  });

  electronProcess.on("exit", (code, signal) => {
    const exitedProcess = electronProcess;
    electronProcess = null;

    if (shuttingDown) {
      return;
    }

    const expectedSignal = process.platform === "win32" ? "SIGTERM" : "SIGTERM";
    if (signal === expectedSignal || code === 0) {
      return;
    }

    console.log(
      `[dev] Electron exited unexpectedly (code=${code ?? "null"}, signal=${signal ?? "null"}). Waiting for the next rebuild.`
    );

    if (exitedProcess === electronProcess) {
      electronProcess = null;
    }
  });
}

function restartElectron(reason) {
  console.log(`[dev] Restarting Electron (${reason})...`);
  stopElectron();
  setTimeout(() => {
    if (!shuttingDown) {
      startElectron(reason);
    }
  }, 150);
}

function startWatchProcess(label, args) {
  const child = spawn(process.execPath, args, {
    stdio: "inherit",
    env: process.env
  });

  child.on("exit", (code) => {
    if (shuttingDown) {
      return;
    }

    console.error(`[dev] ${label} watcher exited with code ${code ?? "null"}.`);
    process.exit(code ?? 1);
  });

  return child;
}

function watchRendererAssets() {
  const assetWatcher = watch("src/renderer", { recursive: true }, (_eventType, filename) => {
    if (!filename) {
      return;
    }

    const normalized = String(filename).replace(/\\/g, "/");
    const basename = normalized.split("/").at(-1);
    if (!basename || !ASSET_PATHS.has(basename)) {
      return;
    }

    console.log(`[dev] Copying renderer asset: ${normalized}`);
    run(process.execPath, ["scripts/copy-assets.mjs"]);
    scheduleElectronRestart(`renderer asset changed: ${normalized}`);
  });

  assetWatcher.on("error", (error) => {
    if (shuttingDown) {
      return;
    }

    console.error(`[dev] Asset watcher failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });

  return assetWatcher;
}

function watchDist() {
  const distWatcher = watch("dist", { recursive: true }, (_eventType, filename) => {
    if (!filename) {
      return;
    }

    const normalized = String(filename).replace(/\\/g, "/");
    if (!normalized.endsWith(".js") && !normalized.endsWith(".html") && !normalized.endsWith(".css")) {
      return;
    }

    scheduleElectronRestart(`build output changed: ${normalized}`);
  });

  distWatcher.on("error", (error) => {
    if (shuttingDown) {
      return;
    }

    console.error(`[dev] Dist watcher failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });

  return distWatcher;
}

function shutdown(children, watchers) {
  shuttingDown = true;
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }

  for (const watcher of watchers) {
    watcher.close();
  }

  stopElectron();

  for (const child of children) {
    if (child.exitCode === null) {
      child.kill();
    }
  }
}

run(process.execPath, ["scripts/build.mjs"]);

const mainWatcher = startWatchProcess("main TypeScript", MAIN_TSC_ARGS);
const rendererWatcher = startWatchProcess("renderer TypeScript", RENDERER_TSC_ARGS);
const rendererBundleWatcher = startWatchProcess("renderer bundle", RENDERER_BUNDLE_ARGS);
const assetWatcher = watchRendererAssets();
const distWatcher = watchDist();

startElectron();

const shutdownHandler = () => {
  shutdown([mainWatcher, rendererWatcher, rendererBundleWatcher], [assetWatcher, distWatcher]);
  process.exit(0);
};

process.on("SIGINT", shutdownHandler);
process.on("SIGTERM", shutdownHandler);
