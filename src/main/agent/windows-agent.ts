import OpenAI from "openai";
import type { AgentEvent, AgentRunRequest, ScreenshotPayload } from "../../shared/types";
import { WindowsAutomation } from "../windows/automation";
import { PowerShellExecutionError } from "../windows/powershell";

type ResponseInputItem = Record<string, unknown>;

interface ToolExecutionResult {
  output: Record<string, unknown>;
  screenshot?: ScreenshotPayload;
}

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

const SYSTEM_PROMPT = `
You are a careful Windows computer-use agent operating a real machine.

Use the provided tools to complete the user's task.

Operating rules:
- Prefer launch_app and discover_apps over simulating the Start menu when opening software.
- Coordinate-based tools use pixels relative to the latest screenshot image. The screenshot metadata reports the screen origin for multi-monitor setups.
- After opening an app or changing the screen meaningfully, capture_screen before making further assumptions.
- Take small, verifiable actions. Do not blindly chain risky steps.
- If you are unsure how an app is named, where a UI control lives, or whether the interface changed, use the built-in web_search tool.
- Do not log in, make purchases, accept prompts, delete data, or perform security-sensitive actions unless the user explicitly asked for that exact behavior. If the task requires user credentials or a confirmation boundary, stop and explain what is needed.
- Finish with a short summary of what you completed and what still needs attention, if anything.
`.trim();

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

async function delay(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export class WindowsComputerAgent {
  private readonly automation = new WindowsAutomation();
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

  private log(message: string, level: "info" | "warn" | "error" = "info"): void {
    this.emitEvent({ type: "log", level, message });
  }

  private logPowerShellFailure(error: PowerShellExecutionError): void {
    this.log(`PowerShell failure: ${error.message}`, "error");
    this.log(`PowerShell command: ${error.command}`, "error");

    if (error.exitCode !== null) {
      this.log(`PowerShell exit code: ${error.exitCode}`, "error");
    }

    const script = clipBlock(error.script);
    if (script) {
      this.log(`PowerShell script:\n${script}`, "error");
    }

    const stdout = clipBlock(error.stdout);
    if (stdout) {
      this.log(`PowerShell stdout:\n${stdout}`, "warn");
    }

    const stderr = clipBlock(error.stderr);
    if (stderr) {
      this.log(`PowerShell stderr:\n${stderr}`, "error");
    }
  }

  private screenshotToInput(message: string, screenshot: ScreenshotPayload): ResponseInputItem {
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

  private buildTools(allowWebSearch: boolean): Array<Record<string, unknown>> {
    const tools: Array<Record<string, unknown>> = [
      {
        type: "function",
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
        type: "function",
        name: "active_window",
        description: "Read the current foreground window title.",
        parameters: {
          type: "object",
          properties: {},
          additionalProperties: false
        }
      },
      {
        type: "function",
        name: "discover_apps",
        description:
          "Search installed Windows applications and Start menu shortcuts to find the best launch target for a user request.",
        parameters: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "The application name or phrase to search for, for example Steam or Counter-Strike."
            }
          },
          required: ["query"],
          additionalProperties: false
        }
      },
      {
        type: "function",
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
        type: "function",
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
        type: "function",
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
        type: "function",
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
        type: "function",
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
        type: "function",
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
        type: "function",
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
        type: "function",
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

    if (allowWebSearch) {
      tools.push({ type: "web_search" });
    }

    return tools;
  }

  private emitResponseObservations(response: any): void {
    const outputText = typeof response.output_text === "string" ? response.output_text.trim() : "";

    if (outputText) {
      this.log(`Model: ${outputText}`);
    }

    const outputs = Array.isArray(response.output) ? response.output : [];
    for (const item of outputs) {
      if (item?.type === "reasoning" && Array.isArray(item.summary)) {
        const summary = item.summary
          .map((entry: { text?: string }) => entry?.text?.trim())
          .filter(Boolean)
          .join(" ");

        if (summary) {
          this.log(`Reasoning summary: ${summary}`);
        }
      }

      if (item?.type === "web_search_call") {
        const action = item.action as { query?: string; sources?: Array<{ title?: string; url?: string }> } | undefined;
        const query = action?.query?.trim();

        if (query) {
          this.log(`Web search: ${query}`);
        } else {
          this.log("Web search used for extra context.");
        }

        const sources = action?.sources ?? [];
        for (const source of sources.slice(0, 5)) {
          if (source?.title && source?.url) {
            this.log(`Source: ${source.title} (${source.url})`);
          }
        }
      }
    }
  }

  private async executeTool(call: any): Promise<ToolExecutionResult> {
    const name = requireString(call.name, "name");
    const args = parseArguments(typeof call.arguments === "string" ? call.arguments : "{}");

    this.log(`Tool: ${name}`);
    this.assertNotAborted();

    switch (name) {
      case "capture_screen": {
        const screenshot = await this.automation.captureScreen();
        this.emitEvent({ type: "screenshot", screenshot });
        return {
          output: {
            ok: true,
            path: screenshot.path,
            width: screenshot.width,
            height: screenshot.height,
            left: screenshot.left,
            top: screenshot.top,
            activeWindowTitle: screenshot.activeWindowTitle,
            capturedAt: screenshot.capturedAt
          },
          screenshot
        };
      }

      case "active_window": {
        const title = await this.automation.activeWindow();
        return { output: { title } };
      }

      case "discover_apps": {
        const query = requireString(args.query, "query");
        const matches = await this.automation.discoverApps(query);
        return { output: { query, matches } };
      }

      case "launch_app": {
        const query = requireString(args.query, "query");
        const launch = await this.automation.launchApp(query);
        const screenshot = await this.automation.captureScreen();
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
        const result = await this.automation.mouseClick(x, y, button, clicks);
        return { output: { ...result, relativeX: x, relativeY: y } };
      }

      case "mouse_move": {
        const x = requireNumber(args.x, "x");
        const y = requireNumber(args.y, "y");
        const result = await this.automation.mouseMove(x, y);
        return { output: { ...result, relativeX: x, relativeY: y } };
      }

      case "mouse_drag": {
        const endX = requireNumber(args.endX, "endX");
        const endY = requireNumber(args.endY, "endY");
        const startX = optionalNumber(args.startX);
        const startY = optionalNumber(args.startY);
        const result = await this.automation.mouseDrag(endX, endY, startX, startY);
        return { output: { ...result, relativeEndX: endX, relativeEndY: endY } };
      }

      case "mouse_scroll": {
        const notches = requireNumber(args.notches, "notches");
        const x = optionalNumber(args.x);
        const y = optionalNumber(args.y);
        const result = await this.automation.mouseScroll(notches, x, y);
        return { output: { ...result, notches } };
      }

      case "keyboard_type": {
        const text = requireString(args.text, "text");
        const result = await this.automation.keyboardType(text);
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
            throw new Error(`Unsupported key \"${normalized}\".`);
          }

          return code;
        });

        const result = await this.automation.keyboardShortcut(codes);
        return { output: { ...result, keys } };
      }

      case "wait": {
        const ms = requireNumber(args.ms, "ms");
        const boundedMs = Math.max(50, Math.min(ms, 10000));
        await delay(boundedMs);
        return { output: { ok: true, waitedMs: boundedMs } };
      }

      default:
        throw new Error(`Unknown tool \"${name}\".`);
    }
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
      const apiKey = request.apiKey?.trim() || process.env.OPENAI_API_KEY;
      if (!apiKey) {
        throw new Error("OPENAI_API_KEY is missing. Add it to the UI or your environment.");
      }

      this.assertNotAborted();
      const client = new OpenAI({ apiKey });
      const tools = this.buildTools(request.allowWebSearch);
      const initialScreenshot = await this.automation.captureScreen();
      this.emitEvent({ type: "screenshot", screenshot: initialScreenshot });

      const initialInput: ResponseInputItem[] = [
        this.screenshotToInput(
          `User task: ${request.task}\nYou are seeing the current Windows desktop before you take action.`,
          initialScreenshot
        )
      ];

      let response = await client.responses.create({
        model: request.model,
        instructions: SYSTEM_PROMPT,
        input: initialInput,
        tools,
        tool_choice: "auto",
        include: request.allowWebSearch ? ["web_search_call.action.sources"] : undefined,
        reasoning: { effort: "medium" }
      } as any);

      for (let turn = 1; turn <= request.maxTurns; turn += 1) {
        this.assertNotAborted();
        this.emitEvent({
          type: "status",
          status: "running",
          message: `Running step ${turn} of ${request.maxTurns}...`
        });

        this.emitResponseObservations(response);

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
          const result = await this.executeTool(toolCall);
          nextInput.push({
            type: "function_call_output",
            call_id: toolCall.call_id,
            output: JSON.stringify(result.output)
          });

          if (result.screenshot) {
            nextInput.push(
              this.screenshotToInput(`Fresh screenshot after ${toolCall.name}.`, result.screenshot)
            );
          }
        }

        response = await client.responses.create({
          model: request.model,
          previous_response_id: response.id,
          input: nextInput,
          tools,
          tool_choice: "auto",
          include: request.allowWebSearch ? ["web_search_call.action.sources"] : undefined,
          reasoning: { effort: "medium" }
        } as any);
      }

      throw new Error(
        `The agent reached the max turn limit (${request.maxTurns}) before finishing.`
      );
    } catch (error) {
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
    }
  }
}





