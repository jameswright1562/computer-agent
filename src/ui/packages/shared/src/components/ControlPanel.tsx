import { useCallback, useMemo, useState } from "react";
import type {
  AgentModelCatalog,
  AgentProvider,
  AgentToolName,
  AutomationBackend,
  ChatGptOAuthStatus
} from "../types/agent";
import {
  CUSTOM_MODEL_VALUE,
  DEFAULT_COMPATIBLE_BASE_URL,
  TOOL_OPTIONS
} from "../services/constants";
import type { StoredSettings } from "../types/ui";

interface ControlPanelProps {
  bridgeMode: "desktop" | "browser-server" | "browser-preview";
  catalog: AgentModelCatalog;
  customModel: string;
  isRunning: boolean;
  modelMode: "listed" | "custom";
  oauthAction: "start" | "stop" | "open" | "refresh" | null;
  oauthStatus: ChatGptOAuthStatus | null;
  settings: StoredSettings;
  task: string;
  onAllowWebSearchChange: (checked: boolean) => void;
  onApiKeyBlur: () => void;
  onApiKeyChange: (value: string) => void;
  onAutomationChange: (value: AutomationBackend) => void;
  onBaseUrlBlur: () => void;
  onBaseUrlChange: (value: string) => void;
  onCustomModelChange: (value: string) => void;
  onMaxTurnsChange: (value: string) => void;
  onModelChoiceChange: (value: string) => void;
  onNewChat: () => void;
  onOpenChatGptOAuth: (target: "health" | "metadata" | "folder" | "readme") => Promise<void>;
  onProviderChange: (value: AgentProvider) => void;
  onRun: () => Promise<void>;
  onStartChatGptOAuth: () => Promise<void>;
  onStop: () => Promise<void>;
  onStopChatGptOAuth: () => Promise<void>;
  onTaskChange: (value: string) => void;
  onToolToggle: (tool: AgentToolName, checked: boolean) => void;
}

function apiKeyLabel(provider: AgentProvider): string {
  return provider === "codex" ? "Access token" : "API key";
}

function apiKeyPlaceholder(provider: AgentProvider): string {
  if (provider === "codex") {
    return "Optional. Leave blank to use %USERPROFILE%\\.codex\\auth.json";
  }

  if (provider === "gemini") {
    return "AIza...";
  }

  if (provider === "openai-compatible") {
    return "xai-... or provider key";
  }

  return "sk-...";
}

function apiKeyHint(provider: AgentProvider): string {
  if (provider === "codex") {
    return "Optional override. Leave blank to use %CODEX_HOME%\\auth.json or %USERPROFILE%\\.codex\\auth.json.";
  }

  if (provider === "gemini") {
    return "Optional if GEMINI_API_KEY is already set in your environment.";
  }

  if (provider === "openai-compatible") {
    return "Optional if OPENAI_COMPATIBLE_API_KEY or XAI_API_KEY is already set in your environment.";
  }

  return "Optional if OPENAI_API_KEY is already set in your environment.";
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function oauthState(status: ChatGptOAuthStatus | null): "running" | "ready" | "warning" {
  if (status?.running) {
    return "running";
  }

  if (status?.configured) {
    return "ready";
  }

  return "warning";
}

function oauthLabel(status: ChatGptOAuthStatus | null): string {
  if (!status) {
    return "Checking";
  }

  if (status.running) {
    return status.managedByApp ? "Running here" : "Running";
  }

  return status.configured ? "Ready" : "Needs setup";
}

export function ControlPanel({
  bridgeMode,
  catalog,
  customModel,
  isRunning,
  modelMode,
  oauthAction,
  oauthStatus,
  settings,
  task,
  onAllowWebSearchChange,
  onApiKeyBlur,
  onApiKeyChange,
  onAutomationChange,
  onBaseUrlBlur,
  onBaseUrlChange,
  onCustomModelChange,
  onMaxTurnsChange,
  onModelChoiceChange,
  onNewChat,
  onOpenChatGptOAuth,
  onProviderChange,
  onRun,
  onStartChatGptOAuth,
  onStop,
  onStopChatGptOAuth,
  onTaskChange,
  onToolToggle
}: ControlPanelProps) {
  const modelSelectValue = modelMode === "custom" ? CUSTOM_MODEL_VALUE : settings.model;
  const showCustomModel = modelMode === "custom";
  const showBaseUrl = settings.provider === "openai-compatible";
  const showOAuthPanel = settings.provider === "codex";
  const [hasSubmitted, setHasSubmitted] = useState(false);

  const validationErrors = useMemo(() => {
    const errors: {
      task?: string;
      customModel?: string;
      baseUrl?: string;
      maxTurns?: string;
    } = {};

    if (!task.trim()) {
      errors.task = "Enter a task before running the agent.";
    }

    if (showCustomModel && !customModel.trim()) {
      errors.customModel = "Enter a custom model id or choose a listed model.";
    }

    const trimmedBaseUrl = settings.baseUrl.trim();
    if (showBaseUrl && trimmedBaseUrl && !isValidHttpUrl(trimmedBaseUrl)) {
      errors.baseUrl = "Enter a valid HTTP(S) URL, for example https://api.x.ai/v1.";
    }

    const maxTurns = Number(settings.maxTurns);
    if (!Number.isFinite(maxTurns) || maxTurns < 1 || maxTurns > 50) {
      errors.maxTurns = "Max turns must be a number between 1 and 50.";
    }

    return errors;
  }, [customModel, settings.baseUrl, settings.maxTurns, showBaseUrl, showCustomModel, task]);

  const hasValidationErrors = Object.keys(validationErrors).length > 0;
  const canSubmit = !isRunning && !hasValidationErrors;

  const handleSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setHasSubmitted(true);
      if (hasValidationErrors) {
        return;
      }

      void onRun();
    },
    [hasValidationErrors, onRun]
  );

  return (
    <aside className="control-panel">
      <div className="eyebrow">Desktop Agent</div>
      <h1>Windows Computer Agent</h1>
      <p className="lead">
        Give the agent a Windows task like "open Steam and launch CS2", then watch it
        reason, search, and operate the real desktop.
      </p>
      <form onSubmit={handleSubmit}>
        {bridgeMode === "browser-preview" ? (
          <div className="preview-banner">
            <strong>Browser preview mode</strong>
            <p>
              This page is not connected to the local controller yet. Run <code>npm run web</code>
              and open the localhost URL it prints to control the desktop from the browser.
            </p>
          </div>
        ) : null}

        {bridgeMode === "browser-server" ? (
          <div className="preview-banner preview-banner-success">
            <strong>Browser desktop control is live</strong>
            <p>
              This React UI is connected to the local controller over localhost, so browser
              actions can drive the real desktop without Electron.
            </p>
          </div>
        ) : null}

        <label className="field">
          <span>Task</span>
          <textarea
            rows={7}
            placeholder="Open Steam and launch Counter-Strike 2."
            value={task}
            onChange={(event) => onTaskChange(event.target.value)}
          />
          {hasSubmitted && validationErrors.task ? (
            <small className="field-hint" role="alert">
              {validationErrors.task}
            </small>
          ) : null}
        </label>

        <div className="field-grid">
          <label className="field">
            <span>Provider</span>
            <select
              value={settings.provider}
              onChange={(event) => onProviderChange(event.target.value as AgentProvider)}
            >
              <option value="openai">OpenAI</option>
              <option value="codex">Codex (ChatGPT OAuth)</option>
              <option value="gemini">Gemini (OpenAI-compatible)</option>
              <option value="openai-compatible">OpenAI-compatible (Custom)</option>
            </select>
          </label>

          <label className="field">
            <span>Model</span>
            <select
              value={modelSelectValue}
              onChange={(event) => onModelChoiceChange(event.target.value)}
            >
              {catalog.models.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.id === catalog.defaultModel ? `${model.label} (default)` : model.label}
                </option>
              ))}
              <option value={CUSTOM_MODEL_VALUE}>Custom model...</option>
            </select>
            <small className="field-hint">
              {catalog.message ??
                (catalog.source === "live"
                  ? `Loaded ${catalog.models.length} models from the backend.`
                  : "Showing curated model defaults.")}
            </small>
          </label>
        </div>

        <label className="field">
          <span>{apiKeyLabel(settings.provider)}</span>
          <input
            type="password"
            placeholder={apiKeyPlaceholder(settings.provider)}
            value={settings.apiKey}
            onChange={(event) => onApiKeyChange(event.target.value)}
            onBlur={onApiKeyBlur}
          />
          <small className="field-hint">{apiKeyHint(settings.provider)}</small>
        </label>

        {showOAuthPanel ? (
          <section className="oauth-card">
            <div className="oauth-card-header">
              <div>
                <strong>Local ChatGPT OAuth flow</strong>
                <p className="field-hint">
                  Start the bundled OAuth helper, then plug its metadata URL into your
                  ChatGPT action auth settings.
                </p>
              </div>
              <span className="oauth-badge" data-state={oauthState(oauthStatus)}>
                {oauthLabel(oauthStatus)}
              </span>
            </div>

            <div className="oauth-meta">
              <span>Issuer</span>
              <code>{oauthStatus?.issuerBaseUrl || "Unavailable"}</code>
              <span>Metadata</span>
              <code>{oauthStatus?.metadataUrl || "Unavailable"}</code>
              <span>Config</span>
              <code>{oauthStatus?.envPath || "Unavailable"}</code>
            </div>

            {oauthStatus?.configError ? (
              <p className="oauth-warning">{oauthStatus.configError}</p>
            ) : null}

            <div className="oauth-actions">
              <button
                className="secondary"
                type="button"
                disabled={oauthAction !== null || !oauthStatus?.configured || Boolean(oauthStatus?.running)}
                onClick={() => {
                  void onStartChatGptOAuth();
                }}
              >
                {oauthAction === "start" ? "Starting..." : "Start OAuth server"}
              </button>
              <button
                className="secondary"
                type="button"
                disabled={oauthAction !== null || !oauthStatus?.managedByApp}
                onClick={() => {
                  void onStopChatGptOAuth();
                }}
              >
                {oauthAction === "stop" ? "Stopping..." : "Stop server"}
              </button>
              <button
                className="ghost"
                type="button"
                disabled={oauthAction !== null || !oauthStatus?.metadataUrl}
                onClick={() => {
                  void onOpenChatGptOAuth("metadata");
                }}
              >
                Open metadata
              </button>
              <button
                className="ghost"
                type="button"
                disabled={oauthAction !== null || !oauthStatus?.available}
                onClick={() => {
                  void onOpenChatGptOAuth("folder");
                }}
              >
                Open folder
              </button>
            </div>
          </section>
        ) : null}

        {showCustomModel ? (
          <label className="field">
            <span>Custom model</span>
            <input
              type="text"
              placeholder="Enter a model id"
              value={customModel}
              onChange={(event) => onCustomModelChange(event.target.value)}
            />
            <small className="field-hint">
              Use this when your provider supports a model that is not listed above.
            </small>
            {hasSubmitted && validationErrors.customModel ? (
              <small className="field-hint" role="alert">
                {validationErrors.customModel}
              </small>
            ) : null}
          </label>
        ) : null}

        {showBaseUrl ? (
          <label className="field">
            <span>Base URL</span>
            <input
              type="text"
              placeholder={DEFAULT_COMPATIBLE_BASE_URL}
              value={settings.baseUrl}
              onChange={(event) => onBaseUrlChange(event.target.value)}
              onBlur={onBaseUrlBlur}
            />
            <small className="field-hint">
              Use an OpenAI-compatible endpoint like xAI Grok at{" "}
              <code>https://api.x.ai/v1</code> or Groq at{" "}
              <code>https://api.groq.com/openai/v1</code>.
            </small>
            {hasSubmitted && validationErrors.baseUrl ? (
              <small className="field-hint" role="alert">
                {validationErrors.baseUrl}
              </small>
            ) : null}
          </label>
        ) : null}

        <div className="field-grid field-grid-compact">
          <label className="field">
            <span>Automation</span>
            <select
              value={settings.automationBackend}
              onChange={(event) =>
                onAutomationChange(event.target.value as AutomationBackend)
              }
            >
              <option value="powershell">PowerShell / Win32</option>
              <option value="packages">npm/bun packages</option>
            </select>
          </label>

          <label className="field">
            <span>Max turns</span>
            <input
              type="number"
              min="1"
              max="50"
              value={settings.maxTurns}
              onChange={(event) => onMaxTurnsChange(event.target.value)}
            />
            {hasSubmitted && validationErrors.maxTurns ? (
              <small className="field-hint" role="alert">
                {validationErrors.maxTurns}
              </small>
            ) : null}
          </label>
        </div>

        <label className="toggle">
          <input
            type="checkbox"
            checked={settings.allowWebSearch}
            onChange={(event) => onAllowWebSearchChange(event.target.checked)}
          />
          <span>Allow web search when the UI is unclear</span>
        </label>

        <section className="tool-panel">
          <div className="field">
            <span>Enabled tools</span>
            <div className="tool-toggle-list">
              {TOOL_OPTIONS.map((tool) => (
                <label key={tool.id} className="tool-toggle">
                  <input
                    type="checkbox"
                    checked={settings.enabledTools.includes(tool.id)}
                    onChange={(event) => onToolToggle(tool.id, event.target.checked)}
                  />
                  <span>
                    <strong>{tool.label}</strong>
                    <small>{tool.description}</small>
                  </span>
                </label>
              ))}
            </div>
          </div>
        </section>

        <div className="button-row">
          <button className="primary" type="submit" disabled={!canSubmit}>
            Run Agent
          </button>
          <button
            className="secondary"
            type="button"
            disabled={!isRunning}
            onClick={() => {
              void onStop();
            }}
          >
            Stop
          </button>
        </div>

        <button className="ghost" type="button" disabled={isRunning} onClick={onNewChat}>
          New Chat
        </button>
      </form>

      <div className="warning-card">
        <strong>Heads up</strong>
        <p>
          This agent uses your real mouse, keyboard, and screen. Keep sensitive windows
          closed before you start.
        </p>
      </div>
    </aside>
  );
}
