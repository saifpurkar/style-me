// Browser-only: ask the server what a photo of one item shows.
import { shrinkToJpegBase64 } from "@/lib/image";
import type { TagSuggestion } from "@/lib/tagging";

// "systemic" means the AI is unavailable for every photo, so there is no point asking again.
export type SuggestResult = { suggestion?: TagSuggestion; why?: string; systemic?: boolean };

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function suggestTags(photo: Blob, token: string): Promise<SuggestResult> {
  let image: string;
  try {
    image = await shrinkToJpegBase64(photo);
  } catch {
    return { why: "This photo couldn't be read for suggestions." };
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    let res: Response;
    try {
      res = await fetch("/api/suggest-tags", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ image, mediaType: "image/jpeg" }),
      });
    } catch {
      if (attempt === 0) {
        await pause(2000); // a patchy connection: try once more
        continue;
      }
      return { why: "Couldn't reach the AI service." };
    }
    const json = await res.json().catch(() => ({}));
    if (res.ok) return { suggestion: json.suggestion as TagSuggestion };
    if (res.status === 429 && attempt === 0) {
      await pause(4000); // busy: wait a moment and try once more
      continue;
    }
    // 401/503 mean the AI side is unavailable for everyone.
    return { why: json.error ?? "AI suggestions failed.", systemic: res.status === 401 || res.status === 503 };
  }
  return { why: "AI suggestions were busy." };
}
