const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const ROOT_DIR = path.resolve(__dirname, "..");
const HELPER_PATH = path.join(
  ROOT_DIR,
  "dist",
  "main",
  "main",
  "windows",
  "package-helper.js"
);
const BOOTSTRAP_PATH = path.join(
  ROOT_DIR,
  "test",
  "fixtures",
  "package-helper-mock-bootstrap.js"
);

function parseFinalJson(stdout) {
  const payload = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1);

  if (!payload) {
    throw new Error("Helper produced no JSON payload.");
  }

  return JSON.parse(payload);
}

function writeJson(tempDir, name, value) {
  const filePath = path.join(tempDir, name);
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2));
  return filePath;
}

function runHelper(request, scenario) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "package-helper-test-"));
  const scenarioPath = writeJson(tempDir, "scenario.json", scenario);
  const logPath = path.join(tempDir, "calls.json");

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [HELPER_PATH], {
      cwd: ROOT_DIR,
      env: {
        ...process.env,
        NODE_OPTIONS: `--require ${BOOTSTRAP_PATH}`,
        PACKAGE_HELPER_SCENARIO_PATH: scenarioPath,
        PACKAGE_HELPER_LOG_PATH: logPath
      },
      stdio: ["pipe", "pipe", "pipe"]
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", reject);
    child.on("close", (code) => {
      const calls = fs.existsSync(logPath)
        ? JSON.parse(fs.readFileSync(logPath, "utf8"))
        : [];

      resolve({
        code,
        stdout,
        stderr,
        calls
      });
    });

    child.stdin.write(JSON.stringify(request));
    child.stdin.end();
  });
}

function runRealHelper(request) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [HELPER_PATH], {
      cwd: ROOT_DIR,
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"]
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", reject);
    child.on("close", (code) => {
      resolve({
        code,
        stdout,
        stderr
      });
    });

    child.stdin.write(JSON.stringify(request));
    child.stdin.end();
  });
}

test("package helper keyboard_shortcut sends ENTER through the real package tool path", async () => {
  const result = await runHelper(
    {
      action: "keyboard_shortcut",
      payload: {
        keys: ["ENTER"]
      }
    },
    {
      activeWindowTitle: "Terminal"
    }
  );

  assert.equal(result.code, 0);
  assert.equal(result.stderr, "");
  assert.deepEqual(parseFinalJson(result.stdout), {
    ok: true,
    message: "shortcut sent",
    activeWindowTitle: "Terminal"
  });
  assert.deepEqual(result.calls, [
    {
      method: "keyTap",
      args: ["enter"]
    }
  ]);
});

test("package helper keyboard_shortcut sends ALT+TAB through the real package tool path", async () => {
  const result = await runHelper(
    {
      action: "keyboard_shortcut",
      payload: {
        keys: ["ALT", "TAB"]
      }
    },
    {
      activeWindowTitle: "AltTab Target"
    }
  );

  assert.equal(result.code, 0);
  assert.equal(result.stderr, "");
  assert.deepEqual(parseFinalJson(result.stdout), {
    ok: true,
    message: "shortcut sent",
    activeWindowTitle: "AltTab Target"
  });
  assert.deepEqual(result.calls, [
    {
      method: "keyToggle",
      args: ["tab", "down", ["alt"]]
    },
    {
      method: "keyToggle",
      args: ["alt", "up"]
    }
  ]);
});

test("package helper keyboard_shortcut can press real ALT+TAB when explicitly enabled", async (t) => {
  if (process.env.RUN_REAL_KEYBOARD_TESTS !== "1") {
    t.skip("Set RUN_REAL_KEYBOARD_TESTS=1 to run real ALT+TAB keyboard integration.");
    return;
  }

  const result = await runRealHelper({
    action: "keyboard_shortcut",
    payload: {
      keys: ["ALT", "TAB"]
    }
  });

  assert.equal(result.stderr, "");
  assert.equal(result.code, 0);
  const payload = parseFinalJson(result.stdout);
  assert.deepEqual(payload, {
    ok: true,
    message: "shortcut sent",
    activeWindowTitle: payload.activeWindowTitle
  });
  assert.equal(typeof payload.activeWindowTitle, "string");
});
