// Browser-only: save an item photo to the private "wardrobe" bucket as wardrobe/<userId>/<uuid>.<ext>,
// shrunk first so the free 1 GB storage lasts.
import { v4 as uuidv4 } from "uuid";
import { supabase } from "@/lib/supabase";
import { photoForStorage, type StoredPhoto } from "@/lib/image";

// Which stored picture to show for an item: its cut-out when there is one, unless the
// user prefers the original.
export function shownPhoto(item: { image_path: string | null; cutout_path?: string | null; cutout_off?: boolean | null }) {
  const cut = !!item.image_path && !!item.cutout_path && !item.cutout_off;
  return { path: cut ? item.cutout_path! : item.image_path, cut };
}

export async function uploadItemPhoto(userId: string, file: File): Promise<string> {
  return uploadPreparedPhoto(userId, await photoForStorage(file));
}

export async function uploadPreparedPhoto(userId: string, photo: StoredPhoto): Promise<string> {
  const path = `${userId}/${uuidv4()}.${photo.ext}`;

  const { error } = await supabase.storage.from("wardrobe").upload(path, photo.body, {
    cacheControl: "3600",
    upsert: false,
    contentType: photo.contentType,
  });

  if (error) throw new Error(error.message);
  return path;
}
