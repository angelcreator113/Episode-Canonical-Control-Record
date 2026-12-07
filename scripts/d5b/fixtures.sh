#!/usr/bin/env bash
# D5b Stage B pre-flight, items 5-7 -- READ ONLY. ASCII only.
# SELECT only. No INSERT, UPDATE, DELETE or DDL. No password is printed.
set -uo pipefail
C=/home/ubuntu/.config/episode-dev
SHOW=7ddd08ce-d21b-410b-af63-f00c63b4c991
EP=addd05f8-0b80-43a9-a242-d6bcd9522154
SRC=2f7450bb-b051-4fd0-95c8-c130b9facf15
DIGEST=72ec9529b2ed67375cf341610a7bf0215b1ddcee0aceeedb7920a2122573ebf9
OBJPATH=episodes/$EP/voice/sources/$DIGEST.wav

echo "F0  expected show:    $SHOW"
echo "F0  expected episode: $EP"
echo "F0  expected source:  $SRC"
echo "F0  expected object:  $OBJPATH"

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
echo "F5  voice_source_assets for the episode:  $(q "select count(*) from voice_source_assets where episode_id = '$EP'")  expected 1 (the source the third window uploaded)"
echo "F5  line_voice_candidates:                $(q "select count(*) from line_voice_candidates where episode_id = '$EP'")  expected 0"
echo "F5  line_voice_associations:              $(q "select count(*) from line_voice_associations where episode_id = '$EP'")  expected 0"
echo "F5  line_voice_approvals:                 $(q "select count(*) from line_voice_approvals where episode_id = '$EP'")  expected 0"
# --- the existing source, to be reused rather than re-uploaded -------------
echo "F6  source row:          $(q "select id || ' episode_id=' || episode_id || ' deleted_at=' || coalesce(deleted_at::text,'NULL') || ' created=' || created_at from voice_source_assets where id = '$SRC'")"
echo "F6  source count:        $(q "select count(*) from voice_source_assets where id = '$SRC'")  expected 1"
echo "F6  belongs to episode:  $(q "select count(*) from voice_source_assets where id = '$SRC' and episode_id = '$EP'")  expected 1"
echo "F6  not deleted:         $(q "select count(*) from voice_source_assets where id = '$SRC' and deleted_at is null")  expected 1"
echo "F6  stored object:       $(q "select coalesce(s3_key,'(null)') from voice_source_assets where id = '$SRC'")"
echo "F6  object as expected:  $(q "select case when s3_key = '$OBJPATH' then 'yes' else 'NO -- differs' end from voice_source_assets where id = '$SRC'")"
echo "F6  sha256:              $(q "select coalesce(sha256,'(null)') from voice_source_assets where id = '$SRC'")"
echo "F6  sha256 as expected:  $(q "select case when sha256 = '$DIGEST' then 'yes' else 'NO -- differs' end from voice_source_assets where id = '$SRC'")"
echo "F6  active sources here: $(q "select count(*) from voice_source_assets where episode_id = '$EP' and deleted_at is null")  expected 1"
echo "F6  rows sharing it:     $(q "select count(*) from voice_source_assets where s3_key = '$OBJPATH'")  expected 1 (the dedup key)"
echo "FIXTURE-PREFLIGHT-DONE"
