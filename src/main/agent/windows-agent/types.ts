import type { AgentToolName, ScreenshotPayload } from "../../../shared/types";

export type ResponseInputItem = Record<string, unknown>;

export interface ToolExecutionResult {
  output: Record<string, unknown>;
  screenshot?: ScreenshotPayload;
}

export interface ShellCommandRunDetails {
  shell: "powershell" | "cmd";
  command: string;
  workingDirectory: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
}

export interface ToolDefinition {
  name: AgentToolName;
  description: string;
  parameters: Record<string, unknown>;
}

export interface DesktopAutomationBackend {
  captureScreen(): Promise<ScreenshotPayload>;
  activeWindow(): Promise<string>;
  currentMousePosition(): Promise<unknown>;
  discoverApps(query: string): Promise<unknown[]>;
  launchApp(query: string): Promise<unknown>;
  mouseClick(
    x: number,
    y: number,
    button?: string,
    clicks?: number
  ): Promise<unknown>;
  mouseMove(x: number, y: number): Promise<unknown>;
  mouseDrag(
    endX: number,
    endY: number,
    startX?: number,
    startY?: number
  ): Promise<unknown>;
  mouseScroll(
    deltaNotches: number,
    x?: number,
    y?: number
  ): Promise<unknown>;
  keyboardType(text: string): Promise<unknown>;
  keyboardShortcut(
    keyCodes: number[],
    keys?: string[]
  ): Promise<unknown>;
}
