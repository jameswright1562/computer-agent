import OpenAI from "openai";
import type {
  AgentEvent,
  AgentLogCategory,
  AgentProvider,
  AgentRunRequest,
  AgentToolName,
  ScreenshotPayload
} from "../../shared/types";
import { WindowsAutomation } from "../windows/automation";
import {
  PackageHelperExecutionError,
  PackageWindowsAutomation,
  type PackageHelperRunDetails
} from "../windows/package-automation";
import type { PowerShellRunDetails } from "../windows/powershell";
import { PowerShellExecutionError } from "../windows/powershell";

type ResponseInputItem = Record<string, unknown>;

interface ToolExecutionResult {
  output: Record<string, unknown>;
  screenshot?: ScreenshotPayload;
}

interface ToolDefinition {
  name: AgentToolName;
  description: string;
  parameters: Record<string, unknown>;
}

interface DesktopAutomationBackend {
  captureScreen(): Promise<ScreenshotPayload>;
  activeWindow(): Promise<string>;
  currentMousePosition(): Promise<unknown>;
  discoverApps(query: string): Promise<unknown[]>;
  launchApp(query: string): Promise<unknown>;
  mouseClick(
    x: number,
    y: number,
    button?: string,
    clicks?: number
  ): Promise<unknown>;
  mouseMove(x: number, y: number): Promise<unknown>;
  mouseDrag(
    endX: number,
    endY: number,
    startX?: number,
    startY?: number
  ): Promise<unknown>;
  mouseScroll(
    deltaNotches: number,
    x?: number,
    y?: number
  ): Promise<unknown>;
  keyboardType(text: string): Promise<unknown>;
  keyboardShortcut(
    keyCodes: number[],
    keys?: string[]
  ): Promise<unknown>;
}

const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/";
const DEFAULT_COMPATIBLE_BASE_URL = "https://api.x.ai/v1";

const KEY_CODES: Record<string, number> = {
  ALT: 0x12,
  BACKSPACE: 0x08,
  CTRL: 0x11,
  DELETE: 0x2e,
  DEL: 0x2e,
  DOWN: 0x28,
  END: 0x23,
  ENTER: 0x0d,
  ESC: 0x1b,
  ESCAPE: 0x1b,
  F1: 0x70,
  F2: 0x71,
  F3: 0x72,
  F4: 0x73,
  F5: 0x74,
  F6: 0x75,
  F7: 0x76,
  F8: 0x77,
  F9: 0x78,
  F10: 0x79,
  F11: 0x7a,
  F12: 0x7b,
  HOME: 0x24,
  LEFT: 0x25,
  PAGEDOWN: 0x22,
  PAGEUP: 0x21,
  RIGHT: 0x27,
  SHIFT: 0x10,
  SPACE: 0x20,
  TAB: 0x09,
  UP: 0x26,
  WIN: 0x5b,
  WINDOWS: 0x5b
};

for (let code = 0x30; code <= 0x39; code += 1) {
  KEY_CODES[String.fromCharCode(code)] = code;
}

for (let code = 0x41; code <= 0x5a; code += 1) {
  KEY_CODES[String.fromCharCode(code)] = code;
}

const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "capture_screen",
    description:
      "Capture the current desktop screenshot. Use this after navigation steps and before coordinate-based actions when you need fresh visual confirmation.",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: "active_window",
    description: "Read the current foreground window title.",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: "current_mouse_position",
    description:
      "Read the current mouse cursor position in both absolute screen coordinates and screenshot-relative coordinates.",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: "discover_apps",
    description:
      "Search installed Windows applications and Start menu shortcuts to find the best launch target for a user request.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "The application name or phrase to search for, for example Steam or Counter-Strike."
        }
      },
      required: ["query"],
      additionalProperties: false
    }
  },
  {
    name: "launch_app",
    description:
      "Launch an application by name, app id, shortcut, or path. Prefer this over using the Windows Start menu.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "The application name or direct launch target."
        }
      },
      required: ["query"],
      additionalProperties: false
    }
  },
  {
    name: "mouse_click",
    description:
      "Move to a coordinate relative to the latest screenshot and click there. Coordinates are screenshot pixels, not absolute monitor coordinates.",
    parameters: {
      type: "object",
      properties: {
        x: { type: "number" },
        y: { type: "number" },
        button: {
          type: "string",
          enum: ["left", "right", "middle"]
        },
        clicks: {
          type: "number",
          description: "Use 2 for a double click."
        }
      },
      required: ["x", "y"],
      additionalProperties: false
    }
  },
  {
    name: "mouse_move",
    description:
      "Move the mouse to a coordinate relative to the latest screenshot without clicking.",
    parameters: {
      type: "object",
      properties: {
        x: { type: "number" },
        y: { type: "number" }
      },
      required: ["x", "y"],
      additionalProperties: false
    }
  },
  {
    name: "mouse_drag",
    description:
      "Drag from an optional start coordinate to an end coordinate, all relative to the latest screenshot.",
    parameters: {
      type: "object",
      properties: {
        startX: { type: "number" },
        startY: { type: "number" },
        endX: { type: "number" },
        endY: { type: "number" }
      },
      required: ["endX", "endY"],
      additionalProperties: false
    }
  },
  {
    name: "mouse_scroll",
    description:
      "Scroll the mouse wheel near an optional coordinate. Positive notches scroll up, negative notches scroll down.",
    parameters: {
      type: "object",
      properties: {
        notches: { type: "number" },
        x: { type: "number" },
        y: { type: "number" }
      },
      required: ["notches"],
      additionalProperties: false
    }
  },
  {
    name: "keyboard_type",
    description: "Type arbitrary text into the focused application.",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string" }
      },
      required: ["text"],
      additionalProperties: false
    }
  },
  {
    name: "keyboard_shortcut",
    description:
      "Send a keyboard shortcut or special key press. Keys must use uppercase names like CTRL, ALT, TAB, ENTER, ESC, WIN, A, B, F4, LEFT, or RIGHT.",
    parameters: {
      type: "object",
      properties: {
        keys: {
          type: "array",
          items: { type: "string" }
        }
      },
      required: ["keys"],
      additionalProperties: false
    }
  },
  {
    name: "wait",
    description: "Pause briefly to let the UI update.",
    parameters: {
      type: "object",
      properties: {
        ms: {
          type: "number",
          description: "Milliseconds to wait."
        }
      },
      required: ["ms"],
      additionalProperties: false
    }
  }
];

function buildSystemPrompt(allowHostedWebSearch: boolean): string {
  const webSearchLine = allowHostedWebSearch
    ? "- If you are unsure how an app is named, where a UI control lives, or whether the interface changed, use the built-in web_search tool."
    : "- If you are unsure how an app is named or where a UI control lives, rely on screenshots and installed-app discovery first.";

  return `
You are a careful Windows computer-use agent operating a real machine.

Use the provided tools to complete the user's task.

Operating rules:
- Coordinate-based tools use pixels relative to the latest screenshot image. The screenshot metadata reports the screen origin for multi-monitor setups.
- After running a tool or changing the screen meaningfully, capture_screen before making further assumptions.
- Take small, verifiable actions. Do not blindly chain risky steps.
${webSearchLine}
- Do not log in, make purchases, accept prompts, delete data, or perform security-sensitive actions unless the user explicitly asked for that exact behavior. If the task requires user credentials or a confirmation boundary, stop and explain what is needed.
- Finish with a short summary of what you completed and what still needs attention, if anything.
`.trim();
}

function normalizeError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function clipBlock(value: string, maxLength = 4000): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return "";
  }

  if (trimmed.length <= maxLength) {
    return trimmed;
  }

  return `${trimmed.slice(0, maxLength)}\n... [truncated ${trimmed.length - maxLength} chars]`;
}

function sanitizeForLog(value: unknown, depth = 0): unknown {
  if (depth > 6) {
    return "[max-depth]";
  }

  if (typeof value === "string") {
    if (value.startsWith("data:")) {
      return `[data-url omitted, length=${value.length}]`;
    }

    if (value.length > 600) {
      return `${value.slice(0, 600)}... [truncated ${value.length - 600} chars]`;
    }

    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForLog(item, depth + 1));
  }

  if (!value || typeof value !== "object") {
    return value;
  }

  const entries = Object.entries(value as Record<string, unknown>).map(([key, entryValue]) => {
    if (key.toLowerCase().includes("key") || key.toLowerCase().includes("authorization")) {
      return [key, "[redacted]"];
    }

    return [key, sanitizeForLog(entryValue, depth + 1)];
  });

  return Object.fromEntries(entries);
}

function parseArguments(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch (error) {
    throw new Error(`Tool arguments were not valid JSON: ${normalizeError(error)}`);
  }
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`"${field}" must be a non-empty string.`);
  }

  return value;
}

function requireNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || Number.isNaN(value)) {
    throw new Error(`"${field}" must be a number.`);
  }

  return value;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && !Number.isNaN(value) ? value : undefined;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object") {
    throw new Error("Tool result was not an object.");
  }

  return value as Record<string, unknown>;
}

function normalizeAssistantText(content: unknown): string {
  if (typeof content === "string") {
    return content.trim();
  }

  if (!Array.isArray(content)) {
    return "";
  }

  return content
    .map((item) => {
      if (typeof item?.text === "string") {
        return item.text.trim();
      }

      if (typeof item?.content === "string") {
        return item.content.trim();
      }

      return "";
    })
    .filter(Boolean)
    .join("\n")
    .trim();
}

async function delay(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

function enabledToolDefinitions(enabledTools: AgentToolName[]): ToolDefinition[] {
  const enabledSet = new Set(enabledTools);
  return TOOL_DEFINITIONS.filter((tool) => enabledSet.has(tool.name));
}

export class WindowsComputerAgent {
  private automation: DesktopAutomationBackend | null = null;
  private readonly abortController = new AbortController();
  private running = false;

  constructor(private readonly emitEvent: (event: AgentEvent) => void) {}

  isRunning(): boolean {
    return this.running;
  }

  stop(): void {
    if (!this.running) {
      return;
    }

    this.abortController.abort();
    this.emitEvent({
      type: "status",
      status: "stopped",
      message: "Stopping after the current step..."
    });
  }

  private assertNotAborted(): void {
    if (this.abortController.signal.aborted) {
      throw new Error("Run stopped by user.");
    }
  }

  private getAutomation(): DesktopAutomationBackend {
    if (!this.automation) {
      throw new Error("Automation backend is not initialized.");
    }

    return this.automation;
  }

  private log(
    message: string,
    level: "info" | "warn" | "error" = "info",
    category: AgentLogCategory = "system"
  ): void {
    if (level === "error") {
      console.error(`[agent:${category}:${level}] ${message}`);
    } else if (level === "warn") {
      console.warn(`[agent:${category}:${level}] ${message}`);
    } else {
      console.log(`[agent:${category}:${level}] ${message}`);
    }

    this.emitEvent({ type: "log", level, category, message });
  }

  private logPowerShellFailure(error: PowerShellExecutionError): void {
    this.log(`PowerShell failure: ${error.message}`, "error", "powershell");
    this.log(
      "The full PowerShell command, script, stdout, and stderr were logged in the execution report above.",
      "error",
      "powershell"
    );
  }

  private logPowerShellExecution(details: PowerShellRunDetails): void {
    this.log("PowerShell execution report:", "info", "powershell");
    this.log(`PowerShell command: ${details.command}`, "info", "powershell");
    this.log(`PowerShell exit code: ${details.exitCode ?? "null"}`, "info", "powershell");
    this.log(`PowerShell script:\n${details.script}`, "info", "powershell");
    this.log(`PowerShell stdout:\n${details.stdout || "(empty)"}`, "info", "powershell");
    this.log(`PowerShell stderr:\n${details.stderr || "(empty)"}`, "info", "powershell");
  }

  private logPackageExecution(details: PackageHelperRunDetails): void {
    this.log("Package backend execution report:", "info", "backend");
    this.log(`Package helper command: ${details.command}`, "info", "backend");
    this.log(`Package helper action: ${details.action}`, "info", "backend");
    this.log(`Package helper exit code: ${details.exitCode ?? "null"}`, "info", "backend");
    this.log(`Package helper stdout:\n${details.stdout || "(empty)"}`, "info", "backend");
    this.log(`Package helper stderr:\n${details.stderr || "(empty)"}`, "info", "backend");
  }

  private logPackageFailure(error: PackageHelperExecutionError): void {
    this.log(`Package helper failure: ${error.message}`, "error", "backend");
    this.log(
      "The full package helper command, stdout, and stderr were logged in the execution report above.",
      "error",
      "backend"
    );
  }

  private logApiRequest(label: string, payload: Record<string, unknown>): void {
    const serialized = JSON.stringify(sanitizeForLog(payload), null, 2);
    this.log(`${label} request:\n${clipBlock(serialized, 12000)}`, "info", "api");
  }

  private logApiFailure(error: unknown): void {
    const rawError =
      error && typeof error === "object"
        ? Object.fromEntries(
            Object.getOwnPropertyNames(error).map((key) => [
              key,
              (error as Record<string, unknown>)[key]
            ])
          )
        : error;

    const detail = {
      name: error instanceof Error ? error.name : typeof error,
      message: normalizeError(error),
      stack: error instanceof Error ? error.stack : undefined,
      status: typeof (error as { status?: unknown })?.status === "number" ? (error as { status: number }).status : undefined,
      code: (error as { code?: unknown })?.code,
      type: (error as { type?: unknown })?.type,
      param: (error as { param?: unknown })?.param,
      request_id: (error as { request_id?: unknown })?.request_id,
      headers: (error as { headers?: unknown })?.headers,
      error: (error as { error?: unknown })?.error,
      body: (error as { body?: unknown })?.body,
      raw: rawError
    };

    this.log(
      `API failure details:\n${clipBlock(JSON.stringify(sanitizeForLog(detail), null, 2), 12000)}`,
      "error",
      "api"
    );
  }

  private createClient(provider: AgentProvider, apiKey: string, baseUrl?: string): OpenAI {
    if (provider === "gemini") {
      return new OpenAI({
        apiKey,
        baseURL: GEMINI_BASE_URL,
        defaultHeaders: {
          "x-goog-api-client": "windows-computer-agent/0.1.0"
        }
      });
    }

    if (provider === "openai-compatible") {
      if (!baseUrl?.trim()) {
        throw new Error("An OpenAI-compatible base URL is required.");
      }

      return new OpenAI({
        apiKey,
        baseURL: normalizeBaseUrl(baseUrl)
      });
    }

    return new OpenAI({ apiKey });
  }

  private initializeAutomation(backend: AgentRunRequest["automationBackend"]): void {
    if (backend === "packages") {
      this.automation = new PackageWindowsAutomation((details) =>
        this.logPackageExecution(details)
      );
      return;
    }

    this.automation = new WindowsAutomation((details) =>
      this.logPowerShellExecution(details)
    );
  }

  private screenshotToResponsesInput(message: string, screenshot: ScreenshotPayload): ResponseInputItem {
    return {
      role: "user",
      content: [
        {
          type: "input_text",
          text: `${message}\nScreenshot metadata: ${JSON.stringify({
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
          })}`
        },
        {
          type: "input_image",
          image_url: screenshot.dataUrl,
          detail: "high"
        }
      ]
    };
  }

  private screenshotToChatMessage(message: string, screenshot: ScreenshotPayload): Record<string, unknown> {
    return {
      role: "user",
      content: [
        {
          type: "text",
          text: `${message}\nScreenshot metadata: ${JSON.stringify({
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
          })}`
        },
        {
          type: "image_url",
          image_url: {
            url: screenshot.dataUrl
          }
        }
      ]
    };
  }

  private buildResponsesTools(
    enabledTools: AgentToolName[],
    allowWebSearch: boolean
  ): Array<Record<string, unknown>> {
    const tools: Array<Record<string, unknown>> = enabledToolDefinitions(enabledTools).map((tool) => ({
      type: "function",
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters
    }));

    if (allowWebSearch) {
      tools.push({ type: "web_search" });
    }

    return tools;
  }

  private buildChatTools(enabledTools: AgentToolName[]): Array<Record<string, unknown>> {
    return enabledToolDefinitions(enabledTools).map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters
      }
    }));
  }

  private emitResponsesObservations(response: any): void {
    const outputText = typeof response.output_text === "string" ? response.output_text.trim() : "";

    if (outputText) {
      this.log(`Model: ${outputText}`, "info", "model");
    }

    const outputs = Array.isArray(response.output) ? response.output : [];
    for (const item of outputs) {
      if (item?.type === "reasoning" && Array.isArray(item.summary)) {
        const summary = item.summary
          .map((entry: { text?: string }) => entry?.text?.trim())
          .filter(Boolean)
          .join(" ");

        if (summary) {
          this.log(`Reasoning summary: ${summary}`, "info", "model");
        }
      }

      if (item?.type === "web_search_call") {
        const action = item.action as
          | { query?: string; sources?: Array<{ title?: string; url?: string }> }
          | undefined;
        const query = action?.query?.trim();

        if (query) {
          this.log(`Web search: ${query}`, "info", "api");
        } else {
          this.log("Web search used for extra context.", "info", "api");
        }

        const sources = action?.sources ?? [];
        for (const source of sources.slice(0, 5)) {
          if (source?.title && source?.url) {
            this.log(`Source: ${source.title} (${source.url})`, "info", "api");
          }
        }
      }
    }
  }

  private async executeTool(
    call: any,
    enabledToolSet: Set<AgentToolName>
  ): Promise<ToolExecutionResult> {
    const automation = this.getAutomation();
    const name = requireString(call.name, "name");
    const args = parseArguments(typeof call.arguments === "string" ? call.arguments : "{}");

    this.log(`Tool: ${name}`, "info", "tool");
    this.log(`Tool arguments: ${JSON.stringify(args)}`, "info", "tool");
    this.assertNotAborted();

    if (!enabledToolSet.has(name as AgentToolName)) {
      throw new Error(`Tool "${name}" is disabled for this run.`);
    }

    switch (name) {
      case "capture_screen": {
        const screenshot = await automation.captureScreen();
        this.emitEvent({ type: "screenshot", screenshot });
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

      case "discover_apps": {
        const query = requireString(args.query, "query");
        const matches = await automation.discoverApps(query);
        return { output: { query, matches } };
      }

      case "launch_app": {
        const query = requireString(args.query, "query");
        const launch = asRecord(await automation.launchApp(query));
        const screenshot = await automation.captureScreen();
        this.emitEvent({ type: "screenshot", screenshot });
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
        return { output: { ...result, relativeX: x, relativeY: y } };
      }

      case "mouse_move": {
        const x = requireNumber(args.x, "x");
        const y = requireNumber(args.y, "y");
        const result = asRecord(await automation.mouseMove(x, y));
        return { output: { ...result, relativeX: x, relativeY: y } };
      }

      case "mouse_drag": {
        const endX = requireNumber(args.endX, "endX");
        const endY = requireNumber(args.endY, "endY");
        const startX = optionalNumber(args.startX);
        const startY = optionalNumber(args.startY);
        const result = asRecord(await automation.mouseDrag(endX, endY, startX, startY));
        return { output: { ...result, relativeEndX: endX, relativeEndY: endY } };
      }

      case "mouse_scroll": {
        const notches = requireNumber(args.notches, "notches");
        const x = optionalNumber(args.x);
        const y = optionalNumber(args.y);
        const result = asRecord(await automation.mouseScroll(notches, x, y));
        return { output: { ...result, notches } };
      }

      case "keyboard_type": {
        const text = requireString(args.text, "text");
        const result = asRecord(await automation.keyboardType(text));
        return { output: { ...result, characters: text.length } };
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
        return { output: { ...result, keys } };
      }

      case "wait": {
        const ms = requireNumber(args.ms, "ms");
        const boundedMs = Math.max(50, Math.min(ms, 10000));
        await delay(boundedMs);
        return { output: { ok: true, waitedMs: boundedMs } };
      }

      default:
        throw new Error(`Unknown tool "${name}".`);
    }
  }

  private async runWithResponses(
    client: OpenAI,
    request: AgentRunRequest,
    initialScreenshot: ScreenshotPayload,
    allowHostedWebSearch: boolean
  ): Promise<void> {
    const enabledToolSet = new Set<AgentToolName>(request.enabledTools);
    const tools = this.buildResponsesTools(request.enabledTools, allowHostedWebSearch);
    const initialInput: ResponseInputItem[] = [
      this.screenshotToResponsesInput(
        `User task: ${request.task}\nYou are seeing the current Windows desktop before you take action.`,
        initialScreenshot
      )
    ];

    const initialRequestBody = {
      model: request.model,
      instructions: buildSystemPrompt(allowHostedWebSearch),
      input: initialInput,
      tools,
      tool_choice: "auto",
      include: allowHostedWebSearch ? ["web_search_call.action.sources"] : undefined
    } as Record<string, unknown>;

    if (request.provider === "openai") {
      initialRequestBody.reasoning = { effort: "medium" };
    }

    this.logApiRequest("OpenAI /responses (initial)", initialRequestBody);

    let response = await client.responses.create(initialRequestBody as any);

    for (let turn = 1; turn <= request.maxTurns; turn += 1) {
      this.assertNotAborted();
      this.emitEvent({
        type: "status",
        status: "running",
        message: `Running step ${turn} of ${request.maxTurns}...`
      });

      this.emitResponsesObservations(response);

      const toolCalls = (
        (Array.isArray(response.output) ? response.output : []).filter(
          (item: any) => item?.type === "function_call"
        ) as any[]
      );

      if (toolCalls.length === 0) {
        const finalMessage =
          typeof response.output_text === "string" && response.output_text.trim()
            ? response.output_text.trim()
            : "The agent finished without a final message.";

        this.emitEvent({
          type: "status",
          status: "completed",
          message: "Task finished."
        });
        this.emitEvent({
          type: "final",
          success: true,
          message: finalMessage
        });
        return;
      }

      const nextInput: ResponseInputItem[] = [];

      for (const toolCall of toolCalls) {
        const result = await this.executeTool(toolCall, enabledToolSet);
        nextInput.push({
          type: "function_call_output",
          call_id: toolCall.call_id,
          output: JSON.stringify(result.output)
        });

        if (result.screenshot) {
          nextInput.push(
            this.screenshotToResponsesInput(
              `Fresh screenshot after ${toolCall.name}.`,
              result.screenshot
            )
          );
        }
      }

      const followUpRequestBody = {
        model: request.model,
        previous_response_id: response.id,
        input: nextInput,
        tools,
        tool_choice: "auto",
        include: allowHostedWebSearch ? ["web_search_call.action.sources"] : undefined
      } as Record<string, unknown>;

      if (request.provider === "openai") {
        followUpRequestBody.reasoning = { effort: "medium" };
      }

      this.logApiRequest("OpenAI /responses (follow-up)", followUpRequestBody);

      response = await client.responses.create(followUpRequestBody as any);
    }

    throw new Error(`The agent reached the max turn limit (${request.maxTurns}) before finishing.`);
  }

  private async runWithChatCompletions(
    client: OpenAI,
    request: AgentRunRequest,
    initialScreenshot: ScreenshotPayload,
    providerLabel: string
  ): Promise<void> {
    const enabledToolSet = new Set<AgentToolName>(request.enabledTools);
    const tools = this.buildChatTools(request.enabledTools);
    const messages: Array<Record<string, unknown>> = [
      {
        role: "system",
        content: buildSystemPrompt(false)
      },
      this.screenshotToChatMessage(
        `User task: ${request.task}\nYou are seeing the current Windows desktop before you take action.`,
        initialScreenshot
      )
    ];

    if (request.allowWebSearch) {
      this.log(
        `${providerLabel} is using Chat Completions compatibility mode. Built-in hosted web search is not wired in this path yet, so the run will rely on screenshots and local tools.`,
        "warn",
        "api"
      );
    }

    for (let turn = 1; turn <= request.maxTurns; turn += 1) {
      this.assertNotAborted();
      this.emitEvent({
        type: "status",
        status: "running",
        message: `Running step ${turn} of ${request.maxTurns}...`
      });

      const requestBody = {
        model: request.model,
        messages,
        tools,
        tool_choice: "auto"
      } as Record<string, unknown>;

      this.logApiRequest(`${providerLabel} /chat/completions`, requestBody);

      const completion = await client.chat.completions.create(requestBody as any);

      const message = completion.choices?.[0]?.message;
      if (!message) {
        throw new Error("Gemini returned no assistant message.");
      }

      const assistantText = normalizeAssistantText(message.content);
      if (assistantText) {
        this.log(`Model: ${assistantText}`, "info", "model");
      }

      const rawToolCalls = Array.isArray(message.tool_calls)
        ? message.tool_calls.filter((toolCall: any) => toolCall?.type === "function")
        : [];
      const toolCalls = rawToolCalls.filter((toolCall: any) =>
        enabledToolSet.has(toolCall?.function?.name as AgentToolName)
      );
      const invalidToolCalls = rawToolCalls.filter(
        (toolCall: any) => !enabledToolSet.has(toolCall?.function?.name as AgentToolName)
      );

      const assistantMessage: Record<string, unknown> = {
        role: "assistant",
        content: message.content ?? null
      };

      if (toolCalls.length > 0) {
        assistantMessage.tool_calls = toolCalls;
      }

      messages.push(assistantMessage);

      if (invalidToolCalls.length > 0) {
        const invalidNames = invalidToolCalls
          .map((toolCall: any) => toolCall?.function?.name)
          .filter(Boolean)
          .join(", ");
        this.log(
          `Model attempted disabled tools: ${invalidNames}. They were not sent back to the API.`,
          "warn",
          "tool"
        );
      }

      if (toolCalls.length === 0 && invalidToolCalls.length > 0) {
        messages.push({
          role: "user",
          content: `Those tool calls are disabled for this run. Only use these tools: ${request.enabledTools.join(", ")}.`
        });
        continue;
      }

      if (toolCalls.length === 0) {
        const finalMessage = assistantText || "The agent finished without a final message.";
        this.emitEvent({
          type: "status",
          status: "completed",
          message: "Task finished."
        });
        this.emitEvent({
          type: "final",
          success: true,
          message: finalMessage
        });
        return;
      }

      for (const toolCall of toolCalls) {
        const result = await this.executeTool({
          name: toolCall.function?.name,
          arguments: toolCall.function?.arguments,
          call_id: toolCall.id
        }, enabledToolSet);

        messages.push({
          role: "tool",
          tool_call_id: toolCall.id,
          content: JSON.stringify(result.output)
        });

        if (result.screenshot) {
          messages.push(
            this.screenshotToChatMessage(
              `Fresh screenshot after ${toolCall.function?.name ?? "tool"}.`,
              result.screenshot
            )
          );
        }
      }
    }

    throw new Error(`The agent reached the max turn limit (${request.maxTurns}) before finishing.`);
  }

  async run(request: AgentRunRequest): Promise<void> {
    if (this.running) {
      throw new Error("The agent is already running.");
    }

    this.running = true;
    this.emitEvent({
      type: "status",
      status: "running",
      message: "Capturing the desktop and starting the agent..."
    });

    try {
      const provider = request.provider ?? "openai";
      const automationBackend = request.automationBackend ?? "powershell";
      const envApiKey =
        provider === "gemini"
          ? process.env.GEMINI_API_KEY
          : provider === "openai-compatible"
            ? process.env.OPENAI_COMPATIBLE_API_KEY ?? process.env.XAI_API_KEY
            : process.env.OPENAI_API_KEY;
      const apiKey = request.apiKey?.trim() || envApiKey;
      const configuredBaseUrl =
        provider === "openai-compatible"
          ? request.baseUrl?.trim() ||
            process.env.OPENAI_COMPATIBLE_BASE_URL ||
            process.env.XAI_BASE_URL ||
            DEFAULT_COMPATIBLE_BASE_URL
          : undefined;

      if (!apiKey) {
        throw new Error(
          provider === "gemini"
            ? "GEMINI_API_KEY is missing. Add it to the UI or your environment."
            : provider === "openai-compatible"
              ? "An API key is required for OpenAI-compatible mode. Add it to the UI or set OPENAI_COMPATIBLE_API_KEY or XAI_API_KEY."
              : "OPENAI_API_KEY is missing. Add it to the UI or your environment."
        );
      }

      this.assertNotAborted();
      this.initializeAutomation(automationBackend);
      const client = this.createClient(provider, apiKey, configuredBaseUrl);
      const allowHostedWebSearch = request.allowWebSearch && provider === "openai";
      const enabledTools = request.enabledTools?.length
        ? request.enabledTools
        : TOOL_DEFINITIONS.map((tool) => tool.name);
      request.enabledTools = enabledTools;
      this.log(`Automation backend: ${automationBackend}`, "info", "backend");
      this.log(`Provider: ${provider}`, "info", "system");
      this.log(`Model: ${request.model}`, "info", "model");
      this.log(`Enabled tools: ${enabledTools.join(", ") || "(none)"}`, "info", "tool");
      if (provider === "gemini") {
        this.log(`Gemini base URL: ${GEMINI_BASE_URL}`, "info", "api");
      } else if (provider === "openai-compatible") {
        this.log(`OpenAI-compatible base URL: ${configuredBaseUrl}`, "info", "api");
        if (request.allowWebSearch && !allowHostedWebSearch) {
          this.log(
            "Hosted web search is disabled for custom OpenAI-compatible mode in this app. It will rely on screenshots and local tools instead.",
            "warn",
            "api"
          );
        }
      }

      this.log("Tool: capture_screen (initial desktop snapshot)", "info", "tool");
      const initialScreenshot = await this.getAutomation().captureScreen();
      this.emitEvent({ type: "screenshot", screenshot: initialScreenshot });

      if (provider === "gemini") {
        await this.runWithChatCompletions(client, request, initialScreenshot, "Gemini");
      } else if (provider === "openai-compatible") {
        await this.runWithChatCompletions(
          client,
          request,
          initialScreenshot,
          "OpenAI-compatible"
        );
      } else {
        await this.runWithResponses(client, request, initialScreenshot, allowHostedWebSearch);
      }
    } catch (error) {
      if (error instanceof PowerShellExecutionError) {
        this.logPowerShellFailure(error);
      } else if (error instanceof PackageHelperExecutionError) {
        this.logPackageFailure(error);
      } else {
        this.logApiFailure(error);
      }

      const message = normalizeError(error);
      const stopped = this.abortController.signal.aborted;

      this.emitEvent({
        type: "status",
        status: stopped ? "stopped" : "failed",
        message
      });
      this.emitEvent({
        type: "final",
        success: false,
        message
      });
    } finally {
      this.running = false;
      this.automation = null;
    }
  }
}
