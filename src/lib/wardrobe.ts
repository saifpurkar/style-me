// The sections people see in the Closet, and the kinds of clothing inside each.
// They sit on top of the stored fields: a jacket is a "top" with a jacket type, and
// a tie is an "accessory" with the subcategory "tie".
import { isJacketType } from "@/lib/outfit";

export const SECTIONS = ["top", "jacket", "bottom", "footwear", "tie", "accessory"] as const;
export type Section = (typeof SECTIONS)[number];

export const SECTION_NAMES: Record<Section, { one: string; many: string }> = {
  top: { one: "Top", many: "Tops" },
  jacket: { one: "Jacket", many: "Jackets" },
  bottom: { one: "Bottom", many: "Bottoms" },
  footwear: { one: "Footwear", many: "Footwear" },
  tie: { one: "Tie", many: "Ties" },
  accessory: { one: "Accessory", many: "Accessories" },
};

// Kinds of clothing, stored in items.type.
export const CLOTHING_KINDS: Record<Section, readonly string[]> = {
  top: ["tee", "polo", "shirt", "sweater", "sweatshirt", "hoodie", "kurta"],
  jacket: ["jacket", "blazer", "coat"],
  bottom: ["jeans", "pants", "joggers", "sweatpants", "shorts", "pyjama"],
  footwear: ["shoes", "sneakers", "boots", "sandals"],
  tie: [],
  accessory: [],
};

// Kinds of accessory, stored in items.subcategory. Ties have a section of their own.
export const ACCESSORY_KINDS = ["headgear", "eyewear", "watch", "bracelet", "belt", "bag", "socks", "other"] as const;

type Stored = { category: string | null; type?: string | null; subcategory: string | null };

export function sectionOf(item: Stored): Section | null {
  if (item.category === "top") return isJacketType(item.type) ? "jacket" : "top";
  if (item.category === "bottom" || item.category === "footwear") return item.category;
  if (item.category === "accessory") return item.subcategory === "tie" ? "tie" : "accessory";
  return null;
}

// The kinds offered inside a section.
export function kindsIn(section: Section): readonly string[] {
  return section === "accessory" ? ACCESSORY_KINDS : CLOTHING_KINDS[section];
}

// The item's kind within its section, if it has a recognised one.
export function kindOf(item: Stored): string | null {
  const section = sectionOf(item);
  if (!section) return null;
  const kind = section === "accessory" ? item.subcategory : item.type;
  return kind && kindsIn(section).includes(kind) ? kind : null;
}

// What to store when an item is moved into a section.
export function fieldsFor(section: Section): { category: string; type: string; subcategory: string } {
  if (section === "tie") return { category: "accessory", type: "accessory", subcategory: "tie" };
  if (section === "accessory") return { category: "accessory", type: "accessory", subcategory: "" };
  const category = section === "jacket" ? "top" : section;
  const type = section === "top" ? "shirt" : section === "bottom" ? "pants" : CLOTHING_KINDS[section][0];
  return { category, type, subcategory: "" };
}
