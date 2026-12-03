-- Suits: a jacket can name the trousers that belong with it.
alter table public.items add column if not exists pairs_with uuid references public.items(id) on delete set null;
