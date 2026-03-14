import OpenAI from "openai";
import { spawn } from "node:child_process";
import type {
  AgentEvent,
  AgentLogCategory,
  AgentModelCatalog,
  AgentModelCatalogRequest,
  AgentProvider,
  AgentRunRequest,
  AgentToolName,
  ScreenshotPayload
} from "../../../shared/types";
import { DEFAULT_MODELS, FALLBACK_MODELS } from "../../../shared/models";
import {
  CODEX_RESPONSES_URL,
  CodexTransport,
  type CodexCredentials
} from "../codex-client";
import { WindowsAutomation } from "../../windows/automation";
import {
  PackageHelperExecutionError,
  PackageWindowsAutomation,
  type PackageHelperRunDetails
} from "../../windows/package-automation";
import type { PowerShellRunDetails } from "../../windows/powershell";
import { PowerShellExecutionError } from "../../windows/powershell";
import {
  DEFAULT_COMPATIBLE_BASE_URL,
  GEMINI_BASE_URL,
  MODEL_DISCOVERY_TIMEOUT_MS
} from "./constants";
import {
  buildSystemPrompt,
  providerLabel
} from "./prompt";
import {
  buildFreshScreenshotMessage,
  screenshotToChatMessage,
  screenshotToResponsesInput
} from "./responses";
import {
  buildChatTools,
  buildResponsesTools,
  emitResponsesObservations
} from "./tooling";
import {
  executeTool as executeToolCall,
  executeToolWithRetry as executeToolCallWithRetry
} from "./tool-execution";
import type {
  DesktopAutomationBackend,
  ResponseInputItem,
  ShellCommandRunDetails,
  ToolExecutionResult
} from "./types";
import {
  buildModelOptions,
  clipBlock,
  filterListedModelIds,
  normalizeAssistantText,
  normalizeBaseUrl,
  normalizeEnabledTools,
  normalizeError,
  normalizeResponsesText,
  sanitizeChatMessages,
  sanitizeForLog,
  summarizeInlineMessage,
  withTimeout
} from "./utils";

export class WindowsComputerAgent {
  private automation: DesktopAutomationBackend | null = null;
  private readonly abortController = new AbortController();
  private running = false;

  constructor(private readonly emitEvent: (event: AgentEvent) => void) {}

  isRunning(): boolean {
    return this.running;
  }

  stop(): void {
    if (!this.running) {
      return;
    }

    this.abortController.abort();
    this.emitEvent({
      type: "status",
      status: "stopped",
      message: "Stopping after the current step..."
    });
  }

  private assertNotAborted(): void {
    if (this.abortController.signal.aborted) {
      throw new Error("Run stopped by user.");
    }
  }

  private getAutomation(): DesktopAutomationBackend {
    if (!this.automation) {
      throw new Error("Automation backend is not initialized.");
    }

    return this.automation;
  }

  private log(
    message: string,
    level: "info" | "warn" | "error" = "info",
    category: AgentLogCategory = "system"
  ): void {
    if (level === "error") {
      console.error(`[agent:${category}:${level}] ${message}`);
    } else if (level === "warn") {
      console.warn(`[agent:${category}:${level}] ${message}`);
    } else {
      console.log(`[agent:${category}:${level}] ${message}`);
    }

    this.emitEvent({ type: "log", level, category, message });
  }

  private logPowerShellFailure(error: PowerShellExecutionError): void {
    this.log(`PowerShell failure: ${error.message}`, "error", "powershell");
    this.log(
      "The full PowerShell command, script, stdout, and stderr were logged in the execution report above.",
      "error",
      "powershell"
    );
  }

  private logPowerShellExecution(details: PowerShellRunDetails): void {
    this.log("PowerShell execution report:", "info", "powershell");
    this.log(`PowerShell command: ${details.command}`, "info", "powershell");
    this.log(`PowerShell exit code: ${details.exitCode ?? "null"}`, "info", "powershell");
    this.log(`PowerShell script:\n${details.script}`, "info", "powershell");
    this.log(`PowerShell stdout:\n${details.stdout || "(empty)"}`, "info", "powershell");
    this.log(`PowerShell stderr:\n${details.stderr || "(empty)"}`, "info", "powershell");
  }

  private logPackageExecution(details: PackageHelperRunDetails): void {
    this.log("Package backend execution report:", "info", "backend");
    this.log(`Package helper command: ${details.command}`, "info", "backend");
    this.log(`Package helper action: ${details.action}`, "info", "backend");
    this.log(`Package helper exit code: ${details.exitCode ?? "null"}`, "info", "backend");
    this.log(`Package helper stdout:\n${details.stdout || "(empty)"}`, "info", "backend");
    this.log(`Package helper stderr:\n${details.stderr || "(empty)"}`, "info", "backend");
  }

  private logPackageFailure(error: PackageHelperExecutionError): void {
    this.log(`Package helper failure: ${error.message}`, "error", "backend");
    this.log(
      `Package helper retryable: ${error.retryable ? "yes" : "no"}`,
      "error",
      "backend"
    );
    this.log(
      "The full package helper command, stdout, and stderr were logged in the execution report above.",
      "error",
      "backend"
    );
  }

  private logShellExecution(details: ShellCommandRunDetails): void {
    this.log("Shell command execution report:", "info", "backend");
    this.log(`Shell: ${details.shell}`, "info", "backend");
    this.log(`Working directory: ${details.workingDirectory}`, "info", "backend");
    this.log(`Command: ${details.command}`, "info", "backend");
    this.log(`Shell exit code: ${details.exitCode ?? "null"}`, "info", "backend");
    this.log(`Shell timed out: ${details.timedOut ? "yes" : "no"}`, "info", "backend");
    this.log(`Shell stdout:\n${details.stdout || "(empty)"}`, "info", "backend");
    this.log(`Shell stderr:\n${details.stderr || "(empty)"}`, "info", "backend");
  }

  private logApiRequest(label: string, payload: Record<string, unknown>): void {
    const serialized = JSON.stringify(sanitizeForLog(payload), null, 2);
    this.log(`${label} request:\n${clipBlock(serialized, 12000)}`, "info", "api");
  }

  private logApiFailure(error: unknown): void {
    const rawError =
      error && typeof error === "object"
        ? Object.fromEntries(
            Object.getOwnPropertyNames(error).map((key) => [
              key,
              (error as Record<string, unknown>)[key]
            ])
          )
        : error;

    const detail = {
      name: error instanceof Error ? error.name : typeof error,
      message: normalizeError(error),
      stack: error instanceof Error ? error.stack : undefined,
      status: typeof (error as { status?: unknown })?.status === "number" ? (error as { status: number }).status : undefined,
      code: (error as { code?: unknown })?.code,
      type: (error as { type?: unknown })?.type,
      param: (error as { param?: unknown })?.param,
      request_id: (error as { request_id?: unknown })?.request_id,
      headers: (error as { headers?: unknown })?.headers,
      error: (error as { error?: unknown })?.error,
      body: (error as { body?: unknown })?.body,
      raw: rawError
    };

    this.log(
      `API failure details:\n${clipBlock(JSON.stringify(sanitizeForLog(detail), null, 2), 12000)}`,
      "error",
      "api"
    );
  }

  private getCodexTransport(): CodexTransport {
    return new CodexTransport({
      signal: this.abortController.signal,
      logApiRequest: (label, payload) => this.logApiRequest(label, payload)
    });
  }

  private resolveCodexCredentials(overrideToken?: string): CodexCredentials {
    return this.getCodexTransport().resolveCredentials(overrideToken);
  }

  private async requestCodexResponse(
    credentials: CodexCredentials,
    requestBody: Record<string, unknown>
  ): Promise<any> {
    return await this.getCodexTransport().requestResponse(credentials, requestBody);
  }

  private createClient(
    provider: Exclude<AgentProvider, "codex">,
    apiKey: string,
    baseUrl?: string
  ): OpenAI {
    if (provider === "gemini") {
      return new OpenAI({
        apiKey,
        baseURL: GEMINI_BASE_URL,
        defaultHeaders: {
          "x-goog-api-client": "windows-computer-agent/0.1.0"
        }
      });
    }

    if (provider === "openai-compatible") {
      if (!baseUrl?.trim()) {
        throw new Error("An OpenAI-compatible base URL is required.");
      }

      return new OpenAI({
        apiKey,
        baseURL: normalizeBaseUrl(baseUrl)
      });
    }

    return new OpenAI({ apiKey });
  }

  private resolveProviderApiKey(
    provider: AgentProvider,
    overrideApiKey?: string
  ): string | undefined {
    const manualApiKey = overrideApiKey?.trim();
    if (manualApiKey) {
      return manualApiKey;
    }

    if (provider === "codex") {
      return process.env.CODEX_ACCESS_TOKEN?.trim() || undefined;
    }

    if (provider === "gemini") {
      return process.env.GEMINI_API_KEY?.trim() || undefined;
    }

    if (provider === "openai-compatible") {
      return (
        process.env.OPENAI_COMPATIBLE_API_KEY?.trim() ||
        process.env.XAI_API_KEY?.trim() ||
        undefined
      );
    }

    return process.env.OPENAI_API_KEY?.trim() || undefined;
  }

  private resolveConfiguredBaseUrl(
    provider: AgentProvider,
    overrideBaseUrl?: string
  ): string | undefined {
    if (provider !== "openai-compatible") {
      return undefined;
    }

    return (
      overrideBaseUrl?.trim() ||
      process.env.OPENAI_COMPATIBLE_BASE_URL?.trim() ||
      process.env.XAI_BASE_URL?.trim() ||
      DEFAULT_COMPATIBLE_BASE_URL
    );
  }

  private buildFallbackModelCatalog(
    provider: AgentProvider,
    message?: string
  ): AgentModelCatalog {
    return {
      provider,
      defaultModel: DEFAULT_MODELS[provider],
      models: buildModelOptions(
        FALLBACK_MODELS[provider],
        DEFAULT_MODELS[provider],
        FALLBACK_MODELS[provider]
      ),
      source: "fallback",
      message
    };
  }

  async listAvailableModels(
    request: AgentModelCatalogRequest
  ): Promise<AgentModelCatalog> {
    const provider = request.provider ?? "openai";
    console.log(`[models] Starting model discovery for provider "${provider}".`);

    if (provider === "codex") {
      console.log('[models] Codex uses the curated fallback model list.');
      return this.buildFallbackModelCatalog(
        provider,
        "Codex model discovery is using the curated list bundled with this app."
      );
    }

    const apiKey = this.resolveProviderApiKey(provider, request.apiKey);
    if (!apiKey) {
      console.log(
        `[models] No API key available for provider "${provider}". Returning fallback models.`
      );
      const credentialName =
        provider === "gemini"
          ? "a Gemini API key"
          : provider === "openai-compatible"
            ? "a provider API key"
            : "an OpenAI API key";

      return this.buildFallbackModelCatalog(
        provider,
        `Enter ${credentialName} to load the live model list. Showing curated defaults for now.`
      );
    }

    const baseUrl = this.resolveConfiguredBaseUrl(provider, request.baseUrl);
    if (provider === "openai-compatible" && !baseUrl) {
      console.log(
        '[models] No base URL available for the OpenAI-compatible provider. Returning fallback models.'
      );
      return this.buildFallbackModelCatalog(
        provider,
        "Enter a base URL to load models from your OpenAI-compatible provider."
      );
    }

    try {
      const client = this.createClient(provider, apiKey, baseUrl);
      console.log(
        `[models] Fetching live models for provider "${provider}"${baseUrl ? ` from ${baseUrl}` : ""}.`
      );
      const page = await withTimeout(
        client.models.list(),
        MODEL_DISCOVERY_TIMEOUT_MS,
        `Model discovery timed out after ${Math.round(MODEL_DISCOVERY_TIMEOUT_MS / 1000)} seconds.`
      );
      const modelIds = filterListedModelIds(
        provider,
        Array.isArray(page.data) ? page.data.map((model) => model.id) : []
      );
      console.log(
        `[models] Provider "${provider}" returned ${Array.isArray(page.data) ? page.data.length : 0} raw models and ${modelIds.length} filtered models.`
      );

      if (modelIds.length === 0) {
        console.log(
          `[models] No supported chat-capable models were found for provider "${provider}". Returning fallback models.`
        );
        return this.buildFallbackModelCatalog(
          provider,
          `${providerLabel(provider)} did not return any chat-capable models from /models. Showing curated defaults instead.`
        );
      }

      console.log(
        `[models] Model discovery for provider "${provider}" succeeded with ${modelIds.length} models.`
      );
      return {
        provider,
        defaultModel: DEFAULT_MODELS[provider],
        models: buildModelOptions(modelIds, DEFAULT_MODELS[provider]),
        source: "live",
        message: `Loaded ${modelIds.length} models from ${providerLabel(provider)}.`
      };
    } catch (error) {
      console.error(
        `[models] Model discovery for provider "${provider}" failed: ${normalizeError(error)}`
      );
      return this.buildFallbackModelCatalog(
        provider,
        `Could not load models from ${providerLabel(provider)}: ${summarizeInlineMessage(normalizeError(error))}`
      );
    }
  }

  private initializeAutomation(backend: AgentRunRequest["automationBackend"]): void {
    if (backend === "packages") {
      this.automation = new PackageWindowsAutomation((details) =>
        this.logPackageExecution(details)
      );
      return;
    }

    this.automation = new WindowsAutomation((details) =>
      this.logPowerShellExecution(details)
    );
  }

  private screenshotToResponsesInput(message: string, screenshot: ScreenshotPayload): ResponseInputItem {
    return screenshotToResponsesInput(message, screenshot);
  }

  private screenshotToChatMessage(message: string, screenshot: ScreenshotPayload): Record<string, unknown> {
    return screenshotToChatMessage(message, screenshot);
  }

  private buildFreshScreenshotMessage(
    toolName: string,
    screenshot: ScreenshotPayload
  ): string {
    return buildFreshScreenshotMessage(toolName, screenshot);
  }

  private async captureAutoScreenshot(toolName: AgentToolName): Promise<ScreenshotPayload> {
    this.log(`Auto-capturing screenshot after ${toolName}.`, "info", "screenshot");
    const screenshot = await this.getAutomation().captureScreen();
    this.emitEvent({ type: "screenshot", screenshot });
    return screenshot;
  }

  private async runShellCommand(
    command: string,
    shell: "powershell" | "cmd" = "powershell",
    workingDirectory?: string,
    timeoutMs = 120000
  ): Promise<Record<string, unknown>> {
    const cwd = workingDirectory?.trim() || process.cwd();
    const boundedTimeout = Math.max(1000, Math.min(timeoutMs, 600000));
    const args =
      shell === "cmd"
        ? ["/d", "/s", "/c", command]
        : ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command];
    const executable = shell === "cmd" ? "cmd.exe" : "powershell.exe";

    const details = await new Promise<ShellCommandRunDetails>((resolve, reject) => {
      const child = spawn(executable, args, {
        cwd,
        env: process.env,
        stdio: ["ignore", "pipe", "pipe"]
      });

      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill();
      }, boundedTimeout);

      child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
      child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({
          shell,
          command,
          workingDirectory: cwd,
          stdout: Buffer.concat(stdout).toString("utf8").trim(),
          stderr: Buffer.concat(stderr).toString("utf8").trim(),
          exitCode: code,
          timedOut
        });
      });
    });

    this.logShellExecution(details);

    return {
      ok: !details.timedOut && details.exitCode === 0,
      shell: details.shell,
      command: details.command,
      workingDirectory: details.workingDirectory,
      exitCode: details.exitCode,
      timedOut: details.timedOut,
      stdout: details.stdout,
      stderr: details.stderr
    };
  }

  private buildResponsesTools(
    enabledTools: AgentToolName[],
    allowWebSearch: boolean
  ): Array<Record<string, unknown>> {
    return buildResponsesTools(enabledTools, allowWebSearch);
  }

  private buildChatTools(enabledTools: AgentToolName[]): Array<Record<string, unknown>> {
    return buildChatTools(enabledTools);
  }

  private emitResponsesObservations(response: any): void {
    emitResponsesObservations(response, (message, level, category) =>
      this.log(message, level, category)
    );
  }

  private async executeTool(
    call: any,
    enabledToolSet: Set<AgentToolName>
  ): Promise<ToolExecutionResult> {
    const result = await executeToolCall(call, {
      automation: this.getAutomation(),
      enabledToolSet,
      runShellCommand: (command, shell, workingDirectory, timeoutMs) =>
        this.runShellCommand(command, shell, workingDirectory, timeoutMs),
      captureAutoScreenshot: (toolName) => this.captureAutoScreenshot(toolName),
      log: (message, level, category) => this.log(message, level, category),
      assertNotAborted: () => this.assertNotAborted()
    });

    if (call?.name === "capture_screen" && result.screenshot) {
      this.emitEvent({ type: "screenshot", screenshot: result.screenshot });
    }

    return result;
  }

  private async executeToolWithRetry(
    call: any,
    enabledToolSet: Set<AgentToolName>
  ): Promise<ToolExecutionResult> {
    return await executeToolCallWithRetry(call, {
      automation: this.getAutomation(),
      enabledToolSet,
      runShellCommand: (command, shell, workingDirectory, timeoutMs) =>
        this.runShellCommand(command, shell, workingDirectory, timeoutMs),
      captureAutoScreenshot: (toolName) => this.captureAutoScreenshot(toolName),
      log: (message, level, category) => this.log(message, level, category),
      assertNotAborted: () => this.assertNotAborted()
    });
  }

  private async runWithResponses(
    client: OpenAI,
    request: AgentRunRequest,
    initialScreenshot: ScreenshotPayload,
    allowHostedWebSearch: boolean
  ): Promise<void> {
    const enabledToolSet = new Set<AgentToolName>(request.enabledTools);
    const tools = this.buildResponsesTools(request.enabledTools, allowHostedWebSearch);
    const initialInput: ResponseInputItem[] = [
      this.screenshotToResponsesInput(
        `User task: ${request.task}\nYou are seeing the current Windows desktop before you take action.`,
        initialScreenshot
      )
    ];

    const initialRequestBody = {
      model: request.model,
      instructions: buildSystemPrompt(
        allowHostedWebSearch,
        request.enabledTools,
        request.task,
        request.hostWindowTitle
      ),
      input: initialInput,
      tools,
      tool_choice: "auto",
      include: allowHostedWebSearch ? ["web_search_call.action.sources"] : undefined
    } as Record<string, unknown>;

    if (request.provider === "openai") {
      initialRequestBody.reasoning = { effort: "medium" };
    }

    this.logApiRequest("OpenAI /responses (initial)", initialRequestBody);

    let response = await client.responses.create(initialRequestBody as any);

    for (let turn = 1; turn <= request.maxTurns; turn += 1) {
      this.assertNotAborted();
      this.emitEvent({
        type: "status",
        status: "running",
        message: `Running step ${turn} of ${request.maxTurns}...`
      });

      this.emitResponsesObservations(response);

      const toolCalls = (
        (Array.isArray(response.output) ? response.output : []).filter(
          (item: any) => item?.type === "function_call"
        ) as any[]
      );
      const responseText = normalizeResponsesText(response);

      if (toolCalls.length === 0) {
        const finalMessage = responseText || "The agent finished without a final message.";

        this.emitEvent({
          type: "status",
          status: "completed",
          message: "Task finished."
        });
        this.emitEvent({
          type: "final",
          success: true,
          message: finalMessage
        });
        return;
      }

      const nextInput: ResponseInputItem[] = [];

      for (const toolCall of toolCalls) {
        const result = await this.executeToolWithRetry(toolCall, enabledToolSet);
        nextInput.push({
          type: "function_call_output",
          call_id: toolCall.call_id,
          output: JSON.stringify(result.output)
        });

        if (result.screenshot) {
          nextInput.push(
            this.screenshotToResponsesInput(
              this.buildFreshScreenshotMessage(toolCall.name, result.screenshot),
              result.screenshot
            )
          );
        }
      }

      if (!responseText && toolCalls.length > 0) {
        this.log(
          "Model emitted tool calls without a short observation/plan. Reminding it to narrate the next step.",
          "warn",
          "model"
        );
        nextInput.push({
          role: "user",
          content:
            "Before your next tool call, briefly say what changed on screen and why the next action is needed."
        });
      }

      const followUpRequestBody = {
        model: request.model,
        previous_response_id: response.id,
        input: nextInput,
        tools,
        tool_choice: "auto",
        include: allowHostedWebSearch ? ["web_search_call.action.sources"] : undefined
      } as Record<string, unknown>;

      if (request.provider === "openai") {
        followUpRequestBody.reasoning = { effort: "medium" };
      }

      this.logApiRequest("OpenAI /responses (follow-up)", followUpRequestBody);

      response = await client.responses.create(followUpRequestBody as any);
    }

    throw new Error(`The agent reached the max turn limit (${request.maxTurns}) before finishing.`);
  }

  private async runWithCodexResponses(
    credentials: CodexCredentials,
    request: AgentRunRequest,
    initialScreenshot: ScreenshotPayload
  ): Promise<void> {
    const enabledToolSet = new Set<AgentToolName>(request.enabledTools);
    const tools = this.buildResponsesTools(request.enabledTools, false);
    const instructions = buildSystemPrompt(
      false,
      request.enabledTools,
      request.task,
      request.hostWindowTitle
    );
    const transcript: ResponseInputItem[] = [
      this.screenshotToResponsesInput(
        `User task: ${request.task}\nYou are seeing the current Windows desktop before you take action.`,
        initialScreenshot
      )
    ];

    for (let turn = 1; turn <= request.maxTurns; turn += 1) {
      this.assertNotAborted();
      this.emitEvent({
        type: "status",
        status: "running",
        message: `Running step ${turn} of ${request.maxTurns}...`
      });

      const requestBody = {
        model: request.model,
        instructions,
        input: transcript,
        tools,
        tool_choice: "auto",
        reasoning: { effort: "medium" }
      } as Record<string, unknown>;

      const response = await this.requestCodexResponse(credentials, requestBody);
      this.emitResponsesObservations(response);

      const toolCalls = (
        (Array.isArray(response.output) ? response.output : []).filter(
          (item: any) => item?.type === "function_call"
        ) as any[]
      );
      const responseText = normalizeResponsesText(response);

      if (toolCalls.length === 0) {
        const finalMessage = responseText || "The agent finished without a final message.";
        this.emitEvent({
          type: "status",
          status: "completed",
          message: "Task finished."
        });
        this.emitEvent({
          type: "final",
          success: true,
          message: finalMessage
        });
        return;
      }

      for (const toolCall of toolCalls) {
        transcript.push(toolCall);
      }

      for (const toolCall of toolCalls) {
        const result = await this.executeToolWithRetry(toolCall, enabledToolSet);
        transcript.push({
          type: "function_call_output",
          call_id: toolCall.call_id,
          output: JSON.stringify(result.output)
        });

        if (result.screenshot) {
          transcript.push(
            this.screenshotToResponsesInput(
              this.buildFreshScreenshotMessage(toolCall.name, result.screenshot),
              result.screenshot
            )
          );
        }
      }

      if (!responseText) {
        this.log(
          "Model emitted tool calls without a short observation/plan. Reminding it to narrate the next step.",
          "warn",
          "model"
        );
        transcript.push({
          role: "user",
          content: [
            {
              type: "input_text",
              text: "Before your next tool call, briefly say what changed on screen and why the next action is needed."
            }
          ]
        });
      }
    }

    throw new Error(`The agent reached the max turn limit (${request.maxTurns}) before finishing.`);
  }

  private async runWithChatCompletions(
    client: OpenAI,
    request: AgentRunRequest,
    initialScreenshot: ScreenshotPayload,
    providerLabel: string
  ): Promise<void> {
    const enabledToolSet = new Set<AgentToolName>(request.enabledTools);
    const tools = this.buildChatTools(request.enabledTools);
    const messages: Array<Record<string, unknown>> = [
      {
        role: "system",
        content: buildSystemPrompt(
          false,
          request.enabledTools,
          request.task,
          request.hostWindowTitle
        )
      },
      this.screenshotToChatMessage(
        `User task: ${request.task}\nYou are seeing the current Windows desktop before you take action.`,
        initialScreenshot
      )
    ];

    if (request.allowWebSearch) {
      this.log(
        `${providerLabel} is using Chat Completions compatibility mode. Built-in hosted web search is not wired in this path yet, so the run will rely on screenshots and local tools.`,
        "warn",
        "api"
      );
    }

    for (let turn = 1; turn <= request.maxTurns; turn += 1) {
      this.assertNotAborted();
      this.emitEvent({
        type: "status",
        status: "running",
        message: `Running step ${turn} of ${request.maxTurns}...`
      });

      const sanitized = sanitizeChatMessages(messages, enabledToolSet);
      if (sanitized.removedToolCalls.length > 0) {
        const invalidNames = Array.from(new Set(sanitized.removedToolCalls)).join(", ");
        this.log(
          `Removed disabled tool calls from outbound request: ${invalidNames}.`,
          "warn",
          "tool"
        );
      }

      const requestBody = {
        model: request.model,
        messages: sanitized.messages,
        tools,
        tool_choice: "auto"
      } as Record<string, unknown>;

      this.logApiRequest(`${providerLabel} /chat/completions`, requestBody);

      const completion = await client.chat.completions.create(requestBody as any);

      const message = completion.choices?.[0]?.message;
      if (!message) {
        throw new Error("Gemini returned no assistant message.");
      }

      const assistantText = normalizeAssistantText(message.content);
      if (assistantText) {
        this.log(`Model: ${assistantText}`, "info", "model");
      }

      const rawToolCalls = Array.isArray(message.tool_calls)
        ? message.tool_calls.filter((toolCall: any) => toolCall?.type === "function")
        : [];
      const toolCalls = rawToolCalls.filter((toolCall: any) =>
        enabledToolSet.has(toolCall?.function?.name as AgentToolName)
      );
      const invalidToolCalls = rawToolCalls.filter(
        (toolCall: any) => !enabledToolSet.has(toolCall?.function?.name as AgentToolName)
      );

      const assistantMessage: Record<string, unknown> = {
        role: "assistant",
        content: message.content ?? null
      };

      if (toolCalls.length > 0) {
        assistantMessage.tool_calls = toolCalls;
      }

      messages.push(assistantMessage);

      if (!assistantText && rawToolCalls.length > 0) {
        this.log(
          "Model emitted tool calls without a short observation/plan. Reminding it to narrate the next step.",
          "warn",
          "model"
        );
      }

      if (invalidToolCalls.length > 0) {
        const invalidNames = invalidToolCalls
          .map((toolCall: any) => toolCall?.function?.name)
          .filter(Boolean)
          .join(", ");
        this.log(
          `Model attempted disabled tools: ${invalidNames}. They were not sent back to the API.`,
          "warn",
          "tool"
        );
      }

      if (toolCalls.length === 0 && invalidToolCalls.length > 0) {
        messages.push({
          role: "user",
          content: `Those tool calls are disabled for this run. Only use these tools: ${request.enabledTools.join(", ")}.`
        });
        continue;
      }

      if (toolCalls.length === 0) {
        const finalMessage = assistantText || "The agent finished without a final message.";
        this.emitEvent({
          type: "status",
          status: "completed",
          message: "Task finished."
        });
        this.emitEvent({
          type: "final",
          success: true,
          message: finalMessage
        });
        return;
      }

      for (const toolCall of toolCalls) {
        const result = await this.executeToolWithRetry(
          {
            name: toolCall.function?.name,
            arguments: toolCall.function?.arguments,
            call_id: toolCall.id
          },
          enabledToolSet
        );

        messages.push({
          role: "tool",
          tool_call_id: toolCall.id,
          content: JSON.stringify(result.output)
        });

        if (result.screenshot) {
          messages.push(
            this.screenshotToChatMessage(
              this.buildFreshScreenshotMessage(
                toolCall.function?.name ?? "tool",
                result.screenshot
              ),
              result.screenshot
            )
          );
        }
      }

      if (!assistantText && toolCalls.length > 0) {
        messages.push({
          role: "user",
          content:
            "Before your next tool call, briefly say what changed on screen and why the next action is needed."
        });
      }
    }

    throw new Error(`The agent reached the max turn limit (${request.maxTurns}) before finishing.`);
  }

  async run(request: AgentRunRequest): Promise<void> {
    if (this.running) {
      throw new Error("The agent is already running.");
    }

    this.running = true;
    this.emitEvent({
      type: "status",
      status: "running",
      message: "Capturing the desktop and starting the agent..."
    });

    try {
      const provider = request.provider ?? "openai";
      const automationBackend = request.automationBackend ?? "powershell";
      const envApiKey =
        provider === "codex"
          ? process.env.CODEX_ACCESS_TOKEN
          : provider === "gemini"
          ? process.env.GEMINI_API_KEY
          : provider === "openai-compatible"
            ? process.env.OPENAI_COMPATIBLE_API_KEY ?? process.env.XAI_API_KEY
            : process.env.OPENAI_API_KEY;
      const apiKey = request.apiKey?.trim() || envApiKey;
      const configuredBaseUrl =
        provider === "openai-compatible"
          ? request.baseUrl?.trim() ||
            process.env.OPENAI_COMPATIBLE_BASE_URL ||
            process.env.XAI_BASE_URL ||
            DEFAULT_COMPATIBLE_BASE_URL
          : undefined;
      const codexCredentials =
        provider === "codex" ? this.resolveCodexCredentials(request.apiKey) : null;

      this.assertNotAborted();
      this.initializeAutomation(automationBackend);
      const client =
        provider === "codex"
          ? null
          : (() => {
              if (!apiKey) {
                throw new Error(
                  provider === "gemini"
                    ? "GEMINI_API_KEY is missing. Add it to the UI or your environment."
                    : provider === "openai-compatible"
                      ? "An API key is required for OpenAI-compatible mode. Add it to the UI or set OPENAI_COMPATIBLE_API_KEY or XAI_API_KEY."
                      : "OPENAI_API_KEY is missing. Add it to the UI or your environment."
                );
              }

              return this.createClient(provider, apiKey, configuredBaseUrl);
            })();
      const allowHostedWebSearch = request.allowWebSearch && provider === "openai";
      const enabledTools = normalizeEnabledTools(request.enabledTools);
      request.enabledTools = enabledTools;
      this.log(`Automation backend: ${automationBackend}`, "info", "backend");
      this.log(`Provider: ${provider}`, "info", "system");
      this.log(`Model: ${request.model}`, "info", "model");
      this.log(`Enabled tools: ${enabledTools.join(", ") || "(none)"}`, "info", "tool");
      if (enabledTools.length === 0) {
        this.log(
          "No tools are enabled for this run. The model will only be able to reason over the initial screenshot and respond in text.",
          "warn",
          "tool"
        );
      }
      if (provider === "gemini") {
        this.log(`Gemini base URL: ${GEMINI_BASE_URL}`, "info", "api");
      } else if (provider === "codex") {
        this.log(`Codex endpoint: ${CODEX_RESPONSES_URL}`, "info", "api");
        this.log(`Codex auth source: ${codexCredentials?.source ?? "unknown"}`, "info", "api");
        if (request.allowWebSearch) {
          this.log(
            "Hosted web search is not wired into the Codex transport in this app yet. It will rely on screenshots and local tools instead.",
            "warn",
            "api"
          );
        }
      } else if (provider === "openai-compatible") {
        this.log(`OpenAI-compatible base URL: ${configuredBaseUrl}`, "info", "api");
        if (request.allowWebSearch && !allowHostedWebSearch) {
          this.log(
            "Hosted web search is disabled for custom OpenAI-compatible mode in this app. It will rely on screenshots and local tools instead.",
            "warn",
            "api"
          );
        }
      }

      this.log("Tool: capture_screen (initial desktop snapshot)", "info", "tool");
      const initialScreenshot = await this.getAutomation().captureScreen();
      this.emitEvent({ type: "screenshot", screenshot: initialScreenshot });

      if (provider === "codex") {
        await this.runWithCodexResponses(
          codexCredentials ?? this.resolveCodexCredentials(request.apiKey),
          request,
          initialScreenshot
        );
      } else if (provider === "gemini") {
        await this.runWithChatCompletions(client!, request, initialScreenshot, "Gemini");
      } else if (provider === "openai-compatible") {
        await this.runWithChatCompletions(
          client!,
          request,
          initialScreenshot,
          "OpenAI-compatible"
        );
      } else {
        await this.runWithResponses(client!, request, initialScreenshot, allowHostedWebSearch);
      }
    } catch (error) {
      if (error instanceof PowerShellExecutionError) {
        this.logPowerShellFailure(error);
      } else if (error instanceof PackageHelperExecutionError) {
        this.logPackageFailure(error);
      } else {
        this.logApiFailure(error);
      }

      const message = normalizeError(error);
      const stopped = this.abortController.signal.aborted;

      this.emitEvent({
        type: "status",
        status: stopped ? "stopped" : "failed",
        message
      });
      this.emitEvent({
        type: "final",
        success: false,
        message
      });
    } finally {
      this.running = false;
      this.automation = null;
    }
  }
}
