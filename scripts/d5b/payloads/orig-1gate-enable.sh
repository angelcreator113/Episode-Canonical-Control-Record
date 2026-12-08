#!/usr/bin/env bash
# D5b Stage A -- enable VOICE_STUDIO on the DEV box and prove the gate opened.
# ASCII only. Fail-closed: the pre-checks must all pass before anything is
# written, and a failed health check restores the disabled state by itself.
# Touches: dev.env (one appended line) and pm2 restart of episode-api ONLY.
set -uo pipefail
U=ubuntu; H=/home/$U; A=$H/episode-metadata; C=$H/.config/episode-dev
E=$C/dev.env; B=$C/dev.env.pre-d5b-stageA
WANT=5cb756789dad23383dd8001dc4ec8132340bd0b2
PROBE=00000000-0000-4000-8000-000000000000
as() { sudo -u "$U" -H bash -lc "$1"; }
code() { curl -s -m 15 -o /tmp/d5b.body -w '%{http_code}' "$1"; }
errcode() { python3 -c 'import json,sys
try: print(json.load(open("/tmp/d5b.body")).get("code") or "-")
except Exception: print("-")'; }
fail() { echo "ABORT: $1"; echo STAGEA-RESULT=ABORTED-NO-CHANGE; rm -f /tmp/d5b.body; exit 10; }

echo "== A1 pre-state (read only)"
INST=$(curl -s -m 3 -H "X-aws-ec2-metadata-token: $(curl -s -m 3 -X PUT -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' http://169.254.169.254/latest/api/token)" http://169.254.169.254/latest/meta-data/instance-id)
echo "   instance: $INST"
test "$INST" = i-016395bb5f7a51a0b || fail "wrong instance"
GOT=$(as "git -C '$A' rev-parse HEAD")
echo "   installed: $GOT"
test "$GOT" = "$WANT" || fail "installed revision is not $WANT"
echo "   health before: $(code http://127.0.0.1:3002/health >/dev/null; python3 -c 'import json;d=json.load(open("/tmp/d5b.body"));print(d.get("status"),d.get("database"))')"
as 'pm2 jlist' | python3 -c 'import json,sys
for a in json.load(sys.stdin): print("   pm2:", a["name"], a["pm2_env"]["status"], "restarts", a["pm2_env"]["restart_time"])'
echo "   bucket: $(sed -n 's/^AWS_S3_BUCKET=//p' "$E" | tail -1 | tr -d '\r')"
echo "   dev.env owner/mode before: $(stat -c '%U:%G %a' "$E")"
N=$(grep -c '^VOICE_STUDIO=' "$E")
echo "   VOICE_STUDIO lines in dev.env: $N"
test "$N" -eq 0 || fail "VOICE_STUDIO already present in dev.env"
test "$(grep -c '^VOICE_STUDIO=' "$C/app.env")" -eq 0 || fail "VOICE_STUDIO present in app.env; it would survive deploys"
S=$(code "http://127.0.0.1:3002/api/v1/voice-studio/$PROBE/studio"); echo "   gate before: $S $(errcode)"
test "$S" = 404 || fail "gate did not answer 404 while off"

echo "== A2 back up dev.env, preserving mode and owner"
as "cp -p '$E' '$B'" || fail "backup failed"
echo "   backup: $B  $(stat -c '%U:%G %a' "$B")"

echo "== A3 add VOICE_STUDIO=on to dev.env ONLY (append; mode and owner untouched)"
as "printf 'VOICE_STUDIO=on\n' >> '$E'" || fail "append failed"
echo "   dev.env owner/mode after: $(stat -c '%U:%G %a' "$E")"
echo "   VOICE_STUDIO lines now: $(grep -c '^VOICE_STUDIO=' "$E")"
echo "   app.env still clean: $(grep -c '^VOICE_STUDIO=' "$C/app.env") line(s)"

echo "== A4 restart episode-api ONLY"
as "pm2 restart episode-api --update-env" >/dev/null 2>&1
sleep 8
as 'pm2 jlist' | python3 -c 'import json,sys
for a in json.load(sys.stdin): print("   pm2:", a["name"], a["pm2_env"]["status"], "restarts", a["pm2_env"]["restart_time"])'

echo "== A5 health after"
HS=$(code http://127.0.0.1:3002/health)
HB=$(python3 -c 'import json;d=json.load(open("/tmp/d5b.body"));print(d.get("status"),d.get("database"),d.get("environment"))' 2>/dev/null)
echo "   /health: $HS $HB"
echo "   bound: $(ss -ltn | awk '$4 ~ /:3002$/{print $4}' | sort -u | tr '\n' ' ')"

echo "== A6 gate after, with no token"
GS=$(code "http://127.0.0.1:3002/api/v1/voice-studio/$PROBE/studio"); GC=$(errcode)
echo "   /studio no token: $GS $GC"
SS=$(code http://127.0.0.1:3002/api/v1/voice-studio/status); SC=$(errcode)
echo "   /status no token: $SS $SC"

echo "== A7 generation worker still disabled"
echo "   GENERATION_WORKER_ENABLED lines app.env/dev.env: $(grep -c '^GENERATION_WORKER_ENABLED=' "$C/app.env") $(grep -c '^GENERATION_WORKER_ENABLED=' "$E")"
echo "   worker log says disabled: $(as "pm2 logs episode-worker --nostream --lines 200 --raw 2>/dev/null" | grep -c 'Generation worker is disabled')"

OK=1
test "$HS" = 200 || OK=0
test "$HB" = "healthy connected production" || OK=0
test "$GS" = 401 -a "$GC" = AUTH_REQUIRED || OK=0
if test "$OK" -ne 1; then
  echo "== A8 a check FAILED -- restoring the disabled state now"
  as "grep -v '^VOICE_STUDIO=' '$B' > /tmp/d5b.env && cat /tmp/d5b.env > '$E' && rm -f /tmp/d5b.env"
  as "pm2 restart episode-api --update-env" >/dev/null 2>&1
  sleep 8
  echo "   VOICE_STUDIO lines: $(grep -c '^VOICE_STUDIO=' "$E")"
  echo "   dev.env owner/mode: $(stat -c '%U:%G %a' "$E")"
  RS=$(code "http://127.0.0.1:3002/api/v1/voice-studio/$PROBE/studio")
  echo "   gate restored: $RS $(errcode)   /health: $(code http://127.0.0.1:3002/health)"
  echo STAGEA-RESULT=FAILED-RESTORED
  rm -f /tmp/d5b.body; exit 11
fi
echo STAGEA-RESULT=OPEN-AWAITING-TOKEN-TESTS
rm -f /tmp/d5b.body
