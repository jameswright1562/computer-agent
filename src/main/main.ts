import { app, BrowserWindow, ipcMain } from "electron";
import path from "node:path";
import type { AgentRunRequest } from "../shared/types";
import { WindowsComputerAgent } from "./agent/windows-agent";

let mainWindow: BrowserWindow | null = null;
let activeAgent: WindowsComputerAgent | null = null;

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
    if (activeAgent?.isRunning()) {
      throw new Error("An agent run is already active.");
    }

    if (!mainWindow) {
      throw new Error("The main window is not ready.");
    }

    activeAgent = new WindowsComputerAgent((payload) => emitToRenderer(payload));
    void activeAgent
      .run(request)
      .catch((error: unknown) => {
        emitToRenderer({
          type: "final",
          success: false,
          message: error instanceof Error ? error.message : String(error)
        });
      })
      .finally(() => {
        activeAgent = null;
      });
  });

  ipcMain.handle("agent:stop", async () => {
    activeAgent?.stop();
  });
}

app.whenReady().then(() => {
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

