-- Background removal: the cut-out is stored next to the original photo, which is kept.
-- cutout_off = show the original (the user's choice, or no clear item was found).
alter table public.items add column if not exists cutout_path text;
alter table public.items add column if not exists cutout_off boolean not null default false;
