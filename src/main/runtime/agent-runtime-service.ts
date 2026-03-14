import type {
  AgentEvent,
  AgentModelCatalog,
  AgentModelCatalogRequest,
  AgentRunRequest
} from "../../shared/types";
import { WindowsComputerAgent } from "../agent/windows-agent";

type EventListener = (event: AgentEvent) => void;

export class AgentRuntimeService {
  private readonly listeners = new Set<EventListener>();
  private activeAgent: WindowsComputerAgent | null = null;

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  isRunning(): boolean {
    return this.activeAgent?.isRunning() ?? false;
  }

  start(request: AgentRunRequest): void {
    if (this.activeAgent?.isRunning()) {
      throw new Error("An agent run is already active.");
    }

    this.activeAgent = new WindowsComputerAgent((payload) => this.emit(payload));
    void this.activeAgent
      .run(request)
      .catch((error: unknown) => {
        this.emit({
          type: "final",
          success: false,
          message: error instanceof Error ? error.message : String(error)
        });
      })
      .finally(() => {
        this.activeAgent = null;
      });
  }

  stop(): void {
    this.activeAgent?.stop();
  }

  async listModels(request: AgentModelCatalogRequest): Promise<AgentModelCatalog> {
    const provider = request.provider ?? "openai";
    this.emitModelDiscoveryLog(
      `Requesting models for provider "${provider}"${request.baseUrl ? ` using ${request.baseUrl}` : ""}.`
    );

    const agent = new WindowsComputerAgent(() => undefined);

    try {
      const catalog = await agent.listAvailableModels(request);
      this.emitModelDiscoveryLog(
        `Model request for "${provider}" finished with ${catalog.models.length} models from ${catalog.source}.`
      );
      if (catalog.message) {
        this.emitModelDiscoveryLog(catalog.message, catalog.source === "live" ? "info" : "warn");
      }
      return catalog;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.emitModelDiscoveryLog(`Model request for "${provider}" failed: ${message}`, "error");
      throw error;
    }
  }

  private emit(event: AgentEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private emitModelDiscoveryLog(
    message: string,
    level: "info" | "warn" | "error" = "info"
  ): void {
    console[level === "error" ? "error" : level === "warn" ? "warn" : "log"](
      `[models] ${message}`
    );
    this.emit({
      type: "log",
      level,
      category: "model",
      message
    });
  }
}
