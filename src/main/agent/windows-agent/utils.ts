import type {
  AgentModelOption,
  AgentProvider,
  AgentToolName
} from "../../../shared/types";
import {
  MODEL_DISCOVERY_EXCLUDE_PATTERNS,
  TOOL_DEFINITIONS
} from "./constants";
import type { ToolDefinition } from "./types";

export function normalizeError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

export function clipBlock(value: string, maxLength = 4000): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return "";
  }

  if (trimmed.length <= maxLength) {
    return trimmed;
  }

  return `${trimmed.slice(0, maxLength)}\n... [truncated ${trimmed.length - maxLength} chars]`;
}

export function sanitizeForLog(value: unknown, depth = 0): unknown {
  if (depth > 6) {
    return "[max-depth]";
  }

  if (typeof value === "string") {
    if (value.startsWith("data:")) {
      return `[data-url omitted, length=${value.length}]`;
    }

    if (value.length > 600) {
      return `${value.slice(0, 600)}... [truncated ${value.length - 600} chars]`;
    }

    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForLog(item, depth + 1));
  }

  if (!value || typeof value !== "object") {
    return value;
  }

  const entries = Object.entries(value as Record<string, unknown>).map(
    ([key, entryValue]) => {
      if (key.toLowerCase().includes("key") || key.toLowerCase().includes("authorization")) {
        return [key, "[redacted]"];
      }

      return [key, sanitizeForLog(entryValue, depth + 1)];
    }
  );

  return Object.fromEntries(entries);
}

export function parseArguments(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch (error) {
    throw new Error(`Tool arguments were not valid JSON: ${normalizeError(error)}`);
  }
}

export function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`"${field}" must be a non-empty string.`);
  }

  return value;
}

export function requireNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || Number.isNaN(value)) {
    throw new Error(`"${field}" must be a number.`);
  }

  return value;
}

export function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

export function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && !Number.isNaN(value) ? value : undefined;
}

export function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object") {
    throw new Error("Tool result was not an object.");
  }

  return value as Record<string, unknown>;
}

export function normalizeAssistantText(content: unknown): string {
  if (typeof content === "string") {
    return content.trim();
  }

  if (!Array.isArray(content)) {
    return "";
  }

  return content
    .map((item) => {
      if (typeof item?.text === "string") {
        return item.text.trim();
      }

      if (typeof item?.content === "string") {
        return item.content.trim();
      }

      return "";
    })
    .filter(Boolean)
    .join("\n")
    .trim();
}

export function normalizeResponsesText(response: any): string {
  const directText =
    typeof response?.output_text === "string" ? response.output_text.trim() : "";
  if (directText) {
    return directText;
  }

  const outputs = Array.isArray(response?.output) ? response.output : [];
  return outputs
    .filter((item: any) => item?.type === "message" && Array.isArray(item.content))
    .flatMap((item: any) =>
      item.content.map((part: any) => {
        if (typeof part?.text === "string") {
          return part.text.trim();
        }

        if (typeof part?.content === "string") {
          return part.content.trim();
        }

        return "";
      })
    )
    .filter(Boolean)
    .join("\n")
    .trim();
}

export async function delay(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

export function enabledToolDefinitions(
  enabledTools: AgentToolName[]
): ToolDefinition[] {
  const enabledSet = new Set(enabledTools);
  return TOOL_DEFINITIONS.filter((tool) => enabledSet.has(tool.name));
}

export function normalizeEnabledTools(
  enabledTools: AgentToolName[] | undefined
): AgentToolName[] {
  if (!Array.isArray(enabledTools)) {
    return TOOL_DEFINITIONS.map((tool) => tool.name);
  }

  const knownTools = new Set<AgentToolName>(TOOL_DEFINITIONS.map((tool) => tool.name));
  const seen = new Set<AgentToolName>();
  const normalized: AgentToolName[] = [];

  for (const tool of enabledTools) {
    if (!knownTools.has(tool) || seen.has(tool)) {
      continue;
    }

    seen.add(tool);
    normalized.push(tool);
  }

  return normalized;
}

export function dedupeModelIds(modelIds: string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const modelId of modelIds) {
    const trimmed = modelId.trim();
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }

    seen.add(trimmed);
    normalized.push(trimmed);
  }

  return normalized;
}

export function filterListedModelIds(
  provider: AgentProvider,
  modelIds: string[]
): string[] {
  return dedupeModelIds(modelIds).filter((modelId) => {
    if (MODEL_DISCOVERY_EXCLUDE_PATTERNS.some((pattern) => pattern.test(modelId))) {
      return false;
    }

    if (provider === "openai") {
      return /^(gpt-|o\d|chatgpt-|computer-use-preview)/i.test(modelId);
    }

    if (provider === "gemini") {
      return /^gemini-/i.test(modelId);
    }

    if (provider === "codex") {
      return /codex/i.test(modelId);
    }

    return true;
  });
}

export function compareModelIds(a: string, b: string): number {
  return a.localeCompare(b, undefined, {
    numeric: true,
    sensitivity: "base"
  });
}

export function summarizeInlineMessage(message: string, maxLength = 220): string {
  const normalized = message.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, maxLength - 3)}...`;
}

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string
): Promise<T> {
  let timeoutHandle: NodeJS.Timeout | undefined;

  const timeoutPromise = new Promise<T>((_resolve, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(new Error(message));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
  }
}

export function buildModelOptions(
  modelIds: string[],
  defaultModel: string,
  preferredOrder?: string[]
): AgentModelOption[] {
  const order = preferredOrder
    ? new Map(preferredOrder.map((modelId, index) => [modelId, index]))
    : null;
  const uniqueIds = dedupeModelIds(modelIds);

  uniqueIds.sort((left, right) => {
    if (left === defaultModel) {
      return -1;
    }

    if (right === defaultModel) {
      return 1;
    }

    if (order) {
      const leftOrder = order.get(left);
      const rightOrder = order.get(right);

      if (leftOrder !== undefined || rightOrder !== undefined) {
        if (leftOrder === undefined) {
          return 1;
        }

        if (rightOrder === undefined) {
          return -1;
        }

        if (leftOrder !== rightOrder) {
          return leftOrder - rightOrder;
        }
      }
    }

    return compareModelIds(left, right);
  });

  return uniqueIds.map((modelId) => ({
    id: modelId,
    label: modelId
  }));
}

export function sanitizeChatMessages(
  messages: Array<Record<string, unknown>>,
  enabledToolSet: Set<AgentToolName>
): { messages: Array<Record<string, unknown>>; removedToolCalls: string[] } {
  const removedToolCalls: string[] = [];
  const allowedToolCallIds = new Set<string>();
  const sanitizedMessages: Array<Record<string, unknown>> = [];

  for (const message of messages) {
    if (message.role === "assistant" && Array.isArray(message.tool_calls)) {
      const { tool_calls: _ignoredToolCalls, ...messageWithoutToolCalls } = message;
      const validToolCalls = message.tool_calls.filter((toolCall: any) => {
        const name = toolCall?.function?.name as AgentToolName | undefined;
        const isValid = Boolean(name && enabledToolSet.has(name));
        if (!isValid && typeof name === "string") {
          removedToolCalls.push(name);
        }
        if (isValid && typeof toolCall?.id === "string") {
          allowedToolCallIds.add(toolCall.id);
        }
        return isValid;
      });

      sanitizedMessages.push({
        ...messageWithoutToolCalls,
        ...(validToolCalls.length > 0 ? { tool_calls: validToolCalls } : {})
      });
      continue;
    }

    if (message.role === "tool") {
      const toolCallId =
        typeof message.tool_call_id === "string" ? message.tool_call_id : undefined;
      if (toolCallId && !allowedToolCallIds.has(toolCallId)) {
        continue;
      }
    }

    sanitizedMessages.push(message);
  }

  return { messages: sanitizedMessages, removedToolCalls };
}
