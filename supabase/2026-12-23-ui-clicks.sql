-- Anonymous click counts from public pages: src/components/ui-track.tsx → /api/ui → src/lib/ui-clicks.ts.
-- One row per UTC day, kind, page and target. No visitor id, no session, no IP, nothing a visitor typed:
-- a target is one of our own button words, a page path or a link host, checked against src/lib/ui-labels.ts
-- (generated from our own page source) before it gets here.
--
-- Apply in the Supabase SQL editor. Until it is applied, /api/ui still answers 204 and stores nothing,
-- and /admin/traffic says the clicks table is waiting for this file.

create table if not exists public.ui_counts (
  day date not null,
  kind text not null check (kind in ('click', 'rage')),
  page text not null check (char_length(page) between 1 and 200),
  target text not null check (char_length(target) between 1 and 120),
  n integer not null default 0 check (n >= 0),
  primary key (day, kind, page, target)
);

alter table public.ui_counts enable row level security;
-- No policies: browsers never read or write this table. Only the server (service role) does, through the two functions below.
revoke all on public.ui_counts from public, anon, authenticated;
revoke all on public.ui_counts from service_role;
grant select, insert, update on public.ui_counts to service_role;

-- Adds one request's counts to a day's rows and returns how many rows it touched.
-- Items with the same key are summed first, so one insert never updates the same row twice.
create or replace function public.record_ui_clicks(p_day date, p_items jsonb)
returns integer
language sql
volatile
security invoker
set search_path = ''
as $$
  with items as (
    select i.kind, i.page, i.target, least(greatest(coalesce(i.n, 0), 0), 20) as n
    from jsonb_to_recordset(case when jsonb_typeof(p_items) = 'array' then p_items else '[]'::jsonb end)
      as i(kind text, page text, target text, n integer)
    where i.kind in ('click', 'rage')
      and char_length(i.page) between 1 and 200
      and char_length(i.target) between 1 and 120
  ), summed as (
    select s.kind, s.page, s.target, least(sum(s.n), 200)::integer as n
    from items s
    where s.n > 0
    group by s.kind, s.page, s.target
  ), up as (
    insert into public.ui_counts as u (day, kind, page, target, n)
    select p_day, m.kind, m.page, m.target, m.n from summed m
    on conflict (day, kind, page, target) do update set n = u.n + excluded.n
    returning 1
  )
  select count(*)::integer from up;
$$;

-- For /admin/traffic: the most clicked targets between two UTC days (inclusive),
-- plus up to 10 rage-clicked ones that missed that list.
create or replace function public.ui_click_totals(p_from date, p_to date, p_limit integer default 25)
returns table (page text, target text, clicks bigint, rage bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  with t as (
    select c.page, c.target,
      sum(case when c.kind = 'click' then c.n else 0 end)::bigint as clicks,
      sum(case when c.kind = 'rage' then c.n else 0 end)::bigint as rage
    from public.ui_counts c
    where c.day between p_from and p_to
    group by c.page, c.target
  ), top_rows as (
    select t.page, t.target, t.clicks, t.rage
    from t
    order by t.clicks desc, t.rage desc, t.page, t.target
    limit greatest(1, least(coalesce(p_limit, 25), 100))
  ), rage_rows as (
    select t.page, t.target, t.clicks, t.rage
    from t
    where t.rage > 0
      and not exists (select 1 from top_rows x where x.page = t.page and x.target = t.target)
    order by t.rage desc, t.clicks desc, t.page, t.target
    limit 10
  )
  select r.page, r.target, r.clicks, r.rage from top_rows r
  union all
  select r.page, r.target, r.clicks, r.rage from rage_rows r;
$$;

revoke all on function public.record_ui_clicks(date, jsonb) from public, anon, authenticated;
revoke all on function public.ui_click_totals(date, date, integer) from public, anon, authenticated;
grant execute on function public.record_ui_clicks(date, jsonb) to service_role;
grant execute on function public.ui_click_totals(date, date, integer) to service_role;

notify pgrst, 'reload schema';
