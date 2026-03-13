"use strict";

const fs = require("node:fs");
const Module = require("node:module");

const scenarioPath = process.env.PACKAGE_HELPER_SCENARIO_PATH;
const logPath = process.env.PACKAGE_HELPER_LOG_PATH;
const scenario = scenarioPath
  ? JSON.parse(fs.readFileSync(scenarioPath, "utf8"))
  : {};
const calls = [];

function writeLog() {
  if (!logPath) {
    return;
  }

  fs.writeFileSync(logPath, JSON.stringify(calls, null, 2));
}

function record(method, ...args) {
  calls.push({ method, args });
  writeLog();
}

const robot = {
  keyTap(key) {
    record("keyTap", key);
  },
  keyToggle(key, state) {
    record("keyToggle", key, state);
  },
  getMousePos() {
    record("getMousePos");
    return scenario.mousePos ?? { x: 0, y: 0 };
  },
  getScreenSize() {
    record("getScreenSize");
    return scenario.screenSize ?? { width: 100, height: 100 };
  },
  moveMouseSmooth(x, y, speed) {
    record("moveMouseSmooth", x, y, speed);
  },
  mouseClick(button, doubleClick) {
    record("mouseClick", button, doubleClick);
  },
  mouseToggle(state, button) {
    record("mouseToggle", state, button);
  },
  dragMouse(x, y) {
    record("dragMouse", x, y);
  },
  scrollMouse(x, y) {
    record("scrollMouse", x, y);
  },
  typeString(text) {
    record("typeString", text);
  }
};

const OriginalFunction = global.Function;
function PatchedFunction(...args) {
  if (args.length === 2 && args[0] === "specifier" && args[1] === "return import(specifier);") {
    return async (specifier) => {
      if (specifier === "get-windows") {
        return {
          activeWindow: async () => ({
            title: scenario.activeWindowTitle ?? ""
          })
        };
      }

      if (specifier === "open") {
        return {
          default: async (value) => {
            record("open", value);
          }
        };
      }

      throw new Error(`Unexpected dynamic import: ${specifier}`);
    };
  }

  return OriginalFunction(...args);
}
PatchedFunction.prototype = OriginalFunction.prototype;
global.Function = PatchedFunction;

const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === "robotjs") {
    return robot;
  }

  if (request === "screenshot-desktop") {
    return async () => {
      record("screenshotDesktop");
      return Buffer.from("mock");
    };
  }

  if (request === "get-installed-apps") {
    return {
      getInstalledApps: async () => {
        record("getInstalledApps");
        return scenario.installedApps ?? [];
      }
    };
  }

  return originalLoad.call(this, request, parent, isMain);
};

process.on("exit", writeLog);
