import { contextBridge, ipcRenderer } from "electron";
import type {
  AgentDesktopApi,
  AgentEvent,
  AgentModelCatalog,
  AgentModelCatalogRequest,
  AgentRunRequest
} from "../../../packages/shared/src/types/agent";

const api: AgentDesktopApi = {
  async start(request: AgentRunRequest): Promise<void> {
    await ipcRenderer.invoke("agent:start", request);
  },
  async stop(): Promise<void> {
    await ipcRenderer.invoke("agent:stop");
  },
  async listModels(request: AgentModelCatalogRequest): Promise<AgentModelCatalog> {
    return await ipcRenderer.invoke("agent:list-models", request);
  },
  onEvent(listener: (event: AgentEvent) => void): () => void {
    const handler = (_event: Electron.IpcRendererEvent, payload: AgentEvent) => {
      listener(payload);
    };

    ipcRenderer.on("agent:event", handler);
    return () => ipcRenderer.removeListener("agent:event", handler);
  }
};

contextBridge.exposeInMainWorld("agentApi", api);

