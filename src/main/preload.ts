import { contextBridge, ipcRenderer } from "electron";
import type { AgentDesktopApi, AgentEvent, AgentRunRequest } from "../shared/types";

const api: AgentDesktopApi = {
  async start(request: AgentRunRequest): Promise<void> {
    await ipcRenderer.invoke("agent:start", request);
  },
  async stop(): Promise<void> {
    await ipcRenderer.invoke("agent:stop");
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
