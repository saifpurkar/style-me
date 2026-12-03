-- Adds the "home" occasion (clothes worn around the house). Only widens the allowed list.
alter table public.items drop constraint if exists items_occasions_check;
alter table public.items add constraint items_occasions_check check (
  occasions is null
  or occasions <@ array['home','work','wfh','dining','date','casual_hangout','special_event','travel','outdoor','gym']::text[]
);
