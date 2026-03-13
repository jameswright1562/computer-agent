import { app, BrowserWindow, ipcMain } from "electron";
import path from "node:path";
import type { AgentModelCatalogRequest, AgentRunRequest } from "../shared/types";
import { WindowsComputerAgent } from "./agent/windows-agent";

let mainWindow: BrowserWindow | null = null;
let activeAgent: WindowsComputerAgent | null = null;

function emitToRenderer(payload: unknown): void {
  mainWindow?.webContents.send("agent:event", payload);
}

function emitModelDiscoveryLog(
  message: string,
  level: "info" | "warn" | "error" = "info"
): void {
  console[level === "error" ? "error" : level === "warn" ? "warn" : "log"](
    `[models] ${message}`
  );
  emitToRenderer({
    type: "log",
    level,
    category: "model",
    message
  });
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

  ipcMain.handle("agent:list-models", async (_event, request: AgentModelCatalogRequest) => {
    const provider = request.provider ?? "openai";
    emitModelDiscoveryLog(
      `Requesting models for provider "${provider}"${request.baseUrl ? ` using ${request.baseUrl}` : ""}.`
    );

    const agent = new WindowsComputerAgent(() => undefined);

    try {
      const catalog = await agent.listAvailableModels(request);
      emitModelDiscoveryLog(
        `Model request for "${provider}" finished with ${catalog.models.length} models from ${catalog.source}.`
      );
      if (catalog.message) {
        emitModelDiscoveryLog(catalog.message, catalog.source === "live" ? "info" : "warn");
      }
      return catalog;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      emitModelDiscoveryLog(`Model request for "${provider}" failed: ${message}`, "error");
      throw error;
    }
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

