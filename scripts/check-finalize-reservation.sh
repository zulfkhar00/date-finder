#!/usr/bin/env bash
# Checks public.finalize_reservation against a throwaway local Postgres (not part of `npm test`).
# Needs Postgres binaries (Homebrew: /opt/homebrew/bin or $PG_BIN). Never touches any remote database.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PG_BIN="${PG_BIN:-$(dirname "$(command -v initdb 2>/dev/null || echo /opt/homebrew/bin/initdb)")}"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/finalize-check.XXXXXX")"
PORT="$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')"
PSQL=("$PG_BIN/psql" -h 127.0.0.1 -p "$PORT" -U postgres -X -q -v ON_ERROR_STOP=1 -d postgres)

cleanup() { "$PG_BIN/pg_ctl" -D "$TMP/data" -m immediate stop >/dev/null 2>&1 || true; rm -r "$TMP"; }
trap cleanup EXIT

"$PG_BIN/initdb" -D "$TMP/data" -U postgres -A trust >/dev/null
"$PG_BIN/pg_ctl" -D "$TMP/data" -o "-p $PORT -k $TMP -c listen_addresses=127.0.0.1" -l "$TMP/log" -w start >/dev/null

"${PSQL[@]}" -c "create role anon nologin; create role authenticated nologin; create role service_role nologin;"
"${PSQL[@]}" -f "$ROOT/supabase/schema.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/2026-12-14-finalize-reservation-counter.sql"
# Applying the migration a second time must be harmless.
"${PSQL[@]}" -f "$ROOT/supabase/2026-12-14-finalize-reservation-counter.sql"

FAIL=0
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1 ($2)"; FAIL=1; }
q() { "${PSQL[@]}" -At -c "$1"; }

# Inserts a pending reservation with a checkout session; prints its id.
mk() {
  q "insert into public.reservations (email, city, dating_preference, relationship_goal, date_frequency, age_confirmed_at, terms_accepted_at, stripe_checkout_session_id)
     values ('$1@example.test', 'Testville', 'all_genders', 'committed', 'monthly', now(), now(), 'cs_$1') returning id;" | head -1
}
fin() { q "select public.finalize_reservation('$1', 'cs_$2', 'pi_$2');"; }
counter() { q "select last_position from public.waitlist_counter;"; }

# (a) counter behind max, like prod: 4 vs 5
q "update public.waitlist_counter set last_position = 4;" >/dev/null
q "insert into public.reservations (email, city, dating_preference, relationship_goal, date_frequency, age_confirmed_at, terms_accepted_at, stripe_checkout_session_id, stripe_payment_intent_id, status, queue_position, paid_at)
   values ('manual@example.test','Testville','all_genders','committed','monthly',now(),now(),'cs_manual','pi_manual','paid',5,now());" >/dev/null
A=$(mk a); got=$(fin "$A" a 2>&1 || true); c=$(counter)
[[ "$got" == "6" && "$c" == "6" ]] && pass "(a) counter 4 behind max 5: new payment gets 6, counter becomes 6" || fail "(a) counter behind max" "position=$got counter=$c"

# (b) normal increment
B=$(mk b); got=$(fin "$B" b 2>&1 || true); c=$(counter)
[[ "$got" == "7" && "$c" == "7" ]] && pass "(b) normal increment: 7, counter 7" || fail "(b) normal increment" "position=$got counter=$c"

# (c) same session finalized twice
got=$(fin "$B" b 2>&1 || true); c=$(counter)
[[ "$got" == "7" && "$c" == "7" ]] && pass "(c) second finalize of same session returns 7, counter unchanged" || fail "(c) idempotent" "got=$got counter=$c"

# (d) payment-intent mismatch on an already paid row still raises
out=$(q "select public.finalize_reservation('$B', 'cs_b', 'pi_other');" 2>&1 || true)
[[ "$out" == *"Payment intent mismatch"* ]] && pass "(d) payment intent mismatch still raises" || fail "(d) mismatch" "$out"

# (e) two sessions back to back get distinct positions
E1=$(mk e1); E2=$(mk e2); p1=$(fin "$E1" e1 2>&1 || true); p2=$(fin "$E2" e2 2>&1 || true)
[[ "$p1" == "8" && "$p2" == "9" ]] && pass "(e) back to back sessions get 8 and 9" || fail "(e) distinct positions" "p1=$p1 p2=$p2"

exit "$FAIL"
