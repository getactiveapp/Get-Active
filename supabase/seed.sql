-- Development-only seed data. `supabase db reset` loads this into LOCAL / DEV
-- databases. Never run against production (spec §48).
insert into public.universities (name, short_name, slug, timezone, city, state)
values ('Central State University', 'CSU', 'central-state', 'America/New_York', 'Wilberforce', 'OH')
on conflict (slug) do nothing;
