#!/usr/bin/env bash
# D5b Stage A ROLLBACK -- put VOICE_STUDIO back to absent and restart
# episode-api ONLY. ASCII only. Idempotent: safe after a full run, after a
# partial run, after an aborted run, and safe to run twice.
# Works whether or not the backup exists, and whether the line was ever added.
set -uo pipefail
U=ubuntu; H=/home/$U; C=$H/.config/episode-dev
E=$C/dev.env; B=$C/dev.env.pre-d5b-stageA
PROBE=00000000-0000-4000-8000-000000000000
as() { sudo -u "$U" -H bash -lc "$1"; }
code() { curl -s -m 15 -o /tmp/d5b.body -w '%{http_code}' "$1"; }
errcode() { python3 -c 'import json,sys
try: print(json.load(open("/tmp/d5b.body")).get("code") or "-")
except Exception: print("-")'; }

echo "== R1 before"
test -f "$E" || { echo "ABORT: $E is missing -- do not guess; the next deploy regenerates it"; exit 10; }
echo "   VOICE_STUDIO lines: $(grep -c '^VOICE_STUDIO=' "$E")"
echo "   dev.env owner/mode: $(stat -c '%U:%G %a' "$E")"
echo "   backup present: $(test -f "$B" && echo yes || echo no)"

echo "== R2 remove every VOICE_STUDIO line from dev.env (in place; mode and owner untouched)"
as "grep -v '^VOICE_STUDIO=' '$E' > /tmp/d5b.env && cat /tmp/d5b.env > '$E' && rm -f /tmp/d5b.env"
echo "   VOICE_STUDIO lines now: $(grep -c '^VOICE_STUDIO=' "$E")"
echo "   dev.env owner/mode: $(stat -c '%U:%G %a' "$E")"
if test -f "$B"; then
  echo "   line count vs backup: $(wc -l < "$E") now, $(wc -l < "$B") in the backup"
  echo "   difference against the backup (VOICE_STUDIO only is expected):"
  diff <(grep -v '^VOICE_STUDIO=' "$B") "$E" | head -5 | sed 's/^/     /'
fi

echo "== R3 restart episode-api ONLY"
as "pm2 restart episode-api --update-env" >/dev/null 2>&1
sleep 8
as 'pm2 jlist' | python3 -c 'import json,sys
for a in json.load(sys.stdin): print("   pm2:", a["name"], a["pm2_env"]["status"], "restarts", a["pm2_env"]["restart_time"])'

echo "== R4 verify restored"
echo "   /health: $(code http://127.0.0.1:3002/health) $(python3 -c 'import json;d=json.load(open("/tmp/d5b.body"));print(d.get("status"),d.get("database"))' 2>/dev/null)"
echo "   bound: $(ss -ltn | awk '$4 ~ /:3002$/{print $4}' | sort -u | tr '\n' ' ')"
GS=$(code "http://127.0.0.1:3002/api/v1/voice-studio/$PROBE/studio"); GC=$(errcode)
echo "   /studio no token: $GS $GC"
echo "   401 guard: $(code http://127.0.0.1:3002/api/v1/shows)"
if test "$GS" = 404 -a "$GC" = VOICE_STUDIO_OFF; then echo RESTORE-RESULT=DISABLED-CONFIRMED; else echo RESTORE-RESULT=NOT-CONFIRMED-INVESTIGATE; fi
rm -f /tmp/d5b.body
