-- Per-step onboarding events for the honest funnel. Idempotent and additive: safe to run again, nothing is
-- dropped or rewritten. Do not run against production without the founders' yes.
-- New browser events (each recorded once per funnel session; the app stores a dedupe key per session):
--   ob_basics_done    first answers accepted
--   ob_code_verified  emailed code accepted
--   ob_code_error     code refused; funnel_events.detail = {"reason": "wrong" | "expired" | "too_many"}, never the code
--   ob_code_resend    "Resend code" pressed
--   ob_consent_ok     consent box accepted (ob_consent = the screen was shown)
-- The list below is the one in production (2026-11-22-funnel-account-link.sql) plus the five new names; it must keep
-- every existing name or applying this would drop them.
-- Until this is applied /api/event answers 503 (X-Funnel-Error 23514) for the five new events only; the page and every
-- other event are unaffected, and the browser ignores the answer.
alter table public.funnel_events drop constraint if exists funnel_events_event_check;
alter table public.funnel_events add constraint funnel_events_event_check
  check (event in (
    'page_view', 'get_started', 'reserve_start', 'reserve_step_2', 'reserve_step_3', 'onboarding_complete',
    'checkout_created', 'paid', 'checkout_canceled',
    'try_cta_click', 'try_result', 'try_start',
    'ob_code_sent', 'ob_apps', 'ob_about', 'ob_type', 'ob_photos', 'ob_consent', 'ob_pay',
    'ob_basics_done', 'ob_code_verified', 'ob_code_error', 'ob_code_resend', 'ob_consent_ok',
    'resume_card_view', 'resume_card_click',
    'checkout_form_ready', 'checkout_form_error', 'payment_submit', 'payment_error', 'checkout_closed',
    'stripe_payment_failed', 'stripe_session_expired',
    'checkout_blocked_country', 'paid_country_review',
    'reply_helper_used', 'reply_copied',
    'signup_confirmed'
  ));

alter table public.funnel_events enable row level security;
revoke all on public.funnel_events from public, anon, authenticated;
