#!/usr/bin/env bash
# D5b Stage B v4 pre-flight, item 6 -- READ ONLY. ASCII only.
# SELECT only. No INSERT, UPDATE, DELETE or DDL. No password is printed.
set -uo pipefail
C=/home/ubuntu/.config/episode-dev
SHOW=7ddd08ce-d21b-410b-af63-f00c63b4c991
EP=addd05f8-0b80-43a9-a242-d6bcd9522154

echo "F0  expected show:    $SHOW"
echo "F0  expected episode: $EP"

if ! test -r "$C/dev.env"; then echo "F0  UNREADABLE: $C/dev.env -- cannot check the rows"; exit 0; fi
set -a; . "$C/dev.env"; set +a
H=${DB_HOST:-}; N=${DB_NAME:-}; UU=${DB_USER:-}; PT=${DB_PORT:-5432}
if test -z "$H" -o -z "$N" -o -z "$UU"; then echo "F0  UNREADABLE: DB_HOST/DB_NAME/DB_USER not set in dev.env -- NOT the same as the rows being absent"; exit 0; fi
echo "F0  db: $UU@$H:$PT/$N"

q() { PGPASSWORD="${DB_PASSWORD:-}" PGCONNECT_TIMEOUT=10 psql -X -Atq -h "$H" -p "$PT" -U "$UU" -d "$N" -c "$1" 2>&1; }

PING=$(q "select 1")
if test "x$PING" != "x1"; then echo "F0  UNREADABLE: psql did not answer -- NOT the same as the rows being absent"; echo "F0  psql said: $(printf '%s' "$PING" | head -2 | cut -c1-120)"; exit 0; fi

echo "F1  show row:    $(q "select id || ' name=' || coalesce(name,'(null)') || ' deleted_at=' || coalesce(deleted_at::text,'NULL') || ' created=' || created_at from shows where id = '$SHOW'")"
echo "F1  show count:  $(q "select count(*) from shows where id = '$SHOW'")  expected 1"
echo "F2  episode row: $(q "select id || ' title=' || coalesce(title,'(null)') || ' show_id=' || coalesce(show_id::text,'NULL') || ' deleted_at=' || coalesce(deleted_at::text,'NULL') from episodes where id = '$EP'")"
echo "F2  episode count: $(q "select count(*) from episodes where id = '$EP'")  expected 1"
echo "F2  episode belongs to the show: $(q "select count(*) from episodes where id = '$EP' and show_id = '$SHOW'")  expected 1"
echo "F3  script empty: $(q "select case when coalesce(btrim(script_content),'') = '' then 'yes-empty' else 'no, length ' || length(script_content) end from episodes where id = '$EP'")"
echo "F4  duplicate shows named D5B-20261207-STAGEB:        $(q "select count(*) from shows where name = 'D5B-20261207-STAGEB' and deleted_at is null")  expected 1"
echo "F4  duplicate episodes titled D5B-20261207-STAGEB ep: $(q "select count(*) from episodes where title = 'D5B-20261207-STAGEB ep' and deleted_at is null")  expected 1"
echo "F5  voice_source_assets for the episode:  $(q "select count(*) from voice_source_assets where episode_id = '$EP'")  expected 0"
echo "F5  line_voice_candidates:                $(q "select count(*) from line_voice_candidates where episode_id = '$EP'")  expected 0"
echo "F5  line_voice_associations:              $(q "select count(*) from line_voice_associations where episode_id = '$EP'")  expected 0"
echo "F5  line_voice_approvals:                 $(q "select count(*) from line_voice_approvals where episode_id = '$EP'")  expected 0"
echo "FIXTURE-PREFLIGHT-DONE"
