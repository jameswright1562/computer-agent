export type AgentStatus = "idle" | "running" | "completed" | "failed" | "stopped";
export type AgentProvider = "openai" | "gemini";

export interface AgentRunRequest {
  task: string;
  apiKey?: string;
  provider: AgentProvider;
  model: string;
  maxTurns: number;
  allowWebSearch: boolean;
}

export interface ScreenshotPayload {
  dataUrl: string;
  path: string;
  width: number;
  height: number;
  left: number;
  top: number;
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
  onEvent(listener: (event: AgentEvent) => void): () => void;
}
