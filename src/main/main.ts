import { app, BrowserWindow, ipcMain, shell } from "electron";
import path from "node:path";
import type {
  AgentModelCatalogRequest,
  AgentRunRequest,
  ChatGptOAuthOpenTarget
} from "../shared/types";
import { ChatGptOAuthService } from "./oauth/chatgpt-oauth-service";
import { AgentRuntimeService } from "./runtime/agent-runtime-service";

let mainWindow: BrowserWindow | null = null;
const runtimeService = new AgentRuntimeService();
const repoRoot = path.resolve(__dirname, "../../../");
const chatGptOAuthService = new ChatGptOAuthService(repoRoot);

function emitToRenderer(payload: unknown): void {
  mainWindow?.webContents.send("agent:event", payload);
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1420,
    height: 980,
    minWidth: 1200,
    minHeight: 800,
    backgroundColor: "#efe5cf",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  void mainWindow.loadFile(path.join(__dirname, "../../renderer/index.html"));
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function registerIpc(): void {
  ipcMain.handle("agent:start", async (_event, request: AgentRunRequest) => {
    runtimeService.start({
      ...request,
      hostWindowTitle: mainWindow?.getTitle().trim() || request.hostWindowTitle
    });
  });

  ipcMain.handle("agent:stop", async () => {
    runtimeService.stop();
  });

  ipcMain.handle("agent:list-models", async (_event, request: AgentModelCatalogRequest) => {
    return await runtimeService.listModels(request);
  });

  ipcMain.handle("chatgpt-oauth:status", async () => {
    return await chatGptOAuthService.getStatus();
  });

  ipcMain.handle("chatgpt-oauth:start", async () => {
    return await chatGptOAuthService.start();
  });

  ipcMain.handle("chatgpt-oauth:stop", async () => {
    return await chatGptOAuthService.stop();
  });

  ipcMain.handle("chatgpt-oauth:open", async (_event, target: ChatGptOAuthOpenTarget) => {
    const resolvedTarget = await chatGptOAuthService.resolveOpenTarget(target);
    if (target === "folder" || target === "readme") {
      await shell.openPath(resolvedTarget);
      return;
    }

    await shell.openExternal(resolvedTarget);
  });
}

app.whenReady().then(() => {
  runtimeService.subscribe((payload) => emitToRenderer(payload));
  registerIpc();
  createMainWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", () => {
  void chatGptOAuthService.dispose();
});
