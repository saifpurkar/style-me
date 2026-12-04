"use client";

import { useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { uploadPreparedPhoto } from "@/lib/photos";
import { photoForStorage } from "@/lib/image";
import { suggestTags } from "@/lib/suggest";
import type { TagSuggestion } from "@/lib/tagging";
import { outlineBtn, panelCls, primaryBtn } from "@/lib/ui";

type RowStatus = "queued" | "working" | "done" | "needs-tags" | "failed";
type Row = { id: number; file: File; status: RowStatus; note: string };

const MAX_FILES = 200;
// Opening several large photos at once is more than some phones can manage.
const PARALLEL = 3;
const PARALLEL_ON_PHONES = 1;
const onPhone = () => window.matchMedia("(pointer: coarse)").matches;

// "IMG_2041.jpg" -> "IMG 2041", used only when the AI can't name the item.
function nameFromFile(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
  return (base || "New item").slice(0, 60);
}

const STATUS_LABEL: Record<RowStatus, string> = {
  queued: "Waiting",
  working: "Working",
  done: "Saved",
  "needs-tags": "Saved, needs details",
  failed: "Not saved",
};

export default function BulkUpload({ onDone, onBusy }: { onDone: () => void; onBusy: (busy: boolean) => void }) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const aiUnavailable = useRef<string>("");
  const [rows, setRows] = useState<Row[]>([]);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState("");
  // A photo can't show where something is worn, so a batch of home clothes is marked by hand.
  const [homeClothes, setHomeClothes] = useState(false);

  const update = (id: number, patch: Partial<Row>) =>
    setRows((current) => current.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  function addFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    const images = Array.from(list).filter((f) => f.type.startsWith("image/") || /\.(heic|heif)$/i.test(f.name));
    const room = Math.max(0, MAX_FILES - rows.length);
    const start = rows.length ? rows[rows.length - 1].id + 1 : 0;
    const added = images.slice(0, room).map((file, i): Row => ({ id: start + i, file, status: "queued", note: "" }));
    setRows([...rows, ...added]);
    setMessage(
      images.length > room
        ? `Added the first ${room}. Do the rest in another batch.`
        : images.length < list.length
          ? "Some files weren't photos and were skipped."
          : ""
    );
    if (inputRef.current) inputRef.current.value = "";
  }

  async function processRow(row: Row, userId: string, token: string) {
    update(row.id, { status: "working", note: "Preparing the photo…" });
    // The full-size photo is opened once; the AI gets a copy made from the smaller one.
    const photo = await photoForStorage(row.file);
    update(row.id, { note: "Looking at the photo…" });

    let suggestion: TagSuggestion | undefined;
    let why = "";
    if (aiUnavailable.current) {
      why = aiUnavailable.current;
    } else {
      const result = await suggestTags(photo.body, token);
      suggestion = result.suggestion;
      why = result.why ?? "";
      if (result.systemic) aiUnavailable.current = why;
    }

    update(row.id, { note: "Saving…" });
    let imagePath: string;
    try {
      imagePath = await uploadPreparedPhoto(userId, photo);
    } catch (err) {
      update(row.id, { status: "failed", note: err instanceof Error ? err.message : "Upload failed." });
      return;
    }

    const { error } = await supabase.from("items").insert({
      user_id: userId,
      name: suggestion?.name ?? nameFromFile(row.file.name),
      type: suggestion?.type ?? "other",
      color_primary: null,
      brand: null,
      colors: null,
      notes: null,
      image_path: imagePath,
      season: null,
      category: suggestion?.category ?? null,
      subcategory: suggestion?.subcategory ?? null,
      occasions: homeClothes ? ["home"] : suggestion?.occasions.length ? suggestion.occasions : null,
      formality: homeClothes ? ["casual"] : suggestion?.formality.length ? suggestion.formality : null,
      warmth: suggestion?.warmth ?? null,
      rain_ready: suggestion?.rain_ready ?? false,
    });

    if (error) {
      // Don't leave an orphaned photo behind.
      await supabase.storage.from("wardrobe").remove([imagePath]);
      update(row.id, { status: "failed", note: error.message });
      return;
    }

    const fullSize = photo.problem ? ` Kept at full size (${photo.problem}).` : "";
    if (suggestion) {
      update(row.id, { status: "done", note: `${suggestion.name} · ${suggestion.category}${fullSize}` });
    } else {
      update(row.id, { status: "needs-tags", note: (why || "No suggestion.") + fullSize });
    }
  }

  async function start() {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      setMessage("Please sign in first.");
      return;
    }
    const queue = rows.filter((r) => r.status === "queued");
    if (queue.length === 0) return;

    setRunning(true);
    onBusy(true);
    setMessage("");
    aiUnavailable.current = "";

    let next = 0;
    const worker = async () => {
      while (next < queue.length) {
        const row = queue[next++];
        try {
          await processRow(row, session.user.id, session.access_token);
        } catch (err) {
          update(row.id, { status: "failed", note: err instanceof Error ? err.message : "Something went wrong." });
        }
      }
    };
    const atOnce = onPhone() ? PARALLEL_ON_PHONES : PARALLEL;
    try {
      await Promise.all(Array.from({ length: Math.min(atOnce, queue.length) }, worker));
    } finally {
      setRunning(false);
      onBusy(false);
      onDone();
    }
  }

  const finished = rows.filter((r) => r.status === "done" || r.status === "needs-tags" || r.status === "failed").length;
  const queued = rows.filter((r) => r.status === "queued").length;
  const needTags = rows.filter((r) => r.status === "needs-tags").length;
  const failed = rows.filter((r) => r.status === "failed").length;

  return (
    <div className={`${panelCls} mt-5 grid gap-3`}>
      <h2 className="text-lg font-bold">Add many photos</h2>
      <p className="text-sm text-ink/70">
        Choose as many photos as you like, one item per photo. Each is tagged by AI and saved to your closet. If the AI
        can&apos;t tag one, it is still saved, and you can ask the AI again later. Keep this screen open while it works.
      </p>

      <label className="flex items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          className="h-4 w-4 accent-coral"
          checked={homeClothes}
          disabled={running}
          onChange={(e) => setHomeClothes(e.target.checked)}
        />
        These are home clothes (suggest them for Home only)
      </label>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={outlineBtn} onClick={() => inputRef.current?.click()} disabled={running}>
          Choose photos
        </button>
        <button type="button" className={primaryBtn} onClick={start} disabled={running || queued === 0}>
          {running ? "Working…" : queued > 0 ? `Save ${queued} ${queued === 1 ? "photo" : "photos"}` : "Save photos"}
        </button>
        {!running && rows.length > 0 && (
          <button type="button" className={outlineBtn} onClick={() => setRows([])}>
            Clear list
          </button>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*,.heic,.heif"
        multiple
        className="hidden"
        onChange={(e) => addFiles(e.target.files)}
      />

      {message && <p className="text-xs text-ink/70">{message}</p>}

      {rows.length > 0 && (
        <>
          <p className="text-xs text-ink/70" aria-live="polite">
            {finished} of {rows.length} done
            {needTags > 0 ? ` · ${needTags} need details` : ""}
            {failed > 0 ? ` · ${failed} not saved` : ""}
          </p>
          <ul className="max-h-64 overflow-y-auto grid gap-1">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line py-1.5 text-xs">
                <span className="truncate max-w-[16rem]">{r.file.name}</span>
                <span className={r.status === "failed" ? "text-red-700" : r.status === "needs-tags" ? "text-peach-ink" : "text-ink/70"}>
                  {STATUS_LABEL[r.status]}
                  {r.note ? ` — ${r.note}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
