import type { AgentDesktopApi } from "@shared/types/agent";

declare global {
  interface Window {
    agentApi?: AgentDesktopApi;
  }
}

export {};

