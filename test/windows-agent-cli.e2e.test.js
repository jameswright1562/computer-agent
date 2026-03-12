const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const ROOT_DIR = path.resolve(__dirname, "..");
const CLI_PATH = path.join(ROOT_DIR, "cli", "agent-cli.js");

function createScreenshot(pathSuffix) {
  return {
    dataUrl: "data:image/png;base64,AAA=",
    path: `C:\\temp\\${pathSuffix}.png`,
    width: 1600,
    height: 900,
    left: 0,
    top: 0,
    mouseX: 100,
    mouseY: 200,
    relativeMouseX: 100,
    relativeMouseY: 200,
    activeWindowTitle: "Desktop",
    capturedAt: "2026-03-12T12:00:00.000Z"
  };
}

function writeJson(tempDir, name, value) {
  const filePath = path.join(tempDir, name);
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2));
  return filePath;
}

function runCli({ request, scenario }) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "computer-agent-cli-"));
  const requestPath = writeJson(tempDir, "request.json", request);
  const scenarioPath = writeJson(tempDir, "scenario.json", scenario);
  const requestLogPath = path.join(tempDir, "requests.json");
  const callLogPath = path.join(tempDir, "calls.json");

  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [CLI_PATH, "--json", "--request", requestPath],
      {
        cwd: ROOT_DIR,
        env: {
          ...process.env,
          COMPUTER_AGENT_CLI_TEST_SCENARIO: scenarioPath,
          COMPUTER_AGENT_CLI_REQUEST_LOG: requestLogPath,
          COMPUTER_AGENT_CLI_CALL_LOG: callLogPath
        },
        stdio: ["ignore", "pipe", "pipe"]
      }
    );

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
      const events = stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => JSON.parse(line));

      const requestLog = fs.existsSync(requestLogPath)
        ? JSON.parse(fs.readFileSync(requestLogPath, "utf8"))
        : [];
      const callLog = fs.existsSync(callLogPath)
        ? JSON.parse(fs.readFileSync(callLogPath, "utf8"))
        : [];

      resolve({
        code,
        stderr,
        events,
        requestLog,
        callLog
      });
    });
  });
}

test("CLI runs an OpenAI Responses agent flow end to end", async () => {
  const result = await runCli({
    request: {
      task: "Open Calculator",
      apiKey: "test-key",
      provider: "openai",
      automationBackend: "powershell",
      enabledTools: ["launch_app", "capture_screen"],
      model: "gpt-5.4",
      maxTurns: 5,
      allowWebSearch: false
    },
    scenario: {
      responses: [
        {
          id: "resp_1",
          output: [
            {
              type: "function_call",
              call_id: "call_launch",
              name: "launch_app",
              arguments: "{\"query\":\"Calculator\"}"
            }
          ],
          output_text: ""
        },
        {
          id: "resp_2",
          output: [
            {
              type: "function_call",
              call_id: "call_capture",
              name: "capture_screen",
              arguments: "{}"
            }
          ],
          output_text: ""
        },
        {
          id: "resp_3",
          output: [],
          output_text: "Opened Calculator."
        }
      ],
      automation: {
        captureScreen: [
          createScreenshot("initial"),
          createScreenshot("after-launch"),
          createScreenshot("after-capture")
        ],
        launchApp: [
          {
            launched: true,
            method: "start_app",
            target: "Calculator",
            appTitle: "Calculator"
          }
        ]
      }
    }
  });

  assert.equal(result.code, 0);
  assert.deepEqual(
    result.callLog.map((entry) => entry.method),
    ["captureScreen", "launchApp", "captureScreen", "captureScreen"]
  );

  const finalEvent = result.events.at(-1);
  assert.deepEqual(finalEvent, {
    type: "final",
    success: true,
    message: "Opened Calculator."
  });

  const responseRequests = result.requestLog.filter(
    (entry) => entry.type === "responses.create"
  );
  assert.equal(responseRequests.length, 3);
  assert.equal(responseRequests[0].payload.model, "gpt-5.4");
});

test("CLI runs a Gemini chat-completions flow end to end", async () => {
  const result = await runCli({
    request: {
      task: "Send CTRL+L",
      apiKey: "test-key",
      provider: "gemini",
      automationBackend: "powershell",
      enabledTools: ["keyboard_shortcut"],
      model: "gemini-2.5-flash",
      maxTurns: 4,
      allowWebSearch: false
    },
    scenario: {
      chatCompletions: [
        {
          choices: [
            {
              message: {
                role: "assistant",
                content: [{ type: "text", text: "Sending the shortcut now." }],
                tool_calls: [
                  {
                    id: "tool_1",
                    type: "function",
                    function: {
                      name: "keyboard_shortcut",
                      arguments: "{\"keys\":[\"CTRL\",\"L\"]}"
                    }
                  }
                ]
              }
            }
          ]
        },
        {
          choices: [
            {
              message: {
                role: "assistant",
                content: [{ type: "text", text: "Shortcut sent." }]
              }
            }
          ]
        }
      ],
      automation: {
        captureScreen: [createScreenshot("chat-initial")],
        keyboardShortcut: [{ ok: true, message: "shortcut sent" }]
      }
    }
  });

  assert.equal(result.code, 0);
  assert.deepEqual(
    result.callLog.map((entry) => entry.method),
    ["captureScreen", "keyboardShortcut"]
  );

  const finalEvent = result.events.at(-1);
  assert.deepEqual(finalEvent, {
    type: "final",
    success: true,
    message: "Shortcut sent."
  });

  const chatRequests = result.requestLog.filter(
    (entry) => entry.type === "chat.completions.create"
  );
  assert.equal(chatRequests.length, 2);
  assert.equal(chatRequests[0].payload.model, "gemini-2.5-flash");
});
