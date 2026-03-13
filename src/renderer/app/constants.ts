import type { AgentLogCategory, AgentToolName } from "../../shared/types";

export const STORAGE_KEY = "windows-computer-agent.settings";
export const SETTINGS_VERSION = 2;
export const DEFAULT_COMPATIBLE_BASE_URL = "https://api.x.ai/v1";
export const CUSTOM_MODEL_VALUE = "__custom_model__";

export const TIMELINE_CATEGORIES: Array<{
  id: AgentLogCategory;
  label: string;
}> = [
  { id: "status", label: "Status" },
  { id: "tool", label: "Tools" },
  { id: "api", label: "API" },
  { id: "model", label: "Model" },
  { id: "powershell", label: "PowerShell" },
  { id: "backend", label: "Backend" },
  { id: "screenshot", label: "Screenshots" },
  { id: "system", label: "System" },
  { id: "final", label: "Final" }
];

export const TOOL_OPTIONS: Array<{
  id: AgentToolName;
  label: string;
  description: string;
}> = [
  { id: "capture_screen", label: "Capture screen", description: "Take a fresh desktop screenshot." },
  { id: "active_window", label: "Active window", description: "Read the foreground window title." },
  { id: "current_mouse_position", label: "Mouse position", description: "Read absolute and relative cursor coordinates." },
  { id: "run_shell_command", label: "Run shell command", description: "Execute PowerShell or CMD commands directly." },
  { id: "discover_apps", label: "Discover apps", description: "Search installed apps and shortcuts." },
  { id: "launch_app", label: "Launch app", description: "Open an app by name, app id, or path." },
  { id: "mouse_click", label: "Mouse click", description: "Move and click at screenshot-relative coordinates." },
  { id: "mouse_move", label: "Mouse move", description: "Move the cursor without clicking." },
  { id: "mouse_drag", label: "Mouse drag", description: "Drag between coordinates." },
  { id: "mouse_scroll", label: "Mouse scroll", description: "Scroll at an optional coordinate." },
  { id: "keyboard_type", label: "Keyboard type", description: "Type arbitrary text." },
  { id: "keyboard_shortcut", label: "Keyboard shortcut", description: "Send modifier and special-key combinations." },
  { id: "wait", label: "Wait", description: "Pause briefly to let the UI update." }
];
