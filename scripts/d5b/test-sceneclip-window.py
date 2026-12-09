#!/usr/bin/env python3
"""
Offline checks for scripts/d5b/E1-window-v11.ps1, the SEVENTH E1 window
(Evoni, "Seventh E1 Playback Window Authorization", 2026-12-09).

Run:  python -I scripts/d5b/test-sceneclip-window.py

It needs nothing but this repository: no network, no AWS, no PowerShell, no
database. It never executes the script.

WHAT IT IS FOR. v11 is the first E1 window whose ONE authorized write is the
SCRIPT'S, not an operator's click in the browser. Every window before it could
say "this script only issues GET" and be done. This one cannot, so the three
things that replace that sentence are checked here instead:

  FAMILY 1  REACHABILITY, checked STRUCTURALLY over the real source. Not
            "does the author believe the write is bounded" but "is there a
            path through this file that reaches an HTTP write without passing
            WriteCheck, or a second write at all".
  FAMILY 2  DECISIONS, re-implemented in Python from the literals parsed out
            of the PowerShell, then exercised over a truth table including the
            cases that must FAIL. A check that cannot fail is the defect class
            this programme keeps finding; each decision family here is tested
            in both directions.
  FAMILY 3  PRESERVATION. v11 is a surgical patch of the reviewed
            E1-window-v10.ps1, so the parts that were NOT authorized to change
            are compared byte for byte against v10: the three two-gate payload
            hashes, the three unchanged SSM payloads, the fixture constants,
            and the whole restoration `finally` block apart from its summary.

A NOTE ON THE TWO-STATE FAMILIES. The arming family runs with an identical
total whether the committed file is armed or disarmed, and prints which state
it found. A change in the number of checks is therefore explained rather than
assumed, which is what her "if arming changes the test count, explain and
verify the difference" asks for.
"""

import hashlib
import io
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
V11 = os.path.join(HERE, "E1-window-v11.ps1")
V10 = os.path.join(HERE, "E1-window-v10.ps1")

CHECKS = 0
FAILURES = 0


def read(path):
    with io.open(path, encoding="utf-8") as fh:
        # The repository carries `* text=auto`, so on Windows this file is
        # checked out with CRLF. Every comparison below is on content, never
        # on line endings, so both are normalised once, here. An anchoring
        # defect of exactly this kind cost a relocation run once.
        return fh.read().replace("\r\n", "\n").replace("\r", "\n")


def ok(name, condition, detail=""):
    global CHECKS, FAILURES
    CHECKS += 1
    if condition:
        print("  PASS  %s" % name)
    else:
        FAILURES += 1
        print("  FAIL  %s%s" % (name, ("  -- " + detail) if detail else ""))


def head(title):
    print("\n%s\n%s" % (title, "-" * len(title)))


SRC = read(V11)
SRC10 = read(V10)


def code_only(src):
    """The script with whole-line comments removed.

    The absence checks below ("no DELETE anywhere", "no If-Match anywhere")
    have to read the CODE, not the commentary. This script explains at length
    why it does not use an If-Match header and why it prints no delete route,
    and an absence check that matched its own explanation would fail on a
    correct file -- and, worse, would pass if someone removed the explanation
    and added the thing. Whole-line comments are where all that prose lives.
    """
    return "\n".join(l for l in src.split("\n") if not l.lstrip().startswith("#"))


CODE = code_only(SRC)


def powershell_only(src):
    """CODE with the SSM here-string payloads removed as well.

    The four here-strings are bash that runs ON THE BOX, and three of them are
    v10's reviewed gate probes, which legitimately use curl. They are not HTTP
    calls this script makes, so they are outside the HTTP interlock's scope --
    and they are proved unchanged, byte for byte, by family 3. Checks about
    what THIS SCRIPT may send over HTTP read this view.
    """
    return re.sub(r"@'\n.*?\n'@", "<<payload>>", code_only(src), flags=re.S)


PS = powershell_only(SRC)

# ===========================================================================
# What the source says about itself: parsed, never assumed.
# ===========================================================================

def const(src, name):
    """A top-level `$NAME = 'value'` or `$NAME = 1234` literal."""
    m = re.search(r"(?m)^\$" + re.escape(name) + r"\s*=\s*'([^']*)'\s*$", src)
    if m:
        return m.group(1)
    m = re.search(r"(?m)^\$" + re.escape(name) + r"\s*=\s*(\$true|\$false|-?\d+)\s*$", src)
    return m.group(1) if m else None


def body(src, fname):
    """The text of `function NAME(...) { ... }`, by brace balance."""
    m = re.search(r"(?m)^function\s+" + re.escape(fname) + r"\s*\(", src)
    if not m:
        return None
    i = src.index("{", m.start())
    depth = 0
    for j in range(i, len(src)):
        if src[j] == "{":
            depth += 1
        elif src[j] == "}":
            depth -= 1
            if depth == 0:
                return src[i:j + 1]
    return None


def herestrings(src):
    return re.findall(r"@'\n(.*?)\n'@", src, re.S)


AUTHORIZED = const(SRC, "AUTHORIZED_TO_RUN")
AUTH_DATE = const(SRC, "AUTH_DATE")
AUTH_NOTE = const(SRC, "AUTH_NOTE")
ARMED = AUTHORIZED == "$true"

EPISODE_ID = const(SRC, "EPISODE_ID")
ANGLE_ID = const(SRC, "ANGLE_ID")
PLACEMENT_ID = const(SRC, "PLACEMENT_ID")
APPROVAL_ID = const(SRC, "APPROVAL_ID")
ASSOCIATION_ID = const(SRC, "ASSOCIATION_ID")
SOURCE_ID = const(SRC, "SOURCE_ID")
CLIP_MS = const(SRC, "CLIP_MS")
CLIP_KIND = const(SRC, "CLIP_KIND")
EXPECT_ANCHOR = const(SRC, "EXPECT_ANCHOR")
EXPECT_OFFSET = const(SRC, "EXPECT_OFFSET")
BEAT = const(SRC, "BEAT")
LINE_INDEX = const(SRC, "LINE_INDEX")

print(__doc__.strip())
print("\nsource      : %s" % V11)
print("sha256      : %s" % hashlib.sha256(SRC.encode("utf-8")).hexdigest())
print("lines       : %d" % SRC.count("\n"))
print("compared to : %s" % V10)

# ===========================================================================
head("FAMILY 1  the write is reachable exactly once, and only as a POST to one path")
# ===========================================================================

WRITE_CHECK = body(SRC, "WriteCheck")
POST_ONCE = body(SRC, "ApiPostOnce")
ONLY_GET = body(SRC, "OnlyGet")

ok("WriteCheck exists", WRITE_CHECK is not None)
ok("ApiPostOnce exists", POST_ONCE is not None)
ok("OnlyGet still exists", ONLY_GET is not None)

# Every HTTP call in the whole file, and where it lives. Invoke-RestMethod is
# the only HTTP verb this script has ever used; if another appeared, the
# interlock would not cover it, so its ABSENCE is checked too.
for verb in ("Invoke-WebRequest", "System.Net.WebClient", "HttpClient", "curl ", "wget "):
    ok("no %s anywhere (the interlock only covers Invoke-RestMethod)" % verb.strip(),
       verb not in PS)

calls = [m.start() for m in re.finditer(r"Invoke-RestMethod", SRC)]
ok("exactly 3 Invoke-RestMethod call sites (Api, TryApi, ApiPostOnce)",
   len(calls) == 3, "found %d" % len(calls))
for name, fn in (("Api", body(SRC, "Api")), ("TryApi", body(SRC, "TryApi")), ("ApiPostOnce", POST_ONCE)):
    ok("%s holds an Invoke-RestMethod" % name, fn is not None and "Invoke-RestMethod" in fn)
inside = 0
for fn in (body(SRC, "Api"), body(SRC, "TryApi"), POST_ONCE):
    inside += (fn or "").count("Invoke-RestMethod")
ok("every Invoke-RestMethod is inside one of those three functions",
   inside == len(calls), "%d of %d accounted for" % (inside, len(calls)))

# GUARD DOMINANCE. The guard must be the FIRST statement, so there is no
# ordering in which the request is built or sent before the check runs.
def first_statement(fn):
    for line in (fn or "").splitlines()[1:]:
        s = line.strip()
        if s and not s.startswith("#"):
            return s
    return ""


ok("Api's first statement is the method interlock",
   first_statement(body(SRC, "Api")).startswith("OnlyGet"), first_statement(body(SRC, "Api")))
ok("TryApi's first statement is the method interlock",
   first_statement(body(SRC, "TryApi")).startswith("OnlyGet"), first_statement(body(SRC, "TryApi")))
# ApiPostOnce serializes first (WriteCheck inspects the body), so the rule is
# that WriteCheck precedes BOTH the request hashtable and the send.
pre = (POST_ONCE or "")
ok("ApiPostOnce calls WriteCheck before building the request",
   "WriteCheck" in pre and pre.index("WriteCheck") < pre.index("$req"))
ok("ApiPostOnce calls WriteCheck before sending",
   "WriteCheck" in pre and pre.index("WriteCheck") < pre.index("Invoke-RestMethod"))
ok("ApiPostOnce serializes the body before WriteCheck sees it",
   pre.index("ConvertTo-Json") < pre.index("WriteCheck"))

# ONE SHOT, and spent BEFORE the send: an ambiguous answer cannot be retried.
ok("WriteCheck refuses once the budget is spent (-ge, not -gt)",
   "-ge $script:WRITES_ALLOWED" in (WRITE_CHECK or ""))
ok("WriteCheck spends the budget itself",
   "$script:WritesUsed = $script:WritesUsed + 1" in (WRITE_CHECK or ""))
ok("the budget is spent as WriteCheck's last act, before the request is sent",
   (WRITE_CHECK or "").rstrip().rstrip("}").rstrip().endswith("$script:WritesUsed = $script:WritesUsed + 1"))
ok("the write budget is exactly 1", const(SRC, "") is None and "$script:WRITES_ALLOWED = 1" in SRC)
ok("the counter starts at 0", "$script:WritesUsed   = 0" in SRC)

# ONE METHOD, ONE PATH, both case-sensitive and whole-string.
ok("WriteCheck permits only POST, case-sensitively", "-cne 'POST'" in (WRITE_CHECK or ""))
ok("WriteCheck compares the whole path, case-sensitively",
   "-cne $script:WRITE_PATH" in (WRITE_CHECK or ""))
ok("the one write path is built from $EPISODE_ID",
   '$script:WRITE_PATH   = "/episodes/$EPISODE_ID/edit/scene-clips"' in SRC)
ok("exactly one ApiPostOnce call site in the whole script",
   len(re.findall(r"(?<!function )ApiPostOnce ", SRC)) == 1,
   "found %d" % len(re.findall(r"(?<!function )ApiPostOnce ", SRC)))
ok("the one call site passes $script:WRITE_PATH, not a literal",
   "$post = ApiPostOnce $script:WRITE_PATH $body" in SRC)

# WHAT MUST NOT EXIST AT ALL.
# If-Match: the ONLY mentions permitted are in text printed to the operator,
# saying it is absent. No header hashtable and no request may carry it.
HEADER_LINES = [l for l in PS.split("\n") if "If-Match" in l or "IfMatch" in l]
ok("no If-Match in any header or request construction",
   all(("Note " in l or "Write-Host " in l) for l in HEADER_LINES),
   "offending lines: %r" % [l.strip()[:80] for l in HEADER_LINES
                            if not ("Note " in l or "Write-Host " in l)])
ok("$script:H (the header hashtable) is the only header set, and carries no If-Match",
   "If-Match" not in (body(SRC, "ApiPostOnce") or "").replace(
       "source_in_ms / source_out_ms / position / index ABSENT by design; no If-Match header", ""))
for m in ("DELETE", "PATCH", "PUT"):
    ok("no Method = '%s' anywhere" % m, ("Method = '%s'" % m) not in CODE)
ok("no soft-delete route is printed (no cleanup is authorized)",
   "DELETE $ApiBase" not in CODE and "/edit/dialogue/" not in CODE)
# /versions: same rule. The one mention is the closing summary saying it was
# NOT PERFORMED; no Uri may name it.
VERSION_LINES = [l for l in PS.split("\n") if "/versions" in l]
ok("no request names /versions (Save Draft is forbidden)",
   all("Write-Host " in l for l in VERSION_LINES),
   "offending lines: %r" % [l.strip()[:80] for l in VERSION_LINES if "Write-Host " not in l])
ok("the summary states POST /versions was NOT PERFORMED",
   'POST /versions         : NOT PERFORMED' in SRC)
ok("no POST /dialogue (no additional placement is authorized)",
   "edit/dialogue" not in CODE)
ok("no media upload path", "multipart" not in CODE.lower() and "/upload" not in CODE)
ok("no voice or AI generation path",
   "/generate" not in CODE and "voice-studio/generate" not in CODE)

# THE FORBIDDEN-WORD LIST, and that the payload this window sends survives it.
FORBIDDEN = re.search(r"\$script:FORBIDDEN_WORDS = @\((.*?)\)\n", SRC, re.S)
ok("the forbidden-word list is present", FORBIDDEN is not None)
WORDS = re.findall(r"'([^']+)'", FORBIDDEN.group(1)) if FORBIDDEN else []
for w in ("dialogue", "version", "generate", "voice", "delete", "upload", "approve"):
    ok("'%s' is a forbidden body word" % w, w in WORDS)

# ===========================================================================
head("FAMILY 2  the decisions, re-implemented from the parsed literals")
# ===========================================================================

# ---- the arming decision --------------------------------------------------
# Re-implemented from the four clauses the source actually contains, each of
# which is asserted present first, so a clause silently deleted from the
# PowerShell cannot be "passed" by this Python.
ok("the arming guard requires the flag to be exactly $true (-isnot [bool] and -ne)",
   "$AUTHORIZED_TO_RUN -isnot [bool] -or $AUTHORIZED_TO_RUN -ne $true" in SRC)
ok("the arming guard requires a YYYY-MM-DD date", r"-cnotmatch '^\d{4}-\d{2}-\d{2}$'" in SRC)
ok("the arming guard parses the date exactly", "TryParseExact" in SRC and "'yyyy-MM-dd'" in SRC)
ok("the arming guard refuses a future date", "-lt 0" in SRC and "is in the future" in SRC)
ok("the arming guard expires after one day", "-gt 1" in SRC and "has expired" in SRC)
ok("the arming guard requires a non-empty note",
   "IsNullOrWhiteSpace([string]$AUTH_NOTE)" in SRC)
ok("the one stop condition reads the arming fault",
   "if ($null -ne $script:ArmingFault -or (@($script:PendingHashes).Count -gt 0)) {" in SRC)
ok("the stop condition is the only gate on the run (no second $AUTHORIZED_TO_RUN test)",
   len(re.findall(r"-not \$AUTHORIZED_TO_RUN", SRC)) == 0)


def arming_verdict(flag, date, note, today):
    """The PowerShell above, in Python. Returns None when armed, else why."""
    import datetime
    if flag is not True:
        return "flag"
    d = (date or "").strip()
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", d):
        return "shape"
    try:
        parsed = datetime.date(int(d[0:4]), int(d[5:7]), int(d[8:10]))
    except ValueError:
        return "calendar"
    age = (today - parsed).days
    if age < 0:
        return "future"
    if age > 1:
        return "expired"
    if not (note or "").strip():
        return "note"
    return None


import datetime
T = datetime.date(2026, 12, 9)
NOTE = "Seventh E1 Playback Window Authorization, 2026-12-09"
for label, args, want in (
    ("armed today", (True, "2026-12-09", NOTE), None),
    ("armed yesterday", (True, "2026-12-08", NOTE), None),
    ("flag false", (False, "2026-12-09", NOTE), "flag"),
    ("flag truthy but not $true", (1, "2026-12-09", NOTE), "flag"),
    ("flag a string 'true'", ("true", "2026-12-09", NOTE), "flag"),
    ("empty date", (True, "", NOTE), "shape"),
    ("date not a date", (True, "soon", NOTE), "shape"),
    ("date 9 digits", (True, "2026-12-9", NOTE), "shape"),
    ("date with trailing junk", (True, "2026-12-09x", NOTE), "shape"),
    ("impossible calendar date", (True, "2026-02-30", NOTE), "calendar"),
    ("date in the future", (True, "2026-12-10", NOTE), "future"),
    ("two days old", (True, "2026-12-07", NOTE), "expired"),
    ("a year old", (True, "2025-12-09", NOTE), "expired"),
    ("empty note", (True, "2026-12-09", ""), "note"),
    ("whitespace note", (True, "2026-12-09", "   "), "note"),
):
    got = arming_verdict(args[0], args[1], args[2], T)
    ok("arming: %s -> %s" % (label, want or "ARMED"), got == want, "got %r" % got)

# ---- the committed state, two-state with an identical total ---------------
print("  -- the committed state is %s" % ("ARMED" if ARMED else "DISARMED"))
if ARMED:
    ok("ARMED: the flag is exactly $true", AUTHORIZED == "$true")
    ok("ARMED: the date is a real YYYY-MM-DD, today or yesterday",
       arming_verdict(True, AUTH_DATE, AUTH_NOTE, datetime.date.today()) is None,
       "date=%r note=%r" % (AUTH_DATE, AUTH_NOTE))
    ok("ARMED: the note names a dated authorization",
       bool(re.search(r"\d{4}-\d{2}-\d{2}", AUTH_NOTE or "")), "note=%r" % AUTH_NOTE)
    ok("ARMED: the date in the note matches $AUTH_DATE",
       (AUTH_DATE or "") in (AUTH_NOTE or ""), "date=%r note=%r" % (AUTH_DATE, AUTH_NOTE))
else:
    ok("DISARMED: the flag is $false", AUTHORIZED == "$false")
    ok("DISARMED: no date is set", (AUTH_DATE or "") == "")
    ok("DISARMED: no note is set", (AUTH_NOTE or "") == "")
    ok("DISARMED: the run cannot start, whatever the date and note say",
       arming_verdict(False, "2026-12-09", NOTE, datetime.date.today()) == "flag")

# ---- the single-write verdict ---------------------------------------------
VERDICT = body(SRC, "SceneClipVerdict")
ok("SceneClipVerdict exists", VERDICT is not None)
ok("v10's SingleWriteVerdict is gone (it counted placements, not clips)",
   "SingleWriteVerdict" not in SRC)
ok("the verdict refuses an unmeasured value before comparing",
   "Measured" in (VERDICT or "") and (VERDICT or "").index("Measured") < (VERDICT or "").index("-ne 1"))
ok("the verdict requires exactly 1 clip", "[int]$clips -ne 1" in (VERDICT or ""))
ok("the verdict requires exactly 1 placement", "[int]$placements -ne 1" in (VERDICT or ""))
ok("the verdict requires a delta of exactly 1", "$d -ne 1" in (VERDICT or ""))


def clip_verdict(clips, placements, before, after):
    for v in (clips, placements, before, after):
        if v is None or str(v) == "":
            return "unconfirmed"
    if int(clips) != 1:
        return "refused"
    if int(placements) != 1:
        return "refused"
    if int(after) - int(before) != 1:
        return "refused"
    return "confirmed"


for label, args, want in (
    ("one clip, one placement, delta 1", (1, 1, 1, 2), "confirmed"),
    ("no clip", (0, 1, 1, 2), "refused"),
    ("two clips", (2, 1, 1, 2), "refused"),
    ("the placement has gone", (1, 0, 1, 2), "refused"),
    ("a second placement appeared", (1, 2, 1, 2), "refused"),
    ("the revision did not move", (1, 1, 1, 1), "refused"),
    ("the revision moved by two", (1, 1, 1, 3), "refused"),
    ("the revision went backwards", (1, 1, 2, 1), "refused"),
    ("the clip count was not measured", (None, 1, 1, 2), "unconfirmed"),
    ("the placement count was not measured", (1, "", 1, 2), "unconfirmed"),
    ("the revision before was not measured", (1, 1, None, 2), "unconfirmed"),
    ("the revision after was not measured", (1, 1, 1, None), "unconfirmed"),
):
    ok("verdict: %s -> %s" % (label, want), clip_verdict(*args) == want,
       "got %s" % clip_verdict(*args))

# ---- the findings this window must clear ----------------------------------
# Re-implemented from the two predicates the source uses at A3 and A5. The
# codes and severities are the deployed ones (src/utils/editTimeline.js:488,
# 550-551): scene_missing per clip-less beat, dialogue_beyond_edit when
# d.end > timeline.duration.
ok("A3 requires dialogue_beyond_edit for the placement, by ref",
   "'dialogue_beyond_edit' -and [string]$_.ref -eq $PLACEMENT_ID" in SRC)
ok("A3 requires that finding to report edit_ms 0",
   "[int]$beyond[0].edit_ms -ne 0" in SRC)
ok("A3 requires scene_missing for the beat", "'scene_missing' -and [int]$_.beat -eq $BEAT" in SRC)
ok("A3 refuses a dialogue longer than the authorized clip",
   "[int]$beyond[0].to_ms -gt $CLIP_MS" in SRC)
ok("A3 refuses dialogue_unplaced (the placement must already exist)",
   "$codes -contains 'dialogue_unplaced'" in SRC)
ok("A5 requires dialogue_beyond_edit to be GONE for the placement",
   "$beyond2.Count -ne 0" in SRC)
ok("A5 requires scene_missing to be GONE for the beat", "$missing2.Count -ne 0" in SRC)
ok("A5 refuses scene_source_missing", "$srcMissing.Count -ne 0" in SRC)


def a3_ready(findings, placement_id, beat, clip_ms):
    beyond = [f for f in findings if f["code"] == "dialogue_beyond_edit" and f.get("ref") == placement_id]
    if not beyond:
        return "no dialogue_beyond_edit"
    if int(beyond[0].get("edit_ms", -1)) != 0:
        return "edit_ms not 0"
    if int(beyond[0].get("to_ms", 0)) > clip_ms:
        return "dialogue longer than the clip"
    if not [f for f in findings if f["code"] == "scene_missing" and f.get("beat") == beat]:
        return "no scene_missing"
    if [f for f in findings if f["code"] == "dialogue_unplaced"]:
        return "dialogue_unplaced"
    return None


BEYOND = {"code": "dialogue_beyond_edit", "ref": PLACEMENT_ID, "edit_ms": 0, "from_ms": 0, "to_ms": 3000}
MISS1 = {"code": "scene_missing", "beat": 1}
MISS2 = {"code": "scene_missing", "beat": 2}
for label, fl, want in (
    ("the recorded before-state", [BEYOND, MISS1, MISS2], None),
    ("no dialogue_beyond_edit at all", [MISS1, MISS2], "no dialogue_beyond_edit"),
    ("dialogue_beyond_edit for another placement",
     [dict(BEYOND, ref="00000000-0000-0000-0000-000000000000"), MISS1], "no dialogue_beyond_edit"),
    ("the edit already has a length", [dict(BEYOND, edit_ms=3000), MISS1], "edit_ms not 0"),
    ("the dialogue runs past the clip", [dict(BEYOND, to_ms=3500), MISS1], "dialogue longer than the clip"),
    ("the dialogue ends exactly at the clip", [dict(BEYOND, to_ms=3000), MISS1], None),
    ("scene_missing only on other beats", [BEYOND, MISS2], "no scene_missing"),
    ("the placement has gone", [BEYOND, MISS1, {"code": "dialogue_unplaced", "beat": 1}], "dialogue_unplaced"),
):
    got = a3_ready(fl, PLACEMENT_ID, 1, int(CLIP_MS))
    ok("A3: %s -> %s" % (label, want or "READY"), got == want, "got %r" % got)


def a5_clear(findings, placement_id, beat):
    if [f for f in findings if f["code"] == "dialogue_beyond_edit" and f.get("ref") == placement_id]:
        return "dialogue_beyond_edit still blocking"
    if [f for f in findings if f["code"] == "scene_missing" and f.get("beat") == beat]:
        return "scene_missing still raised"
    if [f for f in findings if f["code"] == "scene_source_missing"]:
        return "scene_source_missing"
    if [f for f in findings if f["code"] == "dialogue_take_not_current"]:
        return "dialogue_take_not_current"
    if [f for f in findings if f["code"] == "dialogue_unplaced"]:
        return "dialogue_unplaced"
    return None


for label, fl, want in (
    ("the expected after-state (other beats still missing)", [MISS2], None),
    ("the finding survived the write", [BEYOND, MISS2], "dialogue_beyond_edit still blocking"),
    ("beat 1 still has no clip", [MISS1, MISS2], "scene_missing still raised"),
    ("the angle behind the clip does not resolve",
     [MISS2, {"code": "scene_source_missing", "beat": 1}], "scene_source_missing"),
    ("the take stopped being current",
     [MISS2, {"code": "dialogue_take_not_current", "beat": 1}], "dialogue_take_not_current"),
    ("the placement vanished during the write",
     [MISS2, {"code": "dialogue_unplaced", "beat": 1}], "dialogue_unplaced"),
):
    got = a5_clear(fl, PLACEMENT_ID, 1)
    ok("A5: %s -> %s" % (label, want or "CLEAR"), got == want, "got %r" % got)

# ---- the mix, which is where silence would show ---------------------------
ok("A8 asserts the mix duration against the clip length", "[int]$mixDur -ne $CLIP_MS" in SRC)
ok("A8 asserts exactly one dialogue event", "$mdia.Count -ne 1" in SRC)
ok("A8 asserts the event names the approved placement",
   "[string]$de.item_id -ne $PLACEMENT_ID" in SRC)
ok("A8 asserts the event spans 0 to the clip length",
   "[int]$de.timeline_start_ms -ne 0" in SRC and "[int]$de.timeline_end_ms -ne $CLIP_MS" in SRC)
ok("A8 asserts the event names a file to fetch",
   "$de.s3_key" in SRC and "$de.source_asset_id" in SRC)


def mix_ok(duration, dialogue, clip_ms, placement_id, approval_id):
    if duration is None or str(duration) == "":
        return "duration not measured"
    if int(duration) != clip_ms:
        return "wrong duration"
    if len(dialogue) != 1:
        return "not exactly one dialogue event"
    e = dialogue[0]
    if e.get("item_id") != placement_id:
        return "another item"
    if e.get("approval_id") != approval_id:
        return "another approval"
    if int(e.get("timeline_start_ms", -1)) != 0:
        return "wrong start"
    if int(e.get("timeline_end_ms", -1)) != clip_ms:
        return "wrong end"
    if not (e.get("s3_key") or e.get("source_asset_id")):
        return "no file"
    return None


EV = {"item_id": PLACEMENT_ID, "approval_id": APPROVAL_ID, "timeline_start_ms": 0,
      "timeline_end_ms": 3000, "s3_key": "voice/x.mp3", "source_asset_id": SOURCE_ID}
for label, args, want in (
    ("the expected mix", (3000, [EV]), None),
    ("the silent state this window exists to fix", (0, []), "wrong duration"),
    ("a length but no dialogue event (trimmed away)", (3000, []), "not exactly one dialogue event"),
    ("two dialogue events (a second placement)", (3000, [EV, EV]), "not exactly one dialogue event"),
    ("the event names another item", (3000, [dict(EV, item_id="00000000-0000-0000-0000-000000000000")]), "another item"),
    ("the event names another approval", (3000, [dict(EV, approval_id="00000000-0000-0000-0000-000000000000")]), "another approval"),
    ("the event does not start at zero", (3000, [dict(EV, timeline_start_ms=500)]), "wrong start"),
    ("the event is cut short", (3000, [dict(EV, timeline_end_ms=2000)]), "wrong end"),
    ("the event names no file", (3000, [dict(EV, s3_key=None, source_asset_id=None)]), "no file"),
    ("the duration was not measured", (None, [EV]), "duration not measured"),
):
    got = mix_ok(args[0], args[1], 3000, PLACEMENT_ID, APPROVAL_ID)
    ok("A8: %s -> %s" % (label, want or "PASS"), got == want, "got %r" % got)

# ---- the ambiguity path ---------------------------------------------------
ok("a 5xx or no-status answer is treated as AMBIGUOUS",
   "$amb = ($sc -eq 0) -or ($sc -ge 500)" in SRC)
ok("an unsuccessful write reads server state instead of retrying",
   "after an unsuccessful write" in SRC)
ok("an unsuccessful write states that no retry was attempted",
   "no retry was attempted" in SRC)
ok("an unsuccessful write cannot reach the write path again (the budget is spent)",
   "$script:WritesUsed = $script:WritesUsed + 1" in (WRITE_CHECK or ""))

# ---- the operator's three distinguished outcomes --------------------------
ok("the transport question is asked BEFORE the audio question",
   SRC.index("did the PLAYHEAD advance") < SRC.index("AUDIBLE during those three seconds"))
ok("a stalled playhead is recorded as the TRANSPORT symptom",
   "FAIL (transport)" in SRC)
ok("silence with a moving playhead is recorded as the AUDIO symptom",
   "FAIL (audio)" in SRC)
ok("a blank frame is documented as a PASS, not an audio fault",
   "blank or black frame" in SRC and "is a PASS" in SRC)
ok("one reload is permitted for an expired signed URL",
   "After ONE reload" in SRC)
ok("the operator is told not to press Save Draft",
   "do NOT press Save Draft" in SRC)
ok("the operator is told not to replace or re-upload media",
   "do NOT generate, replace or re-upload any media" in SRC)

# ===========================================================================
head("FAMILY 3  everything v11 was NOT authorized to change is byte-identical to v10")
# ===========================================================================

for name in ("HASH_ENABLE2", "HASH_RESTORE2", "HASH_UNCOND2"):
    a, b = const(SRC, name), const(SRC10, name)
    ok("the two-gate payload hash %s is unchanged" % name, a is not None and a == b,
       "v11=%r v10=%r" % (a, b))
    ok("%s is a real sha256, not PENDING" % name,
       bool(a) and re.match(r"^[0-9a-f]{64}$", a) is not None, "%r" % a)

H11, H10 = herestrings(SRC), herestrings(SRC10)
ok("both files hold exactly 4 SSM payload here-strings",
   len(H11) == 4 and len(H10) == 4, "v11=%d v10=%d" % (len(H11), len(H10)))
changed = [i for i in range(min(len(H11), len(H10))) if H11[i] != H10[i]]
ok("exactly one SSM payload differs from v10 (the SQL preflight)",
   changed == [1], "differing indices: %r" % changed)
for i in (0, 2, 3):
    ok("SSM payload %d is byte-identical to v10 (sha256 %s)"
       % (i, hashlib.sha256(H11[i].encode("utf-8")).hexdigest()[:12]),
       H11[i] == H10[i])
# The SQL payload only GAINED lines: every line v10 sent is still sent, in
# order, so no existing preflight measurement was dropped to make room.
old_lines, new_lines = H10[1].split("\n"), H11[1].split("\n")
it = iter(new_lines)
ok("every line of v10's SQL preflight is still present, in order",
   all(line in it for line in old_lines))
ok("the SQL preflight gained the scene-clip counts",
   "live scene clips on this episode" in H11[1] and "live scene clips on beat 1" in H11[1])
ok("the SQL preflight gained the placement identity and anchor",
   "the live placement id" in H11[1] and "the live placement anchor" in H11[1])

for name in ("EPISODE_ID", "APPROVAL_ID", "ASSOCIATION_ID", "SOURCE_ID", "SOURCE_SHA256",
             "FAILSAFE_PATH", "BACKUP2_NAME", "RETAINED_FAILSAFE", "RETAINED_BACKUP",
             "RETAINED_UNIT", "UNIT_FAILSAFE", "UNIT_PROBE_ID", "UNIT_PROBE_SH",
             "ADMIN_PROBE_PATH", "ORIG_HASH_ENABLE", "ORIG_HASH_RESTORE", "ORIG_HASH_UNCOND",
             "BEAT", "LINE_INDEX", "EXPECT_WORDS"):
    a, b = const(SRC, name), const(SRC10, name)
    ok("$%s is unchanged from v10" % name, a is not None and a == b, "v11=%r v10=%r" % (a, b))

# The fixture constants v11 ADDS, asserted against the register's values so a
# typo in a uuid cannot reach the box.
ok("$PLACEMENT_ID is the sixth window's placement",
   PLACEMENT_ID == "f56e0518-9d86-40a1-8239-e3509dbe08fb", "%r" % PLACEMENT_ID)
ok("$ANGLE_ID is the fixture angle", ANGLE_ID == "5c4a661f-5aea-4c72-8c7a-0d0c5f21cb0d", "%r" % ANGLE_ID)
ok("$SET_ID is the fixture scene set",
   const(SRC, "SET_ID") == "ed303567-3fa3-42f2-8151-7ab13a350661", "%r" % const(SRC, "SET_ID"))
ok("$CLIP_MS is 3000", CLIP_MS == "3000", "%r" % CLIP_MS)
ok("$CLIP_KIND is angle_still", CLIP_KIND == "angle_still", "%r" % CLIP_KIND)
ok("$EXPECT_ANCHOR is beat_start", EXPECT_ANCHOR == "beat_start", "%r" % EXPECT_ANCHOR)
ok("$EXPECT_OFFSET is 0", EXPECT_OFFSET == "0", "%r" % EXPECT_OFFSET)
ok("every added uuid is a well-formed uuid",
   all(re.match(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", u or "")
       for u in (PLACEMENT_ID, ANGLE_ID, const(SRC, "SET_ID"))))

# THE RESTORATION BLOCK. Both gates are restored whatever the playback
# outcome, so `finally` is the part of this script that must not drift. It is
# compared to v10's in full, with only its own summary hunk removed from each
# side -- so the test holds NEITHER text, and any other change shows up.
def finally_block(src):
    i = src.rindex("\nfinally {")
    return src[i:]


def strip_summary(block, start_anchor):
    i = block.index(start_anchor)
    j = block.index('  Write-Host "   this window\'s failsafe : ')
    return block[:i] + block[j:]


SUMMARY_ANCHOR = "  # amendment 14.7). The evidence is what A6 measured"
f11 = strip_summary(finally_block(SRC), SUMMARY_ANCHOR)
f10 = strip_summary(finally_block(SRC10), SUMMARY_ANCHOR)
ok("the restoration block is byte-identical to v10 apart from its summary hunk",
   f11 == f10,
   "v11 %d chars vs v10 %d chars" % (len(f11), len(f10)))
ok("the restoration block is substantial (it was not emptied)",
   len(f11) > 20000, "%d chars" % len(f11))
ok("the summary no longer offers a deletion route",
   "NOT OFFERED" in finally_block(SRC) and "DELETE " not in finally_block(CODE))
ok("the summary reports the write budget",
   "writes issued" in finally_block(SRC))
ok("the summary reports the audible-playback outcome",
   "audible playback" in finally_block(SRC))
ok("the summary has an AMBIGUOUS branch for an issued-but-unverified write",
   "the one write was ISSUED and not verified" in finally_block(SRC))

# Housekeeping that has caught real defects in this programme.
ok("the file is pure ASCII (a non-ascii section sign once failed this suite)",
   all(ord(c) < 128 for c in SRC),
   "first offender at %d" % next((i for i, c in enumerate(SRC) if ord(c) >= 128), -1))
ok("no tab characters", "\t" not in SRC)
ok("the usage line names v11, not an older script",
   "E1-window-v11.ps1" in SRC and "E1-window-v10.ps1" not in SRC)

print("\nCHECKS: %d" % CHECKS)
print("FAILURES: %d" % FAILURES)
sys.exit(1 if FAILURES else 0)
