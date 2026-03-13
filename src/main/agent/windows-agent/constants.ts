import type { AgentToolName } from "../../../shared/types";
import type { ToolDefinition } from "./types";

export const GEMINI_BASE_URL =
  "https://generativelanguage.googleapis.com/v1beta/openai/";
export const DEFAULT_COMPATIBLE_BASE_URL = "https://api.x.ai/v1";
export const MODEL_DISCOVERY_TIMEOUT_MS = 15000;
export const MODEL_DISCOVERY_EXCLUDE_PATTERNS = [
  /embedding/i,
  /rerank/i,
  /moderation/i,
  /whisper/i,
  /tts/i,
  /speech/i,
  /transcri/i,
  /dall-e/i,
  /^gpt-image-/i
];

export const KEY_CODES: Record<string, number> = {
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

export const TOOL_DEFINITIONS: ToolDefinition[] = [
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
    name: "run_shell_command",
    description:
      "Execute a Windows terminal command directly. Prefer this for npm, bun, pip, git, file-system, and developer setup tasks instead of clicking around the UI.",
    parameters: {
      type: "object",
      properties: {
        command: {
          type: "string",
          description: "The exact command to run."
        },
        shell: {
          type: "string",
          enum: ["powershell", "cmd"],
          description: "Optional shell. Defaults to powershell."
        },
        workingDirectory: {
          type: "string",
          description: "Optional working directory. Defaults to the app working directory."
        },
        timeoutMs: {
          type: "number",
          description: "Optional timeout in milliseconds. Defaults to 120000."
        }
      },
      required: ["command"],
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

export const AUTO_SCREENSHOT_TOOLS = new Set<AgentToolName>([
  "launch_app",
  "mouse_click",
  "mouse_move",
  "mouse_drag",
  "mouse_scroll",
  "keyboard_type",
  "keyboard_shortcut",
  "wait"
]);
