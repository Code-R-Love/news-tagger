import { build } from "esbuild";
import { mkdir, cp } from "node:fs/promises";
import { resolve } from "node:path";

const output = resolve("public/ai");
await mkdir(output, { recursive: true });
await build({ entryPoints: ["browser/ai-worker.js"], outfile: resolve(output, "worker.js"), bundle: true, minify: true, format: "esm", platform: "browser", conditions: ["browser"], target: "es2022", external: ["node:*"], legalComments: "eof" });
for (const file of ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm", "ort-wasm-simd-threaded.jsep.mjs", "ort-wasm-simd-threaded.jsep.wasm"]) {
  await cp(resolve("node_modules/onnxruntime-web/dist", file), resolve(output, file));
}
console.log("Browser AI worker and local WebAssembly runtime prepared.");
