import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface CodexCredentials {
  accessToken: string;
  refreshToken?: string;
  accountId?: string;
  source: string;
  authPath?: string;
  lastRefresh?: string;
}

interface CodexAuthJson {
  auth_mode?: string;
  OPENAI_API_KEY?: string | null;
  tokens?: {
    id_token?: string;
    access_token?: string;
    refresh_token?: string;
    account_id?: string | null;
  };
  last_refresh?: string;
}

interface RefreshResponse {
  id_token?: string;
  access_token?: string;
  refresh_token?: string;
}

interface CodexTransportOptions {
  fetchImpl?: typeof fetch;
  logApiRequest?: (label: string, payload: Record<string, unknown>) => void;
  responsesUrl?: string;
  refreshTokenUrl?: string;
  signal?: AbortSignal;
}

const TOKEN_REFRESH_INTERVAL_DAYS = 8;
const REFRESH_TOKEN_EXPIRED_MESSAGE =
  "Your access token could not be refreshed because your refresh token has expired. Please log out and sign in again.";
const REFRESH_TOKEN_REUSED_MESSAGE =
  "Your access token could not be refreshed because your refresh token was already used. Please log out and sign in again.";
const REFRESH_TOKEN_INVALIDATED_MESSAGE =
  "Your access token could not be refreshed because your refresh token was revoked. Please log out and sign in again.";
const REFRESH_TOKEN_UNKNOWN_MESSAGE =
  "Your access token could not be refreshed. Please log out and sign in again.";
const REFRESH_TOKEN_ACCOUNT_MISMATCH_MESSAGE =
  "Your access token could not be refreshed because you have since logged out or signed in to another account. Please sign in again.";
const DEFAULT_REFRESH_TOKEN_URL = "https://auth.openai.com/oauth/token";
const CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";

export const CODEX_RESPONSES_URL = "https://chatgpt.com/backend-api/codex/responses";

function normalizeString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function resolveCodexHomePath(): string {
  const configured = process.env.CODEX_HOME?.trim();
  if (configured) {
    return path.resolve(configured);
  }

  return path.join(os.homedir(), ".codex");
}

function getAuthPath(): string {
  return path.join(resolveCodexHomePath(), "auth.json");
}

function readAuthJson(authPath: string): CodexAuthJson {
  return JSON.parse(fs.readFileSync(authPath, "utf8")) as CodexAuthJson;
}

function readStoredCredentials(authPath: string): Partial<CodexCredentials> | null {
  try {
    const parsed = readAuthJson(authPath);
    const accessToken = normalizeString(parsed?.tokens?.access_token) ?? "";
    const refreshToken = normalizeString(parsed?.tokens?.refresh_token);
    const accountId = normalizeString(parsed?.tokens?.account_id);
    const lastRefresh = normalizeString(parsed?.last_refresh);

    if (!accessToken && !refreshToken) {
      return null;
    }

    return {
      accessToken,
      refreshToken,
      accountId,
      source: authPath,
      authPath,
      lastRefresh
    };
  } catch {
    return null;
  }
}

function writeAuthJson(authPath: string, auth: CodexAuthJson): void {
  fs.mkdirSync(path.dirname(authPath), { recursive: true });
  fs.writeFileSync(authPath, `${JSON.stringify(auth, null, 2)}\n`, "utf8");
}

function needsRefresh(lastRefresh: string | undefined): boolean {
  if (!lastRefresh) {
    return false;
  }

  const lastRefreshMs = Date.parse(lastRefresh);
  if (Number.isNaN(lastRefreshMs)) {
    return false;
  }

  const maxAgeMs = TOKEN_REFRESH_INTERVAL_DAYS * 24 * 60 * 60 * 1000;
  return Date.now() - lastRefreshMs >= maxAgeMs;
}

function updateCredentials(
  target: CodexCredentials,
  source: Partial<CodexCredentials>
): CodexCredentials {
  if (typeof source.accessToken === "string") {
    target.accessToken = source.accessToken;
  }

  if (Object.prototype.hasOwnProperty.call(source, "refreshToken")) {
    target.refreshToken = source.refreshToken;
  }

  if (Object.prototype.hasOwnProperty.call(source, "accountId")) {
    target.accountId = source.accountId;
  }

  if (typeof source.source === "string") {
    target.source = source.source;
  }

  if (Object.prototype.hasOwnProperty.call(source, "authPath")) {
    target.authPath = source.authPath;
  }

  if (Object.prototype.hasOwnProperty.call(source, "lastRefresh")) {
    target.lastRefresh = source.lastRefresh;
  }

  return target;
}

function extractRefreshTokenErrorCode(body: string): string | undefined {
  if (!body.trim()) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(body) as {
      error?: string | { code?: string };
      code?: string;
    };

    if (typeof parsed.error === "string" && parsed.error.trim()) {
      return parsed.error.trim();
    }

    if (
      parsed.error &&
      typeof parsed.error === "object" &&
      typeof parsed.error.code === "string" &&
      parsed.error.code.trim()
    ) {
      return parsed.error.code.trim();
    }

    if (typeof parsed.code === "string" && parsed.code.trim()) {
      return parsed.code.trim();
    }
  } catch {
    return undefined;
  }

  return undefined;
}

function classifyRefreshTokenFailure(body: string): Error {
  const normalizedCode = extractRefreshTokenErrorCode(body)?.toLowerCase();
  const message =
    normalizedCode === "refresh_token_expired"
      ? REFRESH_TOKEN_EXPIRED_MESSAGE
      : normalizedCode === "refresh_token_reused"
        ? REFRESH_TOKEN_REUSED_MESSAGE
        : normalizedCode === "refresh_token_invalidated"
          ? REFRESH_TOKEN_INVALIDATED_MESSAGE
          : REFRESH_TOKEN_UNKNOWN_MESSAGE;

  return new Error(message);
}

export class CodexTransport {
  private readonly fetchImpl: typeof fetch;
  private readonly logApiRequest?: (label: string, payload: Record<string, unknown>) => void;
  private readonly responsesUrl: string;
  private readonly refreshTokenUrl: string;
  private readonly signal?: AbortSignal;

  constructor(options: CodexTransportOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.logApiRequest = options.logApiRequest;
    this.responsesUrl = options.responsesUrl?.trim() || CODEX_RESPONSES_URL;
    this.refreshTokenUrl =
      options.refreshTokenUrl?.trim() ||
      process.env.CODEX_REFRESH_TOKEN_URL_OVERRIDE?.trim() ||
      DEFAULT_REFRESH_TOKEN_URL;
    this.signal = options.signal;
  }

  getResponsesUrl(): string {
    return this.responsesUrl;
  }

  resolveCredentials(overrideToken?: string): CodexCredentials {
    const manualToken = overrideToken?.trim() || process.env.CODEX_ACCESS_TOKEN?.trim();
    const manualAccountId = process.env.CODEX_ACCOUNT_ID?.trim();
    const authPath = getAuthPath();
    const storedCredentials = readStoredCredentials(authPath);

    if (manualToken) {
      const sourceLabel = overrideToken?.trim() ? "UI access token" : "CODEX_ACCESS_TOKEN";
      return {
        accessToken: manualToken,
        refreshToken: storedCredentials?.refreshToken,
        accountId: manualAccountId || storedCredentials?.accountId || undefined,
        source: storedCredentials?.refreshToken
          ? `${sourceLabel} + auth.json refresh token`
          : sourceLabel,
        authPath: storedCredentials?.authPath,
        lastRefresh: storedCredentials?.lastRefresh
      };
    }

    const parsed = storedCredentials;
    if (!parsed) {
      throw new Error(
        "Codex auth is missing. Leave the access-token field blank to use %CODEX_HOME%\\auth.json or %USERPROFILE%\\.codex\\auth.json, or provide CODEX_ACCESS_TOKEN."
      );
    }

    const accessToken = parsed.accessToken ?? "";
    const refreshToken = parsed.refreshToken;
    if (!accessToken && !refreshToken) {
      throw new Error(
        `Codex auth file "${authPath}" does not contain an access token or refresh token. Run Codex sign-in again or provide CODEX_ACCESS_TOKEN.`
      );
    }

    return {
      accessToken,
      refreshToken,
      accountId: parsed.accountId,
      source: authPath,
      authPath,
      lastRefresh: parsed.lastRefresh
    };
  }

  async requestResponse(
    credentials: CodexCredentials,
    requestBody: Record<string, unknown>
  ): Promise<any> {
    await this.ensureUsableCredentials(credentials);

    const payload = {
      ...requestBody,
      stream: true,
      store: false
    };

    this.logApiRequest?.("Codex /backend-api/codex/responses", payload);

    let response = await this.performCodexRequest(credentials, payload);
    if (response.status === 401) {
      await this.recoverUnauthorized(credentials);
      response = await this.performCodexRequest(credentials, payload);
    }

    if (!response.ok) {
      throw await this.buildCodexHttpError(response);
    }

    return await this.readCodexSseResponse(response);
  }

  private async ensureUsableCredentials(credentials: CodexCredentials): Promise<void> {
    if (!credentials.accessToken) {
      if (!credentials.refreshToken || !credentials.authPath) {
        throw new Error(
          "Codex auth is missing an access token and cannot be refreshed automatically. Run Codex sign-in again or provide CODEX_ACCESS_TOKEN."
        );
      }

      await this.refreshAndPersistCredentials(credentials);
      return;
    }

    if (credentials.refreshToken && credentials.authPath && needsRefresh(credentials.lastRefresh)) {
      await this.refreshAndPersistCredentials(credentials);
    }
  }

  private async recoverUnauthorized(credentials: CodexCredentials): Promise<void> {
    if (credentials.authPath) {
      const reloaded = this.tryReloadCredentials(credentials);
      if (reloaded.changed) {
        return;
      }
    }

    if (credentials.refreshToken && credentials.authPath) {
      await this.refreshAndPersistCredentials(credentials);
      return;
    }

    throw new Error(
      "Codex request failed (401): access token expired and no refresh token is available. Run Codex sign-in again or provide a fresh CODEX_ACCESS_TOKEN."
    );
  }

  private tryReloadCredentials(
    currentCredentials: CodexCredentials
  ): { changed: boolean; credentials?: CodexCredentials } {
    const authPath = currentCredentials.authPath;
    if (!authPath) {
      return { changed: false };
    }

    let parsed: CodexAuthJson;
    try {
      parsed = readAuthJson(authPath);
    } catch {
      return { changed: false };
    }

    const reloaded: CodexCredentials = {
      accessToken: normalizeString(parsed?.tokens?.access_token) ?? "",
      refreshToken: normalizeString(parsed?.tokens?.refresh_token),
      accountId: normalizeString(parsed?.tokens?.account_id),
      source: authPath,
      authPath,
      lastRefresh: normalizeString(parsed?.last_refresh)
    };

    if (
      currentCredentials.accountId &&
      reloaded.accountId &&
      currentCredentials.accountId !== reloaded.accountId
    ) {
      throw new Error(REFRESH_TOKEN_ACCOUNT_MISMATCH_MESSAGE);
    }

    const changed =
      reloaded.accessToken !== currentCredentials.accessToken ||
      reloaded.refreshToken !== currentCredentials.refreshToken ||
      reloaded.lastRefresh !== currentCredentials.lastRefresh;

    if (changed) {
      updateCredentials(currentCredentials, reloaded);
      return { changed: true, credentials: currentCredentials };
    }

    return { changed: false };
  }

  private async refreshAndPersistCredentials(credentials: CodexCredentials): Promise<void> {
    if (!credentials.refreshToken || !credentials.authPath) {
      throw new Error(
        "Codex auth cannot be refreshed automatically because no refresh token was found. Run Codex sign-in again or provide CODEX_ACCESS_TOKEN."
      );
    }

    const refreshRequest = {
      client_id: CLIENT_ID,
      grant_type: "refresh_token",
      refresh_token: credentials.refreshToken
    };

    const response = await this.fetchImpl(this.refreshTokenUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(refreshRequest),
      signal: this.signal
    });

    if (!response.ok) {
      const body = await response.text();
      if (response.status === 401) {
        throw classifyRefreshTokenFailure(body);
      }

      throw new Error(
        `Failed to refresh Codex token (${response.status}): ${body.trim() || response.statusText || "Request failed"}`
      );
    }

    const refreshResponse = (await response.json()) as RefreshResponse;
    const authPath = credentials.authPath;
    const currentAuth = readAuthJson(authPath);
    const nextAccessToken = normalizeString(refreshResponse.access_token) ?? credentials.accessToken;
    const nextRefreshToken =
      normalizeString(refreshResponse.refresh_token) ?? credentials.refreshToken;

    if (!nextAccessToken) {
      throw new Error("Codex refresh succeeded but did not return an access token.");
    }

    const nextAuth: CodexAuthJson = {
      ...currentAuth,
      tokens: {
        ...(currentAuth.tokens ?? {}),
        ...(normalizeString(refreshResponse.id_token)
          ? { id_token: normalizeString(refreshResponse.id_token) }
          : {}),
        access_token: nextAccessToken,
        refresh_token: nextRefreshToken,
        account_id: normalizeString(currentAuth.tokens?.account_id) ?? credentials.accountId ?? null
      },
      last_refresh: new Date().toISOString()
    };

    writeAuthJson(authPath, nextAuth);
    updateCredentials(credentials, {
      accessToken: nextAccessToken,
      refreshToken: nextRefreshToken,
      accountId: normalizeString(nextAuth.tokens?.account_id) ?? undefined,
      source: authPath,
      authPath,
      lastRefresh: nextAuth.last_refresh
    });
  }

  private async performCodexRequest(
    credentials: CodexCredentials,
    payload: Record<string, unknown>
  ): Promise<Response> {
    return await this.fetchImpl(this.responsesUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${credentials.accessToken}`,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        ...(credentials.accountId ? { "ChatGPT-Account-Id": credentials.accountId } : {})
      },
      body: JSON.stringify(payload),
      signal: this.signal
    });
  }

  private async buildCodexHttpError(response: Response): Promise<Error> {
    const text = await response.text();
    let body: unknown = text;
    let detail = text.trim() || response.statusText || "Request failed";

    try {
      body = JSON.parse(text) as unknown;
      if (typeof (body as { detail?: unknown })?.detail === "string") {
        detail = (body as { detail: string }).detail;
      } else if (typeof (body as { error?: unknown })?.error === "string") {
        detail = (body as { error: string }).error;
      }
    } catch {
      // Keep the raw text detail when the response is not JSON.
    }

    const error = new Error(`Codex request failed (${response.status}): ${detail}`);
    Object.assign(error as Error & Record<string, unknown>, {
      status: response.status,
      body
    });
    return error;
  }

  private async readCodexSseResponse(response: Response): Promise<any> {
    const stream = response.body;
    if (!stream) {
      throw new Error("Codex returned an empty response body.");
    }

    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let currentEvent = "";
    let failedPayload: unknown;

    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        if (!line.trim()) {
          continue;
        }

        if (line.startsWith("event: ")) {
          currentEvent = line.slice(7).trim();
          continue;
        }

        if (!line.startsWith("data: ")) {
          continue;
        }

        const payload = JSON.parse(line.slice(6)) as any;
        if (currentEvent === "response.completed") {
          return payload.response;
        }

        if (currentEvent === "response.failed" || currentEvent === "error") {
          failedPayload = payload;
        }
      }
    }

    if (failedPayload) {
      const detail =
        typeof (failedPayload as { error?: { message?: unknown } })?.error?.message === "string"
          ? (failedPayload as { error: { message: string } }).error.message
          : typeof (failedPayload as { detail?: unknown })?.detail === "string"
            ? (failedPayload as { detail: string }).detail
            : JSON.stringify(failedPayload);
      throw new Error(`Codex stream failed: ${detail}`);
    }

    throw new Error("Codex stream ended before a completed response was received.");
  }
}
