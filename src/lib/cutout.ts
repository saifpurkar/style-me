// Browser-only: remove the background from a clothing photo, whatever is behind it.
// The model runs on the user's device in public/cutout/worker.js.

const SIZE = 320; // what the model looks at
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];
const MAX_SIDE = 1200; // size of the saved cut-out
const TIMEOUT_MS = 180_000; // the first run includes the download

// The tool itself can't run (offline, unsupported or too little memory), as opposed
// to a problem with one particular photo.
export class CutoutUnavailable extends Error {}

let worker: Worker | null = null;
let nextId = 0;
const waiting = new Map<number, { resolve: (mask: Float32Array) => void; reject: (err: Error) => void }>();

export function stopCutoutTool(reason = "The cut-out tool stopped.") {
  worker?.terminate();
  worker = null;
  for (const job of waiting.values()) job.reject(new CutoutUnavailable(reason));
  waiting.clear();
}

function runModel(input: Float32Array): Promise<Float32Array> {
  if (!worker) {
    worker = new Worker("/cutout/worker.js", { type: "module" });
    worker.onmessage = (e: MessageEvent<{ id: number; mask?: Float32Array; error?: string }>) => {
      const job = waiting.get(e.data.id);
      if (!job) return;
      waiting.delete(e.data.id);
      if (e.data.mask) job.resolve(e.data.mask);
      else job.reject(new CutoutUnavailable(e.data.error ?? "The cut-out tool failed."));
    };
    worker.onerror = () => stopCutoutTool("The cut-out tool couldn't start on this device.");
  }
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => stopCutoutTool("The cut-out took too long on this device."), TIMEOUT_MS);
    waiting.set(id, {
      resolve: (mask) => {
        clearTimeout(timer);
        resolve(mask);
      },
      reject: (err) => {
        clearTimeout(timer);
        reject(err);
      },
    });
    worker!.postMessage({ id, input }, [input.buffer]);
  });
}

function canvasOf(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Could not prepare the photo.");
  ctx.imageSmoothingQuality = "high";
  return { canvas, ctx };
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

// Returns the item on a transparent background, trimmed to its edges, or null when
// no clear item could be found (the original photo should then be used).
export async function cutOut(photo: Blob): Promise<Blob | null> {
  const bitmap = await createImageBitmap(photo);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const full = canvasOf(width, height);
  full.ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const small = canvasOf(SIZE, SIZE);
  small.ctx.drawImage(full.canvas, 0, 0, SIZE, SIZE);
  const pixels = small.ctx.getImageData(0, 0, SIZE, SIZE).data;
  let brightest = 1;
  for (let i = 0; i < pixels.length; i += 4) brightest = Math.max(brightest, pixels[i], pixels[i + 1], pixels[i + 2]);
  const input = new Float32Array(3 * SIZE * SIZE);
  for (let i = 0; i < SIZE * SIZE; i++) {
    for (let c = 0; c < 3; c++) input[c * SIZE * SIZE + i] = (pixels[i * 4 + c] / brightest - MEAN[c]) / STD[c];
  }

  const raw = await runModel(input);

  let lo = Infinity;
  let hi = -Infinity;
  for (const v of raw) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const mask = small.ctx.createImageData(SIZE, SIZE);
  for (let i = 0; i < raw.length; i++) mask.data[i * 4 + 3] = Math.round(((raw[i] - lo) / (hi - lo || 1)) * 255);
  small.ctx.putImageData(mask, 0, 0);

  // Keep only what the mask covers.
  full.ctx.globalCompositeOperation = "destination-in";
  full.ctx.drawImage(small.canvas, 0, 0, width, height);

  // Firm up the soft edge (it otherwise leaves a pale halo) and find the item's bounds.
  const image = full.ctx.getImageData(0, 0, width, height);
  let kept = 0;
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4 + 3;
      const t = Math.min(1, Math.max(0, (image.data[at] / 255 - 0.35) / 0.45));
      const alpha = Math.round(t * t * (3 - 2 * t) * 255);
      image.data[at] = alpha;
      if (alpha > 128) {
        kept++;
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  }
  const share = kept / (width * height);
  if (share < 0.03 || share > 0.97) return null;
  full.ctx.putImageData(image, 0, 0);

  const margin = Math.round(Math.max(width, height) * 0.02);
  left = Math.max(0, left - margin);
  top = Math.max(0, top - margin);
  right = Math.min(width - 1, right + margin);
  bottom = Math.min(height - 1, bottom + margin);
  const trimmed = canvasOf(right - left + 1, bottom - top + 1);
  trimmed.ctx.drawImage(full.canvas, left, top, right - left + 1, bottom - top + 1, 0, 0, right - left + 1, bottom - top + 1);

  // WebP keeps transparency in a small file; browsers that can't write it give a PNG.
  const webp = await toBlob(trimmed.canvas, "image/webp", 0.9);
  const result = webp && webp.type === "image/webp" ? webp : await toBlob(trimmed.canvas, "image/png");
  if (!result) throw new Error("Could not save the cut-out.");
  return result;
}
