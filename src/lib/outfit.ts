// Pure outfit logic (no React, no Supabase) so it can be tested on its own.
import { fitsWeather, type Conditions } from "@/lib/weather";

export const OCCASIONS = ["home", "work", "wfh", "dining", "date", "casual_hangout", "special_event", "travel", "outdoor", "gym"] as const;
export type Occasion = (typeof OCCASIONS)[number];

export const FORMALITY = ["casual", "smart_casual", "business_casual", "formal"] as const;
export type Formality = (typeof FORMALITY)[number];

// Home and gym clothes aren't sorted by how dressed up they are.
export function usesFormality(occasion: Occasion): boolean {
  return occasion !== "home" && occasion !== "gym";
}

export const REQUIRED_SLOTS = ["top", "bottom", "footwear"] as const;
export type RequiredSlot = (typeof REQUIRED_SLOTS)[number];

// Item types that are worn over a top.
export const JACKET_TYPES = ["jacket", "blazer", "coat"] as const;
export function isJacketType(type: string | null | undefined): boolean {
  return !!type && (JACKET_TYPES as readonly string[]).includes(type);
}

// An accessory's slot comes from its subcategory. 'socks' and 'other' have no
// flat-lay slot, so they never appear in an outfit.
export const ACCESSORY_SLOTS = ["headgear", "eyewear", "tie", "watch", "bracelet", "belt", "bag"] as const;
export type AccessorySlot = (typeof ACCESSORY_SLOTS)[number];

// Optional slots can be removed from an outfit: the jacket ("layer") worn over the
// top, and the accessories.
export const OPTIONAL_SLOTS = ["layer", ...ACCESSORY_SLOTS] as const;
export type OptionalSlot = (typeof OPTIONAL_SLOTS)[number];

export type Slot = RequiredSlot | OptionalSlot;

// The jacket comes first because what is picked for it affects the choice of top.
export const ALL_SLOTS: readonly Slot[] = ["layer", ...REQUIRED_SLOTS, ...ACCESSORY_SLOTS];

export function isAccessorySlot(slot: string): slot is AccessorySlot {
  return (ACCESSORY_SLOTS as readonly string[]).includes(slot);
}

export function isOptionalSlot(slot: string): slot is OptionalSlot {
  return (OPTIONAL_SLOTS as readonly string[]).includes(slot);
}

export function isSlot(slot: string): slot is Slot {
  return (ALL_SLOTS as readonly string[]).includes(slot);
}

export type OutfitItem = {
  id: string;
  category: string | null;
  type?: string | null;
  subcategory: string | null;
  occasions: string[] | null;
  formality: string[] | null;
  warmth?: string | null;
  rain_ready?: boolean | null;
  // On a suit jacket: the trousers that belong with it.
  pairs_with?: string | null;
};

// The item the user has explicitly picked for a slot (by id). Slots without an
// entry use the first matching item.
export type Selection = Partial<Record<Slot, string>>;

export function slotOf(item: OutfitItem): Slot | null {
  // A jacket is worn over a top, so it never fills the top slot.
  if (item.category === "top") return isJacketType(item.type) ? "layer" : "top";
  if (item.category === "bottom" || item.category === "footwear") return item.category;
  if (item.category === "accessory" && item.subcategory && isAccessorySlot(item.subcategory)) {
    return item.subcategory;
  }
  return null;
}

export function matchesFilter(item: OutfitItem, occasion: Occasion, formality: Formality): boolean {
  if (!item.occasions?.includes(occasion)) return false;
  if (usesFormality(occasion) && !item.formality?.includes(formality)) return false;
  return true;
}

// Weather only shapes the main garments; accessories don't care.
function weatherSlot(slot: Slot): slot is RequiredSlot {
  return slot === "top" || slot === "bottom" || slot === "footwear";
}

// Narrow the occasion matches for a slot by the weather. Two preferences, each dropped
// (and reported) if it would leave the slot empty:
//  - warmth: items too light or too heavy for the temperature are left out;
//  - rain: when it is wet, tops and footwear must be rain-ready.
// "over" is the jacket worn on top, if any: the top underneath can then be lighter,
// and a rain-ready jacket means the top doesn't need to be.
function narrow<T extends OutfitItem>(matching: T[], slot: Slot, cond: Conditions | null, over?: OutfitItem) {
  if (!cond || !weatherSlot(slot) || matching.length === 0) {
    return { pool: matching, warmthFellBack: false, rainFellBack: false };
  }

  let pool = matching;
  const warm = pool.filter((it) => fitsWeather(it.warmth, cond.band, slot, !!over));
  const warmthFellBack = warm.length === 0;
  if (!warmthFellBack) pool = warm;

  let rainFellBack = false;
  if (cond.wet && (slot === "footwear" || (slot === "top" && !over?.rain_ready))) {
    const dry = pool.filter((it) => it.rain_ready);
    rainFellBack = dry.length === 0;
    if (!rainFellBack) pool = dry;
  }
  return { pool, warmthFellBack, rainFellBack };
}

// A jacket is only suggested when there is a reason for one: it is cool, it is wet,
// or the dress code is formal. Without weather information, any matching one is offered.
function narrowLayer<T extends OutfitItem>(matching: T[], formal: boolean, cond: Conditions | null): T[] {
  if (!cond) return matching;
  const preferDry = (pool: T[]) => {
    const dry = cond.wet ? pool.filter((it) => it.rain_ready) : [];
    return dry.length > 0 ? dry : pool;
  };
  if (cond.band === "cool" || cond.band === "cold") {
    const warm = matching.filter((it) => fitsWeather(it.warmth, cond.band, "layer"));
    return preferDry(warm.length > 0 ? warm : matching);
  }
  // Warm or hot: never a heavy coat.
  const light = matching.filter((it) => fitsWeather(it.warmth, cond.band, "layer"));
  if (formal) return preferDry(light);
  return cond.wet ? light.filter((it) => it.rain_ready) : [];
}

// A tie is only suggested for dressed-up outfits, and not with a top it can't be worn with.
const TIELESS_TOPS = ["tee", "polo", "sweater", "sweatshirt", "hoodie", "kurta"];
function tieFits(occasion: Occasion, formality: Formality, top?: OutfitItem): boolean {
  if (!usesFormality(occasion) || (formality !== "business_casual" && formality !== "formal")) return false;
  return !(top?.type && TIELESS_TOPS.includes(top.type));
}

// Every item that fits this slot and the chosen occasion/formality, in the order given,
// narrowed by the weather when conditions are given. "worn" is the related garment
// already chosen: the jacket when picking a top, the top when picking a tie.
export function candidatesFor<T extends OutfitItem>(
  items: T[],
  slot: Slot,
  occasion: Occasion,
  formality: Formality,
  cond: Conditions | null = null,
  worn?: OutfitItem
): T[] {
  const matching = items.filter((it) => slotOf(it) === slot && matchesFilter(it, occasion, formality));
  if (slot === "layer") return narrowLayer(matching, usesFormality(occasion) && formality === "formal", cond);
  if (slot === "tie") return tieFits(occasion, formality, worn) ? matching : [];
  return narrow(matching, slot, cond, worn).pool;
}

// Where the weather couldn't be honoured for a slot, so the screen can say so.
export function weatherNotes<T extends OutfitItem>(
  items: T[],
  slot: Slot,
  occasion: Occasion,
  formality: Formality,
  cond: Conditions | null,
  over?: OutfitItem
): { warmth: boolean; rain: boolean } {
  const matching = items.filter((it) => slotOf(it) === slot && matchesFilter(it, occasion, formality));
  const { warmthFellBack, rainFellBack } = narrow(matching, slot, cond, over);
  return { warmth: warmthFellBack, rain: rainFellBack };
}

// The item shown in a slot: the user's pick if it still exists and belongs in
// the slot (it may not match the occasion, on purpose), otherwise the first match.
export function chosenItem<T extends OutfitItem>(items: T[], slot: Slot, selection: Selection, candidates: T[]): T | undefined {
  const pickedId = selection[slot];
  if (pickedId) {
    const picked = items.find((it) => it.id === pickedId && slotOf(it) === slot);
    if (picked) return picked;
  }
  return candidates[0];
}

// The trousers that make a suit with this jacket, if any.
export function suitBottom<T extends OutfitItem>(items: T[], jacket: OutfitItem | undefined): T | undefined {
  if (!jacket?.pairs_with) return undefined;
  return items.find((it) => it.id === jacket.pairs_with && slotOf(it) === "bottom");
}

// Auto-swap: the next candidate after the current one, wrapping around. If the
// current item isn't one of the candidates, start from the first.
export function nextCandidate<T extends { id: string }>(candidates: T[], currentId: string | undefined): T | undefined {
  if (candidates.length === 0) return undefined;
  const index = candidates.findIndex((c) => c.id === currentId);
  return candidates[(index + 1) % candidates.length];
}

// Whether auto-swap would actually change what is shown.
export function canAutoSwap<T extends { id: string }>(candidates: T[], currentId: string | undefined): boolean {
  const next = nextCandidate(candidates, currentId);
  return next !== undefined && next.id !== currentId;
}

// Swap Entire Outfit: pick again for every slot. Where there is more than one
// choice, the new pick differs from what is showing now.
export function randomizeSelection<T extends OutfitItem>(
  items: T[],
  occasion: Occasion,
  formality: Formality,
  current: Selection,
  rng: () => number = Math.random,
  cond: Conditions | null = null
): Selection {
  const next: Selection = {};
  let jacket: T | undefined;
  let top: T | undefined;
  for (const slot of ALL_SLOTS) {
    const worn = slot === "top" ? jacket : slot === "tie" ? top : undefined;
    const candidates = candidatesFor(items, slot, occasion, formality, cond, worn);
    if (candidates.length === 0 && !(slot === "bottom" && suitBottom(items, jacket))) continue;
    const showing = chosenItem(items, slot, current, candidates);
    const options = candidates.length > 1 ? candidates.filter((c) => c.id !== showing?.id) : candidates;
    // A suit stays together: its own trousers go with its jacket.
    const partner = slot === "bottom" ? suitBottom(items, jacket) : undefined;
    const picked = partner ?? options[Math.floor(rng() * options.length)];
    next[slot] = picked.id;
    if (slot === "layer") jacket = picked;
    if (slot === "top") top = picked;
  }
  return next;
}
