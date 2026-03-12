import type {
  AgentEvent,
  AgentLogCategory,
  AutomationBackend,
  AgentProvider,
  AgentRunRequest,
  AgentStatus,
  AgentToolName,
  ScreenshotPayload
} from "../shared/types";

const STORAGE_KEY = "windows-computer-agent.settings";
const DEFAULT_MODELS: Record<AgentProvider, string> = {
  openai: "gpt-5.4",
  gemini: "gemini-2.5-flash",
  "openai-compatible": "grok-4-1-fast-reasoning"
};
const DEFAULT_COMPATIBLE_BASE_URL = "https://api.x.ai/v1";
const TIMELINE_CATEGORIES: Array<{ id: AgentLogCategory; label: string }> = [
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
const TOOL_OPTIONS: Array<{ id: AgentToolName; label: string; description: string }> = [
  { id: "capture_screen", label: "Capture screen", description: "Take a fresh desktop screenshot." },
  { id: "active_window", label: "Active window", description: "Read the foreground window title." },
  { id: "current_mouse_position", label: "Mouse position", description: "Read absolute and relative cursor coordinates." },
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

function mustQuery<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Missing required UI element: ${selector}`);
  }

  return element;
}

const taskInput = mustQuery<HTMLTextAreaElement>("#task-input");
const providerInput = mustQuery<HTMLSelectElement>("#provider-input");
const automationBackendInput = mustQuery<HTMLSelectElement>("#automation-backend-input");
const apiKeyInput = mustQuery<HTMLInputElement>("#api-key-input");
const baseUrlField = mustQuery<HTMLLabelElement>("#base-url-field");
const baseUrlInput = mustQuery<HTMLInputElement>("#base-url-input");
const modelInput = mustQuery<HTMLInputElement>("#model-input");
const maxTurnsInput = mustQuery<HTMLInputElement>("#max-turns-input");
const webSearchInput = mustQuery<HTMLInputElement>("#allow-web-search");
const toolToggleList = mustQuery<HTMLDivElement>("#tool-toggle-list");
const runButton = mustQuery<HTMLButtonElement>("#run-button");
const stopButton = mustQuery<HTMLButtonElement>("#stop-button");
const newChatButton = mustQuery<HTMLButtonElement>("#new-chat-button");
const statusBadge = mustQuery<HTMLSpanElement>("#status-badge");
const statusText = mustQuery<HTMLParagraphElement>("#status-text");
const logStream = mustQuery<HTMLDivElement>("#log-stream");
const timelineFilters = mustQuery<HTMLDivElement>("#timeline-filters");
const screenshotPreview = mustQuery<HTMLImageElement>("#screenshot-preview");
const screenshotMeta = mustQuery<HTMLDivElement>("#screenshot-meta");
const finalMessage = mustQuery<HTMLDivElement>("#final-message");

interface StoredSettings {
  apiKey: string;
  provider: AgentProvider;
  automationBackend: AutomationBackend;
  baseUrl: string;
  enabledTools: AgentToolName[];
  model: string;
  maxTurns: number;
  allowWebSearch: boolean;
}

const selectedTimelineCategories = new Set<AgentLogCategory>(
  TIMELINE_CATEGORIES.map((category) => category.id)
);

function nowLabel(): string {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

function currentProvider(): AgentProvider {
  if (providerInput.value === "gemini") {
    return "gemini";
  }

  if (providerInput.value === "openai-compatible") {
    return "openai-compatible";
  }

  return "openai";
}

function normalizeProvider(value: string | undefined): AgentProvider {
  if (value === "gemini") {
    return "gemini";
  }

  if (value === "openai-compatible") {
    return "openai-compatible";
  }

  return "openai";
}

function currentAutomationBackend(): AutomationBackend {
  return automationBackendInput.value === "packages" ? "packages" : "powershell";
}

function normalizeAutomationBackend(value: string | undefined): AutomationBackend {
  return value === "packages" ? "packages" : "powershell";
}

function syncProviderUi(previousProvider?: AgentProvider): void {
  const provider = currentProvider();
  apiKeyInput.placeholder =
    provider === "gemini"
      ? "AIza..."
      : provider === "openai-compatible"
        ? "xai-... or provider key"
        : "sk-...";
  baseUrlField.hidden = provider !== "openai-compatible";

  if (
    provider === "openai-compatible" &&
    (!baseUrlInput.value.trim() ||
      (previousProvider && previousProvider !== "openai-compatible"))
  ) {
    baseUrlInput.value = DEFAULT_COMPATIBLE_BASE_URL;
  }

  if (!modelInput.value.trim() || modelInput.value.trim() === DEFAULT_MODELS[previousProvider ?? "openai"]) {
    modelInput.value = DEFAULT_MODELS[provider];
  }
}

function loadSettings(): StoredSettings {
  const fallback: StoredSettings = {
    apiKey: "",
    provider: "openai",
    automationBackend: "powershell",
    baseUrl: "",
    enabledTools: TOOL_OPTIONS.map((tool) => tool.id),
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
    const provider = normalizeProvider(parsed.provider);

    return {
      apiKey: parsed.apiKey ?? "",
      automationBackend: normalizeAutomationBackend(parsed.automationBackend),
      baseUrl: parsed.baseUrl ?? "",
      enabledTools: Array.isArray(parsed.enabledTools)
        ? parsed.enabledTools.filter((tool): tool is AgentToolName =>
            TOOL_OPTIONS.some((option) => option.id === tool)
          )
        : fallback.enabledTools,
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
      automationBackend: currentAutomationBackend(),
      baseUrl: baseUrlInput.value.trim(),
      enabledTools: selectedEnabledTools(),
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

function selectedEnabledTools(): AgentToolName[] {
  return Array.from(
    toolToggleList.querySelectorAll<HTMLInputElement>('input[type="checkbox"]:checked')
  )
    .map((input) => input.value)
    .filter((value): value is AgentToolName => TOOL_OPTIONS.some((tool) => tool.id === value));
}

function syncTimelineVisibility(): void {
  const items = Array.from(logStream.querySelectorAll<HTMLElement>(".log-item"));
  for (const item of items) {
    const category = (item.dataset.category as AgentLogCategory | undefined) ?? "system";
    item.hidden = !selectedTimelineCategories.has(category);
  }
}

function renderTimelineFilters(): void {
  timelineFilters.innerHTML = "";

  for (const category of TIMELINE_CATEGORIES) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "filter-chip";
    button.dataset.category = category.id;
    button.dataset.active = String(selectedTimelineCategories.has(category.id));
    button.textContent = category.label;
    button.addEventListener("click", () => {
      if (selectedTimelineCategories.has(category.id)) {
        selectedTimelineCategories.delete(category.id);
      } else {
        selectedTimelineCategories.add(category.id);
      }

      button.dataset.active = String(selectedTimelineCategories.has(category.id));
      syncTimelineVisibility();
    });
    timelineFilters.append(button);
  }
}

function renderToolToggles(enabledTools: AgentToolName[]): void {
  toolToggleList.innerHTML = "";

  for (const tool of TOOL_OPTIONS) {
    const label = document.createElement("label");
    label.className = "tool-toggle";
    label.innerHTML = `
      <input type="checkbox" value="${tool.id}" ${enabledTools.includes(tool.id) ? "checked" : ""} />
      <span>
        <strong>${tool.label}</strong>
        <small>${tool.description}</small>
      </span>
    `;
    const checkbox = label.querySelector<HTMLInputElement>('input[type="checkbox"]');
    checkbox?.addEventListener("change", saveSettings);
    toolToggleList.append(label);
  }
}

function appendLog(
  message: string,
  tone: "info" | "warn" | "error" = "info",
  category: AgentLogCategory = "system"
): void {
  const item = document.createElement("div");
  item.className = `log-item log-${tone}`;
  item.dataset.category = category;
  item.innerHTML = `
    <span class="log-time">${nowLabel()}</span>
    <span>
      <span class="log-category">${category}</span>
      <span class="log-message"></span>
    </span>
  `;

  const messageNode = item.querySelector<HTMLSpanElement>(".log-message");
  if (messageNode) {
    messageNode.textContent = message;
  }

  logStream.prepend(item);
  syncTimelineVisibility();
}

function renderScreenshot(screenshot: ScreenshotPayload): void {
  screenshotPreview.src = screenshot.dataUrl;
  screenshotPreview.alt = `Screenshot captured at ${screenshot.capturedAt}`;
  screenshotMeta.innerHTML = `
    <div><strong>Window</strong> ${screenshot.activeWindowTitle || "Unknown"}</div>
    <div><strong>Bounds</strong> ${screenshot.width} x ${screenshot.height} at (${screenshot.left}, ${screenshot.top})</div>
    <div><strong>Mouse</strong> absolute (${screenshot.mouseX}, ${screenshot.mouseY}), relative (${screenshot.relativeMouseX}, ${screenshot.relativeMouseY})</div>
    <div><strong>Captured</strong> ${new Date(screenshot.capturedAt).toLocaleString()}</div>
  `;
}

function resetRunUi(): void {
  logStream.innerHTML = "";
  finalMessage.textContent = "The agent summary will appear here when the run finishes.";
  screenshotPreview.removeAttribute("src");
  screenshotMeta.textContent = "Waiting for the first screenshot.";
  syncTimelineVisibility();
}

function startNewChat(): void {
  taskInput.value = "";
  resetRunUi();
  setStatus("idle", "Ready for a Windows task.");
}

function applyEvent(event: AgentEvent): void {
  switch (event.type) {
    case "status":
      setStatus(event.status, event.message);
      appendLog(event.message, event.status === "failed" ? "error" : "info", "status");
      if (event.status === "running") {
        runButton.disabled = true;
        stopButton.disabled = false;
        newChatButton.disabled = true;
      } else {
        runButton.disabled = false;
        stopButton.disabled = true;
        newChatButton.disabled = false;
      }
      break;

    case "log":
      appendLog(event.message, event.level, event.category);
      break;

    case "screenshot":
      renderScreenshot(event.screenshot);
      appendLog(
        `Screenshot updated from "${event.screenshot.activeWindowTitle || "desktop"}" with mouse at (${event.screenshot.relativeMouseX}, ${event.screenshot.relativeMouseY}).`,
        "info",
        "screenshot"
      );
      break;

    case "final":
      finalMessage.textContent = event.message;
      appendLog(event.message, event.success ? "info" : "error", "final");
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
    automationBackend: currentAutomationBackend(),
    baseUrl:
      currentProvider() === "openai-compatible" ? baseUrlInput.value.trim() || undefined : undefined,
    enabledTools: selectedEnabledTools(),
    model: modelInput.value.trim() || DEFAULT_MODELS[currentProvider()],
    maxTurns: Math.max(1, Math.min(Number(maxTurnsInput.value) || 20, 50)),
    allowWebSearch: webSearchInput.checked
  };
}

const storedSettings = loadSettings();
providerInput.value = storedSettings.provider;
providerInput.dataset.previousProvider = storedSettings.provider;
automationBackendInput.value = storedSettings.automationBackend;
apiKeyInput.value = storedSettings.apiKey;
baseUrlInput.value = storedSettings.baseUrl;
renderToolToggles(storedSettings.enabledTools);
modelInput.value = storedSettings.model;
maxTurnsInput.value = String(storedSettings.maxTurns);
webSearchInput.checked = storedSettings.allowWebSearch;
syncProviderUi();
renderTimelineFilters();
setStatus("idle", "Ready for a Windows task.");

window.agentApi.onEvent((event) => {
  applyEvent(event);
});

runButton.addEventListener("click", async () => {
  try {
    saveSettings();
    resetRunUi();
    setStatus("running", "Starting the agent...");
    appendLog(
      `Agent run requested with provider "${currentProvider()}", backend "${currentAutomationBackend()}", and model "${modelInput.value.trim() || DEFAULT_MODELS[currentProvider()]}".`,
      "info",
      "system"
    );
    if (currentProvider() === "openai-compatible") {
      appendLog(
        `OpenAI-compatible base URL: ${baseUrlInput.value.trim() || DEFAULT_COMPATIBLE_BASE_URL}.`,
        "info",
        "api"
      );
    }
    const request = buildRequest();
    await window.agentApi.start(request);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setStatus("failed", message);
    appendLog(message, "error", "status");
  }
});

stopButton.addEventListener("click", async () => {
  stopButton.disabled = true;
  appendLog("Stop requested.", "warn", "status");
  await window.agentApi.stop();
});

newChatButton.addEventListener("click", () => {
  if (runButton.disabled) {
    return;
  }

  startNewChat();
});

providerInput.addEventListener("change", () => {
  const previousProvider = normalizeProvider(providerInput.dataset.previousProvider);
  syncProviderUi(previousProvider);
  providerInput.dataset.previousProvider = currentProvider();
  saveSettings();
});

[automationBackendInput, apiKeyInput, baseUrlInput, modelInput, maxTurnsInput, webSearchInput].forEach((element) => {
  element.addEventListener("change", saveSettings);
});
