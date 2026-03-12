const test = require("node:test");
const assert = require("node:assert/strict");

const { WindowsComputerAgent } = require("../dist/main/main/agent/windows-agent.js");

const ALL_TOOLS = new Set([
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
  const { agent } = createHarness({
    mouseClick: async (x, y, button, clicks) => {
      receivedArgs = { x, y, button, clicks };
      return { ok: true };
    }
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
    }
  });
});

test("mouse_move returns the result with the relative coordinates", async () => {
  let receivedArgs;
  const { agent } = createHarness({
    mouseMove: async (x, y) => {
      receivedArgs = { x, y };
      return { ok: true, x, y };
    }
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
    }
  });
});

test("mouse_drag forwards optional start coordinates and reports relative end coordinates", async () => {
  let receivedArgs;
  const { agent } = createHarness({
    mouseDrag: async (endX, endY, startX, startY) => {
      receivedArgs = { endX, endY, startX, startY };
      return { ok: true, x: endX, y: endY };
    }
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
    }
  });
});

test("mouse_scroll forwards optional coordinates and echoes notches", async () => {
  let receivedArgs;
  const { agent } = createHarness({
    mouseScroll: async (notches, x, y) => {
      receivedArgs = { notches, x, y };
      return { ok: true, x, y };
    }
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
    }
  });
});

test("keyboard_type returns the character count", async () => {
  let receivedText = "";
  const { agent } = createHarness({
    keyboardType: async (text) => {
      receivedText = text;
      return { ok: true };
    }
  });

  const result = await executeTool(agent, "keyboard_type", { text: "hello" });

  assert.equal(receivedText, "hello");
  assert.deepEqual(result, {
    output: {
      ok: true,
      characters: 5
    }
  });
});

test("keyboard_shortcut normalizes keys before sending key codes", async () => {
  let receivedArgs;
  const { agent } = createHarness({
    keyboardShortcut: async (keyCodes, keys) => {
      receivedArgs = { keyCodes, keys };
      return { ok: true };
    }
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
    }
  });
});

test("wait clamps the delay to the supported range", async () => {
  const originalSetTimeout = global.setTimeout;
  const observedDelays = [];

  global.setTimeout = (callback, ms, ...args) => {
    observedDelays.push(ms);
    callback(...args);
    return { ref() {}, unref() {} };
  };

  try {
    const { agent } = createHarness();

    const shortWait = await executeTool(agent, "wait", { ms: 10 });
    const longWait = await executeTool(agent, "wait", { ms: 20000 });

    assert.deepEqual(shortWait, { output: { ok: true, waitedMs: 50 } });
    assert.deepEqual(longWait, { output: { ok: true, waitedMs: 10000 } });
    assert.deepEqual(observedDelays, [50, 10000]);
  } finally {
    global.setTimeout = originalSetTimeout;
  }
});
