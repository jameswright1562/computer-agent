import type { AgentLogCategory, AgentToolName } from "../../../shared/types";
import { enabledToolDefinitions, normalizeResponsesText } from "./utils";

export function buildResponsesTools(
  enabledTools: AgentToolName[],
  allowWebSearch: boolean
): Array<Record<string, unknown>> {
  const tools: Array<Record<string, unknown>> = enabledToolDefinitions(enabledTools).map(
    (tool) => ({
      type: "function",
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters
    })
  );

  if (allowWebSearch) {
    tools.push({ type: "web_search" });
  }

  return tools;
}

export function buildChatTools(
  enabledTools: AgentToolName[]
): Array<Record<string, unknown>> {
  return enabledToolDefinitions(enabledTools).map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters
    }
  }));
}

export function emitResponsesObservations(
  response: any,
  log: (
    message: string,
    level?: "info" | "warn" | "error",
    category?: AgentLogCategory
  ) => void
): void {
  const outputText = normalizeResponsesText(response);

  if (outputText) {
    log(`Model: ${outputText}`, "info", "model");
  }

  if (Array.isArray(response?.reasoning?.summary)) {
    const summary = response.reasoning.summary
      .map((entry: { text?: string }) => entry?.text?.trim())
      .filter(Boolean)
      .join(" ");

    if (summary) {
      log(`Reasoning summary: ${summary}`, "info", "model");
    }
  }

  const outputs = Array.isArray(response.output) ? response.output : [];
  for (const item of outputs) {
    if (item?.type === "reasoning" && Array.isArray(item.summary)) {
      const summary = item.summary
        .map((entry: { text?: string }) => entry?.text?.trim())
        .filter(Boolean)
        .join(" ");

      if (summary) {
        log(`Reasoning summary: ${summary}`, "info", "model");
      }
    }

    if (item?.type === "web_search_call") {
      const action = item.action as
        | { query?: string; sources?: Array<{ title?: string; url?: string }> }
        | undefined;
      const query = action?.query?.trim();

      if (query) {
        log(`Web search: ${query}`, "info", "api");
      } else {
        log("Web search used for extra context.", "info", "api");
      }

      const sources = action?.sources ?? [];
      for (const source of sources.slice(0, 5)) {
        if (source?.title && source?.url) {
          log(`Source: ${source.title} (${source.url})`, "info", "api");
        }
      }
    }
  }
}
