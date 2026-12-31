import { build } from "esbuild";
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const output = resolve("dist");
await mkdir(output, { recursive: true });
await cp("index.html", resolve(output, "index.html"));
await cp("static", resolve(output, "static"), { recursive: true });
await mkdir(resolve(output, "ai"), { recursive: true });
await build({
  entryPoints: ["browser/ai-worker.js"],
  outfile: resolve(output, "ai/worker.js"),
  bundle: true,
  minify: true,
  format: "esm",
  platform: "browser",
  conditions: ["browser"],
  target: "es2022",
  external: ["node:*"],
  legalComments: "eof",
});
for (const name of [
  "ort-wasm-simd-threaded.mjs",
  "ort-wasm-simd-threaded.wasm",
  "ort-wasm-simd-threaded.jsep.mjs",
  "ort-wasm-simd-threaded.jsep.wasm",
])
  await cp(
    resolve("node_modules/onnxruntime-web/dist", name),
    resolve(output, "ai", name),
  );
await writeFile(resolve(output, ".nojekyll"), "");
console.log(
  "GitHub Pages dashboard built at web/dist. No server, credentials or database files included.",
);
