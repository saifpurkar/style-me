// Copies the browser runtime for the cut-out tool out of node_modules into public/,
// so the app serves it itself. Runs before `dev` and `build`.
import { copyFileSync, mkdirSync } from "node:fs";

const from = "node_modules/onnxruntime-web/dist";
const to = "public/cutout/ort";

mkdirSync(to, { recursive: true });
for (const file of ["ort.wasm.bundle.min.mjs", "ort-wasm-simd-threaded.wasm", "ort-wasm-simd-threaded.mjs"]) {
  copyFileSync(`${from}/${file}`, `${to}/${file}`);
}
