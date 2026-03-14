import type {
  AgentDesktopApi,
  AgentLogCategory,
  AgentProvider,
  AgentStatus,
  AgentToolName,
  AutomationBackend,
  ChatGptOAuthStatus,
  ScreenshotPayload
} from "../../shared/types";

export interface StoredSettings {
  settingsVersion: number;
  apiKey: string;
  provider: AgentProvider;
  automationBackend: AutomationBackend;
  baseUrl: string;
  enabledTools: AgentToolName[];
  model: string;
  maxTurns: number;
  allowWebSearch: boolean;
  timeLineCategories: Set<AgentLogCategory>;
}

export interface TimelineEntry {
  id: string;
  category: AgentLogCategory;
  tone: "info" | "warn" | "error";
  message: string;
  timeLabel: string;
}

export interface AgentBridge {
  api: AgentDesktopApi;
  mode: "desktop" | "browser-server" | "browser-preview";
}

export interface ScreenshotCardState {
  screenshot: ScreenshotPayload | null;
  status: AgentStatus;
  statusMessage: string;
}

export interface OAuthCardState {
  status: ChatGptOAuthStatus | null;
  action: "start" | "stop" | "open" | "refresh" | null;
}
