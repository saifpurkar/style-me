// Browser-only helpers: shrink a photo to a smaller JPEG. Used both to keep AI
// suggestions fast and cheap, and to keep stored photos small (the free storage
// plan is 1 GB, and phone photos are several MB each).

type Opened = { source: CanvasImageSource; width: number; height: number; close: () => void };

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Two ways of opening a photo, because a phone sometimes manages one when the other fails.
// Both respect the photo's rotation (EXIF), so phone photos aren't sideways.
async function openPhoto(photo: Blob): Promise<Opened> {
  try {
    const bitmap = await createImageBitmap(photo);
    return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
  } catch {
    const url = URL.createObjectURL(photo);
    const img = new Image();
    try {
      img.src = url;
      await img.decode();
    } catch (err) {
      URL.revokeObjectURL(url);
      throw err;
    }
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  }
}

async function shrinkOnce(photo: Blob, maxSide: number, quality: number): Promise<Blob> {
  const opened = await openPhoto(photo);
  const canvas = document.createElement("canvas");
  try {
    const scale = Math.min(1, maxSide / Math.max(opened.width, opened.height));
    const width = Math.max(1, Math.round(opened.width * scale));
    const height = Math.max(1, Math.round(opened.height * scale));

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not prepare the photo.");
    // Transparent PNGs would turn black as JPEG, so paint white behind them.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(opened.source, 0, 0, width, height);

    const blob: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!blob) throw new Error("Could not prepare the photo.");
    return blob;
  } finally {
    opened.close();
    // Hand the memory back straight away; phones run short when many photos follow each other.
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function shrinkToJpegBlob(photo: Blob, maxSide: number, quality = 0.85): Promise<Blob> {
  try {
    return await shrinkOnce(photo, maxSide, quality);
  } catch {
    // Once more after a short rest, from a copy read fully into memory first
    // (some phone galleries hand photos over a piece at a time).
    await pause(1000);
    const copy = new Blob([await photo.arrayBuffer()], { type: photo.type });
    return shrinkOnce(copy, maxSide, quality);
  }
}

export async function shrinkToJpegBase64(photo: Blob, maxSide = 1024, quality = 0.85): Promise<string> {
  const blob = await shrinkToJpegBlob(photo, maxSide, quality);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

// "problem" says why a photo had to be kept at its full size, if it did.
export type StoredPhoto = { body: Blob; ext: string; contentType: string; problem: string | null };

// The photo to store for an item: at most 1600px on the long side as a JPEG. If the
// browser can't read the file (for example some HEIC photos), keep the original.
export async function photoForStorage(file: File): Promise<StoredPhoto> {
  let problem: string | null = null;
  try {
    const blob = await shrinkToJpegBlob(file, 1600, 0.85);
    // Don't make small photos bigger by re-encoding them.
    if (blob.size < file.size) return { body: blob, ext: "jpg", contentType: "image/jpeg", problem };
  } catch (err) {
    problem = err instanceof Error ? `${err.name}: ${err.message}` : "unknown error";
  }
  const ext = (file.name.split(".").pop() || "jpg").toLowerCase();
  return { body: file, ext, contentType: file.type || "image/jpeg", problem };
}
