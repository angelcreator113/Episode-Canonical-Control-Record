#!/usr/bin/env python3
"""Offline check for FIXTURE-steps123-v1.ps1, the three authorized fixture writes.

Usage: python3 -I scripts/d5b/test-fixture-guard.py

The script's WriteCheck decides whether a write is permitted. This file
re-implements that decision in Python against the REAL values parsed out of
the .ps1 source -- not copies of them -- so editing the allowlist in the
script changes what this harness tests, and a widened allowlist is caught
here rather than on Evoni's laptop.

Then it runs NEGATIVE CONTROLS: writes that MUST be refused, including the
nine the script self-tests and further ones it does not. Their failure is
fatal. A guard that has only ever been shown a passing input has proved
nothing; this programme has shipped that defect before (mut_w6.py certified
itself, and a per-file check in test-probe-interlock.py was once written as
`... is False or True`).
"""
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
TARGET = os.path.join(HERE, "FIXTURE-steps123-v1.ps1")
if not os.path.exists(TARGET):
    sys.exit(f"not found: {TARGET}")
T = open(TARGET).read()
fails = []


def fail(msg):
    fails.append(msg)
    print(f"     FAIL  {msg}")


def ok(msg):
    print(f"     ok    {msg}")


# --- parse the guard's real values out of the script ----------------------
UUID = r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"

m = re.search(r"\$U = '([^']+)'", T)
if not m:
    sys.exit("could not parse $U out of the script")
PS_U = m.group(1)
if PS_U != UUID:
    sys.exit(f"the script's $U is not the expected uuid pattern: {PS_U}")

m = re.search(r"\$script:ALLOWED = @\((.*?)\)\n", T, re.S)
if not m:
    sys.exit("could not parse $script:ALLOWED out of the script")
ALLOWED = re.findall(r'"([^"]+)"', m.group(1))
# PowerShell interpolates $U inside those double-quoted strings; a trailing
# $ before the closing quote is literal. Mirror both.
ALLOWED = [a.replace("$U", PS_U) for a in ALLOWED]
if len(ALLOWED) != 3:
    sys.exit(f"expected exactly 3 allowed patterns, parsed {len(ALLOWED)}: {ALLOWED}")

m = re.search(r"\$script:FORBIDDEN_WORDS = @\((.*?)\)\n", T, re.S)
if not m:
    sys.exit("could not parse $script:FORBIDDEN_WORDS out of the script")
FORBIDDEN = re.findall(r"'([^']+)'", m.group(1))
if not FORBIDDEN:
    sys.exit("the forbidden-word list parsed empty")

print(f"  -- parsed from the script: {len(ALLOWED)} allowed patterns, "
      f"{len(FORBIDDEN)} forbidden words")


def write_check(method, path):
    """WriteCheck, transcribed. None means permitted."""
    if method != "post":
        return f"method '{method}' is not POST"
    for w in FORBIDDEN:
        if w in path:
            return f"the path names '{w}'"
    for p in ALLOWED:
        if re.search(p, path):
            return None
    return "the path matches none of the three authorized patterns"


# --- negative controls ----------------------------------------------------
# The nine the script self-tests, parsed from its own $neg list so the two
# lists cannot drift apart, plus extras this harness adds.
neg_block = re.search(r"\$neg = @\((.*?)\n\)\n", T, re.S)
if not neg_block:
    sys.exit("could not parse the script's own $neg list")
script_neg = re.findall(r"@\('([a-z]+)',\s*'?\"?([^'\"]+)'?\"?,", neg_block.group(1))
if len(script_neg) < 9:
    sys.exit(f"expected at least 9 self-tested negative controls, parsed {len(script_neg)}")

EP = "addd05f8-0b80-43a9-a242-d6bcd9522154"
SET = "11111111-2222-4333-8444-555555555555"
extra_neg = [
    ("post", "/scene-sets/", "a trailing slash on the set path"),
    ("post", "/scene-sets/x", "a bare suffix on the set path"),
    ("post", f"/episodes/{EP}/edit/scene-clips", "step 4, spelled in full"),
    ("post", f"/scene-sets/{SET}/angles/{SET}/generate", "AI still generation"),
    ("post", f"/scene-sets/{SET}/angles/{SET}/generate-video", "AI video generation"),
    ("post", f"/scene-sets/{SET}/episodes", "a second episode link"),
    ("post", f"/episodes/{EP}/locations", "a locations save"),
    ("post", f"/episodes/{EP}/edit/versions", "Save Draft"),
    ("delete", f"/scene-sets/{SET}", "deleting the set"),
    ("delete", f"/scene-sets/{SET}/angles/{SET}", "deleting the angle"),
    ("put", "/scene-sets", "a PUT"),
    ("patch", f"/scene-sets/{SET}", "a PATCH"),
    ("get", "/scene-sets", "a GET through the write path"),
    ("post", "/scene-setsX", "a near-miss on the set path"),
    ("post", "/x/scene-sets", "the set path as a suffix"),
]

print("  -- negative controls (each MUST be refused)")
missed = 0
for method, path, label in [(a, b, b) for a, b in script_neg] + extra_neg:
    r = write_check(method, path)
    if r is None:
        print(f"     NOT REFUSED  {method.upper()} {path}  ({label})")
        missed += 1
if missed:
    fail(f"{missed} negative controls were PERMITTED by the guard")
else:
    ok(f"{len(script_neg) + len(extra_neg)} of {len(script_neg) + len(extra_neg)} refused")

print("  -- positive controls (each MUST be permitted)")
pos = [
    ("post", "/scene-sets"),
    ("post", f"/scene-sets/{SET}/angles"),
    ("post", f"/scene-sets/{SET}/angles/{SET}/upload"),
]
for method, path in pos:
    r = write_check(method, path)
    if r is not None:
        fail(f"the authorized write {method.upper()} {path} was REFUSED: {r}")
if not fails:
    ok(f"{len(pos)} of {len(pos)} permitted -- the guard is not simply refusing everything")

# --- structure ------------------------------------------------------------
# Two of the checks below ask about EXECUTABLE code, and both first failed on
# the script's own header prose: the sentence documenting that E1-window-v10
# still reads `$AUTHORIZED_TO_RUN = $false` matched the no-assignment check,
# and the sentence "do not retry, do not delete" matched the no-retry-loop
# check. The checks were about code all along, so they now read CODE, with the
# comment lines stripped. This is a correction of the checks' reach, NOT a
# loosening of what they forbid -- the same confusion of prose for code that
# once had a documentation sentence refused as an unscoped UPDATE.
CODE = "\n".join(ln for ln in T.splitlines() if not ln.lstrip().startswith("#"))

print("  -- structure")
CHECKS = [
    ("exactly three writes are issued, no more",
     lambda t: len(re.findall(r"^\s*\$r\d = Post(Json|Image) ", t, re.M)) == 3),
    ("the E1 window guard is never assigned in code",
     lambda t: not re.search(r"\$AUTHORIZED_TO_RUN\s*=", CODE)),
    ("this script's own guard is checked before anything is written",
     lambda t: "if (-not $FIXTURE_AUTHORIZED)" in t),
    ("the guard is self-tested with a positive control that must pass",
     lambda t: "POSITIVE CONTROL FAILED" in t),
    ("a permitted negative control is fatal",
     lambda t: "THE WRITE INTERLOCK IS BROKEN" in t),
    ("every write goes through WriteCheck",
     lambda t: len(re.findall(r"\$refusal = WriteCheck 'post' \$path", t)) == 2),
    # Added after a mutation run: disabling the script's method guard was NOT
    # detected, because this harness parses $ALLOWED and $FORBIDDEN_WORDS out
    # of the source but TRANSCRIBES the method comparison. A transcription
    # cannot catch a change to what it transcribes, so the guard's own line is
    # asserted here, case-sensitive operator included.
    ("the method guard is present and compares case-sensitively to post",
     lambda t: "if ([string]$method -cne 'post') { return" in CODE),
    # Also added after that run: gutting $FORBIDDEN_WORDS changed no decision,
    # because the three-pattern allowlist already refuses everything outside
    # it -- an equivalent mutant, not a missed defect. The list is defence in
    # depth and gives a named refusal rather than a generic one, so its
    # contents are asserted structurally, which is the only way to assert
    # something that changes no outcome.
    ("the forbidden-word list still names every excluded route family",
     lambda t: set(FORBIDDEN) >= {"/edit", "scene-clips", "dialogue",
                                  "versions", "locations", "/episodes/"}),
    ("the still's URL is never printed, only its shape",
     lambda t: not [ln for ln in t.splitlines()
                    if re.search(r"(Note|Write-Host)[^\n]*\$(storedUrl|u)\b", ln)
                    and "UrlShape" not in ln]),
    ("UrlShape returns no substring of the url",
     lambda t: "$s.Length" in t and "Substring" not in t),
    ("the token is read as a SecureString and only its length reported",
     lambda t: "-AsSecureString" in t and "$($script:AT.Length)" in t
               and not re.search(r"(Note|Write-Host)[^\n]*\$script:AT[^.]", t)),
    ("the ADMIN credential is proved before the first write",
     lambda t: t.index("AuthPrecheckVerdict $pcShows") < t.index("WRITE 1 of 3")),
    ("the image's sha256 is asserted before the upload",
     lambda t: t.index("$sha -cne $PNG_SHA") < t.index("WRITE 3 of 3")),
    ("the duplicate-TEST check runs before the first write",
     lambda t: t.index("absence of duplicate TEST") < t.index("WRITE 1 of 3")),
    ("an unreadable set list stops the run rather than being read as 'no duplicates'",
     lambda t: "the duplicate check could not be made, so nothing was written" in t),
    ("no S3 deletion, and no deletion of a created resource",
     lambda t: not re.search(r"\b(delete-object|rm |Remove-S3Object)\b", t)
               and not re.search(r"Remove-Item [^\n]*(SetId|AngleId)", t)),
    ("the partial state is reported on both the success and the failure path",
     lambda t: len(re.findall(r"^\s*PartialState ", t, re.M)) == 2),
    # First written as /\b(for|while|do)\b.*retry/i, which matched the operator
    # guidance STRING "do not retry blind and do not improvise" -- prose again,
    # this time inside a Write-Host. A retry loop is a loop, so the check now
    # asks about loop constructs: there is no while/do loop in the script at
    # all, and with "exactly three writes are issued" above, no write can be
    # repeated. Narrower wording, same thing forbidden.
    ("no while/do loop anywhere in code, so no write can be repeated",
     lambda t: not re.search(r"(^|\s)(while|do)\s*[({]", CODE)),
    ("no psql, no SSM, no database access of any kind",
     lambda t: not re.search(r"\b(psql|ssm send-command|PGPASSWORD=\$)", t)),
    ("no AI route is ever named as a target",
     lambda t: not re.search(r"Post(Json|Image)[^\n]*(generate|analyze|refine)", t)),
    ("the upload field name is the one the route reads",
     lambda t: "$mp.Add($part, 'image'," in t),
    ("the image is an embedded literal, not downloaded",
     lambda t: "FromBase64String($PNG_B64)" in t
               and not re.search(r"\b(Invoke-WebRequest|curl|wget)[^\n]*(png|jpg|image)", t, re.I)),
    ("a 403 on the still is separated from audibility",
     lambda t: "does NOT affect audibility" in t),
    ("what the script cannot verify is stated, not glossed",
     lambda t: "STILL UNVERIFIED HERE" in t and "an argument," in t),
    # Added after the authorized run: a script whose header declares itself
    # SPENT must be disarmed, or a second invocation would create a duplicate
    # scene set on a live show. The harness, not a memory of intent, is what
    # keeps it disarmed.
    ("a SPENT script is disarmed",
     lambda t: ("# SPENT." not in t)
               or ("$FIXTURE_AUTHORIZED = $false" in CODE
                   and "$FIXTURE_AUTHORIZED = $true" not in CODE)),
    ("ascii only",
     lambda t: all(ord(c) < 128 for c in t)),
]
for label, fn in CHECKS:
    try:
        if fn(T):
            ok(label)
        else:
            fail(label)
    except ValueError as exc:
        fail(f"{label} -- ordering check could not run: {exc}")

print()
print(f"FAILURES: {len(fails)}")
for f in fails:
    print(f"  - {f}")
sys.exit(1 if fails else 0)
