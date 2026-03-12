import { readFile } from "node:fs/promises";
import type { ScreenshotPayload } from "../../shared/types";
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

const INPUT_BRIDGE_CS = `
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class InputBridge {
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT {
    public int X;
    public int Y;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct INPUT {
    public uint type;
    public InputUnion U;
  }

  [StructLayout(LayoutKind.Explicit)]
  struct InputUnion {
    [FieldOffset(0)]
    public KEYBDINPUT ki;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct KEYBDINPUT {
    public ushort wVk;
    public ushort wScan;
    public uint dwFlags;
    public uint time;
    public IntPtr dwExtraInfo;
  }

  const uint INPUT_KEYBOARD = 1;
  const uint KEYEVENTF_KEYUP = 0x0002;
  const uint KEYEVENTF_UNICODE = 0x0004;
  const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
  const uint MOUSEEVENTF_LEFTUP = 0x0004;
  const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
  const uint MOUSEEVENTF_RIGHTUP = 0x0010;
  const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
  const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
  const uint MOUSEEVENTF_WHEEL = 0x0800;

  [DllImport("user32.dll")]
  public static extern bool SetCursorPos(int X, int Y);

  [DllImport("user32.dll")]
  static extern bool GetCursorPos(out POINT point);

  [DllImport("user32.dll")]
  static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extraInfo);

  [DllImport("user32.dll")]
  static extern IntPtr GetForegroundWindow();

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

  [DllImport("user32.dll", SetLastError = true)]
  static extern uint SendInput(uint numberOfInputs, INPUT[] inputs, int sizeOfInputStructure);

  public static POINT GetPosition() {
    POINT point;
    GetCursorPos(out point);
    return point;
  }

  public static string GetActiveWindowTitle() {
    var handle = GetForegroundWindow();
    var builder = new StringBuilder(512);
    GetWindowText(handle, builder, builder.Capacity);
    return builder.ToString();
  }

  static void MouseDown(string button) {
    switch ((button ?? "left").ToLowerInvariant()) {
      case "right":
        mouse_event(MOUSEEVENTF_RIGHTDOWN, 0, 0, 0, UIntPtr.Zero);
        break;
      case "middle":
        mouse_event(MOUSEEVENTF_MIDDLEDOWN, 0, 0, 0, UIntPtr.Zero);
        break;
      default:
        mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
        break;
    }
  }

  static void MouseUp(string button) {
    switch ((button ?? "left").ToLowerInvariant()) {
      case "right":
        mouse_event(MOUSEEVENTF_RIGHTUP, 0, 0, 0, UIntPtr.Zero);
        break;
      case "middle":
        mouse_event(MOUSEEVENTF_MIDDLEUP, 0, 0, 0, UIntPtr.Zero);
        break;
      default:
        mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
        break;
    }
  }

  public static void Click(int x, int y, string button, int clicks, int pauseMs) {
    SetCursorPos(x, y);
    Thread.Sleep(Math.Max(10, pauseMs));
    for (var i = 0; i < Math.Max(1, clicks); i++) {
      MouseDown(button);
      Thread.Sleep(20);
      MouseUp(button);
      Thread.Sleep(Math.Max(20, pauseMs));
    }
  }

  public static void ScrollAt(int x, int y, int delta) {
    SetCursorPos(x, y);
    mouse_event(MOUSEEVENTF_WHEEL, 0, 0, unchecked((uint)delta), UIntPtr.Zero);
  }

  public static void Drag(int startX, int startY, int endX, int endY, int steps, int stepDelayMs) {
    SetCursorPos(startX, startY);
    Thread.Sleep(30);
    MouseDown("left");

    var totalSteps = Math.Max(4, steps);
    for (var i = 1; i <= totalSteps; i++) {
      var progress = (double)i / totalSteps;
      var x = startX + (int)Math.Round((endX - startX) * progress);
      var y = startY + (int)Math.Round((endY - startY) * progress);
      SetCursorPos(x, y);
      Thread.Sleep(Math.Max(5, stepDelayMs));
    }

    Thread.Sleep(30);
    MouseUp("left");
  }

  public static void SendUnicodeText(string text, int charDelayMs) {
    foreach (var character in text ?? string.Empty) {
      SendUnicodeChar(character, false);
      SendUnicodeChar(character, true);
      Thread.Sleep(Math.Max(0, charDelayMs));
    }
  }

  public static void PressVirtualKeys(ushort[] keyCodes, int holdDelayMs) {
    if (keyCodes == null || keyCodes.Length == 0) {
      return;
    }

    foreach (var keyCode in keyCodes) {
      SendVirtualKey(keyCode, false);
    }

    Thread.Sleep(Math.Max(10, holdDelayMs));

    for (var i = keyCodes.Length - 1; i >= 0; i--) {
      SendVirtualKey(keyCodes[i], true);
    }
  }

  static void SendVirtualKey(ushort keyCode, bool keyUp) {
    var inputs = new INPUT[1];
    inputs[0].type = INPUT_KEYBOARD;
    inputs[0].U.ki.wVk = keyCode;
    inputs[0].U.ki.wScan = 0;
    inputs[0].U.ki.dwFlags = keyUp ? KEYEVENTF_KEYUP : 0;
    SendInput(1, inputs, Marshal.SizeOf(typeof(INPUT)));
  }

  static void SendUnicodeChar(char value, bool keyUp) {
    var inputs = new INPUT[1];
    inputs[0].type = INPUT_KEYBOARD;
    inputs[0].U.ki.wVk = 0;
    inputs[0].U.ki.wScan = value;
    inputs[0].U.ki.dwFlags = KEYEVENTF_UNICODE | (keyUp ? KEYEVENTF_KEYUP : 0);
    SendInput(1, inputs, Marshal.SizeOf(typeof(INPUT)));
  }
}
`;

const INPUT_BRIDGE_BOOTSTRAP = [
  `$inputBridgeSource = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String("${Buffer.from(INPUT_BRIDGE_CS, "utf8").toString("base64")}"))`,
  "Add-Type -TypeDefinition $inputBridgeSource"
].join("\n");

const APP_DISCOVERY_HELPERS = `
function Normalize-Text([string]$Text) {
  if ([string]::IsNullOrWhiteSpace($Text)) {
    return ""
  }

  return (($Text.ToLowerInvariant() -replace '[^a-z0-9]+', ' ').Trim())
}

function Get-AppCandidates {
  $results = New-Object System.Collections.Generic.List[object]

  try {
    foreach ($app in Get-StartApps) {
      $results.Add([pscustomobject]@{
        name = $app.Name
        appId = $app.AppId
        path = $null
        source = 'start_app'
      })
    }
  } catch {
  }

  $shortcutFolders = @(
    "$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs",
    "$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs"
  )

  foreach ($folder in $shortcutFolders) {
    if (-not (Test-Path $folder)) {
      continue
    }

    foreach ($item in Get-ChildItem -Path $folder -Recurse -Include *.lnk, *.url -ErrorAction SilentlyContinue) {
      $results.Add([pscustomobject]@{
        name = $item.BaseName
        appId = $null
        path = $item.FullName
        source = 'shortcut'
      })
    }
  }

  $unique = @{}

  foreach ($candidate in $results) {
    $key = "{0}|{1}|{2}" -f $candidate.name, $candidate.appId, $candidate.path
    if (-not $unique.ContainsKey($key)) {
      $unique[$key] = $candidate
    }
  }

  return $unique.Values
}

function Score-Apps([string]$Query) {
  $normalizedQuery = Normalize-Text $Query
  $terms = @($normalizedQuery -split ' ' | Where-Object { $_ })
  $scored = New-Object System.Collections.Generic.List[object]

  foreach ($candidate in Get-AppCandidates) {
    $normalizedName = Normalize-Text $candidate.name
    $score = 0

    foreach ($term in $terms) {
      if ($normalizedName.Contains($term)) {
        $score += 10
      }
    }

    if ($normalizedName -eq $normalizedQuery) {
      $score += 100
    } elseif ($normalizedName.StartsWith($normalizedQuery)) {
      $score += 50
    } elseif ($normalizedName.Contains($normalizedQuery)) {
      $score += 30
    }

    if ($score -gt 0) {
      $scored.Add([pscustomobject]@{
        name = $candidate.name
        appId = $candidate.appId
        path = $candidate.path
        source = $candidate.source
        score = $score
      })
    }
  }

  return $scored | Sort-Object score -Descending | Select-Object -First 10
}
`;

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


