#!/usr/bin/env bash
# D5b TWO-GATE ROLLBACK -- put BOTH VOICE_STUDIO and EPISODE_EDIT back to
# absent and restart episode-api ONLY. Derived from the reviewed Stage A
# rollback body (sha256
# 144407e5b0710282aae72d2f2a698a96fc75f47375abc33c577c234ba3a7b365).
# ASCII only. Idempotent and UNCONDITIONAL: safe after a full run, after a
# PARTIAL enablement where only one flag landed, after an aborted run, and
# safe to run twice. It asserts nothing about the pre-state, because this is
# the body the failsafe timer executes with nobody watching.
# Works whether or not either backup exists, and whether either line was ever
# added. Never writes or removes either backup or the retained one-gate
# failsafe.
set -uo pipefail
U=ubuntu; H=/home/$U; C=$H/.config/episode-dev
E=$C/dev.env
B=$C/dev.env.pre-d5b-twogate
RB=$C/dev.env.pre-d5b-stageA
PROBE=00000000-0000-4000-8000-000000000000
as() { sudo -u "$U" -H bash -lc "$1"; }
code() { curl -s -m 15 -o /tmp/d5b.body -w '%{http_code}' "$1"; }
errcode() { python3 -c 'import json,sys
try: print(json.load(open("/tmp/d5b.body")).get("code") or "-")
except Exception: print("-")'; }
apipid() { as 'pm2 jlist' 2>/dev/null | python3 -c 'import json,sys
try:
  for a in json.load(sys.stdin):
    if a["name"]=="episode-api": print(a.get("pid") or 0); break
  else: print(0)
except Exception: print(0)'; }
procflag() { P=$1; K=$2; if test -r "/proc/$P/environ"; then tr '\0' '\n' < "/proc/$P/environ" | sed -n "s/^$K=//p" | head -1; else echo "(unreadable)"; fi; }

echo "== R1 before (no precondition is enforced; this path must always proceed)"
test -f "$E" || { echo "ABORT: $E is missing -- do not guess; the next deploy regenerates it"; echo RESTORE2-RESULT=ABORTED-NO-CHANGE; exit 10; }
echo "   VOICE_STUDIO lines: $(grep -c '^VOICE_STUDIO=' "$E")   EPISODE_EDIT lines: $(grep -c '^EPISODE_EDIT=' "$E")"
echo "   dev.env owner/mode: $(stat -c '%U:%G %a' "$E")"
echo "   two-gate backup present: $(test -f "$B" && echo yes || echo no)"
echo "   retained Stage A backup present: $(test -f "$RB" && echo yes || echo no)"

echo "== R2 remove EVERY VOICE_STUDIO and EPISODE_EDIT line (in place; mode and owner untouched)"
as "grep -v '^VOICE_STUDIO=' '$E' | grep -v '^EPISODE_EDIT=' > /tmp/d5b.env && cat /tmp/d5b.env > '$E' && rm -f /tmp/d5b.env"
echo "   VOICE_STUDIO lines now: $(grep -c '^VOICE_STUDIO=' "$E")   EPISODE_EDIT lines now: $(grep -c '^EPISODE_EDIT=' "$E")"
echo "   dev.env owner/mode: $(stat -c '%U:%G %a' "$E")"
if test -f "$B"; then
  echo "   line count vs the two-gate backup: $(wc -l < "$E") now, $(wc -l < "$B") in the backup"
  echo "   difference against the two-gate backup (NOTHING expected):"
  diff <(grep -v '^VOICE_STUDIO=' "$B" | grep -v '^EPISODE_EDIT=') "$E" | head -5 | sed 's/^/     /'
fi

echo "== R3 restart episode-api ONLY"
as "pm2 restart episode-api --update-env" >/dev/null 2>&1
sleep 8
as 'pm2 jlist' | python3 -c 'import json,sys
d=json.load(sys.stdin)
for a in d: print("   pm2:", a["name"], a["pm2_env"]["status"], "restarts", a["pm2_env"]["restart_time"])
print("   episode-worker present:", any(a["name"]=="episode-worker" for a in d), " episode-voice-worker present:", any(a["name"]=="episode-voice-worker" for a in d))'
PID1=$(apipid); echo "   episode-api pid after: $PID1"

echo "== R4 verify BOTH gates restored, in the file AND in the running process"
echo "   /health: $(code http://127.0.0.1:3002/health) $(python3 -c 'import json;d=json.load(open("/tmp/d5b.body"));print(d.get("status"),d.get("database"))' 2>/dev/null)"
echo "   bound: $(ss -ltn | awk '$4 ~ /:3002$/{print $4}' | sort -u | tr '\n' ' ')"
GS=$(code "http://127.0.0.1:3002/api/v1/voice-studio/$PROBE/studio"); GC=$(errcode)
echo "   /voice-studio/:ep/studio no token: $GS $GC"
echo "AFTER-VS|$GS|$GC"
GE=$(code "http://127.0.0.1:3002/api/v1/episodes/$PROBE/edit"); GEC=$(errcode)
echo "   /episodes/:ep/edit no token:       $GE $GEC"
echo "AFTER-EE|$GE|$GEC"
echo "   401 guard: $(code http://127.0.0.1:3002/api/v1/shows)"
PVS=$(procflag "$PID1" VOICE_STUDIO); PEE=$(procflag "$PID1" EPISODE_EDIT)
echo "   running process VOICE_STUDIO='$PVS' EPISODE_EDIT='$PEE' (INFORMATIONAL ONLY:"
echo "   always empty here, whether the gates are open or shut -- the routes decide)"
echo "PROC-VS|$PVS"
echo "PROC-EE|$PEE"
echo "   retained Stage A backup still present and never written: $(test -f "$RB" && echo yes || echo no)"
# /proc is NOT consulted as evidence anywhere below. src/app.js:9 calls
# require('dotenv').config(), so dev.env is read at RUNTIME into process.env in
# memory; a flag set that way can never appear in /proc/<pid>/environ, which
# records only the exec-time environment. The PROC- lines above are therefore
# INFORMATIONAL ONLY. Corrected 2026-12-08 on Evoni's instruction after the
# attended window rolled itself back while BOTH gates were in fact open.
# The two -z "$PVS" / -z "$PEE" terms that used to close this test could not
# fail and are removed. Both per-gate HTTP checks are kept and both are
# required: this unconditional path must still prove each gate separately.
if test "$GS" = 404 -a "$GC" = VOICE_STUDIO_OFF -a "$GE" = 404 -a "$GEC" = EPISODE_EDIT_OFF; then
  echo RESTORE2-RESULT=DISABLED-CONFIRMED
else
  echo RESTORE2-RESULT=NOT-CONFIRMED-INVESTIGATE
fi
rm -f /tmp/d5b.body
