#!/usr/bin/env bash
# D5b Stage A RESTORE (authorized 2026-12-07). ASCII only. Fail-closed: if the
# pre-state differs from the Stage A report, NOTHING is edited.
# Touches: dev.env (removes the VOICE_STUDIO line) and pm2 restart of
# episode-api ONLY. app.env is never written and is hashed before and after.
set -uo pipefail
U=ubuntu; H=/home/$U; A=$H/episode-metadata; C=$H/.config/episode-dev
E=$C/dev.env; B=$C/dev.env.pre-d5b-stageA; AE=$C/app.env
WANT=5cb756789dad23383dd8001dc4ec8132340bd0b2
PROBE=00000000-0000-4000-8000-000000000000
as() { sudo -u "$U" -H bash -lc "$1"; }
code() { curl -s -m 15 -o /tmp/d5b.body -w '%{http_code}' "$1"; }
errcode() { python3 -c 'import json,sys
try: print(json.load(open("/tmp/d5b.body")).get("code") or "-")
except Exception: print("-")'; }
stop() { echo "ABORT: $1"; echo RESTORE-RESULT=ABORTED-NO-CHANGE; rm -f /tmp/d5b.body; exit 10; }

echo "== R1 pre-state (read only; must match the Stage A report)"
INST=$(curl -s -m 3 -H "X-aws-ec2-metadata-token: $(curl -s -m 3 -X PUT -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' http://169.254.169.254/latest/api/token)" http://169.254.169.254/latest/meta-data/instance-id)
echo "   instance: $INST"
test "$INST" = i-016395bb5f7a51a0b || stop "wrong instance"
GOT=$(as "git -C '$A' rev-parse HEAD"); echo "   installed: $GOT"
test "$GOT" = "$WANT" || stop "installed revision moved; expected $WANT"
test -f "$E" || stop "dev.env is missing"
test -f "$B" || stop "the Stage A backup $B is missing"
echo "   backup: $B  $(stat -c '%U:%G %a' "$B")"
echo "   dev.env owner/mode: $(stat -c '%U:%G %a' "$E")"
VAL=$(sed -n 's/^VOICE_STUDIO=//p' "$E" | tr -d '\r')
N=$(grep -c '^VOICE_STUDIO=' "$E")
echo "   VOICE_STUDIO lines in dev.env: $N   effective value: $VAL"
test "$N" -eq 1 || stop "expected exactly 1 VOICE_STUDIO line, found $N"
test "$VAL" = on || stop "VOICE_STUDIO is not 'on'"
AN=$(grep -c '^VOICE_STUDIO=' "$AE"); echo "   VOICE_STUDIO lines in app.env: $AN"
test "$AN" -eq 0 || stop "app.env carries VOICE_STUDIO; not a Stage A state"
set -- $(sha256sum "$AE"); AH1=$1; echo "   app.env sha256 before: $AH1"
GS=$(code "http://127.0.0.1:3002/api/v1/voice-studio/$PROBE/studio"); GC=$(errcode)
echo "   gate now: $GS $GC"
test "$GS" = 401 || stop "the gate is not open; pre-state differs from the Stage A report"

echo "== R2 remove ONLY the VOICE_STUDIO line (in place; mode and owner untouched)"
as "grep -v '^VOICE_STUDIO=' '$E' > /tmp/d5b.env && cat /tmp/d5b.env > '$E' && rm -f /tmp/d5b.env" || stop "edit failed"
echo "   VOICE_STUDIO lines now: $(grep -c '^VOICE_STUDIO=' "$E")"
echo "   dev.env owner/mode: $(stat -c '%U:%G %a' "$E")"
echo "   lines: $(wc -l < "$E") now, $(wc -l < "$B") in the backup"
echo "   diff against the backup (NOTHING expected):"
diff "$B" "$E" | sed 's/^/     /' | head -6
echo "     (end of diff)"

echo "== R3 restart episode-api ONLY"
as "pm2 restart episode-api --update-env" >/dev/null 2>&1
sleep 8
as 'pm2 jlist' | python3 -c 'import json,sys
d=json.load(sys.stdin)
for a in d: print("   pm2:", a["name"], a["pm2_env"]["status"], "restarts", a["pm2_env"]["restart_time"])
print("   process count:", len(d), " episode-voice-worker present:", any(a["name"]=="episode-voice-worker" for a in d))'

echo "== R4 verify restored"
HS=$(code http://127.0.0.1:3002/health)
HB=$(python3 -c 'import json;d=json.load(open("/tmp/d5b.body"));print(d.get("status"),d.get("database"),d.get("environment"))' 2>/dev/null)
echo "   /health: $HS $HB"
echo "   bound: $(ss -ltn | awk '$4 ~ /:3002$/{print $4}' | sort -u | tr '\n' ' ')"
RS=$(code "http://127.0.0.1:3002/api/v1/voice-studio/$PROBE/studio"); RC=$(errcode)
echo "   /studio no token: $RS $RC"
echo "   /status no token: $(code http://127.0.0.1:3002/api/v1/voice-studio/status) $(errcode)"
echo "   401 guard /api/v1/shows: $(code http://127.0.0.1:3002/api/v1/shows)"
echo "   GENERATION_WORKER_ENABLED lines app.env/dev.env: $(grep -c '^GENERATION_WORKER_ENABLED=' "$AE") $(grep -c '^GENERATION_WORKER_ENABLED=' "$E")"
echo "   worker log says disabled: $(as "pm2 logs episode-worker --nostream --lines 200 --raw 2>/dev/null" | grep -c 'Generation worker is disabled')"
set -- $(sha256sum "$AE"); AH2=$1
echo "   app.env sha256 after:  $AH2"
test "$AH1" = "$AH2" && echo "   app.env UNCHANGED" || echo "   app.env CHANGED -- investigate"

OK=1
test "$HS" = 200 || OK=0
test "$HB" = "healthy connected production" || OK=0
test "$RS" = 404 -a "$RC" = VOICE_STUDIO_OFF || OK=0
test "$AH1" = "$AH2" || OK=0
if test "$OK" -eq 1; then echo RESTORE-RESULT=DISABLED-CONFIRMED; else echo RESTORE-RESULT=NOT-CONFIRMED-INVESTIGATE; fi
echo "   residue: the Stage A backup $B is still present (mode 600, owner ubuntu); say the word and it can be removed"
rm -f /tmp/d5b.body
