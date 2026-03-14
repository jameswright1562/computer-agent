import { useEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import { DEFAULT_MODELS, FALLBACK_MODELS } from "@shared/services/models";
import type {
  AgentEvent,
  AgentLogCategory,
  AgentModelCatalog,
  AgentProvider,
  AgentRunRequest,
  AgentStatus,
  AgentToolName,
  AutomationBackend,
  ChatGptOAuthOpenTarget,
  ChatGptOAuthStatus,
  ScreenshotPayload
} from "@shared/types/agent";
import {
  DEFAULT_COMPATIBLE_BASE_URL,
  SETTINGS_VERSION,
  TIMELINE_CATEGORIES
} from "@shared/services/constants";
import { getAgentBridge } from "@shared/services/agent-bridge";
import { ControlPanel } from "@shared/components/ControlPanel";
import { WorkspacePanel } from "@shared/components/WorkspacePanel";
import { defaultStoredSettings, loadStoredSettings, saveStoredSettings } from "@shared/services/storage";
import type { StoredSettings, TimelineEntry } from "@shared/types/ui";

const INITIAL_STATUS_MESSAGE = "Ready for a Windows task.";
const INITIAL_FINAL_MESSAGE = "The agent summary will appear here when the run finishes.";

function nowLabel(): string {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

function buildLocalFallbackCatalog(
  provider: AgentProvider,
  message: string
): AgentModelCatalog {
  return {
    provider,
    defaultModel: DEFAULT_MODELS[provider],
    models: FALLBACK_MODELS[provider].map((modelId) => ({
      id: modelId,
      label: modelId
    })),
    source: "fallback",
    message
  };
}

function initialModelMode(settings: StoredSettings): "listed" | "custom" {
  return FALLBACK_MODELS[settings.provider].includes(settings.model) ? "listed" : "custom";
}

function nextLogId(counterRef: MutableRefObject<number>): string {
  counterRef.current += 1;
  return `log-${counterRef.current}`;
}

export function App() {
  const [bridge] = useState(() => getAgentBridge());
  const [task, setTask] = useState("");
  const [settings, setSettings] = useState<StoredSettings>(() => loadStoredSettings());
  const [catalog, setCatalog] = useState<AgentModelCatalog>(() =>
    buildLocalFallbackCatalog(loadStoredSettings().provider, "Loading available models...")
  );
  const [modelMode, setModelMode] = useState<"listed" | "custom">(() =>
    initialModelMode(loadStoredSettings())
  );
  const [customModel, setCustomModel] = useState(() => loadStoredSettings().model);
  const [status, setStatus] = useState<AgentStatus>("idle");
  const [statusMessage, setStatusMessage] = useState(INITIAL_STATUS_MESSAGE);
  const [oauthStatus, setOauthStatus] = useState<ChatGptOAuthStatus | null>(null);
  const [oauthAction, setOauthAction] = useState<"start" | "stop" | "open" | "refresh" | null>(
    null
  );
  const [logs, setLogs] = useState<TimelineEntry[]>([]);
  const [screenshot, setScreenshot] = useState<ScreenshotPayload | null>(null);
  const [finalMessage, setFinalMessage] = useState(INITIAL_FINAL_MESSAGE);
  const [selectedCategories, setSelectedCategories] = useState<Set<AgentLogCategory>>(
    () => loadStoredSettings().timeLineCategories
  );
  const logCounterRef = useRef(0);
  const modelRequestRef = useRef(0);

  function appendLog(
    message: string,
    tone: "info" | "warn" | "error" = "info",
    category: AgentLogCategory = "system"
  ): void {
    setLogs((current) => [
      {
        id: nextLogId(logCounterRef),
        category,
        tone,
        message,
        timeLabel: nowLabel()
      },
      ...current
    ]);
  }

  function selectedModelValue(): string {
    return modelMode === "custom" ? customModel.trim() : settings.model.trim();
  }

  function resetRunUi(): void {
    setLogs([]);
    setFinalMessage(INITIAL_FINAL_MESSAGE);
    setScreenshot(null);
  }

  function applyIncomingEvent(event: AgentEvent): void {
    if (event.type === "status") {
      setStatus(event.status);
      setStatusMessage(event.message);
      appendLog(event.message, event.status === "failed" ? "error" : "info", "status");
      return;
    }

    if (event.type === "log") {
      appendLog(event.message, event.level, event.category);
      return;
    }

    if (event.type === "screenshot") {
      setScreenshot(event.screenshot);
      appendLog(
        `Screenshot updated from "${event.screenshot.activeWindowTitle || "desktop"}" with mouse at (${event.screenshot.relativeMouseX}, ${event.screenshot.relativeMouseY}).`,
        "info",
        "screenshot"
      );
      return;
    }

    setFinalMessage(event.message);
    appendLog(event.message, event.success ? "info" : "error", "final");
  }

  function syncModelSelection(catalogToApply: AgentModelCatalog, desiredModel: string): void {
    if (catalogToApply.models.some((model) => model.id === desiredModel)) {
      setModelMode("listed");
      setSettings((current) => ({ ...current, model: desiredModel }));
      return;
    }

    setModelMode("custom");
    setCustomModel(desiredModel);
    setSettings((current) => ({ ...current, model: desiredModel }));
  }

  async function refreshModelCatalog(
    nextSettings: StoredSettings = settings,
    preferredModel?: string
  ): Promise<void> {
    const requestId = ++modelRequestRef.current;
    const provider = nextSettings.provider;
    const desiredModel =
      preferredModel?.trim() || selectedModelValue() || DEFAULT_MODELS[provider];

    setCatalog(buildLocalFallbackCatalog(provider, "Loading available models..."));
    appendLog(
      `Loading models for provider "${provider}"${requestId > 1 ? ` (request ${requestId})` : ""}.`,
      "info",
      "model"
    );

    try {
      const resolvedCatalog = await bridge.api.listModels({
        provider,
        apiKey: nextSettings.apiKey.trim() || undefined,
        baseUrl:
          provider === "openai-compatible"
            ? nextSettings.baseUrl.trim() || undefined
            : undefined
      });

      if (requestId !== modelRequestRef.current) {
        appendLog(
          `Discarded stale model response for provider "${provider}" because a newer request started.`,
          "warn",
          "model"
        );
        return;
      }

      setCatalog(resolvedCatalog);
      syncModelSelection(resolvedCatalog, desiredModel);
      appendLog(
        `Model load for "${provider}" completed with ${resolvedCatalog.models.length} models from ${resolvedCatalog.source}.`,
        resolvedCatalog.source === "live" ? "info" : "warn",
        "model"
      );
    } catch (error) {
      if (requestId !== modelRequestRef.current) {
        appendLog(
          `Ignored an outdated model-loading error for provider "${provider}" after a newer request started.`,
          "warn",
          "model"
        );
        return;
      }

      const message = error instanceof Error ? error.message : String(error);
      setCatalog(buildLocalFallbackCatalog(provider, `Could not load models: ${message}`));
      syncModelSelection(
        buildLocalFallbackCatalog(provider, `Could not load models: ${message}`),
        desiredModel
      );
      appendLog(`Model load for "${provider}" failed: ${message}`, "error", "model");
    }
  }

  async function refreshChatGptOAuthStatus(): Promise<ChatGptOAuthStatus | null> {
    setOauthAction((current) => current ?? "refresh");
    try {
      const nextStatus = await bridge.api.getChatGptOAuthStatus();
      setOauthStatus(nextStatus);
      return nextStatus;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      appendLog(`Failed to inspect ChatGPT OAuth flow: ${message}`, "error", "api");
      return null;
    } finally {
      setOauthAction((current) => (current === "refresh" ? null : current));
    }
  }

  function buildRequest(): AgentRunRequest {
    const trimmedTask = task.trim();
    if (!trimmedTask) {
      throw new Error("Enter a task before starting the agent.");
    }

    const resolvedModel = selectedModelValue();
    if (modelMode === "custom" && !resolvedModel) {
      throw new Error("Enter a custom model id or choose a listed model.");
    }

    return {
      task: trimmedTask,
      hostWindowTitle: document.title.trim() || undefined,
      apiKey: settings.apiKey.trim() || undefined,
      provider: settings.provider,
      automationBackend: settings.automationBackend,
      baseUrl:
        settings.provider === "openai-compatible"
          ? settings.baseUrl.trim() || undefined
          : undefined,
      enabledTools: settings.enabledTools,
      model: resolvedModel || DEFAULT_MODELS[settings.provider],
      maxTurns: Math.max(1, Math.min(Number(settings.maxTurns) || 20, 50)),
      allowWebSearch: settings.allowWebSearch
    };
  }

  useEffect(() => {
    const unsubscribe = bridge.api.onEvent((event) => {
      applyIncomingEvent(event);
    });

    return unsubscribe;
  }, [bridge]);

  useEffect(() => {
    saveStoredSettings({
      ...settings,
      settingsVersion: SETTINGS_VERSION,
      model: modelMode === "custom" ? customModel : settings.model,
      timeLineCategories: selectedCategories
    });
  }, [customModel, modelMode, settings]);

  useEffect(() => {
    void refreshModelCatalog(settings, settings.model);
    void refreshChatGptOAuthStatus();
  }, []);

  useEffect(() => {
    if (settings.provider === "codex") {
      void refreshChatGptOAuthStatus();
    }
  }, [settings.provider]);

  async function handleRun(): Promise<void> {
    try {
      const request = buildRequest();
      resetRunUi();
      setStatus("running");
      setStatusMessage("Starting the agent...");
      appendLog(
        `Agent run requested with provider "${request.provider}", backend "${request.automationBackend}", and model "${request.model}".`,
        "info",
        "system"
      );

      if (request.provider === "codex" && !request.apiKey) {
        appendLog(
          "Codex will use your local auth from %CODEX_HOME%\\auth.json or %USERPROFILE%\\.codex\\auth.json.",
          "info",
          "api"
        );
      }

      if (request.provider === "openai-compatible") {
        appendLog(
          `OpenAI-compatible base URL: ${settings.baseUrl.trim() || DEFAULT_COMPATIBLE_BASE_URL}.`,
          "info",
          "api"
        );
      }

      await bridge.api.start(request);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatus("failed");
      setStatusMessage(message);
      appendLog(message, "error", "status");
    }
  }

  async function handleStop(): Promise<void> {
    await bridge.api.stop();
  }

  async function handleStartChatGptOAuth(): Promise<void> {
    try {
      setOauthAction("start");
      const nextStatus = await bridge.api.startChatGptOAuthServer();
      setOauthStatus(nextStatus);
      appendLog(`Started ChatGPT OAuth flow at ${nextStatus.issuerBaseUrl}.`, "info", "api");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      appendLog(`Could not start ChatGPT OAuth flow: ${message}`, "error", "api");
    } finally {
      setOauthAction(null);
    }
  }

  async function handleStopChatGptOAuth(): Promise<void> {
    try {
      setOauthAction("stop");
      const nextStatus = await bridge.api.stopChatGptOAuthServer();
      setOauthStatus(nextStatus);
      appendLog("Stopped the ChatGPT OAuth flow managed by this app.", "info", "api");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      appendLog(`Could not stop ChatGPT OAuth flow: ${message}`, "error", "api");
    } finally {
      setOauthAction(null);
    }
  }

  async function handleOpenChatGptOAuth(target: ChatGptOAuthOpenTarget): Promise<void> {
    try {
      setOauthAction("open");
      await bridge.api.openChatGptOAuth(target);
      appendLog(`Opened ChatGPT OAuth ${target}.`, "info", "api");
      await refreshChatGptOAuthStatus();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      appendLog(`Could not open ChatGPT OAuth ${target}: ${message}`, "error", "api");
    } finally {
      setOauthAction(null);
    }
  }

  function handleNewChat(): void {
    if (status === "running") {
      return;
    }

    setTask("");
    resetRunUi();
    setStatus("idle");
    setStatusMessage(INITIAL_STATUS_MESSAGE);
  }

  function handleProviderChange(provider: AgentProvider): void {
    const previousProvider = settings.provider;
    const previousModel = selectedModelValue();
    const nextSettings = {
      ...settings,
      provider,
      baseUrl:
        provider === "openai-compatible" &&
        (!settings.baseUrl.trim() || previousProvider !== "openai-compatible")
          ? DEFAULT_COMPATIBLE_BASE_URL
          : settings.baseUrl
    };

    setSettings(nextSettings);
    void refreshModelCatalog(
      nextSettings,
      !previousModel || previousModel === DEFAULT_MODELS[previousProvider]
        ? DEFAULT_MODELS[provider]
        : previousModel
    );
  }

  function handleModelChoiceChange(nextValue: string): void {
    if (nextValue === "__custom_model__") {
      setModelMode("custom");
      setCustomModel((current) => current || settings.model);
      return;
    }

    setModelMode("listed");
    setSettings((current) => ({ ...current, model: nextValue }));
  }

  function handleCustomModelChange(nextValue: string): void {
    setModelMode("custom");
    setCustomModel(nextValue);
    setSettings((current) => ({ ...current, model: nextValue }));
  }

  function toggleTimelineCategory(category: AgentLogCategory): void {
    setSelectedCategories((current) => {
      const next = new Set(current);
      if (next.has(category)) {
        next.delete(category);
      } else {
        next.add(category);
      }
      return next;
    });
    console.log("Selected timeline categories:", selectedCategories);
    setSettings({
      ...settings,
      timeLineCategories: new Set(selectedCategories)
    });

  }

  const isRunning = status === "running";

  return (
    <div className="app-shell">
      <ControlPanel
        bridgeMode={bridge.mode}
        catalog={catalog}
        customModel={customModel}
        isRunning={isRunning}
        modelMode={modelMode}
        oauthAction={oauthAction}
        oauthStatus={oauthStatus}
        settings={settings}
        task={task}
        onAllowWebSearchChange={(checked) =>
          setSettings((current) => ({ ...current, allowWebSearch: checked }))
        }
        onApiKeyBlur={() => {
          void refreshModelCatalog(
            settings,
            modelMode === "custom" ? customModel : settings.model
          );
        }}
        onApiKeyChange={(value) =>
          setSettings((current) => ({ ...current, apiKey: value }))
        }
        onAutomationChange={(value: AutomationBackend) =>
          setSettings((current) => ({ ...current, automationBackend: value }))
        }
        onBaseUrlBlur={() => {
          void refreshModelCatalog(
            settings,
            modelMode === "custom" ? customModel : settings.model
          );
        }}
        onBaseUrlChange={(value) =>
          setSettings((current) => ({ ...current, baseUrl: value }))
        }
        onCustomModelChange={handleCustomModelChange}
        onMaxTurnsChange={(value) =>
          setSettings((current) => ({
            ...current,
            maxTurns: Math.max(1, Math.min(Number(value) || 20, 50))
          }))
        }
        onModelChoiceChange={handleModelChoiceChange}
        onNewChat={handleNewChat}
        onOpenChatGptOAuth={handleOpenChatGptOAuth}
        onProviderChange={handleProviderChange}
        onRun={handleRun}
        onStartChatGptOAuth={handleStartChatGptOAuth}
        onStop={handleStop}
        onStopChatGptOAuth={handleStopChatGptOAuth}
        onTaskChange={setTask}
        onToolToggle={(tool: AgentToolName, checked: boolean) =>
          setSettings((current) => ({
            ...current,
            enabledTools: checked
              ? current.enabledTools.includes(tool)
                ? current.enabledTools
                : [...current.enabledTools, tool]
              : current.enabledTools.filter((enabledTool) => enabledTool !== tool)
          }))
        }
      />

      <WorkspacePanel
        finalMessage={finalMessage}
        logs={logs}
        selectedCategories={selectedCategories}
        screenshot={screenshot}
        status={status}
        statusMessage={statusMessage}
        onToggleCategory={toggleTimelineCategory}
      />
    </div>
  );
}
