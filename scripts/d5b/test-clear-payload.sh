#!/usr/bin/env bash
# Self-checking tests for the failsafe-clear payload inside E1-window-v8.ps1.
#
# The payload is extracted from the PowerShell script itself, so these tests
# exercise the text that is actually sent to the box -- not a copy that can
# drift from it. systemctl is replaced by a stub so every state, including
# ones that cannot be produced on demand (a failed query, a unit caught
# mid-deactivation), can be tested. Nothing here touches a real machine.
#
# Run:  bash scripts/d5b/test-clear-payload.sh [path-to-E1-window-vN.ps1]
set -u
SRC="${1:-scripts/d5b/E1-window-v8.ps1}"
test -r "$SRC" || { echo "cannot read $SRC"; exit 2; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT

# --- extract the payload between the $CLEAR here-string markers -------------
# tr BEFORE awk. .gitattributes carries `* text=auto`, so on Windows the
# .ps1 is checked out with CRLF and every line then ends in \r. The awk
# patterns anchor with $, so `@'\r` does not match `@.$` and the extraction
# silently produced nothing. Stripping CR after awk -- as the first version
# of this file did -- is too late.
tr -d '\r' < "$SRC" \
  | awk '/^      \$CLEAR = @.$/{f=1;next} f&&/^.@$/{exit} f' \
  | sed "s|__UNIT__|d5b-e1-failsafe|; s|__PATH__|/root/d5b-e1-failsafe.sh|" > "$T/clear.sh"
test -s "$T/clear.sh" || { echo "FAIL: could not extract the CLEAR payload from $SRC"; exit 2; }
bash -n "$T/clear.sh" || { echo "FAIL: the extracted payload is not valid bash"; exit 2; }
echo "extracted $(wc -l < "$T/clear.sh") lines of payload from $SRC; bash -n OK"

# --- stub systemctl ---------------------------------------------------------
# ${VAR-default} without the colon, so an explicitly EMPTY value reaches the
# script under test instead of being replaced by the default. Using :- here
# silently masked two cases on the first run of this suite.
mkdir -p "$T/bin"
cat > "$T/bin/systemctl" <<'STUB'
#!/bin/bash
case "$1" in
  stop) echo "stub: stop $2"; exit ${SC_STOPRC:-0} ;;
  is-active)
     [ -n "${SC_FAIL_ISACTIVE:-}" ] && exit 1
     case "$2" in *.service) echo "${SC_SVC-inactive}";; *) echo "${SC_TIMER-inactive}";; esac
     case "$2" in *.service) [ "${SC_SVC-inactive}" = active ] && exit 0;; *) [ "${SC_TIMER-inactive}" = active ] && exit 0;; esac
     exit 3 ;;
  show)
     [ -n "${SC_FAIL_SHOW:-}" ] && exit 1
     case "$*" in
       *LoadState*)               echo "${SC_LOAD-not-found}";;
       *NextElapseUSecMonotonic*) echo "${SC_MONO-0}";;
       *NextElapseUSecRealtime*)  echo "${SC_REAL-0}";;
     esac; exit 0 ;;
  list-timers)
     [ -n "${SC_FAIL_LIST:-}" ] && exit 1
     [ "${SC_ARMED:-0}" = 1 ] && echo "Sat 2026-12-08 12:00 UTC 1min left d5b-e1-failsafe.timer d5b-e1-failsafe.service"
     exit 0 ;;
  reset-failed) exit 0 ;;
esac
exit 0
STUB
chmod +x "$T/bin/systemctl"

PASS=0; FAIL=0
# expect = DONE | NOT-CONFIRMED
t() {
  exp="$1"; desc="$2"; shift 2
  out=$(env PATH="$T/bin:$PATH" "$@" bash "$T/clear.sh" 2>&1)
  if printf '%s' "$out" | grep -q 'CLEAR-NOT-CONFIRMED'; then got=NOT-CONFIRMED
  elif printf '%s' "$out" | grep -q 'CLEAR-DONE'; then got=DONE
  else got=NO-MARKER; fi
  why=$(printf '%s' "$out" | grep -oE 'CLEAR-WHY\|.*' | head -1 | cut -c11-)
  if [ "$got" = "$exp" ]; then PASS=$((PASS+1)); printf '  ok   %-44s %s\n' "$desc" "$got"
  else FAIL=$((FAIL+1)); printf '  FAIL %-44s expected %s, got %s\n' "$desc" "$exp" "$got"; fi
  [ -n "$why" ] && printf '         reason: %s\n' "$why"
  return 0
}

echo
echo "cleared only when the stop and every status query agree:"
t DONE          "already collected (stop rc5, not-found)" SC_STOPRC=5 SC_LOAD=not-found
t DONE          "clean stop, unit gone"                   SC_STOPRC=0 SC_LOAD=not-found
t DONE          "loaded, inactive, nothing pending"       SC_STOPRC=0 SC_LOAD=loaded
t DONE          "not-found with empty next-elapse"        SC_STOPRC=5 SC_LOAD=not-found SC_MONO= SC_REAL=
echo
echo "a unit that is still live or still scheduled:"
t NOT-CONFIRMED "timer active"                            SC_STOPRC=0 SC_LOAD=loaded SC_TIMER=active
t NOT-CONFIRMED "service active"                          SC_STOPRC=0 SC_LOAD=loaded SC_SVC=active
t NOT-CONFIRMED "mid-deactivation"                        SC_STOPRC=0 SC_LOAD=loaded SC_TIMER=deactivating
t NOT-CONFIRMED "still listed among armed timers"         SC_STOPRC=0 SC_LOAD=loaded SC_ARMED=1
t NOT-CONFIRMED "pending monotonic activation"            SC_STOPRC=0 SC_LOAD=loaded SC_MONO=999999999
t NOT-CONFIRMED "pending realtime activation"             SC_STOPRC=0 SC_LOAD=loaded SC_REAL=1796000000000000
t NOT-CONFIRMED "stop failed, unit still loaded"          SC_STOPRC=1 SC_LOAD=loaded
echo
echo "a query that FAILED or answered ambiguously is not evidence of absence:"
t NOT-CONFIRMED "systemctl show fails"                    SC_STOPRC=0 SC_FAIL_SHOW=1
t NOT-CONFIRMED "systemctl is-active fails"               SC_STOPRC=0 SC_LOAD=loaded SC_FAIL_ISACTIVE=1
t NOT-CONFIRMED "systemctl list-timers fails"             SC_STOPRC=0 SC_LOAD=loaded SC_FAIL_LIST=1
t NOT-CONFIRMED "show fails and stop fails"               SC_STOPRC=1 SC_FAIL_SHOW=1
t NOT-CONFIRMED "all three queries fail at once"          SC_STOPRC=1 SC_FAIL_SHOW=1 SC_FAIL_ISACTIVE=1 SC_FAIL_LIST=1
t NOT-CONFIRMED "LoadState empty though rc 0"             SC_STOPRC=0 SC_LOAD=
t NOT-CONFIRMED "next-elapse empty while unit loaded"     SC_STOPRC=0 SC_LOAD=loaded SC_MONO= SC_REAL=
t NOT-CONFIRMED "is-active answers garbage (timer)"       SC_STOPRC=0 SC_LOAD=loaded SC_TIMER=blah
t NOT-CONFIRMED "is-active answers garbage (service)"     SC_STOPRC=0 SC_LOAD=loaded SC_SVC=xyz
echo
echo "passed $PASS, failed $FAIL"
test "$FAIL" = 0
