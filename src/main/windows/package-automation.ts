import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { join } from "node:path";
import type { ScreenshotPayload } from "../../shared/types";

interface ScreenCaptureMetadata {
  path: string;
  width: number;
  height: number;
  left: number;
  top: number;
  mouseX: number;
  mouseY: number;
  relativeMouseX: number;
  relativeMouseY: number;
  activeWindowTitle: string;
}

interface ToolReceipt {
  ok: boolean;
  message?: string;
  x?: number;
  y?: number;
  activeWindowTitle?: string;
}

interface AppCandidate {
  name: string;
  appId?: string;
  path?: string;
  source: string;
  score: number;
}

interface LaunchResult {
  launched: boolean;
  method: string;
  target: string;
  appTitle?: string;
}

export interface PackageHelperRunDetails {
  command: string;
  action: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

export type PackageHelperObserver = (details: PackageHelperRunDetails) => void;

function isRetryablePackageError(message: string): boolean {
  const normalized = message.toLowerCase();
  const nonRetryablePatterns = [
    "invalid key code specified",
    "unsupported package-backend key",
    "\"keys\" must be a non-empty array",
    "unknown helper action",
    "package helper returned invalid json"
  ];

  return !nonRetryablePatterns.some((pattern) => normalized.includes(pattern));
}

export class PackageHelperExecutionError extends Error {
  readonly command: string;
  readonly action: string;
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly retryable: boolean;

  constructor(message: string, details: PackageHelperRunDetails, retryable?: boolean) {
    super(message);
    this.name = "PackageHelperExecutionError";
    this.command = details.command;
    this.action = details.action;
    this.stdout = details.stdout;
    this.stderr = details.stderr;
    this.exitCode = details.exitCode;
    this.retryable = retryable ?? isRetryablePackageError(message);
  }
}

function collectOutput(chunks: Buffer[]): string {
  return Buffer.concat(chunks).toString("utf8").trim();
}

function helperScriptPath(): string {
  return join(__dirname, "package-helper.js");
}

function helperCommand(): string {
  return `node ${helperScriptPath()}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class PackageWindowsAutomation {
  private lastCapture: ScreenshotPayload | null = null;

  constructor(private readonly observer?: PackageHelperObserver) {}

  private translatePoint(x: number, y: number): { x: number; y: number } {
    if (!this.lastCapture) {
      return { x, y };
    }

    return {
      x: this.lastCapture.left + x,
      y: this.lastCapture.top + y
    };
  }

  async currentMousePosition(): Promise<{ x: number; y: number; relativeX: number; relativeY: number }> {
    return await this.runHelper<{
      x: number;
      y: number;
      relativeX: number;
      relativeY: number;
    }>("current_mouse_position");
  }

  private async runHelper<T>(
    action: string,
    payload?: Record<string, unknown>
  ): Promise<T> {
    const command = helperCommand();
    const input = JSON.stringify({ action, payload });

    return await new Promise<T>((resolve, reject) => {
      const child = spawn("node", [helperScriptPath()], {
        stdio: ["pipe", "pipe", "pipe"],
        env: process.env
      });

      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];

      child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
      child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
      child.on("error", (error) => {
        const details = {
          command,
          action,
          stdout: collectOutput(stdout),
          stderr: collectOutput(stderr),
          exitCode: null
        } satisfies PackageHelperRunDetails;
        this.observer?.(details);
        reject(new PackageHelperExecutionError(error.message, details, true));
      });
      child.on("close", (code) => {
        const details = {
          command,
          action,
          stdout: collectOutput(stdout),
          stderr: collectOutput(stderr),
          exitCode: code
        } satisfies PackageHelperRunDetails;
        this.observer?.(details);

        if (code !== 0) {
          const message = details.stderr || `Package helper exited with code ${code}.`;
          reject(
            new PackageHelperExecutionError(
              message,
              details
            )
          );
          return;
        }

        try {
          resolve(JSON.parse(details.stdout) as T);
        } catch (error) {
          reject(
            new PackageHelperExecutionError(
              `Package helper returned invalid JSON: ${
                error instanceof Error ? error.message : String(error)
              }`,
              details
            )
          );
        }
      });

      child.stdin.write(input);
      child.stdin.end();
    });
  }

  async captureScreen(): Promise<ScreenshotPayload> {
    const metadata = await this.runHelper<ScreenCaptureMetadata>("capture_screen");
    const imageBytes = await readFile(metadata.path);
    const screenshot: ScreenshotPayload = {
      ...metadata,
      dataUrl: `data:image/png;base64,${imageBytes.toString("base64")}`,
      capturedAt: new Date().toISOString()
    };

    this.lastCapture = screenshot;
    return screenshot;
  }

  async activeWindow(): Promise<string> {
    const result = await this.runHelper<{ title: string }>("active_window");
    return result.title;
  }

  async discoverApps(query: string): Promise<AppCandidate[]> {
    return await this.runHelper<AppCandidate[]>("discover_apps", { query });
  }

  async launchApp(query: string): Promise<LaunchResult> {
    return await this.runHelper<LaunchResult>("launch_app", { query });
  }

  async mouseClick(x: number, y: number, button = "left", clicks = 1): Promise<ToolReceipt> {
    const point = this.translatePoint(x, y);
    const result = await this.runHelper<ToolReceipt>("mouse_click", {
      x: point.x,
      y: point.y,
      button,
      clicks
    });

    await sleep(250);
    return result;
  }

  async mouseMove(x: number, y: number): Promise<ToolReceipt> {
    const point = this.translatePoint(x, y);
    const result = await this.runHelper<ToolReceipt>("mouse_move", point);
    await sleep(120);
    return result;
  }

  async mouseDrag(endX: number, endY: number, startX?: number, startY?: number): Promise<ToolReceipt> {
    const endPoint = this.translatePoint(endX, endY);
    const startPoint =
      startX !== undefined && startY !== undefined
        ? this.translatePoint(startX, startY)
        : undefined;

    const result = await this.runHelper<ToolReceipt>("mouse_drag", {
      startX: startPoint?.x,
      startY: startPoint?.y,
      endX: endPoint.x,
      endY: endPoint.y
    });

    await sleep(250);
    return result;
  }

  async mouseScroll(deltaNotches: number, x?: number, y?: number): Promise<ToolReceipt> {
    const translated =
      x !== undefined && y !== undefined ? this.translatePoint(x, y) : undefined;
    const result = await this.runHelper<ToolReceipt>("mouse_scroll", {
      notches: deltaNotches,
      x: translated?.x,
      y: translated?.y
    });

    await sleep(180);
    return result;
  }

  async keyboardType(text: string): Promise<ToolReceipt> {
    const result = await this.runHelper<ToolReceipt>("keyboard_type", { text });
    await sleep(220);
    return result;
  }

  async keyboardShortcut(_keyCodes: number[], keys: string[]): Promise<ToolReceipt> {
    const result = await this.runHelper<ToolReceipt>("keyboard_shortcut", { keys });
    await sleep(220);
    return result;
  }
}
