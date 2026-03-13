import { DEFAULT_MODELS, FALLBACK_MODELS } from "../../shared/models";
import type {
  AgentDesktopApi,
  AgentEvent,
  AgentModelCatalog,
  AgentModelCatalogRequest,
  AgentProvider,
  AgentRunRequest,
  ScreenshotPayload
} from "../../shared/types";
import type { AgentBridge } from "./types";

const previewListeners = new Set<(event: AgentEvent) => void>();
const previewTimers = new Set<number>();
let previewRunning = false;

function emit(event: AgentEvent): void {
  for (const listener of previewListeners) {
    listener(event);
  }
}

function clearPreviewTimers(): void {
  for (const timer of previewTimers) {
    window.clearTimeout(timer);
  }

  previewTimers.clear();
}

function schedule(callback: () => void, delayMs: number): void {
  const timer = window.setTimeout(() => {
    previewTimers.delete(timer);
    callback();
  }, delayMs);

  previewTimers.add(timer);
}

function previewCatalog(
  provider: AgentProvider,
  request: AgentModelCatalogRequest
): AgentModelCatalog {
  const sourceMessage =
    request.provider === "openai-compatible"
      ? "Browser preview mode is using the curated OpenAI-compatible model list."
      : "Browser preview mode is using the curated model list bundled with this app.";

  return {
    provider,
    defaultModel: DEFAULT_MODELS[provider],
    models: FALLBACK_MODELS[provider].map((modelId) => ({
      id: modelId,
      label: modelId
    })),
    source: "fallback",
    message: sourceMessage
  };
}

function previewScreenshot(task: string): ScreenshotPayload {
  const label = task.trim() || "Windows Computer Agent";
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900" viewBox="0 0 1440 900">
      <defs>
        <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#f5e7cc" />
          <stop offset="55%" stop-color="#e3bf95" />
          <stop offset="100%" stop-color="#c86a3a" />
        </linearGradient>
      </defs>
      <rect width="1440" height="900" fill="url(#bg)" rx="28" />
      <rect x="64" y="72" width="1312" height="756" rx="28" fill="rgba(255,248,235,0.88)" stroke="rgba(67,40,19,0.12)" />
      <text x="120" y="170" font-family="Segoe UI, sans-serif" font-size="28" font-weight="700" fill="#8d3412">Browser Preview</text>
      <text x="120" y="230" font-family="Segoe UI, sans-serif" font-size="54" font-weight="700" fill="#1f1912">React Web UI Ready</text>
      <text x="120" y="302" font-family="Segoe UI, sans-serif" font-size="26" fill="#625544">The UI is running in a browser without the Electron desktop bridge.</text>
      <text x="120" y="360" font-family="Segoe UI, sans-serif" font-size="22" fill="#625544">Requested task:</text>
      <foreignObject x="120" y="388" width="1180" height="200">
        <div xmlns="http://www.w3.org/1999/xhtml" style="font-family:Segoe UI,sans-serif;font-size:28px;font-weight:700;color:#1f1912;line-height:1.35;">
          ${label
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")}
        </div>
      </foreignObject>
      <rect x="120" y="650" width="500" height="108" rx="20" fill="rgba(200,91,47,0.12)" stroke="rgba(141,52,18,0.18)" />
      <text x="152" y="694" font-family="Segoe UI, sans-serif" font-size="20" font-weight="700" fill="#8d3412">Next step</text>
      <text x="152" y="730" font-family="Segoe UI, sans-serif" font-size="18" fill="#625544">Open the Electron shell to connect the live desktop tools.</text>
    </svg>
  `.trim();

  return {
    dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    path: "browser-preview.svg",
    width: 1440,
    height: 900,
    left: 0,
    top: 0,
    mouseX: 720,
    mouseY: 450,
    relativeMouseX: 720,
    relativeMouseY: 450,
    activeWindowTitle: "Browser Preview",
    capturedAt: new Date().toISOString()
  };
}

const browserPreviewApi: AgentDesktopApi = {
  async start(request: AgentRunRequest): Promise<void> {
    if (previewRunning) {
      throw new Error("A preview run is already active.");
    }

    previewRunning = true;
    emit({
      type: "status",
      status: "running",
      message: "Browser preview mode started. Simulating the run timeline."
    });
    emit({
      type: "log",
      level: "warn",
      category: "system",
      message:
        "The React web UI is live, but the browser preview does not have access to the desktop automation bridge."
    });
    emit({
      type: "log",
      level: "info",
      category: "model",
      message: `Preview request queued with provider "${request.provider}" and model "${request.model}".`
    });

    schedule(() => {
      emit({
        type: "screenshot",
        screenshot: previewScreenshot(request.task)
      });
    }, 160);

    schedule(() => {
      emit({
        type: "log",
        level: "warn",
        category: "backend",
        message:
          "To execute real mouse, keyboard, and screenshot tools, load this React UI through the Electron app or provide a window.agentApi bridge from your own host shell."
      });
    }, 260);

    schedule(() => {
      previewRunning = false;
      emit({
        type: "status",
        status: "failed",
        message: "Preview mode cannot drive the local desktop."
      });
      emit({
        type: "final",
        success: false,
        message:
          "The browser UI is ready, but this preview cannot control Windows directly. Open the Electron app to use the real desktop agent, or attach a custom browser host that exposes window.agentApi."
      });
    }, 520);
  },

  async stop(): Promise<void> {
    if (!previewRunning) {
      return;
    }

    clearPreviewTimers();
    previewRunning = false;
    emit({
      type: "status",
      status: "stopped",
      message: "Preview run stopped."
    });
    emit({
      type: "final",
      success: false,
      message: "The browser preview run was stopped before completion."
    });
  },

  async listModels(request: AgentModelCatalogRequest): Promise<AgentModelCatalog> {
    const provider = request.provider ?? "openai";
    return previewCatalog(provider, request);
  },

  onEvent(listener: (event: AgentEvent) => void): () => void {
    previewListeners.add(listener);
    return () => {
      previewListeners.delete(listener);
    };
  }
};

export function getAgentBridge(): AgentBridge {
  if (typeof window !== "undefined" && window.agentApi) {
    return {
      api: window.agentApi,
      mode: "desktop"
    };
  }

  return {
    api: browserPreviewApi,
    mode: "browser-preview"
  };
}
