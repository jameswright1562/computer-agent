"use strict";

const fs = require("node:fs");
const Module = require("node:module");

class MockPowerShellExecutionError extends Error {
  constructor(message) {
    super(message);
    this.name = "PowerShellExecutionError";
  }
}

class MockPackageHelperExecutionError extends Error {
  constructor(message) {
    super(message);
    this.name = "PackageHelperExecutionError";
  }
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function installTestMocks() {
  const scenarioPath = process.env.COMPUTER_AGENT_CLI_TEST_SCENARIO;
  if (!scenarioPath) {
    return;
  }

  const scenario = JSON.parse(fs.readFileSync(scenarioPath, "utf8"));
  const requestLogPath = process.env.COMPUTER_AGENT_CLI_REQUEST_LOG;
  const callLogPath = process.env.COMPUTER_AGENT_CLI_CALL_LOG;
  const requestLog = [];
  const callLog = [];

  function flushLogs() {
    if (requestLogPath) {
      fs.writeFileSync(requestLogPath, JSON.stringify(requestLog, null, 2));
    }

    if (callLogPath) {
      fs.writeFileSync(callLogPath, JSON.stringify(callLog, null, 2));
    }
  }

  function recordRequest(entry) {
    requestLog.push(entry);
    flushLogs();
  }

  function recordCall(entry) {
    callLog.push(entry);
    flushLogs();
  }

  function nextQueueItem(queueName) {
    const queue = scenario[queueName];
    if (!Array.isArray(queue) || queue.length === 0) {
      throw new Error(`No mock data remaining for "${queueName}".`);
    }

    return queue.shift();
  }

  function nextAutomationResult(methodName, args) {
    recordCall({ method: methodName, args: clone(args) });

    const queue = scenario.automation?.[methodName];
    if (!Array.isArray(queue) || queue.length === 0) {
      throw new Error(`No automation mock data remaining for "${methodName}".`);
    }

    const next = queue.shift();
    if (next && typeof next === "object" && next.__error) {
      throw new Error(String(next.__error));
    }

    return clone(next);
  }

  class FakeAutomation {
    constructor(observer) {
      this.observer = observer;
    }

    async captureScreen() {
      return nextAutomationResult("captureScreen", []);
    }

    async activeWindow() {
      return nextAutomationResult("activeWindow", []);
    }

    async currentMousePosition() {
      return nextAutomationResult("currentMousePosition", []);
    }

    async discoverApps(query) {
      return nextAutomationResult("discoverApps", [query]);
    }

    async launchApp(query) {
      return nextAutomationResult("launchApp", [query]);
    }

    async mouseClick(x, y, button, clicks) {
      return nextAutomationResult("mouseClick", [x, y, button, clicks]);
    }

    async mouseMove(x, y) {
      return nextAutomationResult("mouseMove", [x, y]);
    }

    async mouseDrag(endX, endY, startX, startY) {
      return nextAutomationResult("mouseDrag", [endX, endY, startX, startY]);
    }

    async mouseScroll(deltaNotches, x, y) {
      return nextAutomationResult("mouseScroll", [deltaNotches, x, y]);
    }

    async keyboardType(text) {
      return nextAutomationResult("keyboardType", [text]);
    }

    async keyboardShortcut(keyCodes, keys) {
      return nextAutomationResult("keyboardShortcut", [keyCodes, keys]);
    }
  }

  class FakeOpenAI {
    constructor(config) {
      recordRequest({ type: "client", config: clone(config) });
      this.responses = {
        create: async (payload) => {
          recordRequest({ type: "responses.create", payload: clone(payload) });
          return clone(nextQueueItem("responses"));
        }
      };
      this.chat = {
        completions: {
          create: async (payload) => {
            recordRequest({
              type: "chat.completions.create",
              payload: clone(payload)
            });
            return clone(nextQueueItem("chatCompletions"));
          }
        }
      };
    }
  }

  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === "openai") {
      return FakeOpenAI;
    }

    if (request === "../windows/automation") {
      return { WindowsAutomation: FakeAutomation };
    }

    if (request === "../windows/package-automation") {
      return {
        PackageHelperExecutionError: MockPackageHelperExecutionError,
        PackageWindowsAutomation: FakeAutomation
      };
    }

    if (request === "../windows/powershell") {
      return {
        PowerShellExecutionError: MockPowerShellExecutionError
      };
    }

    return originalLoad.call(this, request, parent, isMain);
  };
}

module.exports = {
  installTestMocks
};
