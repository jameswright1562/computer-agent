import { DEFAULT_MODELS, FALLBACK_MODELS } from "./models";
import type {
  AgentDesktopApi,
  AgentEvent,
  AgentModelCatalog,
  AgentModelCatalogRequest,
  AgentProvider,
  AgentRunRequest,
  ChatGptOAuthOpenTarget,
  ChatGptOAuthStatus,
  ScreenshotPayload
} from "../types/agent";
import type { AgentBridge } from "../types/ui";

declare global {
  interface Window {
    agentApi?: AgentDesktopApi;
  }
}

const previewListeners = new Set<(event: AgentEvent) => void>();
const previewTimers = new Set<number>();
let previewRunning = false;

function emitPreview(event: AgentEvent): void {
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

function schedulePreview(callback: () => void, delayMs: number): void {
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
      <text x="120" y="302" font-family="Segoe UI, sans-serif" font-size="26" fill="#625544">The UI is running without a local desktop-control server.</text>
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
      <text x="152" y="730" font-family="Segoe UI, sans-serif" font-size="18" fill="#625544">Run npm run web to connect the browser UI to the desktop controller.</text>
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

const browserPreviewOAuthStatus: ChatGptOAuthStatus = {
  available: false,
  configured: false,
  running: false,
  managedByApp: false,
  flowPath: "",
  envPath: "",
  readmePath: "",
  issuerBaseUrl: "",
  healthUrl: "",
  metadataUrl: "",
  port: 5050,
  configError:
    "ChatGPT OAuth controls are only available in the desktop app or the localhost browser-control server."
};

const browserPreviewApi: AgentDesktopApi = {
  async start(request: AgentRunRequest): Promise<void> {
    if (previewRunning) {
      throw new Error("A preview run is already active.");
    }

    previewRunning = true;
    emitPreview({
      type: "status",
      status: "running",
      message: "Browser preview mode started. Simulating the run timeline."
    });
    emitPreview({
      type: "log",
      level: "warn",
      category: "system",
      message:
        "The React web UI is live, but it is not connected to a localhost desktop-control server."
    });

    schedulePreview(() => {
      emitPreview({
        type: "screenshot",
        screenshot: previewScreenshot(request.task)
      });
    }, 160);

    schedulePreview(() => {
      previewRunning = false;
      emitPreview({
        type: "status",
        status: "failed",
        message: "Preview mode cannot drive the local desktop."
      });
      emitPreview({
        type: "final",
        success: false,
        message:
          "This browser page is not connected to the local desktop-control server. Run npm run web and open the localhost URL it prints."
      });
    }, 520);
  },

  async stop(): Promise<void> {
    if (!previewRunning) {
      return;
    }

    clearPreviewTimers();
    previewRunning = false;
    emitPreview({
      type: "status",
      status: "stopped",
      message: "Preview run stopped."
    });
    emitPreview({
      type: "final",
      success: false,
      message: "The browser preview run was stopped before completion."
    });
  },

  async listModels(request: AgentModelCatalogRequest): Promise<AgentModelCatalog> {
    const provider = request.provider ?? "openai";
    return previewCatalog(provider, request);
  },

  async getChatGptOAuthStatus(): Promise<ChatGptOAuthStatus> {
    return browserPreviewOAuthStatus;
  },

  async startChatGptOAuthServer(): Promise<ChatGptOAuthStatus> {
    throw new Error(
      browserPreviewOAuthStatus.configError ||
        "ChatGPT OAuth controls are not available in browser preview mode."
    );
  },

  async stopChatGptOAuthServer(): Promise<ChatGptOAuthStatus> {
    return browserPreviewOAuthStatus;
  },

  async openChatGptOAuth(_target: ChatGptOAuthOpenTarget): Promise<void> {
    throw new Error(
      browserPreviewOAuthStatus.configError ||
        "ChatGPT OAuth controls are not available in browser preview mode."
    );
  },

  onEvent(listener: (event: AgentEvent) => void): () => void {
    previewListeners.add(listener);
    return () => {
      previewListeners.delete(listener);
    };
  }
};

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {})
    }
  });

  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`.trim();
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload?.error) {
        message = payload.error;
      }
    } catch {
      // Ignore JSON parse failures and use the HTTP status text instead.
    }
    throw new Error(message);
  }

  return (await response.json()) as T;
}

function createHttpBridge(baseUrl: string): AgentBridge {
  const normalizedBaseUrl = baseUrl.replace(/\/+$/, "");
  const api: AgentDesktopApi = {
    async start(request: AgentRunRequest): Promise<void> {
      await requestJson<{ ok: boolean }>(`${normalizedBaseUrl}/api/start`, {
        method: "POST",
        body: JSON.stringify(request)
      });
    },

    async stop(): Promise<void> {
      await requestJson<{ ok: boolean }>(`${normalizedBaseUrl}/api/stop`, {
        method: "POST",
        body: JSON.stringify({})
      });
    },

    async listModels(request: AgentModelCatalogRequest): Promise<AgentModelCatalog> {
      return await requestJson<AgentModelCatalog>(`${normalizedBaseUrl}/api/list-models`, {
        method: "POST",
        body: JSON.stringify(request)
      });
    },

    async getChatGptOAuthStatus(): Promise<ChatGptOAuthStatus> {
      return await requestJson<ChatGptOAuthStatus>(
        `${normalizedBaseUrl}/api/chatgpt-oauth/status`
      );
    },

    async startChatGptOAuthServer(): Promise<ChatGptOAuthStatus> {
      return await requestJson<ChatGptOAuthStatus>(
        `${normalizedBaseUrl}/api/chatgpt-oauth/start`,
        {
          method: "POST",
          body: JSON.stringify({})
        }
      );
    },

    async stopChatGptOAuthServer(): Promise<ChatGptOAuthStatus> {
      return await requestJson<ChatGptOAuthStatus>(`${normalizedBaseUrl}/api/chatgpt-oauth/stop`, {
        method: "POST",
        body: JSON.stringify({})
      });
    },

    async openChatGptOAuth(target: ChatGptOAuthOpenTarget): Promise<void> {
      await requestJson<{ ok: boolean }>(`${normalizedBaseUrl}/api/chatgpt-oauth/open`, {
        method: "POST",
        body: JSON.stringify({ target })
      });
    },

    onEvent(listener: (event: AgentEvent) => void): () => void {
      const eventSource = new EventSource(`${normalizedBaseUrl}/api/events`);
      const handler = (event: MessageEvent<string>) => {
        try {
          listener(JSON.parse(event.data) as AgentEvent);
        } catch {
          // Ignore malformed event payloads instead of crashing the UI stream.
        }
      };

      eventSource.addEventListener("message", handler as EventListener);
      return () => {
        eventSource.removeEventListener("message", handler as EventListener);
        eventSource.close();
      };
    }
  };

  return {
    api,
    mode: "browser-server"
  };
}

export function getAgentBridge(): AgentBridge {
  if (typeof window !== "undefined" && window.agentApi) {
    return {
      api: window.agentApi,
      mode: "desktop"
    };
  }

  if (
    typeof window !== "undefined" &&
    (window.location.protocol === "http:" || window.location.protocol === "https:")
  ) {
    return createHttpBridge(window.location.origin);
  }

  return {
    api: browserPreviewApi,
    mode: "browser-preview"
  };
}
