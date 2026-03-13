import { readFile } from "node:fs/promises";
import type { ScreenshotPayload } from "../../shared/types";
import {
  APP_DISCOVERY_HELPERS,
  INPUT_BRIDGE_BOOTSTRAP
} from "./automation-scripts";
import type { PowerShellObserver } from "./powershell";
import { runPowerShellJson } from "./powershell";

interface ScreenCaptureMetadata {
  path: string;
  width: number;
  height: number;
  left: number;
  top: number;
  mouseX: number;
  mouseY: number;
  relativeMouseX: number;
  relativeMouseY: number;
  activeWindowTitle: string;
}

interface ToolReceipt {
  ok: boolean;
  message?: string;
  x?: number;
  y?: number;
  activeWindowTitle?: string;
}

interface AppCandidate {
  name: string;
  appId?: string;
  path?: string;
  source: string;
  score: number;
}

interface LaunchResult {
  launched: boolean;
  method: string;
  target: string;
  appTitle?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class WindowsAutomation {
  private lastCapture: ScreenshotPayload | null = null;

  constructor(private readonly powerShellObserver?: PowerShellObserver) {}

  private composeScript(body: string, payload?: unknown): string {
    const parts = [
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8"
    ];

    if (payload !== undefined) {
      const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
      parts.push(
        `$payloadJson = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String("${encoded}"))`,
        "$payload = $payloadJson | ConvertFrom-Json"
      );
    }

    parts.push(INPUT_BRIDGE_BOOTSTRAP);
    parts.push(body);
    return parts.join("\n");
  }

  private translatePoint(x: number, y: number): { x: number; y: number } {
    if (!this.lastCapture) {
      return { x, y };
    }

    return {
      x: this.lastCapture.left + x,
      y: this.lastCapture.top + y
    };
  }

  async currentMousePosition(): Promise<{ x: number; y: number; relativeX: number; relativeY: number }> {
    const result = await runPowerShellJson<{
      x: number;
      y: number;
      relativeX: number;
      relativeY: number;
    }>(
      this.composeScript(
        [
          "$point = [InputBridge]::GetPosition()",
          `$left = ${this.lastCapture?.left ?? 0}`,
          `$top = ${this.lastCapture?.top ?? 0}`,
          "$result = [pscustomobject]@{",
          "  x = [int]$point.X",
          "  y = [int]$point.Y",
          "  relativeX = [int]($point.X - $left)",
          "  relativeY = [int]($point.Y - $top)",
          "}",
          "Write-CodexJson $result"
        ].join("\n")
      ),
      this.powerShellObserver
    );

    return result;
  }

  async captureScreen(): Promise<ScreenshotPayload> {
    const script = [
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
      INPUT_BRIDGE_BOOTSTRAP,
      "Add-Type -AssemblyName System.Windows.Forms",
      "Add-Type -AssemblyName System.Drawing",
      "$bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen",
      "$bitmap = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height",
      "$graphics = [System.Drawing.Graphics]::FromImage($bitmap)",
      "$graphics.CopyFromScreen($bounds.Left, $bounds.Top, 0, 0, $bitmap.Size)",
      '$path = Join-Path $env:TEMP ("openai-agent-" + [Guid]::NewGuid().ToString("N") + ".png")',
      "$bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)",
      "$graphics.Dispose()",
      "$bitmap.Dispose()",
      "$mouse = [InputBridge]::GetPosition()",
      "$result = [pscustomobject]@{",
      "  path = $path",
      "  width = [int]$bounds.Width",
      "  height = [int]$bounds.Height",
      "  left = [int]$bounds.Left",
      "  top = [int]$bounds.Top",
      "  mouseX = [int]$mouse.X",
      "  mouseY = [int]$mouse.Y",
      "  relativeMouseX = [int]($mouse.X - $bounds.Left)",
      "  relativeMouseY = [int]($mouse.Y - $bounds.Top)",
      "  activeWindowTitle = [InputBridge]::GetActiveWindowTitle()",
      "}",
      "Write-CodexJson $result"
    ].join("\n");

    const metadata = await runPowerShellJson<ScreenCaptureMetadata>(
      script,
      this.powerShellObserver
    );
    const imageBytes = await readFile(metadata.path);
    const screenshot: ScreenshotPayload = {
      ...metadata,
      dataUrl: `data:image/png;base64,${imageBytes.toString("base64")}`,
      capturedAt: new Date().toISOString()
    };

    this.lastCapture = screenshot;
    return screenshot;
  }

  async activeWindow(): Promise<string> {
    const result = await runPowerShellJson<{ title: string }>(
      this.composeScript(
        "$result = [pscustomobject]@{ title = [InputBridge]::GetActiveWindowTitle() }\nWrite-CodexJson $result"
      ),
      this.powerShellObserver
    );

    return result.title;
  }

  async discoverApps(query: string): Promise<AppCandidate[]> {
    const script = [
      this.composeScript("", { query }),
      APP_DISCOVERY_HELPERS,
      "$result = Score-Apps $payload.query",
      "Write-CodexJson $result"
    ].join("\n");

    return await runPowerShellJson<AppCandidate[]>(script, this.powerShellObserver);
  }

  async launchApp(query: string): Promise<LaunchResult> {
    const script = [
      this.composeScript("", { query }),
      APP_DISCOVERY_HELPERS,
      "$matches = @(Score-Apps $payload.query)",
      "$selected = if ($matches.Count -gt 0) { $matches[0] } else { $null }",
      "$method = 'raw'",
      "$target = $payload.query",
      "if ($null -ne $selected -and $selected.appId) {",
      "  Start-Process -FilePath 'explorer.exe' -ArgumentList @(\"shell:AppsFolder\\$($selected.appId)\")",
      "  $method = 'start_app'",
      "  $target = $selected.name",
      "} elseif ($null -ne $selected -and $selected.path) {",
      "  Start-Process -FilePath $selected.path",
      "  $method = $selected.source",
      "  $target = $selected.name",
      "} else {",
      "  Start-Process -FilePath $payload.query",
      "}",
      "Start-Sleep -Milliseconds 1400",
      "$result = [pscustomobject]@{",
      "  launched = $true",
      "  method = $method",
      "  target = $target",
      "  appTitle = [InputBridge]::GetActiveWindowTitle()",
      "}",
      "Write-CodexJson $result"
    ].join("\n");

    return await runPowerShellJson<LaunchResult>(script, this.powerShellObserver);
  }

  async mouseClick(x: number, y: number, button = "left", clicks = 1): Promise<ToolReceipt> {
    const point = this.translatePoint(x, y);
    const result = await runPowerShellJson<ToolReceipt>(
      this.composeScript(
        [
          "[InputBridge]::Click([int]$payload.x, [int]$payload.y, [string]$payload.button, [int]$payload.clicks, 60)",
          "$result = [pscustomobject]@{",
          "  ok = $true",
          "  x = [int]$payload.x",
          "  y = [int]$payload.y",
          "  activeWindowTitle = [InputBridge]::GetActiveWindowTitle()",
          "}",
          "Write-CodexJson $result"
        ].join("\n"),
        { x: point.x, y: point.y, button, clicks }
      ),
      this.powerShellObserver
    );

    await sleep(250);
    return result;
  }

  async mouseMove(x: number, y: number): Promise<ToolReceipt> {
    const point = this.translatePoint(x, y);
    const result = await runPowerShellJson<ToolReceipt>(
      this.composeScript(
        [
          "[InputBridge]::SetCursorPos([int]$payload.x, [int]$payload.y) | Out-Null",
          "$result = [pscustomobject]@{ ok = $true; x = [int]$payload.x; y = [int]$payload.y }",
          "Write-CodexJson $result"
        ].join("\n"),
        point
      ),
      this.powerShellObserver
    );

    await sleep(120);
    return result;
  }

  async mouseDrag(endX: number, endY: number, startX?: number, startY?: number): Promise<ToolReceipt> {
    const endPoint = this.translatePoint(endX, endY);
    const startPoint =
      startX !== undefined && startY !== undefined
        ? this.translatePoint(startX, startY)
        : undefined;

    const result = await runPowerShellJson<ToolReceipt>(
      this.composeScript(
        [
          "$startPoint = if ($null -ne $payload.startX -and $null -ne $payload.startY) {",
          "  [pscustomobject]@{ x = [int]$payload.startX; y = [int]$payload.startY }",
          "} else {",
          "  $current = [InputBridge]::GetPosition()",
          "  [pscustomobject]@{ x = [int]$current.X; y = [int]$current.Y }",
          "}",
          "[InputBridge]::Drag([int]$startPoint.x, [int]$startPoint.y, [int]$payload.endX, [int]$payload.endY, 18, 12)",
          "$result = [pscustomobject]@{",
          "  ok = $true",
          "  x = [int]$payload.endX",
          "  y = [int]$payload.endY",
          "  activeWindowTitle = [InputBridge]::GetActiveWindowTitle()",
          "}",
          "Write-CodexJson $result"
        ].join("\n"),
        {
          startX: startPoint?.x,
          startY: startPoint?.y,
          endX: endPoint.x,
          endY: endPoint.y
        }
      ),
      this.powerShellObserver
    );

    await sleep(250);
    return result;
  }

  async mouseScroll(deltaNotches: number, x?: number, y?: number): Promise<ToolReceipt> {
    const translated =
      x !== undefined && y !== undefined ? this.translatePoint(x, y) : undefined;

    const result = await runPowerShellJson<ToolReceipt>(
      this.composeScript(
        [
          "$point = if ($null -ne $payload.x -and $null -ne $payload.y) {",
          "  [pscustomobject]@{ x = [int]$payload.x; y = [int]$payload.y }",
          "} else {",
          "  $current = [InputBridge]::GetPosition()",
          "  [pscustomobject]@{ x = [int]$current.X; y = [int]$current.Y }",
          "}",
          "[InputBridge]::ScrollAt([int]$point.x, [int]$point.y, [int]$payload.delta)",
          "$result = [pscustomobject]@{ ok = $true; x = [int]$point.x; y = [int]$point.y }",
          "Write-CodexJson $result"
        ].join("\n"),
        {
          x: translated?.x,
          y: translated?.y,
          delta: deltaNotches * 120
        }
      ),
      this.powerShellObserver
    );

    await sleep(180);
    return result;
  }

  async keyboardType(text: string): Promise<ToolReceipt> {
    const result = await runPowerShellJson<ToolReceipt>(
      this.composeScript(
        [
          "[InputBridge]::SendUnicodeText([string]$payload.text, 4)",
          "$result = [pscustomobject]@{ ok = $true; message = 'typed' }",
          "Write-CodexJson $result"
        ].join("\n"),
        { text }
      ),
      this.powerShellObserver
    );

    await sleep(220);
    return result;
  }

  async keyboardShortcut(keyCodes: number[], _keys?: string[]): Promise<ToolReceipt> {
    const result = await runPowerShellJson<ToolReceipt>(
      this.composeScript(
        [
          "$codes = @($payload.codes | ForEach-Object { [uint16]$_ })",
          "[InputBridge]::PressVirtualKeys($codes, 30)",
          "$result = [pscustomobject]@{ ok = $true; message = 'shortcut sent' }",
          "Write-CodexJson $result"
        ].join("\n"),
        { codes: keyCodes }
      ),
      this.powerShellObserver
    );

    await sleep(220);
    return result;
  }
}


