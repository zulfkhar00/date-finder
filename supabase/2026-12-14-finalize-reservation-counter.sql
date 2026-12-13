-- Fix: finalize_reservation failed with 23505 (queue_position unique) when waitlist_counter had fallen
-- behind max(queue_position). The counter now starts from the larger of the two, so the next payment
-- self-heals the drift. Idempotent: safe to run more than once.

create or replace function public.finalize_reservation(
  p_reservation_id uuid,
  p_session_id text,
  p_payment_intent_id text
)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_reservation public.reservations%rowtype;
  v_position bigint;
begin
  select * into v_reservation
  from public.reservations
  where id = p_reservation_id
  for update;

  if not found or v_reservation.stripe_checkout_session_id is distinct from p_session_id then
    raise exception 'Reservation or checkout session mismatch';
  end if;

  if v_reservation.status in ('paid', 'refunded') then
    if v_reservation.stripe_payment_intent_id is distinct from p_payment_intent_id then
      raise exception 'Payment intent mismatch';
    end if;
    return v_reservation.queue_position;
  end if;

  if v_reservation.status <> 'pending' then
    raise exception 'Reservation is no longer pending';
  end if;

  update public.waitlist_counter
  -- Never hand out a position at or below one already issued, even if the counter fell behind (manual edits).
  set last_position = greatest(last_position, (select coalesce(max(queue_position), 0) from public.reservations)) + 1
  where id = true
  returning last_position into v_position;

  if v_position is null then
    raise exception 'Waitlist counter is missing';
  end if;

  update public.reservations
  set status = 'paid',
      queue_position = v_position,
      stripe_payment_intent_id = p_payment_intent_id,
      paid_at = now()
  where id = p_reservation_id;

  return v_position;
end;
$$;

revoke all on function public.finalize_reservation(uuid, text, text) from public, anon, authenticated;
grant execute on function public.finalize_reservation(uuid, text, text) to service_role;

notify pgrst, 'reload schema';
