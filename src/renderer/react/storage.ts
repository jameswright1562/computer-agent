import { DEFAULT_MODELS } from "../../shared/models";
import type { AgentToolName } from "../../shared/types";
import {
  SETTINGS_VERSION,
  STORAGE_KEY,
  TIMELINE_CATEGORIES,
  TOOL_OPTIONS
} from "../app/constants";
import type { StoredSettings } from "./types";

function normalizeProvider(value: string | undefined): StoredSettings["provider"] {
  if (value === "codex") {
    return "codex";
  }

  if (value === "gemini") {
    return "gemini";
  }

  if (value === "openai-compatible") {
    return "openai-compatible";
  }

  return "openai";
}

function normalizeAutomationBackend(
  value: string | undefined
): StoredSettings["automationBackend"] {
  return value === "packages" ? "packages" : "powershell";
}

export function defaultStoredSettings(
  provider: StoredSettings["provider"] = "openai"
): StoredSettings {
  return {
    settingsVersion: SETTINGS_VERSION,
    apiKey: "",
    provider,
    automationBackend: "powershell",
    baseUrl: "",
    enabledTools: TOOL_OPTIONS.map((tool) => tool.id),
    model: DEFAULT_MODELS[provider],
    maxTurns: 20,
    allowWebSearch: true,
    timeLineCategories: new Set(TIMELINE_CATEGORIES.map((category) => category.id))
  };
}

export function loadStoredSettings(): StoredSettings {
  const fallback = defaultStoredSettings();
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    return fallback;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<StoredSettings>;
    const provider = normalizeProvider(parsed.provider);
    const settingsVersion =
      typeof parsed.settingsVersion === "number" ? parsed.settingsVersion : 1;
    const enabledTools = Array.isArray(parsed.enabledTools)
      ? parsed.enabledTools.filter((tool): tool is AgentToolName =>
          TOOL_OPTIONS.some((option) => option.id === tool)
        )
      : fallback.enabledTools;

    if (settingsVersion < SETTINGS_VERSION && !enabledTools.includes("run_shell_command")) {
      enabledTools.unshift("run_shell_command");
    }

    return {
      settingsVersion: SETTINGS_VERSION,
      apiKey: parsed.apiKey ?? "",
      provider,
      automationBackend: normalizeAutomationBackend(parsed.automationBackend),
      baseUrl: parsed.baseUrl ?? "",
      enabledTools,
      model: parsed.model ?? DEFAULT_MODELS[provider],
      maxTurns:
        typeof parsed.maxTurns === "number" && Number.isFinite(parsed.maxTurns)
          ? parsed.maxTurns
          : 20,
      allowWebSearch: parsed.allowWebSearch ?? true,
      timeLineCategories: new Set(parsed.timeLineCategories ?? TIMELINE_CATEGORIES.map((category) => category.id))
    };
  } catch {
    return fallback;
  }
}

export function saveStoredSettings(settings: StoredSettings): void {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      ...settings,
      settingsVersion: SETTINGS_VERSION
    } satisfies StoredSettings)
  );
}
