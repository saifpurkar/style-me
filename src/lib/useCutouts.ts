// Browser-only: works through closet photos that don't have a cut-out yet, one at a time.
// The original photo is always kept; the cut-out is saved next to it.
import { useCallback, useEffect, useRef, useState } from "react";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "@/lib/supabase";
import { CutoutUnavailable, cutOut, stopCutoutTool } from "@/lib/cutout";

export type CutoutSource = { id: string; image_path: string | null; image_url?: string | null; cutout_path: string | null; cutout_off: boolean };
export type CutoutChange = { cutout_path: string | null; cutout_off: boolean };

const READY_KEY = "styleme.cutout.ready.v1"; // the user has started it once on this device
const TRYING_KEY = "styleme.cutout.trying.v1"; // photo being worked on, to notice a crash
const FAILED_KEY = "styleme.cutout.failed.v1"; // photos this device couldn't do

const keyOf = (it: CutoutSource) => `${it.id}:${it.image_path}`;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // remembering is only a convenience
  }
}
function failedKeys(): string[] {
  try {
    return JSON.parse(read(FAILED_KEY) ?? "[]");
  } catch {
    return [];
  }
}
const rememberFailure = (key: string) => write(FAILED_KEY, JSON.stringify([...new Set([...failedKeys(), key])].slice(-300)));

async function makeCutout(item: CutoutSource): Promise<CutoutChange> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new CutoutUnavailable("Please sign in first.");
  const original = await supabase.storage.from("wardrobe").download(item.image_path!);
  if (original.error) throw new Error(original.error.message);

  const result = await cutOut(original.data);
  let change: CutoutChange = { cutout_path: null, cutout_off: true }; // nothing clear found: keep the original
  if (result) {
    const path = `${user.id}/cutouts/${uuidv4()}.${result.type === "image/webp" ? "webp" : "png"}`;
    const upload = await supabase.storage.from("wardrobe").upload(path, result, { contentType: result.type, cacheControl: "3600" });
    if (upload.error) throw new Error(upload.error.message);
    change = { cutout_path: path, cutout_off: false };
  }

  // Only apply it if the photo is still the one we worked on.
  const saved = await supabase.from("items").update(change).eq("id", item.id).eq("image_path", item.image_path!).select("id");
  if (saved.error || !saved.data?.length) {
    if (change.cutout_path) await supabase.storage.from("wardrobe").remove([change.cutout_path]);
    throw new Error(saved.error?.message ?? "The photo changed while it was being cut out.");
  }
  return change;
}

// "paused" holds cut-outs back while photos are being added, which needs the memory.
export function useCutouts<T extends CutoutSource>(items: T[], onChange: (item: T, change: CutoutChange) => void, paused = false) {
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(0);
  const [problem, setProblem] = useState("");
  const [attempt, setAttempt] = useState(0); // bumps when the list of failures changes
  const busy = useRef(false);
  const alive = useRef(true);
  // Done in this visit, so a photo isn't repeated while the screen is still catching up.
  const finished = useRef(new Set<string>());
  const latest = useRef(items);
  latest.current = items;
  const held = useRef(paused);
  held.current = paused;

  const waitingList = useCallback(() => {
    const failed = new Set(failedKeys());
    return latest.current.filter(
      // image_url is empty when the stored photo can't be opened (for example a lost file).
      (it) => it.image_path && it.image_url && !it.cutout_path && !it.cutout_off && !failed.has(keyOf(it)) && !finished.current.has(keyOf(it))
    );
  }, []);

  useEffect(() => {
    alive.current = true;
    // A leftover "trying" mark means the page died mid-way (usually out of memory).
    const crashed = read(TRYING_KEY);
    if (crashed) {
      rememberFailure(crashed);
      write(TRYING_KEY, null);
      write(READY_KEY, null);
      setProblem("The last cut-out didn't finish. Your original photo is still shown.");
    }
    setReady(read(READY_KEY) === "1");
    setLoaded(true);
    const leaving = () => write(TRYING_KEY, null); // closing the page normally is not a crash
    window.addEventListener("pagehide", leaving);
    return () => {
      // Moving to another screen: stop, and don't treat it as a crash or a failure.
      alive.current = false;
      write(TRYING_KEY, null);
      stopCutoutTool();
      window.removeEventListener("pagehide", leaving);
    };
  }, []);

  const start = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    setProblem("");
    setDone(0);
    write(READY_KEY, "1");
    setReady(true);
    try {
      for (let next = waitingList()[0]; next && alive.current && !held.current; next = waitingList()[0]) {
        const key = keyOf(next);
        write(TRYING_KEY, key);
        try {
          const change = await makeCutout(next);
          finished.current.add(key);
          if (alive.current) {
            onChange(next, change);
            setDone((n) => n + 1);
          }
        } catch (err) {
          if (!alive.current) break;
          if (err instanceof CutoutUnavailable) {
            setProblem(`${err.message} Your original photos are still shown.`);
            write(READY_KEY, null);
            setReady(false);
            break;
          }
          rememberFailure(key);
          setProblem("One photo couldn't be cut out, so its original is shown.");
        } finally {
          write(TRYING_KEY, null);
        }
      }
    } finally {
      busy.current = false;
      if (alive.current) stopCutoutTool(); // frees the memory
      setRunning(false);
      setAttempt((n) => n + 1);
    }
  }, [onChange, waitingList]);

  const pending = loaded ? waitingList().length : 0;

  // After the first time, new photos are done automatically.
  useEffect(() => {
    if (!loaded || !ready || running || paused || pending === 0) return;
    const saver = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (!saver) void start();
  }, [loaded, ready, running, paused, pending, attempt, start]);

  return { pending, running, done, problem, start };
}
