import { cpSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const assets = [
  ["src/renderer/index.html", "dist/renderer/index.html"],
  ["src/renderer/styles.css", "dist/renderer/styles.css"]
];

for (const [source, destination] of assets) {
  const outputPath = resolve(destination);
  mkdirSync(dirname(outputPath), { recursive: true });
  cpSync(resolve(source), outputPath);
}
