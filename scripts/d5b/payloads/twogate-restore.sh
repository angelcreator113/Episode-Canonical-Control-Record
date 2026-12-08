#!/usr/bin/env bash
# D5b TWO-GATE normal restore -- remove BOTH VOICE_STUDIO and EPISODE_EDIT and
# restart episode-api ONLY. Derived from the reviewed Stage A restore body
# (sha256 27be405bb2958ef49ea8347f00fdc9e7039565b666a35d39111f628d5d726ce4).
# ASCII only. Fail-closed: if the pre-state is not a clean two-gate-open
# state, NOTHING is edited and the caller falls back to the unconditional
# rollback, which handles partial enablement.
# app.env is never written and is hashed before and after. The retained Stage A
# backup and the retained one-gate failsafe are never written or removed.
set -uo pipefail
U=ubuntu; H=/home/$U; A=$H/episode-metadata; C=$H/.config/episode-dev
E=$C/dev.env; AE=$C/app.env
B=$C/dev.env.pre-d5b-twogate
RB=$C/dev.env.pre-d5b-stageA
WANT=5cb756789dad23383dd8001dc4ec8132340bd0b2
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
stop() { echo "ABORT: $1"; echo RESTORE2-RESULT=ABORTED-NO-CHANGE; rm -f /tmp/d5b.body; exit 10; }

echo "== R1 pre-state (read only; must be a clean two-gate-open state)"
INST=$(curl -s -m 3 -H "X-aws-ec2-metadata-token: $(curl -s -m 3 -X PUT -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' http://169.254.169.254/latest/api/token)" http://169.254.169.254/latest/meta-data/instance-id)
echo "   instance: $INST"
test "$INST" = i-016395bb5f7a51a0b || stop "wrong instance"
GOT=$(as "git -C '$A' rev-parse HEAD"); echo "   installed: $GOT"
test "$GOT" = "$WANT" || stop "installed revision moved; expected $WANT"
test -f "$E" || stop "dev.env is missing"
test -f "$B" || stop "the two-gate backup $B is missing"
test -f "$RB" || stop "the retained Stage A backup $RB is missing"
echo "   two-gate backup: $B  $(stat -c '%U:%G %a' "$B")"
echo "   retained Stage A backup present: yes  $(stat -c '%U:%G %a' "$RB")"
echo "   dev.env owner/mode: $(stat -c '%U:%G %a' "$E")"
for K in VOICE_STUDIO EPISODE_EDIT; do
  N=$(grep -c "^$K=" "$E"); V=$(sed -n "s/^$K=//p" "$E" | tr -d '\r'); AN=$(grep -c "^$K=" "$AE")
  echo "   dev.env $K: $N line(s), value '$V'   app.env: $AN line(s)"
  test "$N" -eq 1 || stop "expected exactly 1 $K line in dev.env, found $N -- not a clean two-gate state; use the unconditional rollback"
  test "$V" = on || stop "$K is '$V', not 'on'"
  test "$AN" -eq 0 || stop "app.env carries $K; not a two-gate window state"
done
set -- $(sha256sum "$AE"); AH1=$1; echo "   app.env sha256 before: $AH1"
PID0=$(apipid); echo "   episode-api pid before: $PID0"
echo "   running process VOICE_STUDIO='$(procflag "$PID0" VOICE_STUDIO)' EPISODE_EDIT='$(procflag "$PID0" EPISODE_EDIT)'"
GS=$(code "http://127.0.0.1:3002/api/v1/voice-studio/$PROBE/studio"); GC=$(errcode)
echo "   voice-studio gate now: $GS $GC"
test "$GS" = 401 || stop "the Voice Studio gate is not open; pre-state differs from the enable report"
GE=$(code "http://127.0.0.1:3002/api/v1/episodes/$PROBE/edit"); GEC=$(errcode)
echo "   episode-edit gate now: $GE $GEC"
test "$GE" = 401 || stop "the Episode Editor gate is not open; pre-state differs from the enable report"

echo "== R2 remove BOTH flag lines in ONE edit (in place; mode and owner untouched)"
as "grep -v '^VOICE_STUDIO=' '$E' | grep -v '^EPISODE_EDIT=' > /tmp/d5b.env && cat /tmp/d5b.env > '$E' && rm -f /tmp/d5b.env" || stop "edit failed"
echo "   VOICE_STUDIO lines now: $(grep -c '^VOICE_STUDIO=' "$E")   EPISODE_EDIT lines now: $(grep -c '^EPISODE_EDIT=' "$E")"
echo "   dev.env owner/mode: $(stat -c '%U:%G %a' "$E")"
echo "   lines: $(wc -l < "$E") now, $(wc -l < "$B") in the two-gate backup"
echo "   diff against the two-gate backup (NOTHING expected):"
diff "$B" "$E" | sed 's/^/     /' | head -6
echo "     (end of diff)"

echo "== R3 restart episode-api ONLY"
as "pm2 restart episode-api --update-env" >/dev/null 2>&1
sleep 8
as 'pm2 jlist' | python3 -c 'import json,sys
d=json.load(sys.stdin)
for a in d: print("   pm2:", a["name"], a["pm2_env"]["status"], "restarts", a["pm2_env"]["restart_time"])
print("   process count:", len(d), " episode-worker present:", any(a["name"]=="episode-worker" for a in d), " episode-voice-worker present:", any(a["name"]=="episode-voice-worker" for a in d))'
PID1=$(apipid); echo "   episode-api pid after: $PID1 (was $PID0)"

echo "== R4 verify BOTH gates restored, in the file AND in the running process"
HS=$(code http://127.0.0.1:3002/health)
HB=$(python3 -c 'import json;d=json.load(open("/tmp/d5b.body"));print(d.get("status"),d.get("database"),d.get("environment"))' 2>/dev/null)
echo "   /health: $HS $HB"
echo "   bound: $(ss -ltn | awk '$4 ~ /:3002$/{print $4}' | sort -u | tr '\n' ' ')"
RS=$(code "http://127.0.0.1:3002/api/v1/voice-studio/$PROBE/studio"); RC=$(errcode)
echo "   /voice-studio/:ep/studio no token: $RS $RC"
echo "AFTER-VS|$RS|$RC"
RE=$(code "http://127.0.0.1:3002/api/v1/episodes/$PROBE/edit"); REC=$(errcode)
echo "   /episodes/:ep/edit no token:       $RE $REC"
echo "AFTER-EE|$RE|$REC"
echo "   /voice-studio/status no token:     $(code http://127.0.0.1:3002/api/v1/voice-studio/status) $(errcode)"
echo "   401 guard /api/v1/shows: $(code http://127.0.0.1:3002/api/v1/shows)"
PVS=$(procflag "$PID1" VOICE_STUDIO); PEE=$(procflag "$PID1" EPISODE_EDIT)
echo "   running process VOICE_STUDIO='$PVS' EPISODE_EDIT='$PEE' (INFORMATIONAL ONLY:"
echo "   always empty here, whether the gates are open or shut -- the routes decide)"
echo "PROC-VS|$PVS"
echo "PROC-EE|$PEE"
echo "   GENERATION_WORKER_ENABLED lines app.env/dev.env: $(grep -c '^GENERATION_WORKER_ENABLED=' "$AE") $(grep -c '^GENERATION_WORKER_ENABLED=' "$E")"
echo "   VOICE_FROM_FOOTAGE lines app.env/dev.env: $(grep -c '^VOICE_FROM_FOOTAGE=' "$AE") $(grep -c '^VOICE_FROM_FOOTAGE=' "$E")"
echo "   worker log says disabled: $(as "pm2 logs episode-worker --nostream --lines 200 --raw 2>/dev/null" | grep -c 'Generation worker is disabled')"
set -- $(sha256sum "$AE"); AH2=$1
echo "   app.env sha256 after:  $AH2"
test "$AH1" = "$AH2" && echo "   app.env UNCHANGED" || echo "   app.env CHANGED -- investigate"

OK=1
test "$HS" = 200 || OK=0
test "$HB" = "healthy connected production" || OK=0
# The independent post-restoration HTTP check for EACH gate is preserved and
# remains the only evidence that the RUNNING process applied the restored
# settings. Both are required; neither stands in for the other.
test "$RS" = 404 -a "$RC" = VOICE_STUDIO_OFF || OK=0
test "$RE" = 404 -a "$REC" = EPISODE_EDIT_OFF || OK=0
# /proc is NOT consulted as evidence anywhere below. src/app.js:9 calls
# require('dotenv').config(), so dev.env is read at RUNTIME into process.env in
# memory; a flag set that way can never appear in /proc/<pid>/environ, which
# records only the exec-time environment. The PROC- lines above are therefore
# INFORMATIONAL ONLY. Corrected 2026-12-08 on Evoni's instruction after the
# attended window rolled itself back while BOTH gates were in fact open.
# The two emptiness tests that used to stand here could not fail: /proc is
# empty whether the gates are open or shut, so they passed vacuously and the
# claim that restoration reached the running process rested on them.
test "$AH1" = "$AH2" || OK=0
test "$(grep -c '^VOICE_STUDIO=' "$E")" -eq 0 || OK=0
test "$(grep -c '^EPISODE_EDIT=' "$E")" -eq 0 || OK=0
if test "$OK" -eq 1; then echo RESTORE2-RESULT=DISABLED-CONFIRMED; else echo RESTORE2-RESULT=NOT-CONFIRMED-INVESTIGATE; fi
echo "   residue: the two-gate backup $B is still present (owner and mode as copied)"
echo "   the retained Stage A backup $RB is present and was never written: $(test -f "$RB" && echo yes || echo NO-INVESTIGATE)"
rm -f /tmp/d5b.body
