import { contextBridge, ipcRenderer } from "electron";
import type {
  AgentDesktopApi,
  AgentEvent,
  AgentModelCatalog,
  AgentModelCatalogRequest,
  AgentRunRequest,
  ChatGptOAuthOpenTarget,
  ChatGptOAuthStatus
} from "../shared/types";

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
  async getChatGptOAuthStatus(): Promise<ChatGptOAuthStatus> {
    return await ipcRenderer.invoke("chatgpt-oauth:status");
  },
  async startChatGptOAuthServer(): Promise<ChatGptOAuthStatus> {
    return await ipcRenderer.invoke("chatgpt-oauth:start");
  },
  async stopChatGptOAuthServer(): Promise<ChatGptOAuthStatus> {
    return await ipcRenderer.invoke("chatgpt-oauth:stop");
  },
  async openChatGptOAuth(target: ChatGptOAuthOpenTarget): Promise<void> {
    await ipcRenderer.invoke("chatgpt-oauth:open", target);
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
