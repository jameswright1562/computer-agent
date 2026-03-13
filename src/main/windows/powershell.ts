import { readFile, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const POWERSHELL_COMMAND = [
  "powershell.exe",
  "-NoProfile",
  "-ExecutionPolicy",
  "Bypass",
  "-Command",
  "& ([ScriptBlock]::Create([Console]::In.ReadToEnd()))"
] as const;

export interface PowerShellErrorDetails {
  command: string;
  script: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

export interface PowerShellRunDetails {
  command: string;
  script: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

export type PowerShellObserver = (details: PowerShellRunDetails) => void;

export class PowerShellExecutionError extends Error {
  readonly command: string;
  readonly script: string;
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly retryable: boolean;

  constructor(message: string, details: PowerShellErrorDetails, retryable = true) {
    super(message);
    this.name = "PowerShellExecutionError";
    this.command = details.command;
    this.script = details.script;
    this.stdout = details.stdout;
    this.stderr = details.stderr;
    this.exitCode = details.exitCode;
    this.retryable = retryable;
  }
}

function collectOutput(chunks: Buffer[]): string {
  return Buffer.concat(chunks).toString("utf8").trim();
}

function lastNonEmptyLine(value: string): string {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1) ?? "";
}

function commandLabel(): string {
  return POWERSHELL_COMMAND.join(" ");
}

export async function runPowerShell(
  script: string,
  extraEnv: Record<string, string> = {},
  observer?: PowerShellObserver
): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const child = spawn(POWERSHELL_COMMAND[0], [...POWERSHELL_COMMAND.slice(1)], {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        ...extraEnv
      }
    });

    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];

    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", (error) => {
      observer?.({
        command: commandLabel(),
        script,
        stdout: collectOutput(stdout),
        stderr: collectOutput(stderr),
        exitCode: null
      });

      reject(
        new PowerShellExecutionError(error.message, {
          command: commandLabel(),
          script,
          stdout: collectOutput(stdout),
          stderr: collectOutput(stderr),
          exitCode: null
        })
      );
    });
    child.on("close", (code) => {
      const collectedStdout = collectOutput(stdout);
      const collectedStderr = collectOutput(stderr);
      observer?.({
        command: commandLabel(),
        script,
        stdout: collectedStdout,
        stderr: collectedStderr,
        exitCode: code
      });

      if (code !== 0) {
        reject(
          new PowerShellExecutionError(
            collectedStderr || `PowerShell exited with code ${code}.`,
            {
              command: commandLabel(),
              script,
              stdout: collectedStdout,
              stderr: collectedStderr,
              exitCode: code
            }
          )
        );
        return;
      }

      resolve(collectedStdout);
    });

    child.stdin.write(script);
    child.stdin.end();
  });
}

export async function runPowerShellJson<T>(
  script: string,
  observer?: PowerShellObserver
): Promise<T> {
  const resultPath = join(tmpdir(), `codex-ps-${randomUUID()}.json`);
  const wrappedScript = [
    "function Write-CodexJson([object]$Value) {",
    "  $json = $Value | ConvertTo-Json -Compress",
    "  Set-Content -LiteralPath $env:CODEX_RESULT_FILE -Value $json -Encoding UTF8",
    "}",
    script
  ].join("\n");

  let stdout = "";
  let fileOutput = "";

  try {
    stdout = await runPowerShell(wrappedScript, { CODEX_RESULT_FILE: resultPath }, observer);
    fileOutput = await readFile(resultPath, "utf8").catch(() => "");
  } finally {
    await rm(resultPath, { force: true }).catch(() => undefined);
  }

  const payload = lastNonEmptyLine(fileOutput || stdout);

  if (!payload) {
    throw new PowerShellExecutionError("PowerShell command produced no JSON output.", {
      command: commandLabel(),
      script: wrappedScript,
      stdout,
      stderr: "",
      exitCode: 0
    });
  }

  try {
    return JSON.parse(payload) as T;
  } catch (error) {
    throw new PowerShellExecutionError("PowerShell returned invalid JSON.", {
      command: commandLabel(),
      script: wrappedScript,
      stdout: fileOutput || stdout,
      stderr: error instanceof Error ? error.message : String(error),
      exitCode: 0
    });
  }
}

