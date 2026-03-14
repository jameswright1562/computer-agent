import { app, BrowserWindow, ipcMain } from "electron";
import path from "node:path";
import type {
  AgentModelCatalogRequest,
  AgentRunRequest
} from "../../../packages/shared/src/types/agent";
import { AgentRuntimeService } from "../../../../../main/runtime/agent-runtime-service";

let mainWindow: BrowserWindow | null = null;
const runtimeService = new AgentRuntimeService();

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

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, "../../web/dist/index.html"));
  }
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function registerIpc(): void {
  ipcMain.handle("agent:start", async (_event, request: AgentRunRequest) => {
    runtimeService.start(request);
  });

  ipcMain.handle("agent:stop", async () => {
    runtimeService.stop();
  });

  ipcMain.handle("agent:list-models", async (_event, request: AgentModelCatalogRequest) => {
    return await runtimeService.listModels(request);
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


