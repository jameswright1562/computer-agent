const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { WindowsComputerAgent } = require(
  path.resolve(__dirname, "..", "dist", "main", "main", "agent", "windows-agent.js")
);

const ALL_TOOLS = new Set([
  "capture_screen",
  "active_window",
  "current_mouse_position",
  "run_shell_command",
  "discover_apps",
  "launch_app",
  "mouse_click",
  "mouse_move",
  "mouse_drag",
  "mouse_scroll",
  "keyboard_type",
  "keyboard_shortcut",
  "wait"
]);

function createScreenshot(overrides = {}) {
  return {
    dataUrl: "data:image/png;base64,AAA=",
    path: "C:\\temp\\shot.png",
    width: 1920,
    height: 1080,
    left: 0,
    top: 0,
    mouseX: 500,
    mouseY: 300,
    relativeMouseX: 500,
    relativeMouseY: 300,
    activeWindowTitle: "Calculator",
    capturedAt: "2026-03-12T12:00:00.000Z",
    ...overrides
  };
}

function createCodexSseResponse(responsePayload) {
  const sse = [
    "event: response.completed",
    `data: ${JSON.stringify({ type: "response.completed", response: responsePayload })}`,
    ""
  ].join("\n");

  return new Response(sse, {
    status: 200,
    headers: {
      "content-type": "text/event-stream"
    }
  });
}

function createHarness(overrides = {}) {
  const events = [];
  const screenshot = createScreenshot();
  const automation = {
    captureScreen: async () => screenshot,
    activeWindow: async () => "Calculator",
    currentMousePosition: async () => ({
      x: 100,
      y: 200,
      relativeX: 90,
      relativeY: 180
    }),
    discoverApps: async (query) => [{ name: `${query} App`, source: "shortcut", score: 42 }],
    launchApp: async (query) => ({
      launched: true,
      method: "shortcut",
      target: query,
      appTitle: `${query} Window`
    }),
    mouseClick: async (x, y, button, clicks) => ({
      ok: true,
      x,
      y,
      button,
      clicks
    }),
    mouseMove: async (x, y) => ({ ok: true, x, y }),
    mouseDrag: async (endX, endY, startX, startY) => ({
      ok: true,
      x: endX,
      y: endY,
      startX,
      startY
    }),
    mouseScroll: async (deltaNotches, x, y) => ({
      ok: true,
      x,
      y,
      deltaNotches
    }),
    keyboardType: async (text) => ({ ok: true, text }),
    keyboardShortcut: async (keyCodes, keys) => ({ ok: true, keyCodes, keys })
  };

  Object.assign(automation, overrides);

  const agent = new WindowsComputerAgent((event) => events.push(event));
  agent.automation = automation;

  return { agent, automation, events, screenshot };
}

async function executeTool(agent, name, args = {}) {
  return await agent.executeTool({
    name,
    arguments: JSON.stringify(args),
    call_id: "call_1"
  }, ALL_TOOLS);
}

test("capture_screen returns screenshot metadata and emits an event", async () => {
  const { agent, events, screenshot } = createHarness();

  const result = await executeTool(agent, "capture_screen");

  assert.deepEqual(result.output, {
    ok: true,
    path: screenshot.path,
    width: screenshot.width,
    height: screenshot.height,
    left: screenshot.left,
    top: screenshot.top,
    mouseX: screenshot.mouseX,
    mouseY: screenshot.mouseY,
    relativeMouseX: screenshot.relativeMouseX,
    relativeMouseY: screenshot.relativeMouseY,
    activeWindowTitle: screenshot.activeWindowTitle,
    capturedAt: screenshot.capturedAt
  });
  assert.equal(result.screenshot, screenshot);
  assert.deepEqual(events.at(-1), { type: "screenshot", screenshot });
});

test("active_window returns the foreground window title", async () => {
  const { agent } = createHarness({
    activeWindow: async () => "Notepad"
  });

  const result = await executeTool(agent, "active_window");

  assert.deepEqual(result, { output: { title: "Notepad" } });
});

test("current_mouse_position returns the automation payload", async () => {
  const { agent } = createHarness({
    currentMousePosition: async () => ({
      x: 120,
      y: 340,
      relativeX: 12,
      relativeY: 34
    })
  });

  const result = await executeTool(agent, "current_mouse_position");

  assert.deepEqual(result, {
    output: {
      x: 120,
      y: 340,
      relativeX: 12,
      relativeY: 34
    }
  });
});

test("run_shell_command executes a direct shell command for terminal tasks", async () => {
  const { agent } = createHarness();

  const result = await executeTool(agent, "run_shell_command", {
    command: "Write-Output 'clawdbot-ready'",
    shell: "powershell",
    timeoutMs: 10000
  });

  assert.equal(result.output.ok, true);
  assert.equal(result.output.shell, "powershell");
  assert.match(result.output.stdout, /clawdbot-ready/);
  assert.equal(result.output.timedOut, false);
});

test("discover_apps forwards the query and returns matches", async () => {
  let receivedQuery = "";
  const matches = [{ name: "Steam", source: "start_app", score: 100 }];
  const { agent } = createHarness({
    discoverApps: async (query) => {
      receivedQuery = query;
      return matches;
    }
  });

  const result = await executeTool(agent, "discover_apps", { query: "Steam" });

  assert.equal(receivedQuery, "Steam");
  assert.deepEqual(result, {
    output: {
      query: "Steam",
      matches
    }
  });
});

test("launch_app returns the launch result and captures a fresh screenshot", async () => {
  let receivedQuery = "";
  const screenshot = createScreenshot({ path: "C:\\temp\\launched.png" });
  const launch = {
    launched: true,
    method: "start_app",
    target: "Calculator",
    appTitle: "Calculator"
  };
  const { agent, events } = createHarness({
    launchApp: async (query) => {
      receivedQuery = query;
      return launch;
    },
    captureScreen: async () => screenshot
  });

  const result = await executeTool(agent, "launch_app", { query: "Calculator" });

  assert.equal(receivedQuery, "Calculator");
  assert.deepEqual(result, {
    output: launch,
    screenshot
  });
  assert.deepEqual(events.at(-1), { type: "screenshot", screenshot });
});

test("mouse_click uses default button and click count when omitted", async () => {
  let receivedArgs;
  const screenshot = createScreenshot({ path: "C:\\temp\\click.png" });
  const { agent, events } = createHarness({
    mouseClick: async (x, y, button, clicks) => {
      receivedArgs = { x, y, button, clicks };
      return { ok: true };
    },
    captureScreen: async () => screenshot
  });

  const result = await executeTool(agent, "mouse_click", { x: 25, y: 50 });

  assert.deepEqual(receivedArgs, {
    x: 25,
    y: 50,
    button: "left",
    clicks: 1
  });
  assert.deepEqual(result, {
    output: {
      ok: true,
      relativeX: 25,
      relativeY: 50
    },
    screenshot
  });
  assert.deepEqual(events.at(-1), { type: "screenshot", screenshot });
});

test("mouse_move returns the result with the relative coordinates", async () => {
  let receivedArgs;
  const screenshot = createScreenshot({ path: "C:\\temp\\move.png" });
  const { agent, events } = createHarness({
    mouseMove: async (x, y) => {
      receivedArgs = { x, y };
      return { ok: true, x, y };
    },
    captureScreen: async () => screenshot
  });

  const result = await executeTool(agent, "mouse_move", { x: 10, y: 20 });

  assert.deepEqual(receivedArgs, { x: 10, y: 20 });
  assert.deepEqual(result, {
    output: {
      ok: true,
      x: 10,
      y: 20,
      relativeX: 10,
      relativeY: 20
    },
    screenshot
  });
  assert.deepEqual(events.at(-1), { type: "screenshot", screenshot });
});

test("mouse_drag forwards optional start coordinates and reports relative end coordinates", async () => {
  let receivedArgs;
  const screenshot = createScreenshot({ path: "C:\\temp\\drag.png" });
  const { agent, events } = createHarness({
    mouseDrag: async (endX, endY, startX, startY) => {
      receivedArgs = { endX, endY, startX, startY };
      return { ok: true, x: endX, y: endY };
    },
    captureScreen: async () => screenshot
  });

  const result = await executeTool(agent, "mouse_drag", {
    startX: 1,
    startY: 2,
    endX: 30,
    endY: 40
  });

  assert.deepEqual(receivedArgs, {
    endX: 30,
    endY: 40,
    startX: 1,
    startY: 2
  });
  assert.deepEqual(result, {
    output: {
      ok: true,
      x: 30,
      y: 40,
      relativeEndX: 30,
      relativeEndY: 40
    },
    screenshot
  });
  assert.deepEqual(events.at(-1), { type: "screenshot", screenshot });
});

test("mouse_scroll forwards optional coordinates and echoes notches", async () => {
  let receivedArgs;
  const screenshot = createScreenshot({ path: "C:\\temp\\scroll.png" });
  const { agent, events } = createHarness({
    mouseScroll: async (notches, x, y) => {
      receivedArgs = { notches, x, y };
      return { ok: true, x, y };
    },
    captureScreen: async () => screenshot
  });

  const result = await executeTool(agent, "mouse_scroll", {
    notches: -3,
    x: 400,
    y: 500
  });

  assert.deepEqual(receivedArgs, {
    notches: -3,
    x: 400,
    y: 500
  });
  assert.deepEqual(result, {
    output: {
      ok: true,
      x: 400,
      y: 500,
      notches: -3
    },
    screenshot
  });
  assert.deepEqual(events.at(-1), { type: "screenshot", screenshot });
});

test("keyboard_type returns the character count", async () => {
  let receivedText = "";
  const screenshot = createScreenshot({ path: "C:\\temp\\type.png" });
  const { agent, events } = createHarness({
    keyboardType: async (text) => {
      receivedText = text;
      return { ok: true };
    },
    captureScreen: async () => screenshot
  });

  const result = await executeTool(agent, "keyboard_type", { text: "hello" });

  assert.equal(receivedText, "hello");
  assert.deepEqual(result, {
    output: {
      ok: true,
      characters: 5
    },
    screenshot
  });
  assert.deepEqual(events.at(-1), { type: "screenshot", screenshot });
});

test("keyboard_shortcut normalizes keys before sending key codes", async () => {
  let receivedArgs;
  const screenshot = createScreenshot({ path: "C:\\temp\\shortcut.png" });
  const { agent, events } = createHarness({
    keyboardShortcut: async (keyCodes, keys) => {
      receivedArgs = { keyCodes, keys };
      return { ok: true };
    },
    captureScreen: async () => screenshot
  });

  const result = await executeTool(agent, "keyboard_shortcut", {
    keys: ["ctrl", "shift", "a"]
  });

  assert.deepEqual(receivedArgs, {
    keyCodes: [0x11, 0x10, 0x41],
    keys: ["CTRL", "SHIFT", "A"]
  });
  assert.deepEqual(result, {
    output: {
      ok: true,
      keys: ["ctrl", "shift", "a"]
    },
    screenshot
  });
  assert.deepEqual(events.at(-1), { type: "screenshot", screenshot });
});

test("wait clamps the delay to the supported range", async () => {
  const originalSetTimeout = global.setTimeout;
  const observedDelays = [];
  const screenshot = createScreenshot({ path: "C:\\temp\\wait.png" });

  global.setTimeout = (callback, ms, ...args) => {
    observedDelays.push(ms);
    callback(...args);
    return { ref() {}, unref() {} };
  };

  try {
    const { agent } = createHarness({
      captureScreen: async () => screenshot
    });

    const shortWait = await executeTool(agent, "wait", { ms: 10 });
    const longWait = await executeTool(agent, "wait", { ms: 20000 });

    assert.deepEqual(shortWait, {
      output: { ok: true, waitedMs: 50 },
      screenshot
    });
    assert.deepEqual(longWait, {
      output: { ok: true, waitedMs: 10000 },
      screenshot
    });
    assert.deepEqual(observedDelays, [50, 10000]);
  } finally {
    global.setTimeout = originalSetTimeout;
  }
});

test("chat-completions request explicitly marks disabled tools as unavailable", async () => {
  const { agent } = createHarness();
  let capturedRequestBody;

  const client = {
    chat: {
      completions: {
        create: async (requestBody) => {
          capturedRequestBody = requestBody;
          return {
            choices: [
              {
                message: {
                  content: "I will reason over the visible desktop and available tools only."
                }
              }
            ]
          };
        }
      }
    }
  };

  await agent.runWithChatCompletions(
    client,
    {
      task: "Open Steam",
      provider: "openai-compatible",
      automationBackend: "packages",
      enabledTools: [
        "capture_screen",
        "active_window",
        "mouse_click",
        "keyboard_type",
        "keyboard_shortcut",
        "wait"
      ],
      model: "test-model",
      maxTurns: 1,
      allowWebSearch: false
    },
    createScreenshot(),
    "OpenAI-compatible"
  );

  assert.ok(capturedRequestBody);
  assert.match(
    capturedRequestBody.messages[0].content,
    /Disabled tools for this run: .*discover_apps.*launch_app/
  );
  assert.match(
    capturedRequestBody.messages[0].content,
    /Do not call or mention them as actions/
  );
  assert.match(
    capturedRequestBody.messages[0].content,
    /rely on screenshots, visible UI cues, and careful manual navigation/
  );
  assert.match(
    capturedRequestBody.messages[0].content,
    /run_shell_command is not available in this run/
  );
  assert.deepEqual(
    capturedRequestBody.tools.map((tool) => tool.function.name),
    [
      "capture_screen",
      "active_window",
      "mouse_click",
      "keyboard_type",
      "keyboard_shortcut",
      "wait"
    ]
  );
});

test("chat-completions request strongly prefers run_shell_command for shell tasks", async () => {
  const { agent } = createHarness();
  let capturedRequestBody;

  const client = {
    chat: {
      completions: {
        create: async (requestBody) => {
          capturedRequestBody = requestBody;
          return {
            choices: [
              {
                message: {
                  content: "I will use the terminal-oriented tool path."
                }
              }
            ]
          };
        }
      }
    }
  };

  await agent.runWithChatCompletions(
    client,
    {
      task: "Install clawdbot with npm in the terminal",
      provider: "openai-compatible",
      automationBackend: "packages",
      enabledTools: [
        "capture_screen",
        "active_window",
        "run_shell_command",
        "mouse_click",
        "keyboard_type",
        "keyboard_shortcut",
        "wait"
      ],
      model: "test-model",
      maxTurns: 1,
      allowWebSearch: false
    },
    createScreenshot(),
    "OpenAI-compatible"
  );

  assert.ok(capturedRequestBody);
  assert.match(
    capturedRequestBody.messages[0].content,
    /This task is terminal-oriented\. Prefer run_shell_command/
  );
  assert.match(
    capturedRequestBody.messages[0].content,
    /If the active window title is still "Windows Computer Agent"/
  );
  assert.ok(
    capturedRequestBody.tools.some((tool) => tool.function.name === "run_shell_command")
  );
});

test("listAvailableModels loads and filters live OpenAI models", async () => {
  const { agent } = createHarness();
  agent.createClient = () => ({
    models: {
      list: async () => ({
        data: [
          { id: "text-embedding-3-large" },
          { id: "gpt-5.4" },
          { id: "o4-mini" },
          { id: "whisper-1" }
        ]
      })
    }
  });

  const catalog = await agent.listAvailableModels({
    provider: "openai",
    apiKey: "test-key"
  });

  assert.equal(catalog.source, "live");
  assert.equal(catalog.defaultModel, "gpt-5.4");
  assert.equal(catalog.message, "Loaded 2 models from OpenAI.");
  assert.deepEqual(
    catalog.models.map((model) => model.id),
    ["gpt-5.4", "o4-mini"]
  );
});

test("listAvailableModels falls back to curated defaults when credentials are missing", async () => {
  const { agent } = createHarness();

  const catalog = await agent.listAvailableModels({
    provider: "openai-compatible",
    baseUrl: "https://api.example.com/v1"
  });

  assert.equal(catalog.source, "fallback");
  assert.equal(catalog.defaultModel, "grok-4-1-fast-reasoning");
  assert.match(catalog.message, /provider API key/);
  assert.deepEqual(
    catalog.models.map((model) => model.id),
    ["grok-4-1-fast-reasoning"]
  );
});

test("resolveCodexCredentials reads the local Codex auth file from CODEX_HOME", () => {
  const { agent } = createHarness();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-auth-"));
  const authPath = path.join(tempDir, "auth.json");
  const previousCodexHome = process.env.CODEX_HOME;
  const previousCodexToken = process.env.CODEX_ACCESS_TOKEN;
  const previousCodexAccountId = process.env.CODEX_ACCOUNT_ID;

  fs.writeFileSync(
    authPath,
    JSON.stringify({
      tokens: {
        access_token: "codex-access-token",
        refresh_token: "codex-refresh-token",
        account_id: "codex-account-id"
      }
    })
  );

  process.env.CODEX_HOME = tempDir;
  delete process.env.CODEX_ACCESS_TOKEN;
  delete process.env.CODEX_ACCOUNT_ID;

  try {
    const credentials = agent.resolveCodexCredentials();
    assert.equal(credentials.accessToken, "codex-access-token");
    assert.equal(credentials.refreshToken, "codex-refresh-token");
    assert.equal(credentials.accountId, "codex-account-id");
    assert.equal(credentials.source, authPath);
    assert.equal(credentials.authPath, authPath);
  } finally {
    if (previousCodexHome === undefined) {
      delete process.env.CODEX_HOME;
    } else {
      process.env.CODEX_HOME = previousCodexHome;
    }

    if (previousCodexToken === undefined) {
      delete process.env.CODEX_ACCESS_TOKEN;
    } else {
      process.env.CODEX_ACCESS_TOKEN = previousCodexToken;
    }

    if (previousCodexAccountId === undefined) {
      delete process.env.CODEX_ACCOUNT_ID;
    } else {
      process.env.CODEX_ACCOUNT_ID = previousCodexAccountId;
    }
  }
});

test("resolveCodexCredentials keeps a manual access token but reuses auth.json refresh metadata", () => {
  const { agent } = createHarness();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-auth-manual-"));
  const authPath = path.join(tempDir, "auth.json");
  const previousCodexHome = process.env.CODEX_HOME;
  const previousCodexToken = process.env.CODEX_ACCESS_TOKEN;
  const previousCodexAccountId = process.env.CODEX_ACCOUNT_ID;

  fs.writeFileSync(
    authPath,
    JSON.stringify({
      tokens: {
        access_token: "stored-access-token",
        refresh_token: "stored-refresh-token",
        account_id: "stored-account-id"
      },
      last_refresh: "2026-03-13T10:00:00.000Z"
    })
  );

  process.env.CODEX_HOME = tempDir;
  delete process.env.CODEX_ACCESS_TOKEN;
  delete process.env.CODEX_ACCOUNT_ID;

  try {
    const credentials = agent.resolveCodexCredentials("manual-access-token");
    assert.equal(credentials.accessToken, "manual-access-token");
    assert.equal(credentials.refreshToken, "stored-refresh-token");
    assert.equal(credentials.accountId, "stored-account-id");
    assert.equal(credentials.authPath, authPath);
    assert.equal(credentials.lastRefresh, "2026-03-13T10:00:00.000Z");
    assert.equal(credentials.source, "UI access token + auth.json refresh token");
  } finally {
    if (previousCodexHome === undefined) {
      delete process.env.CODEX_HOME;
    } else {
      process.env.CODEX_HOME = previousCodexHome;
    }

    if (previousCodexToken === undefined) {
      delete process.env.CODEX_ACCESS_TOKEN;
    } else {
      process.env.CODEX_ACCESS_TOKEN = previousCodexToken;
    }

    if (previousCodexAccountId === undefined) {
      delete process.env.CODEX_ACCOUNT_ID;
    } else {
      process.env.CODEX_ACCOUNT_ID = previousCodexAccountId;
    }
  }
});

test("requestCodexResponse refreshes the Codex access token after a 401 response", async () => {
  const { agent } = createHarness();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-refresh-"));
  const authPath = path.join(tempDir, "auth.json");
  const previousCodexHome = process.env.CODEX_HOME;
  const previousCodexToken = process.env.CODEX_ACCESS_TOKEN;
  const previousCodexAccountId = process.env.CODEX_ACCOUNT_ID;
  const originalFetch = global.fetch;
  const requests = [];

  fs.writeFileSync(
    authPath,
    JSON.stringify(
      {
        auth_mode: "chatgpt",
        OPENAI_API_KEY: null,
        tokens: {
          id_token: "old-id-token",
          access_token: "expired-access-token",
          refresh_token: "old-refresh-token",
          account_id: "codex-account-id"
        },
        last_refresh: "2026-03-13T10:00:00.000Z"
      },
      null,
      2
    )
  );

  process.env.CODEX_HOME = tempDir;
  delete process.env.CODEX_ACCESS_TOKEN;
  delete process.env.CODEX_ACCOUNT_ID;

  global.fetch = async (url, init) => {
    requests.push({
      url,
      headers: init.headers,
      body: JSON.parse(init.body)
    });

    if (requests.length === 1) {
      return new Response(JSON.stringify({ detail: "Unauthorized" }), {
        status: 401,
        headers: {
          "content-type": "application/json"
        }
      });
    }

    if (String(url) === "https://auth.openai.com/oauth/token") {
      return new Response(
        JSON.stringify({
          access_token: "fresh-access-token",
          refresh_token: "fresh-refresh-token",
          id_token: "fresh-id-token"
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json"
          }
        }
      );
    }

    return createCodexSseResponse({
      id: "resp_codex_refresh",
      model: "gpt-5.3-codex",
      reasoning: { summary: null },
      output: [
        {
          id: "msg_codex_refresh",
          type: "message",
          status: "completed",
          role: "assistant",
          content: [
            {
              type: "output_text",
              text: "Codex refreshed successfully."
            }
          ]
        }
      ]
    });
  };

  try {
    const credentials = agent.resolveCodexCredentials();
    const response = await agent.requestCodexResponse(credentials, {
      model: "gpt-5.3-codex",
      input: [],
      tools: []
    });

    assert.equal(response.id, "resp_codex_refresh");
    assert.equal(credentials.accessToken, "fresh-access-token");
    assert.equal(credentials.refreshToken, "fresh-refresh-token");
    assert.equal(requests.length, 3);
    assert.equal(requests[0].url, "https://chatgpt.com/backend-api/codex/responses");
    assert.equal(requests[0].headers.Authorization, "Bearer expired-access-token");
    assert.equal(requests[1].url, "https://auth.openai.com/oauth/token");
    assert.deepEqual(requests[1].body, {
      client_id: "app_EMoamEEZ73f0CkXaXp7hrann",
      grant_type: "refresh_token",
      refresh_token: "old-refresh-token"
    });
    assert.equal(requests[2].url, "https://chatgpt.com/backend-api/codex/responses");
    assert.equal(requests[2].headers.Authorization, "Bearer fresh-access-token");

    const persisted = JSON.parse(fs.readFileSync(authPath, "utf8"));
    assert.equal(persisted.tokens.access_token, "fresh-access-token");
    assert.equal(persisted.tokens.refresh_token, "fresh-refresh-token");
    assert.equal(persisted.tokens.account_id, "codex-account-id");
    assert.equal(persisted.tokens.id_token, "fresh-id-token");
    assert.ok(typeof persisted.last_refresh === "string");
  } finally {
    global.fetch = originalFetch;

    if (previousCodexHome === undefined) {
      delete process.env.CODEX_HOME;
    } else {
      process.env.CODEX_HOME = previousCodexHome;
    }

    if (previousCodexToken === undefined) {
      delete process.env.CODEX_ACCESS_TOKEN;
    } else {
      process.env.CODEX_ACCESS_TOKEN = previousCodexToken;
    }

    if (previousCodexAccountId === undefined) {
      delete process.env.CODEX_ACCOUNT_ID;
    } else {
      process.env.CODEX_ACCOUNT_ID = previousCodexAccountId;
    }
  }
});

test("requestCodexResponse can refresh a manual access token by borrowing auth.json refresh metadata", async () => {
  const { agent } = createHarness();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-refresh-manual-"));
  const authPath = path.join(tempDir, "auth.json");
  const previousCodexHome = process.env.CODEX_HOME;
  const previousCodexToken = process.env.CODEX_ACCESS_TOKEN;
  const previousCodexAccountId = process.env.CODEX_ACCOUNT_ID;
  const originalFetch = global.fetch;
  const requests = [];

  fs.writeFileSync(
    authPath,
    JSON.stringify(
      {
        auth_mode: "chatgpt",
        OPENAI_API_KEY: null,
        tokens: {
          id_token: "old-id-token",
          access_token: "manual-access-token",
          refresh_token: "stored-refresh-token",
          account_id: "codex-account-id"
        },
        last_refresh: "2026-03-13T10:00:00.000Z"
      },
      null,
      2
    )
  );

  process.env.CODEX_HOME = tempDir;
  delete process.env.CODEX_ACCESS_TOKEN;
  delete process.env.CODEX_ACCOUNT_ID;

  global.fetch = async (url, init) => {
    requests.push({
      url,
      headers: init.headers,
      body: JSON.parse(init.body)
    });

    if (requests.length === 1) {
      return new Response(JSON.stringify({ detail: "Unauthorized" }), {
        status: 401,
        headers: {
          "content-type": "application/json"
        }
      });
    }

    if (String(url) === "https://auth.openai.com/oauth/token") {
      return new Response(
        JSON.stringify({
          access_token: "fresh-access-token",
          refresh_token: "fresh-refresh-token",
          id_token: "fresh-id-token"
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json"
          }
        }
      );
    }

    return createCodexSseResponse({
      id: "resp_codex_refresh_manual",
      model: "gpt-5.3-codex",
      reasoning: { summary: null },
      output: [
        {
          id: "msg_codex_refresh_manual",
          type: "message",
          status: "completed",
          role: "assistant",
          content: [
            {
              type: "output_text",
              text: "Codex refreshed the manual token successfully."
            }
          ]
        }
      ]
    });
  };

  try {
    const credentials = agent.resolveCodexCredentials("manual-access-token");
    const response = await agent.requestCodexResponse(credentials, {
      model: "gpt-5.3-codex",
      instructions: "You are a concise assistant.",
      input: [],
      tools: []
    });

    assert.equal(response.id, "resp_codex_refresh_manual");
    assert.equal(requests.length, 3);
    assert.equal(requests[0].headers.Authorization, "Bearer manual-access-token");
    assert.equal(requests[1].url, "https://auth.openai.com/oauth/token");
    assert.deepEqual(requests[1].body, {
      client_id: "app_EMoamEEZ73f0CkXaXp7hrann",
      grant_type: "refresh_token",
      refresh_token: "stored-refresh-token"
    });
    assert.equal(requests[2].headers.Authorization, "Bearer fresh-access-token");

    const persisted = JSON.parse(fs.readFileSync(authPath, "utf8"));
    assert.equal(persisted.tokens.access_token, "fresh-access-token");
    assert.equal(persisted.tokens.refresh_token, "fresh-refresh-token");
  } finally {
    global.fetch = originalFetch;

    if (previousCodexHome === undefined) {
      delete process.env.CODEX_HOME;
    } else {
      process.env.CODEX_HOME = previousCodexHome;
    }

    if (previousCodexToken === undefined) {
      delete process.env.CODEX_ACCESS_TOKEN;
    } else {
      process.env.CODEX_ACCESS_TOKEN = previousCodexToken;
    }

    if (previousCodexAccountId === undefined) {
      delete process.env.CODEX_ACCOUNT_ID;
    } else {
      process.env.CODEX_ACCOUNT_ID = previousCodexAccountId;
    }
  }
});

test("runWithCodexResponses replays tool calls without previous_response_id", async () => {
  const { agent, events } = createHarness({
    activeWindow: async () => "Calculator"
  });
  const originalFetch = global.fetch;
  const requests = [];

  global.fetch = async (url, init) => {
    requests.push({
      url,
      headers: init.headers,
      body: JSON.parse(init.body)
    });

    if (requests.length === 1) {
      return createCodexSseResponse({
        id: "resp_codex_1",
        model: "gpt-5.3-codex",
        reasoning: { summary: null },
        output: [
          {
            id: "fc_codex_1",
            type: "function_call",
            call_id: "call_codex_1",
            name: "active_window",
            arguments: "{}"
          }
        ]
      });
    }

    return createCodexSseResponse({
      id: "resp_codex_2",
      model: "gpt-5.3-codex",
      reasoning: { summary: null },
      output: [
        {
          id: "msg_codex_1",
          type: "message",
          status: "completed",
          role: "assistant",
          content: [
            {
              type: "output_text",
              text: "The active window is Calculator."
            }
          ]
        }
      ]
    });
  };

  try {
    await agent.runWithCodexResponses(
      {
        accessToken: "codex-access-token",
        accountId: "codex-account-id",
        source: "test"
      },
      {
        task: "Check the active window",
        provider: "codex",
        automationBackend: "packages",
        enabledTools: ["capture_screen", "active_window"],
        model: "gpt-5.3-codex",
        maxTurns: 3,
        allowWebSearch: true
      },
      createScreenshot()
    );
  } finally {
    global.fetch = originalFetch;
  }

  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, "https://chatgpt.com/backend-api/codex/responses");
  assert.equal(requests[0].headers.Authorization, "Bearer codex-access-token");
  assert.equal(requests[0].headers["ChatGPT-Account-Id"], "codex-account-id");
  assert.equal(requests[0].body.stream, true);
  assert.equal(requests[0].body.store, false);
  assert.equal(requests[0].body.reasoning.effort, "medium");
  assert.equal(requests[0].body.previous_response_id, undefined);
  assert.equal(Array.isArray(requests[0].body.input), true);
  assert.equal(requests[1].body.previous_response_id, undefined);
  assert.equal(requests[1].body.instructions, requests[0].body.instructions);
  assert.ok(
    requests[1].body.input.some(
      (item) => item.type === "function_call" && item.call_id === "call_codex_1"
    )
  );
  assert.ok(
    requests[1].body.input.some(
      (item) => item.type === "function_call_output" && item.call_id === "call_codex_1"
    )
  );
  assert.deepEqual(events.at(-1), {
    type: "final",
    success: true,
    message: "The active window is Calculator."
  });
});
