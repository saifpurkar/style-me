"use client";

// Asks the AI again about pieces that were saved without details.
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { suggestTags } from "@/lib/suggest";
import { primaryBtn } from "@/lib/ui";

type Piece = {
  id: string;
  name: string;
  type: string;
  image_path: string | null;
  occasions: string[] | null;
  formality: string[] | null;
};

export default function FillDetails({
  items,
  onDone,
  onBusy,
}: {
  items: Piece[];
  onDone: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const [progress, setProgress] = useState<{ at: number; of: number } | null>(null);
  const [message, setMessage] = useState("");

  // Returns why it didn't work, or nothing when the piece was filled in.
  async function fill(piece: Piece): Promise<{ why: string; stop?: boolean } | null> {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return { why: "Please sign in first.", stop: true };
    const photo = await supabase.storage.from("wardrobe").download(piece.image_path!);
    if (photo.error) return { why: "A photo couldn't be opened." };

    const { suggestion: s, why, systemic } = await suggestTags(photo.data, session.access_token);
    if (!s) return { why: why ?? "No suggestion.", stop: systemic };

    const { error } = await supabase
      .from("items")
      .update({
        // "other" marks a piece named after its file, so the AI's name is better.
        name: piece.type === "other" ? s.name : piece.name,
        type: s.type,
        category: s.category,
        subcategory: s.subcategory,
        // Anything already chosen (such as home clothes) is kept.
        occasions: piece.occasions?.length ? piece.occasions : s.occasions.length ? s.occasions : null,
        formality: piece.formality?.length ? piece.formality : s.formality.length ? s.formality : null,
        warmth: s.warmth,
        rain_ready: s.rain_ready,
      })
      .eq("id", piece.id)
      .is("category", null); // never overwrite a piece that has been sorted meanwhile
    return error ? { why: error.message } : null;
  }

  async function run() {
    const queue = [...items];
    onBusy(true);
    setMessage("");
    let left = queue.length;
    let reason = "";
    try {
      for (let i = 0; i < queue.length; i++) {
        setProgress({ at: i + 1, of: queue.length });
        const failure = await fill(queue[i]).catch(() => ({ why: "Something went wrong.", stop: false }));
        if (!failure) left--;
        else {
          reason = failure.why;
          if (failure.stop) break;
        }
      }
    } finally {
      setProgress(null);
      setMessage(left ? `${left} couldn't be filled in. ${reason}` : "All filled in.");
      onBusy(false);
      onDone();
    }
  }

  if (!progress && !message && items.length === 0) return null;

  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-sand px-4 py-3 text-sm text-sand-ink" aria-live="polite">
      <span className="min-w-0 flex-1">
        {progress
          ? `Filling in ${progress.at} of ${progress.of}… Keep this screen open.`
          : message || `${items.length} ${items.length === 1 ? "piece was" : "pieces were"} saved without details.`}
      </span>
      {!progress && items.length > 0 && (
        <button type="button" className={`${primaryBtn} px-4 py-2 text-xs`} onClick={() => void run()}>
          Fill in with AI
        </button>
      )}
    </div>
  );
}
