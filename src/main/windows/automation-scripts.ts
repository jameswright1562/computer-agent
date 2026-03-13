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

export const INPUT_BRIDGE_BOOTSTRAP = [
  `$inputBridgeSource = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String("${Buffer.from(INPUT_BRIDGE_CS, "utf8").toString("base64")}"))`,
  "Add-Type -TypeDefinition $inputBridgeSource"
].join("\n");

export const APP_DISCOVERY_HELPERS = `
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
