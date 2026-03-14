import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import type {
  AgentEvent,
  AgentModelCatalogRequest,
  AgentRunRequest,
  ChatGptOAuthOpenTarget
} from "../../shared/types";
import { ChatGptOAuthService } from "../oauth/chatgpt-oauth-service";
import { AgentRuntimeService } from "../runtime/agent-runtime-service";

const host = process.env.HOST?.trim() || "127.0.0.1";
const port = Number(process.env.PORT || 4173);
const repoRoot = resolve(__dirname, "../../../../");
const runtimeService = new AgentRuntimeService();
const chatGptOAuthService = new ChatGptOAuthService(repoRoot);
const sseClients = new Set<ServerResponse>();
const configuredWebDist = process.env.WEB_DIST_DIR?.trim();

function resolveWebRoot(): string | undefined {
  const configuredPath = configuredWebDist
    ? resolve(process.cwd(), configuredWebDist)
    : undefined;
  const candidates = [
    configuredPath,
    resolve(repoRoot, "src/ui/apps/web/dist"),
    resolve(__dirname, "../../../renderer")
  ].filter((candidate): candidate is string => Boolean(candidate));

  for (const candidate of candidates) {
    const indexPath = resolve(candidate, "index.html");
    if (existsSync(indexPath) && statSync(indexPath).isFile()) {
      return candidate;
    }
  }

  return configuredPath || candidates[0];
}

const webRoot = resolveWebRoot();

const contentTypes = new Map([
  [".css", "text/css; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".png", "image/png"],
  [".svg", "image/svg+xml; charset=utf-8"],
  [".txt", "text/plain; charset=utf-8"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"]
]);

function sendJson(response: ServerResponse, statusCode: number, payload: unknown): void {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(payload));
}

async function readJsonBody<T>(request: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) {
    throw new Error("Request body is required.");
  }

  return JSON.parse(raw) as T;
}

function resolveAssetPath(urlPath: string): string {
  if (!webRoot) {
    throw new Error("Web root directory is not configured.");
  }

  const pathname = urlPath === "/" ? "/index.html" : urlPath;
  const decodedPath = decodeURIComponent(pathname);
  const safePath = resolve(webRoot, `.${decodedPath}`);

  if (safePath !== webRoot && !safePath.startsWith(`${webRoot}${sep}`)) {
    throw new Error("Blocked invalid path outside web root.");
  }

  return safePath;
}

async function readStaticAsset(urlPath: string): Promise<{ fileContents: Buffer; assetPath: string }> {
  const requestedPath = resolveAssetPath(urlPath);
  try {
    const fileContents = await readFile(requestedPath);
    return { fileContents, assetPath: requestedPath };
  } catch (error) {
    const shouldFallbackToIndex = extname(urlPath) === "";
    if (!shouldFallbackToIndex) {
      throw error;
    }

    const indexPath = resolveAssetPath("/");
    const fileContents = await readFile(indexPath);
    return { fileContents, assetPath: indexPath };
  }
}

function broadcastEvent(event: AgentEvent): void {
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  for (const client of sseClients) {
    client.write(payload);
  }
}

async function handleApiRequest(
  request: IncomingMessage,
  response: ServerResponse
): Promise<boolean> {
  const requestUrl = new URL(request.url || "/", `http://${host}:${port}`);

  if (request.method === "GET" && requestUrl.pathname === "/api/health") {
    sendJson(response, 200, {
      ok: true,
      activeRun: runtimeService.isRunning()
    });
    return true;
  }

  if (request.method === "GET" && requestUrl.pathname === "/api/events") {
    response.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "keep-alive"
    });
    response.write(": connected\n\n");
    sseClients.add(response);
    request.on("close", () => {
      sseClients.delete(response);
    });
    return true;
  }

  if (request.method === "POST" && requestUrl.pathname === "/api/start") {
    try {
      const body = await readJsonBody<AgentRunRequest>(request);
      runtimeService.start(body);
      sendJson(response, 202, { ok: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendJson(response, message.includes("already active") ? 409 : 400, {
        ok: false,
        error: message
      });
    }
    return true;
  }

  if (request.method === "POST" && requestUrl.pathname === "/api/stop") {
    runtimeService.stop();
    sendJson(response, 200, { ok: true });
    return true;
  }

  if (request.method === "POST" && requestUrl.pathname === "/api/list-models") {
    try {
      const body = await readJsonBody<AgentModelCatalogRequest>(request);
      const catalog = await runtimeService.listModels(body);
      sendJson(response, 200, catalog);
    } catch (error) {
      sendJson(response, 500, {
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      });
    }
    return true;
  }

  if (request.method === "GET" && requestUrl.pathname === "/api/chatgpt-oauth/status") {
    sendJson(response, 200, await chatGptOAuthService.getStatus());
    return true;
  }

  if (request.method === "POST" && requestUrl.pathname === "/api/chatgpt-oauth/start") {
    try {
      sendJson(response, 200, await chatGptOAuthService.start());
    } catch (error) {
      sendJson(response, 400, {
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      });
    }
    return true;
  }

  if (request.method === "POST" && requestUrl.pathname === "/api/chatgpt-oauth/stop") {
    sendJson(response, 200, await chatGptOAuthService.stop());
    return true;
  }

  if (request.method === "POST" && requestUrl.pathname === "/api/chatgpt-oauth/open") {
    try {
      const body = await readJsonBody<{ target: ChatGptOAuthOpenTarget }>(request);
      const target = await chatGptOAuthService.resolveOpenTarget(body.target);
      const openModule = await import("open");
      await openModule.default(target);
      sendJson(response, 200, { ok: true });
    } catch (error) {
      sendJson(response, 400, {
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      });
    }
    return true;
  }

  return false;
}

const unsubscribe = runtimeService.subscribe((event) => broadcastEvent(event));

const server = createServer(async (request, response) => {
  try {
    if (await handleApiRequest(request, response)) {
      return;
    }

    if (!webRoot || !existsSync(resolve(webRoot, "index.html"))) {
      response.writeHead(503, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
      });
      response.end(
        JSON.stringify({
          ok: false,
          error:
            "Web UI build not found. Build src/ui/apps/web first (for example: npm run web:build --prefix src/ui)."
        })
      );
      return;
    }

    const requestUrl = new URL(request.url || "/", `http://${host}:${port}`);
    const { assetPath, fileContents } = await readStaticAsset(requestUrl.pathname);
    response.writeHead(200, {
      "Content-Type":
        contentTypes.get(extname(assetPath).toLowerCase()) || "application/octet-stream",
      "Cache-Control": "no-store"
    });
    response.end(fileContents);
  } catch {
    response.writeHead(404, {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store"
    });
    response.end("File not found");
  }
});

function shutdown(): void {
  unsubscribe();
  runtimeService.stop();
  void chatGptOAuthService.dispose();
  for (const client of sseClients) {
    client.end();
  }
  sseClients.clear();
  server.close(() => {
    process.exit(0);
  });
}

server.listen(port, host, () => {
  console.log(`Browser control server listening at http://${host}:${port}`);
  if (webRoot) {
    console.log(`Serving web UI from: ${webRoot}`);
  }
  console.log(
    "This endpoint is bound to localhost by default so the browser can control the local desktop safely."
  );
});

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
