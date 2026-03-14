import type { AgentProvider } from "../types/agent";

export const DEFAULT_MODELS: Record<AgentProvider, string> = {
  openai: "gpt-5.4",
  codex: "gpt-5.3-codex",
  gemini: "gemini-2.5-flash",
  "openai-compatible": "grok-4-1-fast-reasoning"
};

export const FALLBACK_MODELS: Record<AgentProvider, string[]> = {
  openai: ["gpt-5.4", "gpt-5", "gpt-5-mini", "gpt-5-nano", "o4-mini", "o3"],
  codex: ["gpt-5.3-codex"],
  gemini: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"],
  "openai-compatible": ["grok-4-1-fast-reasoning"]
};
