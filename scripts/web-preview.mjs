import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";

const rootDir = resolve("dist/renderer");
const host = "127.0.0.1";
const port = Number(process.env.PORT || 4173);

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

function resolveRequestPath(urlPath) {
  const relativePath = urlPath === "/" ? "/index.html" : urlPath;
  const normalizedPath = normalize(relativePath).replace(/^(\.\.[/\\])+/, "");
  return join(rootDir, normalizedPath);
}

const server = createServer(async (request, response) => {
  try {
    const requestUrl = new URL(request.url || "/", `http://${host}:${port}`);
    const filePath = resolveRequestPath(requestUrl.pathname);
    const fileContents = await readFile(filePath);
    response.writeHead(200, {
      "Content-Type":
        contentTypes.get(extname(filePath).toLowerCase()) ||
        "application/octet-stream"
    });
    response.end(fileContents);
  } catch {
    response.writeHead(404, {
      "Content-Type": "text/plain; charset=utf-8"
    });
    response.end("File not found");
  }
});

server.listen(port, host, () => {
  console.log(`Web preview available at http://${host}:${port}`);
});
