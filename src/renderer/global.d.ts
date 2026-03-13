import type { AgentDesktopApi } from "../shared/types";

declare global {
  interface Window {
    agentApi?: AgentDesktopApi;
  }
}

export {};
