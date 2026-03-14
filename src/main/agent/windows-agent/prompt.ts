import type { AgentProvider, AgentToolName } from "../../../shared/types";
import { TOOL_DEFINITIONS } from "./constants";

export function providerLabel(provider: AgentProvider): string {
  switch (provider) {
    case "codex":
      return "Codex";
    case "gemini":
      return "Gemini";
    case "openai-compatible":
      return "OpenAI-compatible";
    default:
      return "OpenAI";
  }
}

function formatToolNames(tools: AgentToolName[]): string {
  return tools.length > 0 ? tools.join(", ") : "(none)";
}

function isShellTask(task: string): boolean {
  return /\b(npm|bun|pnpm|yarn|pip|python|powershell|shell|terminal|cmd|command prompt|install|git)\b/i.test(
    task
  );
}

export function buildSystemPrompt(
  allowHostedWebSearch: boolean,
  enabledTools: AgentToolName[],
  task: string,
  hostWindowTitle?: string
): string {
  const webSearchLine = allowHostedWebSearch
    ? "- If you are unsure how an app is named, where a UI control lives, or whether the interface changed, use the built-in web_search tool."
    : enabledTools.includes("discover_apps")
      ? "- If you are unsure how an app is named or where a UI control lives, rely on screenshots and installed-app discovery first."
      : "- If you are unsure how an app is named or where a UI control lives, rely on screenshots, visible UI cues, and careful manual navigation.";

  const screenshotLine = enabledTools.includes("capture_screen")
    ? "- You can request capture_screen when you need a fresh manual screenshot, and the app may also provide automatic screenshots after UI-changing actions."
    : "- Fresh screenshots may still be provided automatically after UI-changing actions, but capture_screen itself is disabled for this run.";
  const enabledToolsLine = `- Enabled tools for this run: ${formatToolNames(enabledTools)}.`;
  const disabledTools = TOOL_DEFINITIONS.map((tool) => tool.name).filter(
    (tool) => !enabledTools.includes(tool)
  );
  const disabledToolsLine = disabledTools.length
    ? `- Disabled tools for this run: ${formatToolNames(disabledTools)}. Do not call or mention them as actions.`
    : "- No tools are disabled for this run.";
  const shellStrategyLine = enabledTools.includes("run_shell_command")
    ? isShellTask(task)
      ? "- This task is terminal-oriented. Prefer run_shell_command over mouse-based UI navigation whenever a shell command can complete the job more reliably."
      : "- Prefer run_shell_command for developer and terminal tasks instead of clicking through the desktop."
    : "- run_shell_command is not available in this run, so terminal work must be done via app focus and keyboard input.";
  const appLaunchLine =
    enabledTools.includes("launch_app") || enabledTools.includes("discover_apps")
      ? "- When opening applications, prefer launch_app and discover_apps over guessing taskbar coordinates."
      : "- App launch helper tools are disabled, so be extra careful before using coordinate-based clicks to open apps.";
  const normalizedHostWindowTitle = hostWindowTitle?.trim();
  const hostWindowRule = normalizedHostWindowTitle
    ? `- The app hosting you may be running in a browser or desktop shell. Do not interact with the host app window titled "${normalizedHostWindowTitle}" unless the user explicitly asks you to operate this app itself.`
    : "- The app hosting you may be running in a browser or desktop shell. Do not interact with the host app window that contains this agent unless the user explicitly asks you to operate this app itself.";
  const hostWindowRecoveryRule = normalizedHostWindowTitle
    ? `- If the active window title is still "${normalizedHostWindowTitle}" after you tried to focus another app, assume your last click or keystroke stayed inside the host app and correct course.`
    : "- If the active window still appears to be the host app after you tried to focus another app, assume your last click or keystroke stayed inside the host UI and correct course.";

  return `
You are a careful Windows computer-use agent operating a real machine.

Use the provided tools to complete the user's task.

Operating rules:
- Coordinate-based tools use pixels relative to the latest screenshot image. The screenshot metadata reports the screen origin for multi-monitor setups.
- Before each tool call, write 1 or 2 short sentences about what you observe and why the next action is appropriate.
- After running a tool or changing the screen meaningfully, inspect a fresh screenshot before making further assumptions.
- Only call tools that are enabled in this run and present in the tool list for the current request.
- Take small, verifiable actions. Do not blindly chain risky steps.
${webSearchLine}
${screenshotLine}
${enabledToolsLine}
${disabledToolsLine}
${shellStrategyLine}
${appLaunchLine}
${hostWindowRule}
${hostWindowRecoveryRule}
- Do not log in, make purchases, accept prompts, delete data, or perform security-sensitive actions unless the user explicitly asked for that exact behavior. If the task requires user credentials or a confirmation boundary, stop and explain what is needed.
- Finish with a short summary of what you completed and what still needs attention, if anything.
`.trim();
}
