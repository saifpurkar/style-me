// Runs the clothing cut-out model in the background, on the user's own device, so photos
// are not sent anywhere. Used through src/lib/cutout.ts.
import * as ort from "/cutout/ort/ort.wasm.bundle.min.mjs";

const MODEL_URL = "/cutout/model/silueta.onnx";
const CACHE = "styleme-cutout-v1";
const SIZE = 320;

ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = "/cutout/ort/";

let session = null;

// The model is a one-time download, kept on the device afterwards.
async function modelBytes() {
  const cache = self.caches ? await caches.open(CACHE) : null;
  const saved = cache ? await cache.match(MODEL_URL) : null;
  if (saved) return new Uint8Array(await saved.arrayBuffer());

  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error("The cut-out tool couldn't be downloaded.");
  const copy = res.clone();
  const bytes = new Uint8Array(await res.arrayBuffer());
  try {
    await cache?.put(MODEL_URL, copy);
  } catch {
    // No room to keep it: it will simply be downloaded again next time.
  }
  return bytes;
}

self.onmessage = async (event) => {
  const { id, input } = event.data;
  try {
    if (!session) session = await ort.InferenceSession.create(await modelBytes(), { executionProviders: ["wasm"] });
    const tensor = new ort.Tensor("float32", input, [1, 3, SIZE, SIZE]);
    const result = await session.run({ [session.inputNames[0]]: tensor });
    const mask = new Float32Array(result[session.outputNames[0]].data);
    self.postMessage({ id, mask }, [mask.buffer]);
  } catch (err) {
    session = null;
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};
