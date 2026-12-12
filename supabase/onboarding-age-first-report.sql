-- "One field first" onboarding: before / after. Read-only (select only); run in the Supabase SQL editor or via the Management API.
-- The first screen asks only the birthday. ob_basics_done carries detail {"flow":"age_first","fields":"birthday"} for that screen and
-- {"flow":"age_first","fields":"name_who"} for the name + who screen after the code. Rows from before carry no detail (the old
-- one-screen basics: name + birthday + who). Change the cut-over timestamp to the moment the release went live (UTC).
-- Our own probe sessions (00000000-...), bots and internal accounts are dropped as far as the columns allow; the admin
-- Onboarding steps table and the daily digest apply the full filters, so use this for the shape and those for the final numbers.
with cut as (select timestamptz '2026-12-13 00:00:00+00' as at),
ev as (
  select e.session_id, e.event, e.detail, e.created_at, (e.created_at >= (select at from cut)) as after
  from public.funnel_events e
  where e.created_at > (select at from cut) - interval '7 days'
    and coalesce(e.session_id, '') not like '00000000-%'
    and coalesce(e.device, '') <> 'bot' and coalesce(e.quality, 'human') not in ('bot', 'suspect')
    and coalesce(e.account_internal, false) = false
),
per_session as (
  select session_id, after,
    bool_or(event = 'reserve_start') as opened,
    bool_or(event = 'ob_basics_done' and coalesce(detail ->> 'fields', 'birthday') <> 'name_who') as first_screen_done,
    bool_or(event = 'ob_basics_done' and detail ->> 'fields' = 'name_who') as name_who_done,
    bool_or(event = 'reserve_step_3') as signed_in,
    bool_or(event = 'ob_apps') as apps_screen,
    bool_or(event = 'ob_consent_ok') as consent_ok
  from ev group by session_id, after
)
select case when after then 'after (age_first)' else 'before (old basics)' end as flow,
  count(*) filter (where opened) as opened,
  count(*) filter (where opened and first_screen_done) as first_screen_done,
  round(100.0 * count(*) filter (where opened and first_screen_done) / nullif(count(*) filter (where opened), 0), 1) as first_screen_pct,
  count(*) filter (where signed_in) as signed_in,
  count(*) filter (where name_who_done) as name_who_done,
  count(*) filter (where apps_screen) as apps_screen,
  count(*) filter (where consent_ok) as consent_ok
from per_session
group by after
order by after;
