-- Ties get their own section. Only widens the allowed accessory kinds.
alter table public.items drop constraint if exists items_subcategory_check;
alter table public.items add constraint items_subcategory_check check (
  subcategory is null
  or subcategory = any (array['headgear','eyewear','tie','watch','bracelet','belt','bag','socks','other']::text[])
);
