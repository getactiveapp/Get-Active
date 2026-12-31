#!/usr/bin/env bash
# Applies the shim, every migration, the seed and the RLS test suite to a
# throwaway local PostgreSQL database. Usage:
#   PGHOST=/tmp PGPORT=54329 PGUSER=postgres supabase/tests/run-local.sh
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB:-get_active_test}"
dropdb --if-exists "$DB"
createdb "$DB"
PSQL=(psql -X -q -v ON_ERROR_STOP=1 -d "$DB")
"${PSQL[@]}" -f tests/supabase_shim.sql
for f in migrations/*.sql; do
  echo "applying $f"
  "${PSQL[@]}" -f "$f"
done
"${PSQL[@]}" -f seed.sql
"${PSQL[@]}" -f tests/legacy_publish.sql
for t in tests/rls_test.sql tests/auth_test.sql tests/home_test.sql tests/events_test.sql tests/events_followup_test.sql tests/featured_test.sql tests/attendance_test.sql tests/organizations_test.sql tests/social_test.sql tests/next_door_test.sql tests/hype_man_test.sql tests/yard_test.sql tests/admin_test.sql tests/alumni_test.sql tests/notifications_test.sql tests/stripe_test.sql tests/active_member_stripe_test.sql tests/safety_test.sql tests/phase14_test.sql tests/phase15_storage_cleanup_test.sql tests/phase15_post_moderation_test.sql tests/owner_role_test.sql tests/yard_private_meetup_pin_test.sql tests/yard_listing_suggested_meetup_test.sql tests/audit_fixes_test.sql tests/scale_20k_test.sql tests/beta_off_switch_test.sql; do
  echo "running $t"
  "${PSQL[@]}" -t -f "$t" >/dev/null
done
echo "All database checks passed."
