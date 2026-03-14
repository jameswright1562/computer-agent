import { spawn, type ChildProcessByStdio } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import type { Readable } from "node:stream";
import path from "node:path";
import type {
  ChatGptOAuthOpenTarget,
  ChatGptOAuthStatus
} from "../../shared/types";

const DEFAULT_PORT = 5050;
const HEALTH_WAIT_TIMEOUT_MS = 8000;
const HEALTH_RETRY_DELAY_MS = 250;

function sleep(delayMs: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, delayMs);
  });
}

function parseDotEnvFile(filePath: string): Record<string, string> {
  if (!existsSync(filePath)) {
    return {};
  }

  const values: Record<string, string> = {};
  const raw = readFileSync(filePath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separatorIndex = trimmed.indexOf("=");
    if (separatorIndex === -1) {
      continue;
    }

    const key = trimmed.slice(0, separatorIndex).trim();
    const value = trimmed.slice(separatorIndex + 1).trim().replace(/^["']|["']$/g, "");
    values[key] = value;
  }

  return values;
}

export class ChatGptOAuthService {
  private readonly flowPath: string;
  private readonly envPath: string;
  private readonly readmePath: string;
  private child: ChildProcessByStdio<null, Readable, Readable> | null = null;
  private lastOutput = "";

  constructor(repoRoot: string) {
    this.flowPath = path.join(repoRoot, "chatgpt-oauth-flow");
    this.envPath = path.join(this.flowPath, ".env");
    this.readmePath = path.join(this.flowPath, "README.md");
  }

  async getStatus(): Promise<ChatGptOAuthStatus> {
    const config = this.readConfig();
    const health = await this.isHealthReachable(config.healthUrl);

    return {
      available: config.available,
      configured: config.configured,
      running: health || this.isManagedProcessAlive(),
      managedByApp: this.isManagedProcessAlive(),
      flowPath: this.flowPath,
      envPath: this.envPath,
      readmePath: this.readmePath,
      issuerBaseUrl: config.issuerBaseUrl,
      healthUrl: config.healthUrl,
      metadataUrl: config.metadataUrl,
      port: config.port,
      pid: this.child?.pid,
      configError: config.configError
    };
  }

  async start(): Promise<ChatGptOAuthStatus> {
    const config = this.readConfig();
    if (!config.available) {
      throw new Error(`ChatGPT OAuth flow was not found at ${this.flowPath}.`);
    }

    if (!config.configured) {
      throw new Error(config.configError || "ChatGPT OAuth flow is not configured.");
    }

    if (await this.isHealthReachable(config.healthUrl)) {
      return await this.getStatus();
    }

    if (!this.isManagedProcessAlive()) {
      this.lastOutput = "";
      const child = spawn(process.execPath, ["server.js"], {
        cwd: this.flowPath,
        env: process.env,
        stdio: ["ignore", "pipe", "pipe"]
      });

      child.stdout.on("data", (chunk: Buffer) => {
        this.captureOutput(chunk);
      });
      child.stderr.on("data", (chunk: Buffer) => {
        this.captureOutput(chunk);
      });
      child.on("exit", () => {
        this.child = null;
      });
      child.on("error", (error) => {
        this.captureOutput(Buffer.from(String(error)));
      });

      this.child = child;
    }

    const deadline = Date.now() + HEALTH_WAIT_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (await this.isHealthReachable(config.healthUrl)) {
        return await this.getStatus();
      }

      if (!this.isManagedProcessAlive()) {
        break;
      }

      await sleep(HEALTH_RETRY_DELAY_MS);
    }

    throw new Error(
      [
        "ChatGPT OAuth server did not become healthy in time.",
        this.lastOutput.trim() ? `Last output: ${this.lastOutput.trim()}` : null
      ]
        .filter(Boolean)
        .join(" ")
    );
  }

  async stop(): Promise<ChatGptOAuthStatus> {
    if (this.child) {
      this.child.kill();
      const deadline = Date.now() + 5000;
      while (this.child && Date.now() < deadline) {
        await sleep(100);
      }
      this.child = null;
    }

    return await this.getStatus();
  }

  async dispose(): Promise<void> {
    await this.stop();
  }

  async resolveOpenTarget(target: ChatGptOAuthOpenTarget): Promise<string> {
    const status = await this.getStatus();
    switch (target) {
      case "folder":
        return status.flowPath;
      case "readme":
        return status.readmePath;
      case "health":
        return status.healthUrl;
      case "metadata":
        return status.metadataUrl;
      default:
        return status.metadataUrl;
    }
  }

  private captureOutput(chunk: Buffer): void {
    const next = `${this.lastOutput}${chunk.toString("utf8")}`;
    this.lastOutput = next.slice(-4000);
  }

  private readConfig(): {
    available: boolean;
    configured: boolean;
    port: number;
    issuerBaseUrl: string;
    healthUrl: string;
    metadataUrl: string;
    configError?: string;
  } {
    const serverPath = path.join(this.flowPath, "server.js");
    const available = existsSync(serverPath);
    const fileConfig = parseDotEnvFile(this.envPath);
    const port = Number(process.env.PORT || fileConfig.PORT || DEFAULT_PORT);
    const issuerBaseUrl =
      process.env.ISSUER_BASE_URL?.trim() ||
      fileConfig.ISSUER_BASE_URL ||
      `http://localhost:${port}`;
    const hasClientId = Boolean(process.env.OAUTH_CLIENT_ID?.trim() || fileConfig.OAUTH_CLIENT_ID);
    const hasClientSecret = Boolean(
      process.env.OAUTH_CLIENT_SECRET?.trim() || fileConfig.OAUTH_CLIENT_SECRET
    );
    const hasRedirect = Boolean(
      process.env.ALLOWED_REDIRECT_URI?.trim() || fileConfig.ALLOWED_REDIRECT_URI
    );
    const configured = available && hasClientId && hasClientSecret && hasRedirect;

    return {
      available,
      configured,
      port,
      issuerBaseUrl,
      healthUrl: `${issuerBaseUrl.replace(/\/+$/, "")}/health`,
      metadataUrl: `${issuerBaseUrl.replace(/\/+$/, "")}/.well-known/oauth-authorization-server`,
      configError: configured
        ? undefined
        : available
          ? `Missing OAuth settings. Fill ${this.envPath} with OAUTH_CLIENT_ID, OAUTH_CLIENT_SECRET, and ALLOWED_REDIRECT_URI.`
          : `Missing ${serverPath}.`
    };
  }

  private isManagedProcessAlive(): boolean {
    return Boolean(this.child && !this.child.killed && this.child.exitCode === null);
  }

  private async isHealthReachable(healthUrl: string): Promise<boolean> {
    try {
      const response = await fetch(healthUrl, {
        signal: AbortSignal.timeout(1500)
      });
      return response.ok;
    } catch {
      return false;
    }
  }
}
