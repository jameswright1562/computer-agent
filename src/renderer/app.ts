import type {
  AgentEvent,
  AgentProvider,
  AgentRunRequest,
  AgentStatus,
  ScreenshotPayload
} from "../shared/types";

const STORAGE_KEY = "windows-computer-agent.settings";
const DEFAULT_MODELS: Record<AgentProvider, string> = {
  openai: "gpt-5.4",
  gemini: "gemini-2.5-flash"
};

function mustQuery<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Missing required UI element: ${selector}`);
  }

  return element;
}

const taskInput = mustQuery<HTMLTextAreaElement>("#task-input");
const providerInput = mustQuery<HTMLSelectElement>("#provider-input");
const apiKeyInput = mustQuery<HTMLInputElement>("#api-key-input");
const modelInput = mustQuery<HTMLInputElement>("#model-input");
const maxTurnsInput = mustQuery<HTMLInputElement>("#max-turns-input");
const webSearchInput = mustQuery<HTMLInputElement>("#allow-web-search");
const runButton = mustQuery<HTMLButtonElement>("#run-button");
const stopButton = mustQuery<HTMLButtonElement>("#stop-button");
const statusBadge = mustQuery<HTMLSpanElement>("#status-badge");
const statusText = mustQuery<HTMLParagraphElement>("#status-text");
const logStream = mustQuery<HTMLDivElement>("#log-stream");
const screenshotPreview = mustQuery<HTMLImageElement>("#screenshot-preview");
const screenshotMeta = mustQuery<HTMLDivElement>("#screenshot-meta");
const finalMessage = mustQuery<HTMLDivElement>("#final-message");

interface StoredSettings {
  apiKey: string;
  provider: AgentProvider;
  model: string;
  maxTurns: number;
  allowWebSearch: boolean;
}

function nowLabel(): string {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

function currentProvider(): AgentProvider {
  return providerInput.value === "gemini" ? "gemini" : "openai";
}

function syncProviderUi(previousProvider?: AgentProvider): void {
  const provider = currentProvider();
  apiKeyInput.placeholder = provider === "gemini" ? "AIza..." : "sk-...";

  if (!modelInput.value.trim() || modelInput.value.trim() === DEFAULT_MODELS[previousProvider ?? "openai"]) {
    modelInput.value = DEFAULT_MODELS[provider];
  }
}

function loadSettings(): StoredSettings {
  const fallback: StoredSettings = {
    apiKey: "",
    provider: "openai",
    model: DEFAULT_MODELS.openai,
    maxTurns: 20,
    allowWebSearch: true
  };

  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    return fallback;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<StoredSettings>;
    const provider = parsed.provider === "gemini" ? "gemini" : "openai";

    return {
      apiKey: parsed.apiKey ?? "",
      provider,
      model: parsed.model ?? DEFAULT_MODELS[provider],
      maxTurns: parsed.maxTurns ?? 20,
      allowWebSearch: parsed.allowWebSearch ?? true
    };
  } catch {
    return fallback;
  }
}

function saveSettings(): void {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      apiKey: apiKeyInput.value.trim(),
      provider: currentProvider(),
      model: modelInput.value.trim(),
      maxTurns: Number(maxTurnsInput.value),
      allowWebSearch: webSearchInput.checked
    } satisfies StoredSettings)
  );
}

function setStatus(status: AgentStatus, message: string): void {
  statusBadge.dataset.status = status;
  statusBadge.textContent = status.toUpperCase();
  statusText.textContent = message;
}

function appendLog(message: string, tone: "info" | "warn" | "error" = "info"): void {
  const item = document.createElement("div");
  item.className = `log-item log-${tone}`;
  item.innerHTML = `
    <span class="log-time">${nowLabel()}</span>
    <span class="log-message"></span>
  `;

  const messageNode = item.querySelector<HTMLSpanElement>(".log-message");
  if (messageNode) {
    messageNode.textContent = message;
  }

  logStream.prepend(item);
}

function renderScreenshot(screenshot: ScreenshotPayload): void {
  screenshotPreview.src = screenshot.dataUrl;
  screenshotPreview.alt = `Screenshot captured at ${screenshot.capturedAt}`;
  screenshotMeta.innerHTML = `
    <div><strong>Window</strong> ${screenshot.activeWindowTitle || "Unknown"}</div>
    <div><strong>Bounds</strong> ${screenshot.width} x ${screenshot.height} at (${screenshot.left}, ${screenshot.top})</div>
    <div><strong>Captured</strong> ${new Date(screenshot.capturedAt).toLocaleString()}</div>
  `;
}

function resetRunUi(): void {
  logStream.innerHTML = "";
  finalMessage.textContent = "";
  screenshotPreview.removeAttribute("src");
  screenshotMeta.textContent = "Waiting for the first screenshot.";
}

function applyEvent(event: AgentEvent): void {
  switch (event.type) {
    case "status":
      setStatus(event.status, event.message);
      appendLog(event.message, event.status === "failed" ? "error" : "info");
      if (event.status === "running") {
        runButton.disabled = true;
        stopButton.disabled = false;
      } else {
        runButton.disabled = false;
        stopButton.disabled = true;
      }
      break;

    case "log":
      appendLog(event.message, event.level);
      break;

    case "screenshot":
      renderScreenshot(event.screenshot);
      appendLog(`Screenshot updated from "${event.screenshot.activeWindowTitle || "desktop"}".`);
      break;

    case "final":
      finalMessage.textContent = event.message;
      appendLog(event.message, event.success ? "info" : "error");
      break;
  }
}

function buildRequest(): AgentRunRequest {
  const task = taskInput.value.trim();
  if (!task) {
    throw new Error("Enter a task before starting the agent.");
  }

  return {
    task,
    apiKey: apiKeyInput.value.trim() || undefined,
    provider: currentProvider(),
    model: modelInput.value.trim() || DEFAULT_MODELS[currentProvider()],
    maxTurns: Math.max(1, Math.min(Number(maxTurnsInput.value) || 20, 50)),
    allowWebSearch: webSearchInput.checked
  };
}

const storedSettings = loadSettings();
providerInput.value = storedSettings.provider;
apiKeyInput.value = storedSettings.apiKey;
modelInput.value = storedSettings.model;
maxTurnsInput.value = String(storedSettings.maxTurns);
webSearchInput.checked = storedSettings.allowWebSearch;
syncProviderUi();
setStatus("idle", "Ready for a Windows task.");

window.agentApi.onEvent((event) => {
  applyEvent(event);
});

runButton.addEventListener("click", async () => {
  try {
    saveSettings();
    resetRunUi();
    setStatus("running", "Starting the agent...");
    appendLog(`Agent run requested with provider "${currentProvider()}" and model "${modelInput.value.trim() || DEFAULT_MODELS[currentProvider()]}".`);
    const request = buildRequest();
    await window.agentApi.start(request);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setStatus("failed", message);
    appendLog(message, "error");
  }
});

stopButton.addEventListener("click", async () => {
  stopButton.disabled = true;
  appendLog("Stop requested.", "warn");
  await window.agentApi.stop();
});

providerInput.addEventListener("change", () => {
  const previousProvider = currentProvider() === "gemini" ? "openai" : "gemini";
  syncProviderUi(previousProvider);
  saveSettings();
});

[apiKeyInput, modelInput, maxTurnsInput, webSearchInput].forEach((element) => {
  element.addEventListener("change", saveSettings);
});
