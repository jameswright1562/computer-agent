#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { installTestMocks } = require("./install-test-mocks.js");

const ROOT_DIR = path.resolve(__dirname, "..");
const AGENT_MODULE_PATH = path.join(
  ROOT_DIR,
  "dist",
  "main",
  "main",
  "agent",
  "windows-agent.js"
);

const ALL_TOOLS = [
  "capture_screen",
  "active_window",
  "current_mouse_position",
  "discover_apps",
  "launch_app",
  "mouse_click",
  "mouse_move",
  "mouse_drag",
  "mouse_scroll",
  "keyboard_type",
  "keyboard_shortcut",
  "wait"
];

const DEFAULT_MODELS = {
  openai: "gpt-5.4",
  gemini: "gemini-2.5-flash",
  "openai-compatible": "grok-4-1-fast-reasoning"
};

function printUsage(stream = process.stdout) {
  stream.write(
    [
      "Usage:",
      "  node cli/agent-cli.js --task \"Open Calculator\" [options]",
      "  node cli/agent-cli.js --request request.json [--json]",
      "",
      "Options:",
      "  --task <text>                  Task to give the agent.",
      "  --request <path>               JSON file with an AgentRunRequest-shaped payload.",
      "  --provider <name>              openai | gemini | openai-compatible",
      "  --automation-backend <name>    powershell | packages",
      "  --api-key <value>              Provider API key.",
      "  --base-url <url>               Base URL for openai-compatible mode.",
      "  --model <name>                 Model name override.",
      "  --max-turns <number>           Maximum number of model turns.",
      "  --tool <name>                  Repeatable tool allow-list entry.",
      "  --tools <a,b,c>                Comma-separated tool allow-list.",
      "  --allow-web-search             Enable hosted web search when supported.",
      "  --no-allow-web-search          Disable hosted web search.",
      "  --json                         Emit JSON lines for every agent event.",
      "  --help                         Show this help.",
      "",
      "If --task is omitted, the CLI reads the task from stdin when piped."
    ].join("\n") + "\n"
  );
}

function fail(message) {
  throw new Error(message);
}

function takeValue(argv, index, flag) {
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) {
    fail(`Missing value for ${flag}.`);
  }

  return value;
}

function parseArgs(argv) {
  const options = {
    json: false,
    tools: []
  };
  const positional = [];

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    switch (arg) {
      case "--help":
      case "-h":
        options.help = true;
        break;
      case "--json":
        options.json = true;
        break;
      case "--task":
        options.task = takeValue(argv, index, arg);
        index += 1;
        break;
      case "--request":
        options.requestPath = path.resolve(process.cwd(), takeValue(argv, index, arg));
        index += 1;
        break;
      case "--provider":
        options.provider = takeValue(argv, index, arg);
        index += 1;
        break;
      case "--automation-backend":
      case "--automation":
        options.automationBackend = takeValue(argv, index, arg);
        index += 1;
        break;
      case "--api-key":
        options.apiKey = takeValue(argv, index, arg);
        index += 1;
        break;
      case "--base-url":
        options.baseUrl = takeValue(argv, index, arg);
        index += 1;
        break;
      case "--model":
        options.model = takeValue(argv, index, arg);
        index += 1;
        break;
      case "--max-turns":
        options.maxTurns = Number(takeValue(argv, index, arg));
        index += 1;
        break;
      case "--tool":
        options.tools.push(takeValue(argv, index, arg));
        index += 1;
        break;
      case "--tools":
        options.tools.push(
          ...takeValue(argv, index, arg)
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean)
        );
        index += 1;
        break;
      case "--allow-web-search":
        options.allowWebSearch = true;
        break;
      case "--no-allow-web-search":
        options.allowWebSearch = false;
        break;
      default:
        if (arg.startsWith("--")) {
          fail(`Unknown option: ${arg}`);
        }

        positional.push(arg);
        break;
    }
  }

  if (!options.task && positional.length > 0) {
    options.task = positional.join(" ");
  }

  return options;
}

async function readStdin() {
  const chunks = [];

  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }

  return Buffer.concat(chunks).toString("utf8").trim();
}

function ensureBuild() {
  if (fs.existsSync(AGENT_MODULE_PATH)) {
    return;
  }

  const buildScript = path.join(ROOT_DIR, "scripts", "build.mjs");
  const result = spawnSync(process.execPath, [buildScript], {
    cwd: ROOT_DIR,
    stdio: "inherit"
  });

  if (typeof result.status === "number" && result.status !== 0) {
    fail(`Build failed with exit code ${result.status}.`);
  }

  if (result.error) {
    throw result.error;
  }
}

function loadRequestFile(requestPath) {
  const raw = fs.readFileSync(requestPath, "utf8");
  return JSON.parse(raw);
}

function normalizeEnabledTools(tools) {
  if (!Array.isArray(tools) || tools.length === 0) {
    return [...ALL_TOOLS];
  }

  return tools.map((tool) => String(tool));
}

function buildRequest(options, stdinTask) {
  const fileRequest = options.requestPath ? loadRequestFile(options.requestPath) : {};
  const provider = String(options.provider ?? fileRequest.provider ?? "openai");
  const task = String(options.task ?? fileRequest.task ?? stdinTask ?? "").trim();

  if (!task) {
    fail("A task is required. Pass --task, --request, or pipe the task on stdin.");
  }

  const maxTurns = Number(options.maxTurns ?? fileRequest.maxTurns ?? 20);
  if (!Number.isFinite(maxTurns) || maxTurns <= 0) {
    fail("--max-turns must be a positive number.");
  }

  const enabledTools =
    options.tools.length > 0
      ? normalizeEnabledTools(options.tools)
      : normalizeEnabledTools(fileRequest.enabledTools);

  return {
    task,
    apiKey: String(options.apiKey ?? fileRequest.apiKey ?? ""),
    provider,
    baseUrl:
      options.baseUrl !== undefined
        ? String(options.baseUrl)
        : fileRequest.baseUrl !== undefined
          ? String(fileRequest.baseUrl)
          : undefined,
    automationBackend: String(
      options.automationBackend ?? fileRequest.automationBackend ?? "powershell"
    ),
    enabledTools,
    model: String(options.model ?? fileRequest.model ?? DEFAULT_MODELS[provider] ?? "gpt-5.4"),
    maxTurns,
    allowWebSearch:
      options.allowWebSearch !== undefined
        ? Boolean(options.allowWebSearch)
        : fileRequest.allowWebSearch !== undefined
          ? Boolean(fileRequest.allowWebSearch)
          : true
  };
}

function formatEvent(event) {
  switch (event.type) {
    case "status":
      return `[status:${event.status}] ${event.message}`;
    case "log":
      return `[${event.category}:${event.level}] ${event.message}`;
    case "screenshot":
      return `[screenshot] ${event.screenshot.path} ${event.screenshot.width}x${event.screenshot.height} ${event.screenshot.capturedAt}`;
    case "final":
      return `[final:${event.success ? "success" : "failure"}] ${event.message}`;
    default:
      return JSON.stringify(event);
  }
}

function emitEvent(event, asJson) {
  const line = asJson ? JSON.stringify(event) : formatEvent(event);
  process.stdout.write(`${line}\n`);
}

function routeConsoleToStderr() {
  const write = (method) => (...args) => {
    const rendered = args
      .map((value) => (typeof value === "string" ? value : JSON.stringify(value)))
      .join(" ");
    process.stderr.write(`${rendered}\n`);
  };

  console.log = write("log");
  console.warn = write("warn");
  console.error = write("error");
}

async function main() {
  const options = parseArgs(process.argv.slice(2));

  if (options.help) {
    printUsage();
    return;
  }

  installTestMocks();
  ensureBuild();

  if (options.json) {
    routeConsoleToStderr();
  }

  const stdinTask =
    !options.task && !options.requestPath && !process.stdin.isTTY ? await readStdin() : "";
  const request = buildRequest(options, stdinTask);
  const { WindowsComputerAgent } = require(AGENT_MODULE_PATH);

  let finalEvent = null;
  let interrupted = false;
  const agent = new WindowsComputerAgent((event) => {
    if (event.type === "final") {
      finalEvent = event;
    }

    emitEvent(event, options.json);
  });

  process.on("SIGINT", () => {
    interrupted = true;

    if (agent.isRunning()) {
      agent.stop();
      return;
    }

    process.exit(130);
  });

  await agent.run(request);

  if (!finalEvent) {
    process.exitCode = interrupted ? 130 : 1;
    return;
  }

  process.exitCode = finalEvent.success ? 0 : interrupted ? 130 : 1;
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
