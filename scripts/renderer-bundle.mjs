import { context, build } from "esbuild";
import { resolve } from "node:path";

const watchMode = process.argv.includes("--watch");

const sharedConfig = {
  entryPoints: [resolve("src/renderer/app.tsx")],
  outfile: resolve("dist/renderer/renderer/app.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  jsx: "automatic",
  target: ["chrome120"],
  sourcemap: watchMode,
  logLevel: "info",
  define: {
    "process.env.NODE_ENV": JSON.stringify(watchMode ? "development" : "production")
  }
};

if (watchMode) {
  const bundler = await context(sharedConfig);
  await bundler.watch();
  console.log("[renderer] Watching React bundle...");
  await new Promise(() => undefined);
} else {
  await build(sharedConfig);
}
