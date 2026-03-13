import type {
  AgentLogCategory,
  AgentToolName,
  ScreenshotPayload
} from "../../../shared/types";
import { PackageHelperExecutionError } from "../../windows/package-automation";
import { PowerShellExecutionError } from "../../windows/powershell";
import { AUTO_SCREENSHOT_TOOLS, KEY_CODES } from "./constants";
import type {
  DesktopAutomationBackend,
  ToolExecutionResult
} from "./types";
import {
  asRecord,
  delay,
  optionalNumber,
  optionalString,
  parseArguments,
  requireNumber,
  requireString
} from "./utils";

interface ExecuteToolDependencies {
  automation: DesktopAutomationBackend;
  enabledToolSet: Set<AgentToolName>;
  runShellCommand: (
    command: string,
    shell?: "powershell" | "cmd",
    workingDirectory?: string,
    timeoutMs?: number
  ) => Promise<Record<string, unknown>>;
  captureAutoScreenshot: (toolName: AgentToolName) => Promise<ScreenshotPayload>;
  log: (
    message: string,
    level?: "info" | "warn" | "error",
    category?: AgentLogCategory
  ) => void;
  assertNotAborted: () => void;
}

export async function executeTool(
  call: any,
  dependencies: ExecuteToolDependencies
): Promise<ToolExecutionResult> {
  const {
    automation,
    enabledToolSet,
    runShellCommand,
    captureAutoScreenshot,
    log,
    assertNotAborted
  } = dependencies;
  const name = requireString(call.name, "name");
  const args = parseArguments(typeof call.arguments === "string" ? call.arguments : "{}");

  log(`Tool: ${name}`, "info", "tool");
  log(`Tool arguments: ${JSON.stringify(args)}`, "info", "tool");
  assertNotAborted();

  if (!enabledToolSet.has(name as AgentToolName)) {
    throw new Error(`Tool "${name}" is disabled for this run.`);
  }

  const maybeCaptureScreenshot = async (): Promise<ScreenshotPayload | undefined> => {
    if (!AUTO_SCREENSHOT_TOOLS.has(name as AgentToolName)) {
      return undefined;
    }

    return await captureAutoScreenshot(name as AgentToolName);
  };

  switch (name) {
    case "capture_screen": {
      const screenshot = await automation.captureScreen();
      return {
        output: {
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
        },
        screenshot
      };
    }

    case "active_window": {
      const title = await automation.activeWindow();
      return { output: { title } };
    }

    case "current_mouse_position": {
      const position = asRecord(await automation.currentMousePosition());
      return { output: position };
    }

    case "run_shell_command": {
      const command = requireString(args.command, "command");
      const shell = optionalString(args.shell) === "cmd" ? "cmd" : "powershell";
      const workingDirectory = optionalString(args.workingDirectory);
      const timeoutMs = optionalNumber(args.timeoutMs) ?? 120000;
      const result = asRecord(
        await runShellCommand(command, shell, workingDirectory, timeoutMs)
      );
      return { output: result };
    }

    case "discover_apps": {
      const query = requireString(args.query, "query");
      const matches = await automation.discoverApps(query);
      return { output: { query, matches } };
    }

    case "launch_app": {
      const query = requireString(args.query, "query");
      const launch = asRecord(await automation.launchApp(query));
      const screenshot = await maybeCaptureScreenshot();
      return {
        output: { ...launch },
        screenshot
      };
    }

    case "mouse_click": {
      const x = requireNumber(args.x, "x");
      const y = requireNumber(args.y, "y");
      const button = optionalString(args.button) ?? "left";
      const clicks = optionalNumber(args.clicks) ?? 1;
      const result = asRecord(await automation.mouseClick(x, y, button, clicks));
      const screenshot = await maybeCaptureScreenshot();
      return {
        output: { ...result, relativeX: x, relativeY: y },
        screenshot
      };
    }

    case "mouse_move": {
      const x = requireNumber(args.x, "x");
      const y = requireNumber(args.y, "y");
      const result = asRecord(await automation.mouseMove(x, y));
      const screenshot = await maybeCaptureScreenshot();
      return {
        output: { ...result, relativeX: x, relativeY: y },
        screenshot
      };
    }

    case "mouse_drag": {
      const endX = requireNumber(args.endX, "endX");
      const endY = requireNumber(args.endY, "endY");
      const startX = optionalNumber(args.startX);
      const startY = optionalNumber(args.startY);
      const result = asRecord(await automation.mouseDrag(endX, endY, startX, startY));
      const screenshot = await maybeCaptureScreenshot();
      return {
        output: { ...result, relativeEndX: endX, relativeEndY: endY },
        screenshot
      };
    }

    case "mouse_scroll": {
      const notches = requireNumber(args.notches, "notches");
      const x = optionalNumber(args.x);
      const y = optionalNumber(args.y);
      const result = asRecord(await automation.mouseScroll(notches, x, y));
      const screenshot = await maybeCaptureScreenshot();
      return {
        output: { ...result, notches },
        screenshot
      };
    }

    case "keyboard_type": {
      const text = requireString(args.text, "text");
      const result = asRecord(await automation.keyboardType(text));
      const screenshot = await maybeCaptureScreenshot();
      return {
        output: { ...result, characters: text.length },
        screenshot
      };
    }

    case "keyboard_shortcut": {
      const keys = Array.isArray(args.keys) ? args.keys : [];
      if (keys.length === 0) {
        throw new Error("\"keys\" must be a non-empty array.");
      }

      const codes = keys.map((key) => {
        const normalized = String(key).trim().toUpperCase();
        const code = KEY_CODES[normalized];
        if (!code) {
          throw new Error(`Unsupported key "${normalized}".`);
        }

        return code;
      });

      const result = asRecord(
        await automation.keyboardShortcut(
          codes,
          keys.map((key) => String(key).trim().toUpperCase())
        )
      );
      const screenshot = await maybeCaptureScreenshot();
      return {
        output: { ...result, keys },
        screenshot
      };
    }

    case "wait": {
      const ms = requireNumber(args.ms, "ms");
      const boundedMs = Math.max(50, Math.min(ms, 10000));
      await delay(boundedMs);
      const screenshot = await maybeCaptureScreenshot();
      return {
        output: { ok: true, waitedMs: boundedMs },
        screenshot
      };
    }

    default:
      throw new Error(`Unknown tool "${name}".`);
  }
}

export async function executeToolWithRetry(
  call: any,
  dependencies: ExecuteToolDependencies
): Promise<ToolExecutionResult> {
  const toolName =
    typeof call?.name === "string"
      ? call.name
      : typeof call?.function?.name === "string"
        ? call.function.name
        : "unknown";

  try {
    return await executeTool(call, dependencies);
  } catch (error) {
    if (error instanceof PowerShellExecutionError && error.retryable) {
      dependencies.log(
        `Retrying tool "${toolName}" after retryable PowerShell failure.`,
        "warn",
        "backend"
      );
      return await executeTool(call, dependencies);
    }

    if (error instanceof PackageHelperExecutionError) {
      if (!error.retryable) {
        dependencies.log(
          `Not retrying tool "${toolName}" because the package backend marked the failure as non-retryable.`,
          "warn",
          "backend"
        );
        throw error;
      }

      dependencies.log(
        `Retrying tool "${toolName}" after retryable package-backend failure.`,
        "warn",
        "backend"
      );
      return await executeTool(call, dependencies);
    }

    throw error;
  }
}
