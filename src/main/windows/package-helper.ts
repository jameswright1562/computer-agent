import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";

const robot = require("robotjs") as typeof import("robotjs");
const screenshotDesktop = require("screenshot-desktop") as (
  options?: Record<string, unknown>
) => Promise<Buffer>;
const installedAppsModule = require("get-installed-apps") as {
  getInstalledApps: () => Promise<Array<Record<string, unknown>>>;
};

type HelperAction =
  | "capture_screen"
  | "active_window"
  | "current_mouse_position"
  | "discover_apps"
  | "launch_app"
  | "mouse_click"
  | "mouse_move"
  | "mouse_drag"
  | "mouse_scroll"
  | "keyboard_type"
  | "keyboard_shortcut";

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

interface ToolReceipt {
  ok: boolean;
  message?: string;
  x?: number;
  y?: number;
  activeWindowTitle?: string;
}

const importEsm = Function(
  "specifier",
  "return import(specifier);"
) as (specifier: string) => Promise<Record<string, unknown>>;

const KEY_NAMES: Record<string, string> = {
  ALT: "alt",
  BACKSPACE: "backspace",
  CTRL: "control",
  CONTROL: "control",
  DELETE: "delete",
  DEL: "delete",
  DOWN: "down",
  END: "end",
  ENTER: "enter",
  ESC: "escape",
  ESCAPE: "escape",
  F1: "f1",
  F2: "f2",
  F3: "f3",
  F4: "f4",
  F5: "f5",
  F6: "f6",
  F7: "f7",
  F8: "f8",
  F9: "f9",
  F10: "f10",
  F11: "f11",
  F12: "f12",
  HOME: "home",
  LEFT: "left",
  PAGEDOWN: "pagedown",
  PAGEUP: "pageup",
  RIGHT: "right",
  SHIFT: "shift",
  SPACE: "space",
  TAB: "tab",
  UP: "up",
  WIN: "command",
  WINDOWS: "command"
};

interface HelperRequest {
  action: HelperAction;
  payload?: Record<string, unknown>;
}

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function clipText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function sanitizePathCandidate(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const withoutIndex = value.split(",")[0]?.trim().replace(/^"(.*)"$/, "$1");
  if (!withoutIndex) {
    return undefined;
  }

  return withoutIndex;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  return Buffer.concat(chunks).toString("utf8");
}

async function activeWindowTitle(): Promise<string> {
  const windowsModule = await importEsm("get-windows");
  const result = await (windowsModule.activeWindow as () => Promise<
    | {
        title?: string;
      }
    | undefined
  >)();
  return result?.title?.trim() ?? "";
}

function chooseBestExecutable(
  exes: string[],
  query: string,
  name: string
): string | undefined {
  if (exes.length === 0) {
    return undefined;
  }

  const normalizedQuery = normalizeText(query);
  const normalizedName = normalizeText(name);

  const scored = exes
    .map((exe) => {
      const base = normalizeText(basename(exe, extname(exe)));
      let score = 0;

      if (base === normalizedQuery || base === normalizedName) {
        score += 100;
      }

      if (base.includes(normalizedQuery)) {
        score += 30;
      }

      if (base.includes(normalizedName)) {
        score += 20;
      }

      if (base.includes("uninstall") || base.includes("setup")) {
        score -= 100;
      }

      return { exe, score };
    })
    .sort((left, right) => right.score - left.score);

  return scored[0]?.exe;
}

function looksLikeLauncher(path: string): boolean {
  const normalized = normalizeText(basename(path, extname(path)));
  return !normalized.includes("uninstall") && !normalized.includes("setup");
}

async function collectExecutables(installLocation: string): Promise<string[]> {
  const root = resolve(installLocation);
  if (!existsSync(root)) {
    return [];
  }

  const results: string[] = [];
  const rootEntries = await readdir(root, { withFileTypes: true }).catch(() => []);

  for (const entry of rootEntries) {
    const fullPath = join(root, entry.name);
    if (entry.isFile() && entry.name.toLowerCase().endsWith(".exe")) {
      results.push(fullPath);
      continue;
    }

    if (!entry.isDirectory()) {
      continue;
    }

    const nestedEntries = await readdir(fullPath, { withFileTypes: true }).catch(() => []);
    for (const nested of nestedEntries) {
      const nestedPath = join(fullPath, nested.name);
      if (nested.isFile() && nested.name.toLowerCase().endsWith(".exe")) {
        results.push(nestedPath);
      }
    }
  }

  return results;
}

async function deriveExecutablePath(
  app: Record<string, unknown>,
  query: string
): Promise<string | undefined> {
  const appName = clipText(app.appName) || clipText(app.DisplayName) || query;
  const displayIcon = sanitizePathCandidate(app.DisplayIcon);
  if (
    displayIcon &&
    displayIcon.toLowerCase().endsWith(".exe") &&
    existsSync(displayIcon) &&
    looksLikeLauncher(displayIcon)
  ) {
    return displayIcon;
  }

  const siblingExecutableSource = displayIcon || sanitizePathCandidate(app.UninstallString);
  if (siblingExecutableSource && existsSync(siblingExecutableSource)) {
    const siblingDirectory = dirname(siblingExecutableSource);
    const exactCandidates = [
      join(siblingDirectory, `${query}.exe`),
      join(siblingDirectory, `${appName}.exe`)
    ];

    for (const candidate of exactCandidates) {
      if (existsSync(candidate) && looksLikeLauncher(candidate)) {
        return candidate;
      }
    }

    const siblingExecutables = await collectExecutables(siblingDirectory);
    const siblingBest = chooseBestExecutable(siblingExecutables, query, appName);
    if (siblingBest) {
      return siblingBest;
    }
  }

  const installLocation = sanitizePathCandidate(app.InstallLocation);
  if (installLocation && existsSync(installLocation)) {
    const executables = await collectExecutables(installLocation);
    const best = chooseBestExecutable(executables, query, appName);
    if (best) {
      return best;
    }
  }

  return undefined;
}

async function listInstalledApps(): Promise<Array<Record<string, unknown>>> {
  const apps = await installedAppsModule.getInstalledApps();
  return Array.isArray(apps) ? apps : [];
}

async function scoreInstalledApps(query: string): Promise<AppCandidate[]> {
  const apps = await listInstalledApps();
  const normalizedQuery = normalizeText(query);
  const terms = normalizedQuery.split(" ").filter(Boolean);
  const results: AppCandidate[] = [];

  for (const app of apps) {
    const name = clipText(app.appName) || clipText(app.DisplayName);
    if (!name) {
      continue;
    }

    const normalizedName = normalizeText(name);
    let score = 0;

    for (const term of terms) {
      if (normalizedName.includes(term)) {
        score += 10;
      }
    }

    if (normalizedName === normalizedQuery) {
      score += 100;
    } else if (normalizedName.startsWith(normalizedQuery)) {
      score += 50;
    } else if (normalizedName.includes(normalizedQuery)) {
      score += 30;
    }

    if (score <= 0) {
      continue;
    }

    const path = await deriveExecutablePath(app, query);
    results.push({
      name,
      appId: clipText(app.appIdentifier) || undefined,
      path,
      source: path ? "registry_executable" : "registry",
      score
    });
  }

  return results.sort((left, right) => right.score - left.score).slice(0, 10);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function spawnDetached(command: string, args: string[] = []): void {
  const child = spawn(command, args, {
    detached: true,
    stdio: "ignore"
  });
  child.unref();
}

async function launchTarget(query: string): Promise<LaunchResult> {
  const directPath = sanitizePathCandidate(query);
  let method = "query";
  let target = query;

  if (directPath && existsSync(directPath)) {
    spawnDetached(directPath);
    method = "direct_path";
    target = directPath;
  } else {
    const matches = await scoreInstalledApps(query);
    const selected = matches[0];

    if (selected?.path && existsSync(selected.path)) {
      spawnDetached(selected.path);
      method = selected.source;
      target = selected.path;
    } else {
      const openModule = await importEsm("open");
      const openTarget = openModule.default as (value: string) => Promise<void>;
      await openTarget(query);
      method = "open";
      target = query;
    }
  }

  await sleep(1200);
  return {
    launched: true,
    method,
    target,
    appTitle: await activeWindowTitle()
  };
}

function translateKeyName(key: string): string {
  const normalized = key.trim().toUpperCase();
  if (KEY_NAMES[normalized]) {
    return KEY_NAMES[normalized];
  }

  if (/^[A-Z0-9]$/.test(normalized)) {
    return normalized.toLowerCase();
  }

  throw new Error(`Unsupported package-backend key "${key}".`);
}

async function handleShortcut(payload: Record<string, unknown>): Promise<ToolReceipt> {
  const keys = Array.isArray(payload.keys) ? payload.keys.map((key) => String(key)) : [];
  if (keys.length === 0) {
    throw new Error("\"keys\" must be a non-empty array.");
  }

  const translated = keys.map(translateKeyName);
  const modifiers = translated.filter((key) =>
    ["control", "alt", "shift", "command"].includes(key)
  );
  const mainKeys = translated.filter((key) => !modifiers.includes(key));

  if (mainKeys.length === 0) {
    for (const modifier of modifiers) {
      robot.keyToggle(modifier, "down");
    }

    await sleep(40);

    for (const modifier of [...modifiers].reverse()) {
      robot.keyToggle(modifier, "up");
    }
  } else {
    for (const modifier of modifiers) {
      robot.keyToggle(modifier, "down");
    }

    for (const key of mainKeys) {
      robot.keyTap(key);
      await sleep(30);
    }

    for (const modifier of [...modifiers].reverse()) {
      robot.keyToggle(modifier, "up");
    }
  }

  await sleep(150);
  return {
    ok: true,
    message: "shortcut sent",
    activeWindowTitle: await activeWindowTitle()
  };
}

async function handleRequest(request: HelperRequest): Promise<unknown> {
  const payload = request.payload ?? {};

  switch (request.action) {
    case "capture_screen": {
      const imagesDir = join(tmpdir(), "openai-agent-screenshots");
      await mkdir(imagesDir, { recursive: true });
      const path = join(imagesDir, `openai-agent-${randomUUID()}.png`);
      const png = await screenshotDesktop({ format: "png" });
      await writeFile(path, png);
      const screen = robot.getScreenSize();
      const mouse = robot.getMousePos();
      return {
        path,
        width: screen.width,
        height: screen.height,
        left: 0,
        top: 0,
        mouseX: mouse.x,
        mouseY: mouse.y,
        relativeMouseX: mouse.x,
        relativeMouseY: mouse.y,
        activeWindowTitle: await activeWindowTitle()
      };
    }

    case "active_window":
      return { title: await activeWindowTitle() };

    case "current_mouse_position": {
      const mouse = robot.getMousePos();
      return {
        x: mouse.x,
        y: mouse.y,
        relativeX: mouse.x,
        relativeY: mouse.y
      };
    }

    case "discover_apps":
      return await scoreInstalledApps(String(payload.query ?? ""));

    case "launch_app":
      return await launchTarget(String(payload.query ?? ""));

    case "mouse_click": {
      const x = Number(payload.x);
      const y = Number(payload.y);
      const button = String(payload.button ?? "left");
      const clicks = Math.max(1, Number(payload.clicks ?? 1));
      robot.moveMouseSmooth(x, y, 0.7);
      await sleep(80);
      for (let index = 0; index < clicks; index += 1) {
        robot.mouseClick(button, false);
        await sleep(80);
      }

      return {
        ok: true,
        x,
        y,
        activeWindowTitle: await activeWindowTitle()
      };
    }

    case "mouse_move": {
      const x = Number(payload.x);
      const y = Number(payload.y);
      robot.moveMouseSmooth(x, y, 0.7);
      await sleep(80);
      return {
        ok: true,
        x,
        y,
        activeWindowTitle: await activeWindowTitle()
      };
    }

    case "mouse_drag": {
      const startX = Number(payload.startX ?? robot.getMousePos().x);
      const startY = Number(payload.startY ?? robot.getMousePos().y);
      const endX = Number(payload.endX);
      const endY = Number(payload.endY);
      robot.moveMouseSmooth(startX, startY, 0.7);
      await sleep(40);
      robot.mouseToggle("down", "left");

      const steps = 18;
      for (let step = 1; step <= steps; step += 1) {
        const progress = step / steps;
        const x = Math.round(startX + (endX - startX) * progress);
        const y = Math.round(startY + (endY - startY) * progress);
        robot.dragMouse(x, y);
        await sleep(14);
      }

      robot.mouseToggle("up", "left");
      await sleep(120);
      return {
        ok: true,
        x: endX,
        y: endY,
        activeWindowTitle: await activeWindowTitle()
      };
    }

    case "mouse_scroll": {
      const x =
        payload.x !== undefined ? Number(payload.x) : robot.getMousePos().x;
      const y =
        payload.y !== undefined ? Number(payload.y) : robot.getMousePos().y;
      const notches = Number(payload.notches ?? 0);
      robot.moveMouseSmooth(x, y, 0.7);
      await sleep(40);
      robot.scrollMouse(0, notches);
      await sleep(80);
      return {
        ok: true,
        x,
        y,
        activeWindowTitle: await activeWindowTitle()
      };
    }

    case "keyboard_type": {
      const text = String(payload.text ?? "");
      robot.typeString(text);
      await sleep(120);
      return {
        ok: true,
        message: "typed",
        activeWindowTitle: await activeWindowTitle()
      };
    }

    case "keyboard_shortcut":
      return await handleShortcut(payload);

    default:
      throw new Error(`Unknown helper action "${request.action}".`);
  }
}

async function main(): Promise<void> {
  const raw = await readStdin();
  const request = JSON.parse(raw) as HelperRequest;
  const result = await handleRequest(request);
  process.stdout.write(JSON.stringify(result));
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.stack || error.message : String(error);
  process.stderr.write(message);
  process.exit(1);
});
