#!/usr/bin/env bash
# D5b TWO-GATE enable -- VOICE_STUDIO and EPISODE_EDIT together on the DEV box,
# in ONE dev.env change and ONE episode-api restart, proving BOTH gates opened.
# Derived from the reviewed Stage A enable body (sha256
# 612bfbd40f0a57619ed5ba7f78c3030d61e036f6d3f4a484770e6201ae60c50f).
# ASCII only. Fail-closed: every pre-check must pass before anything is
# written, and ANY failed check restores BOTH gates by itself.
# Touches: dev.env (one appended pair of lines) and pm2 restart of
# episode-api ONLY. The retained Stage A backup is never written or removed.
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
# Reads the EFFECTIVE value out of the running process, not the file. This is
# how "the API picked the change up" is measured rather than assumed.
procflag() { P=$1; K=$2; if test -r "/proc/$P/environ"; then tr '\0' '\n' < "/proc/$P/environ" | sed -n "s/^$K=//p" | head -1; else echo "(unreadable)"; fi; }
fail() { echo "ABORT: $1"; echo TWOGATE-RESULT=ABORTED-NO-CHANGE; rm -f /tmp/d5b.body; exit 10; }

echo "== A1 pre-state (read only)"
INST=$(curl -s -m 3 -H "X-aws-ec2-metadata-token: $(curl -s -m 3 -X PUT -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' http://169.254.169.254/latest/api/token)" http://169.254.169.254/latest/meta-data/instance-id)
echo "   instance: $INST"
test "$INST" = i-016395bb5f7a51a0b || fail "wrong instance"
GOT=$(as "git -C '$A' rev-parse HEAD")
echo "   installed: $GOT"
test "$GOT" = "$WANT" || fail "installed revision is not $WANT"
echo "   health before: $(code http://127.0.0.1:3002/health >/dev/null; python3 -c 'import json;d=json.load(open("/tmp/d5b.body"));print(d.get("status"),d.get("database"))')"
as 'pm2 jlist' | python3 -c 'import json,sys
d=json.load(sys.stdin)
for a in d: print("   pm2:", a["name"], a["pm2_env"]["status"], "restarts", a["pm2_env"]["restart_time"])
print("   episode-worker present:", any(a["name"]=="episode-worker" for a in d), " episode-voice-worker present:", any(a["name"]=="episode-voice-worker" for a in d))'
echo "   dev.env owner/mode before: $(stat -c '%U:%G %a' "$E")"
# Requirement: the retained Stage A backup must be PRESERVED, and this
# window's backup name must not already exist.
test -f "$RB" || fail "the retained Stage A backup $RB is missing; refusing to run a window whose baseline cannot be cross-checked"
echo "   retained Stage A backup present: yes  $(stat -c '%U:%G %a' "$RB")"
test ! -e "$B" || fail "$B already exists; refusing to overwrite an unexplained file"
echo "   two-gate backup name free: yes"
for K in VOICE_STUDIO EPISODE_EDIT; do
  DN=$(grep -c "^$K=" "$E"); AN=$(grep -c "^$K=" "$AE")
  echo "   $K lines dev.env/app.env: $DN $AN"
  test "$DN" -eq 0 || fail "$K already present in dev.env"
  test "$AN" -eq 0 || fail "$K present in app.env; it would survive deploys"
done
VS=$(code "http://127.0.0.1:3002/api/v1/voice-studio/$PROBE/studio"); VC=$(errcode)
echo "   voice-studio gate before: $VS $VC"
test "$VS" = 404 -a "$VC" = VOICE_STUDIO_OFF || fail "the Voice Studio gate did not answer 404 VOICE_STUDIO_OFF while off"
ES=$(code "http://127.0.0.1:3002/api/v1/episodes/$PROBE/edit"); EC=$(errcode)
echo "   episode-edit gate before: $ES $EC"
test "$ES" = 404 -a "$EC" = EPISODE_EDIT_OFF || fail "the Episode Editor gate did not answer 404 EPISODE_EDIT_OFF while off"
PID0=$(apipid); echo "   episode-api pid before: $PID0"
set -- $(sha256sum "$AE"); AH1=$1; echo "   app.env sha256 before: $AH1"

echo "== A2 back up dev.env to the TWO-GATE name, preserving mode and owner"
as "cp -p '$E' '$B'" || fail "backup failed"
echo "   backup: $B  $(stat -c '%U:%G %a' "$B")"
echo "   retained Stage A backup untouched: $(test -f "$RB" && echo yes || echo NO-INVESTIGATE)"
cmp -s "$E" "$B" && echo "   backup is byte-identical to dev.env: yes" || fail "the backup is not identical to dev.env"

echo "== A3 append BOTH flags in ONE write (mode and owner untouched)"
as "printf 'VOICE_STUDIO=on\nEPISODE_EDIT=on\n' >> '$E'" || fail "append failed"
echo "   dev.env owner/mode after: $(stat -c '%U:%G %a' "$E")"
# The actual transformation, not the mere presence of a name.
for K in VOICE_STUDIO EPISODE_EDIT; do
  N=$(grep -c "^$K=" "$E"); V=$(sed -n "s/^$K=//p" "$E" | tr -d '\r')
  echo "   dev.env $K: $N line(s), value '$V'"
  test "$N" -eq 1 || fail "expected exactly 1 $K line in dev.env, found $N"
  test "$V" = on || fail "$K is '$V', expected 'on'"
  test "$(grep -c "^$K=" "$AE")" -eq 0 || fail "$K appeared in app.env"
done
echo "   dev.env lines: $(wc -l < "$E") now, $(wc -l < "$B") in the backup (expect +2)"

echo "== A4 restart episode-api ONLY"
as "pm2 restart episode-api --update-env" >/dev/null 2>&1
sleep 8
as 'pm2 jlist' | python3 -c 'import json,sys
d=json.load(sys.stdin)
for a in d: print("   pm2:", a["name"], a["pm2_env"]["status"], "restarts", a["pm2_env"]["restart_time"])
print("   process count:", len(d), " episode-worker present:", any(a["name"]=="episode-worker" for a in d), " episode-voice-worker present:", any(a["name"]=="episode-voice-worker" for a in d))'
PID1=$(apipid); echo "   episode-api pid after: $PID1 (was $PID0)"

echo "== A5 health after"
HS=$(code http://127.0.0.1:3002/health)
HB=$(python3 -c 'import json;d=json.load(open("/tmp/d5b.body"));print(d.get("status"),d.get("database"),d.get("environment"))' 2>/dev/null)
echo "   /health: $HS $HB"
echo "   bound: $(ss -ltn | awk '$4 ~ /:3002$/{print $4}' | sort -u | tr '\n' ' ')"

echo "== A6 BOTH gates after, with no token, and the RUNNING process environment"
GS=$(code "http://127.0.0.1:3002/api/v1/voice-studio/$PROBE/studio"); GC=$(errcode)
echo "   /voice-studio/:ep/studio no token: $GS $GC"
GE=$(code "http://127.0.0.1:3002/api/v1/episodes/$PROBE/edit"); GEC=$(errcode)
echo "   /episodes/:ep/edit no token:       $GE $GEC"
echo "   /voice-studio/status no token:     $(code http://127.0.0.1:3002/api/v1/voice-studio/status) $(errcode)"
PVS=$(procflag "$PID1" VOICE_STUDIO); PEE=$(procflag "$PID1" EPISODE_EDIT)
echo "   running process VOICE_STUDIO='$PVS' EPISODE_EDIT='$PEE' (INFORMATIONAL: dotenv"
echo "   sets these in memory at runtime, so /proc cannot show them -- see the note below)"
echo "PROC-VS|$PVS"
echo "PROC-EE|$PEE"

echo "== A7 generation and voice generation still disabled"
echo "   GENERATION_WORKER_ENABLED lines app.env/dev.env: $(grep -c '^GENERATION_WORKER_ENABLED=' "$AE") $(grep -c '^GENERATION_WORKER_ENABLED=' "$E")"
echo "   VOICE_FROM_FOOTAGE lines app.env/dev.env: $(grep -c '^VOICE_FROM_FOOTAGE=' "$AE") $(grep -c '^VOICE_FROM_FOOTAGE=' "$E")"
echo "   worker log says disabled: $(as "pm2 logs episode-worker --nostream --lines 200 --raw 2>/dev/null" | grep -c 'Generation worker is disabled')"
set -- $(sha256sum "$AE"); AH2=$1
echo "   app.env sha256 after: $AH2"
test "$AH1" = "$AH2" && echo "   app.env UNCHANGED" || echo "   app.env CHANGED -- investigate"

OK=1
test "$HS" = 200 || OK=0
test "$HB" = "healthy connected production" || OK=0
# Enablement evidence is the TRANSITION through the feature-gate middleware,
# asked separately for each gate. With a gate shut the unauthenticated probe is
# answered BY THE GATE itself (404 plus that gate's own code, before
# requireAuth is ever reached); with it open the same probe passes the gate and
# is answered by requireAuth (401 AUTH_REQUIRED). Neither half alone proves
# anything: a 401 could be any auth refusal and a 404 could be a routing
# accident. The PAIR proves the middleware let the request through.
test "$VS" = 404 -a "$VC" = VOICE_STUDIO_OFF || OK=0
test "$GS" = 401 -a "$GC" = AUTH_REQUIRED || OK=0
test "$ES" = 404 -a "$EC" = EPISODE_EDIT_OFF || OK=0
test "$GE" = 401 -a "$GEC" = AUTH_REQUIRED || OK=0
# What was WRITTEN is asserted against the file, which is authoritative for the
# write; what the RUNNING process applied is asserted by the transition above.
test "$(grep -c '^VOICE_STUDIO=on$' "$E")" -eq 1 || OK=0
test "$(grep -c '^EPISODE_EDIT=on$' "$E")" -eq 1 || OK=0
# /proc is NOT consulted as evidence anywhere below. src/app.js:9 calls
# require('dotenv').config(), so dev.env is read at RUNTIME into process.env in
# memory; a flag set that way can never appear in /proc/<pid>/environ, which
# records only the exec-time environment. The PROC- lines above are therefore
# INFORMATIONAL ONLY. Corrected 2026-12-08 on Evoni's instruction after the
# attended window rolled itself back while BOTH gates were in fact open.
test "$AH1" = "$AH2" || OK=0
test "$(grep -c '^GENERATION_WORKER_ENABLED=' "$E")" -eq 0 || OK=0
test "$(grep -c '^VOICE_FROM_FOOTAGE=' "$E")" -eq 0 || OK=0
if test "$OK" -ne 1; then
  echo "== A8 a check FAILED -- restoring BOTH gates now, from the two-gate backup"
  as "grep -v '^VOICE_STUDIO=' '$B' | grep -v '^EPISODE_EDIT=' > /tmp/d5b.env && cat /tmp/d5b.env > '$E' && rm -f /tmp/d5b.env"
  as "pm2 restart episode-api --update-env" >/dev/null 2>&1
  sleep 8
  PID2=$(apipid)
  echo "   VOICE_STUDIO lines: $(grep -c '^VOICE_STUDIO=' "$E")   EPISODE_EDIT lines: $(grep -c '^EPISODE_EDIT=' "$E")"
  echo "   dev.env owner/mode: $(stat -c '%U:%G %a' "$E")"
  echo "   diff against the two-gate backup (NOTHING expected):"
  diff "$B" "$E" | sed 's/^/     /' | head -6
  echo "     (end of diff)"
  RS=$(code "http://127.0.0.1:3002/api/v1/voice-studio/$PROBE/studio"); RC=$(errcode)
  RE=$(code "http://127.0.0.1:3002/api/v1/episodes/$PROBE/edit"); REC=$(errcode)
  echo "   voice-studio gate restored: $RS $RC"
  echo "   episode-edit gate restored: $RE $REC"
  echo "   running process VOICE_STUDIO='$(procflag "$PID2" VOICE_STUDIO)' EPISODE_EDIT='$(procflag "$PID2" EPISODE_EDIT)'"
  echo "   /health: $(code http://127.0.0.1:3002/health)"
  echo "   retained Stage A backup still present: $(test -f "$RB" && echo yes || echo NO-INVESTIGATE)"
  echo TWOGATE-RESULT=FAILED-RESTORED
  rm -f /tmp/d5b.body; exit 11
fi
echo TWOGATE-RESULT=BOTH-OPEN-AWAITING-TOKEN-TESTS
rm -f /tmp/d5b.body
