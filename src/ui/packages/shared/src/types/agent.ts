export type AgentStatus = "idle" | "running" | "completed" | "failed" | "stopped";
export type AgentProvider = "openai" | "codex" | "gemini" | "openai-compatible";
export type AutomationBackend = "powershell" | "packages";
export type AgentToolName =
  | "capture_screen"
  | "active_window"
  | "current_mouse_position"
  | "run_shell_command"
  | "discover_apps"
  | "launch_app"
  | "mouse_click"
  | "mouse_move"
  | "mouse_drag"
  | "mouse_scroll"
  | "keyboard_type"
  | "keyboard_shortcut"
  | "wait";
export type AgentLogCategory =
  | "status"
  | "tool"
  | "api"
  | "model"
  | "powershell"
  | "backend"
  | "screenshot"
  | "system"
  | "final";

export interface AgentRunRequest {
  task: string;
  hostWindowTitle?: string;
  apiKey?: string;
  provider: AgentProvider;
  baseUrl?: string;
  automationBackend: AutomationBackend;
  enabledTools: AgentToolName[];
  model: string;
  maxTurns: number;
  allowWebSearch: boolean;
}

export interface AgentModelCatalogRequest {
  provider: AgentProvider;
  apiKey?: string;
  baseUrl?: string;
}

export interface AgentModelOption {
  id: string;
  label: string;
}

export interface AgentModelCatalog {
  provider: AgentProvider;
  defaultModel: string;
  models: AgentModelOption[];
  source: "live" | "fallback";
  message?: string;
}

export type ChatGptOAuthOpenTarget = "health" | "metadata" | "folder" | "readme";

export interface ChatGptOAuthStatus {
  available: boolean;
  configured: boolean;
  running: boolean;
  managedByApp: boolean;
  flowPath: string;
  envPath: string;
  readmePath: string;
  issuerBaseUrl: string;
  healthUrl: string;
  metadataUrl: string;
  port: number;
  pid?: number;
  configError?: string;
}

export interface ScreenshotPayload {
  dataUrl: string;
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
  capturedAt: string;
}

export type AgentEvent =
  | {
      type: "status";
      status: AgentStatus;
      message: string;
    }
  | {
      type: "log";
      level: "info" | "warn" | "error";
      category: AgentLogCategory;
      message: string;
    }
  | {
      type: "screenshot";
      screenshot: ScreenshotPayload;
    }
  | {
      type: "final";
      success: boolean;
      message: string;
    };

export interface AgentDesktopApi {
  start(request: AgentRunRequest): Promise<void>;
  stop(): Promise<void>;
  listModels(request: AgentModelCatalogRequest): Promise<AgentModelCatalog>;
  getChatGptOAuthStatus(): Promise<ChatGptOAuthStatus>;
  startChatGptOAuthServer(): Promise<ChatGptOAuthStatus>;
  stopChatGptOAuthServer(): Promise<ChatGptOAuthStatus>;
  openChatGptOAuth(target: ChatGptOAuthOpenTarget): Promise<void>;
  onEvent(listener: (event: AgentEvent) => void): () => void;
}
