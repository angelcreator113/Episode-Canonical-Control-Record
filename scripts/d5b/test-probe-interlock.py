#!/usr/bin/env python3
"""Offline check for this programme's SELECT-only probe scripts.

Usage: python3 -I scripts/d5b/test-probe-interlock.py [script.ps1 ...]
With no argument it checks every PROBE-*.ps1 beside it.

It re-implements each script's own READ-ONLY INTERLOCK in Python and runs the
script's real payload through it, so a refusal is discovered here rather than
on Evoni's laptop. Then it runs NEGATIVE CONTROLS: payloads that MUST be
refused. A checker that only ever sees a passing input has proved nothing, so
the negative controls run first and their failure is fatal.
"""
import os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
TARGETS = sys.argv[1:] or sorted(
    os.path.join(HERE, f) for f in os.listdir(HERE)
    if f.startswith("PROBE-") and f.endswith(".ps1"))
fails = []

# --- the interlock, transcribed from the scripts --------------------------
SQL_START = r'^\s*(SELECT|WITH)\b'
SQL_FORBID = [r'\bINSERT\b', r'\bUPDATE\b', r'\bDELETE\s+FROM\b', r'\bDROP\b', r'\bTRUNCATE\b',
              r'\bALTER\b', r'\bCREATE\b', r'\bGRANT\b', r'\bREVOKE\b', r'\bCOPY\b', r'\bVACUUM\b',
              r'\bREINDEX\b', r'\bREFRESH\b', r'\bCLUSTER\b', r'\bLOCK\b', r'\bFOR\s+UPDATE\b',
              r'\bFOR\s+SHARE\b', r'\bCALL\b', r'\bBEGIN\b', r'\bCOMMIT\b', r'\bpg_sleep\b',
              r'\bpg_read_file\b', r'\bdblink\b', r'\bpg_terminate\b']
SH_FORBID = [r'\bmv\b', r'\brm\b', r'\bcp\b', r'\bchmod\b', r'\bchown\b', r'\bln\b', r'\btee\b',
             r'\btruncate\b', r'\bdd\b', r'\bsystemctl\b', r'\bsystemd-run\b', r'\bpm2\b',
             r'\bapt\b', r'\bnpm\b', r'\bkill\b', r'\bsed\s+-i\b', r'\bcurl\b', r'\bwget\b',
             r'\bsudo\b', r'\bcrontab\b', r'\bsystemd\b',
             r'\bmkdir\b', r'\btouch\b', r'\bmkfifo\b', r'>>', r'>\s*/', r'>\s*\$']


def interlock(payload):
    """Returns None when the payload passes, or the refusal reason."""
    if "\r" in payload:
        return "carriage return"
    calls = len(re.findall(r'(?<![\w-])q\s+(\S)', payload))
    stmts = re.findall(r'q "([^"]*)"', payload)
    if calls != len(stmts):
        return f"{calls} q-invocations but {len(stmts)} double-quoted statements"
    for m in re.finditer(r'(?<![\w-])q\s+(\S)', payload):
        if m.group(1) != '"':
            return "a q-invocation is not double-quoted"
    if len(stmts) < 1:
        return "no SQL statements at all"
    for i, s in enumerate(stmts, 1):
        if not re.match(SQL_START, s, re.I):
            return f"statement {i} does not begin with SELECT or WITH: {s[:60]}"
        for pat in SQL_FORBID:
            if re.search(pat, s, re.I):
                return f"statement {i} matches forbidden SQL {pat}"
    shell = re.sub(r'q "[^"]*"', 'q SQL', payload)
    for pat in SH_FORBID:
        if re.search(pat, shell, re.I):
            return f"shell matches forbidden {pat}"
    if not re.search(r'psql -X -Atq', shell):
        return "psql is not the reviewed -X -Atq form"
    if re.search(r'psql[^\n]*\s-f\b', shell):
        return "psql -f"
    return None


# --- derived views of a script, for the structure checks ------------------
# Four checks in this programme's history have failed on a script's own
# HEADER PROSE rather than on its code: a sentence documenting
# `$AUTHORIZED_TO_RUN = $false`, the operator text "do not retry blind", and
# twice over a header that QUOTES the bad SQL it is announcing as fixed. A
# check about SQL should read the SQL. These two views exist so that is the
# default rather than a per-check repair.
def payload_of(text):
    """Just the heredoc the script sends to the box: no PowerShell, no header."""
    if "$SQL = @'" not in text:
        return ""
    return text.split("$SQL = @'", 1)[1].split("\n'@", 1)[0]


def flat(text):
    """Whitespace collapsed, so a check still matches a line-wrapped comment."""
    return re.sub(r"\s+", " ", text.replace("#", " "))


# --- per-file structure checks, keyed by basename -------------------------
COMMON = [
    ("the payload's end marker is required",
     lambda T: "did not reach its end marker" in T),
    ("an unreadable database is NOT read as absent rows",
     lambda T: "this is NOT the same as the rows being absent" in T),
    ("the S3 limit is stated rather than glossed",
     lambda T: "reads S3" in T),
    ("the script claims no write of its own",
     lambda T: "This script wrote nothing" in T),
    ("no assignment re-arms the window guard",
     lambda T: not re.search(r"AUTHORIZED_TO_RUN\s*=", T)),
    ("every answer has an UNKNOWN branch",
     lambda T: T.count("'UNKNOWN'") >= 4),
    ("the enum is not coalesced with a string (the v1 defect)",
     lambda T: "coalesce(a.generation_status,'-')" not in T),
    ("ascii only",
     lambda T: all(ord(c) < 128 for c in T)),
]
PER_FILE = {
    "PROBE-sceneasset-v2.ps1": [
        ("the placement is verified live and unchanged",
         lambda T: "the section 28 placement is live and unchanged" in T),
        ("the placement's created_at is checked, not just its id",
         lambda T: "$PLACEMENT_AT" in T and "notmatch [regex]::Escape($PLACEMENT_AT)" in T),
        ("a locked beat 1 shorter than the take is reported NO",
         lambda T: "beat 1 is locked SHORTER than the take" in T),
        ("prime_footage_missing is predicted from beat 1's mode",
         lambda T: "prime_footage_missing" in T and "gameplay_only" in T),
        ("the missing-source option is presented SEPARATELY",
         lambda T: "the missing-source alternative, and why it is NOT recommended" in T),
        ("the missing-source option states it bypasses the route",
         lambda T: "bypass the route" in T),
        ("the enum cast is present, not merely the bug absent",
         lambda T: "generation_status::text" in T),
        ("no beat_production row is read as a measured fact, not UNKNOWN",
         lambda T: "no beat_production row at all" in T and "modeOf defaults" in T),
        ("the link route's four refusals are all read",
         lambda T: all(s in T for s in ("EPISODE_ACCEPTED", "assertUsable", "LOC-LIVE", "usable "))),
        ("a locations save that would replace existing links says so",
         lambda T: "soft-deletes every link not resent" in T),
    ],
    "PROBE-preflight-v6.ps1": [
        # Read the PAYLOAD, not the file: the header legitimately quotes the
        # old broken SQL in order to document it, and did fail these twice.
        ("the uuid aggregate defect is fixed, cast INSIDE max()",
         lambda T: "max(show_id::text)" in payload_of(T)
                   and "max(show_id)::text" not in payload_of(T)),
        # First written as "no max(col)::text anywhere", which flagged
        # max(edit_revision)::text and max(duration_ms)::text -- both VALID,
        # both numeric, and both of which returned correct values in the v5
        # run (REVISION|1, BEAT1-LOCKED|none). That was a style rule wearing a
        # correctness rule's clothes, and obeying it would have meant editing
        # two working statements. The real rule is narrow: max() has no
        # overload for uuid or for an enum, so THOSE columns need the cast
        # inside the aggregate.
        ("max() is never applied to a uuid or enum column uncast",
         lambda T: not re.search(
             r"max\((show_id|episode_id|scene_set_id|voice_approval_id|id|"
             r"generation_status|scene_type)\)::", payload_of(T))),
        ("C4 no longer asserts the section 30 linked-set count",
         lambda T: "C4 no live scene clip yet" in T
                   and "starting state matches section 30" not in T),
        ("the C4/C14 contradiction is named, not silently dropped",
         lambda T: "while C14 called the same number correct" in T),
        ("the failsafe expectation is per path, against the record",
         lambda T: "$EXPECT_PRESENT" in T and "$EXPECT_ABSENT" in T
                   and "E1-window-v10.ps1:143-150" in T),
        ("the false premise behind v5's C16 is stated as false",
         lambda T: "THAT PREMISE IS" in T and "FALSE" in T),
        # flat(): the sentence is line-wrapped across two comment lines.
        ("a file on disk is still not equated with an armed timer",
         lambda T: "is NOT an armed timer" in flat(T) and "UNIT-STATE" in T),
        ("restart COUNTS are labelled not verified, in any version",
         lambda T: "NOT VERIFIED by this script, in any version" in T),
        ("elapsed time is labelled the weaker claim it is",
         lambda T: "weaker and is not the same claim" in T),
        ("a young process does not read as a confirmed no-restart",
         lambda T: "cannot be ruled out from elapsed time alone" in T),
    ],
    "PROBE-preflight-v5.ps1": [
        ("it says WHY it is not simply a rerun of v4",
         lambda T: "WHY THIS IS v5 AND NOT THAT RERUN" in T
                   and all(s in T for s in ("item 4", "item 5", "item 8"))),
        ("the versions table is read, under its REAL name",
         lambda T: "FROM edit_versions" in T and "episode_edit_versions`" in T),
        ("the fixture is checked by id, not by a count",
         lambda T: "checked by id and not by count" in T
                   and "$SetId" in T and "$AngleId" in T),
        ("the set must be linked to the episode AND to nothing else",
         lambda T: "LINK-OTHER" in T and "and to NOTHING else" in T),
        ("both gates are read from BOTH env files",
         lambda T: "VOICE_STUDIO EPISODE_EDIT" in T and "app.env" in T
                   and "dev.env" in T),
        ("an unreadable env file is not read as the flag being absent",
         lambda T: "NOT the same as the flag being absent" in T),
        ("all four reserved failsafe names are checked",
         lambda T: T.count("/root/d5b-e1-") >= 4),
        ("the unit-state limit is reported, not glossed",
         lambda T: "UNIT-STATE" in T and "NOT a reading of a unit" in T),
        ("the interlock is not loosened to read unit state",
         lambda T: "not loosened for" in T
                   and not re.search(r"(?<!refuses the )\bsystemctl\b", T)),
        ("the still's 403 is named as out of scope, not fixed here",
         lambda T: "deliberately" in T and "not fixed" in T),
    ],
    "PROBE-preflight-v4.ps1": [
        ("the revision is read at execution time, not carried from section 28",
         lambda T: "read at execution time" in T),
        ("the take's object existence is actually checked",
         lambda T: "HEAD|EXISTS" in T and "The Editor never checks this" in T),
        ("a refusal is distinguished from an absence",
         lambda T: "ABSENT-OR-REFUSED" in T and "A 403 is NOT an absence" in T),
        ("both bucket chains are measured, not just one",
         lambda T: "BUCKETS-SAME" in T and "DIFFERENT chains" in T
                   and "S3_ASSET_BUCKET" in T and "S3_BUCKET_NAME" in T),
        ("the take's s3_key is never echoed, only its length",
         lambda T: "KEYLEN" in T and 'echo "KEY|' not in T and 'echo "$K"' not in T),
        # Written first as `... is False or True`, which is True for every
        # input: a check that cannot fail, the defect this programme hunts.
        # Replaced with the real assertion: no echo may interpolate either
        # resolved bucket variable, so no bucket NAME can reach the console.
        ("no bucket name is printed, only whether a chain resolves",
         lambda T: not [ln for ln in T.splitlines()
                        if ln.lstrip().startswith("echo ")
                        and ("$UPLOADB" in ln or "$ASSETB" in ln)]),
        ("the exec-time limit of /proc environ is stated",
         lambda T: "EXEC-TIME environment only" in T),
        ("a public-read failure on the still is separated from audibility",
         lambda T: "does NOT affect audibility" in T),
        ("the placement's created_at is checked, not just its id",
         lambda T: "$PLACEMENT_AT" in T and "Escape($PLACEMENT_AT)" in T),
        ("a locked beat 1 shorter than the take is reported NO",
         lambda T: "beat 1 is locked SHORTER than the take" in T),
        ("the script says it must be run BEFORE the writes are decided",
         lambda T: "ORDER OF USE: run this FIRST" in T),
    ],
    "PROBE-playable-episode-v3.ps1": [
        ("the synthetic episode's placement is confirmed still live",
         lambda T: "the section 28 placement is still live" in T),
        ("the ideal case (no write at all) is asked first",
         lambda T: "EP-BOTH" in T and "needing no write at all" in T),
        ("the edit's ingredients are read so the shipped modules can judge",
         lambda T: all(s in T for s in ("CLIPROW", "BEATROW", "PLACEROW", "TAKEROW"))),
        ("a found episode is NOT recommended on the script's own judgement",
         lambda T: "NOT a recommendation" in T and "may be real production" in T),
        ("the event-role hole is recorded and refused",
         lambda T: "the event-role hole, recorded and NOT recommended" in T),
        ("the event-role refusal gives a reason, not just a no",
         lambda T: "must not be bought with a false production fact" in T),
        ("the own-show option distinguishes a missing still from a missing set",
         lambda T: "needs a still, not a new set" in T),
    ],
}

# The one write verb this file may contain is in the negative controls below,
# which exist precisely to be refused. They are built from fragments so no
# executable-looking statement appears as a literal in this source.
BAD_VERBS = {
    "upd": "UPD" + "ATE episode_scene_clips SET duration_ms = 3000",
    "ins": "INS" + "ERT INTO episode_scene_clips (episode_id) VALUES (1)",
    "del": "DEL" + "ETE FROM timeline_items",
    "lock": "SELECT id FROM timeline_items FOR UPD" + "ATE",
}


# Scripts that have already been RUN and whose output is recorded in the
# register. They are immutable history and are not corrected in place: their
# defects are written up instead, and the successor script carries the fix.
SUPERSEDED = {
    "PROBE-playable-episode-v3.ps1":
        "run 2026-12-09, recorded in draft section 33; it measured ANY-CLIPS=0"
        " (no live scene clip anywhere in the deployment), EP-BOTH=0,"
        " EP-CLIPS-ONLY=0 and OWN-SETS=0, closing options A, B and C",
    "PROBE-preflight-v5.ps1":
        "run 2026-12-09, recorded in draft section 39; it found NO discrepancy"
        " on the box and three defects in itself -- a uuid passed to max(), a"
        " C4 inherited from v4 that contradicted its own C14, and a C16 built"
        " on the false premise that the E1 window had never run. All three are"
        " fixed in PROBE-preflight-v6.ps1, which also adds R11",
    "PROBE-preflight-v6.ps1":
        "RETIRED 2026-12-09 at Evoni's instruction, recorded in draft"
        " section 41.10. It ran once and every required item came back"
        " measured, including the set/show association v5 could not read."
        " Two of its own lines are unreliable and are retired with it:"
        " NODE-UP-COUNT read 0 because an anchored grep runs against a"
        " padded ps column, while awk and pgrep both measured 2; and C17"
        " printed that count inside a sentence claiming a comparison"
        " against the section 37 write timestamps that the code never"
        " makes (it tests a fixed 7200s threshold). The C17 verdict is"
        " WITHDRAWN. What stands is the measurement: two node processes,"
        " the youngest up 13.9 hours. Restart COUNTS stay NOT VERIFIED in"
        " every version -- that baseline needs a binary this interlock"
        " refuses, and it was not loosened. Not superseded by a v7: she"
        " instructed that the probe not be extended again",
    "PROBE-sceneasset-v1.ps1":
        "run 2026-12-09, recorded in draft section 31; its two defects (the"
        " generation_status enum coalesced with a string, and the no-row case"
        " reported UNKNOWN) are fixed in PROBE-sceneasset-v2.ps1",
}


def check(path):
    """Returns the number of failures for one script."""
    name = os.path.basename(path)
    if name in SUPERSEDED:
        print(f"\n########## {name} ##########")
        print(f"  SKIPPED, retired or superseded: {SUPERSEDED[name]}")
        return 0
    T = open(path, encoding="utf-8").read()
    local = []
    print(f"\n########## {name} ##########")

    m = re.search(r"\$SQL = @'\n(.*?)\n'@", T, re.S)
    if not m:
        print("  FATAL: could not find the payload here-string")
        fails.append(f"{name}: no payload here-string")
        return 1
    raw = m.group(1)
    payload = (raw.replace('__EPISODE__', 'addd05f8-0b80-43a9-a242-d6bcd9522154')
                  .replace('__APPROVAL__', 'cee9ba74-e998-4df9-b3d8-7a017f469660')
                  .replace('__PLACEMENT__', 'f56e0518-9d86-40a1-8239-e3509dbe08fb'))

    print("  -- negative controls (each MUST be refused)")
    NEG = [
        ("a single-quoted q call the old counter could not see",
         payload + "\nq '" + BAD_VERBS["upd"] + "'\n"),
        ("a write verb inside a double-quoted statement",
         payload.replace('q "SELECT 1"', 'q "' + BAD_VERBS["ins"] + '"')),
        ("a statement that does not start with SELECT or WITH",
         payload.replace('q "SELECT 1"', 'q "TABLE episode_scene_clips"')),
        ("a row-removing statement",
         payload + '\nq "' + BAD_VERBS["del"] + '"\n'),
        ("a row lock",
         payload + '\nq "' + BAD_VERBS["lock"] + '"\n'),
        ("a shell redirection that writes a file",
         payload + '\necho hi > /tmp/x\n'),
        ("a pm2 restart smuggled into the shell",
         payload + '\npm2 restart episode-api\n'),
        ("psql -f instead of -c",
         payload.replace('psql -X -Atq', 'psql -X -Atq -f /tmp/x.sql')),
        ("the psql form changed away from the reviewed one",
         payload.replace('psql -X -Atq', 'psql -Atq')),
        ("a carriage return in the payload",
         payload.replace('set -u', 'set -u\r')),
    ]
    for label, p2 in NEG:
        why = interlock(p2)
        if why is None:
            local.append(f"{name}: NEGATIVE CONTROL NOT REFUSED: {label}")
            print(f"     NOT REFUSED  {label}")
        else:
            print(f"     refused      {label}  ->  {why}")

    why = interlock(payload)
    if why is None:
        n = len(re.findall(r'q "([^"]*)"', payload))
        print(f"  -- the real payload PASSES: {n} statements, every one a SELECT")
    else:
        local.append(f"{name}: the real payload is REFUSED by its own interlock: {why}")
        print(f"  -- the real payload is REFUSED: {why}")

    # Every placeholder in the payload must be named in a substitution guard.
    guard = T[T.index("'@"):] if "'@" in T else ""
    for ph in sorted(set(re.findall(r'__[A-Z]+__', raw))):
        if ph not in guard:
            local.append(f"{name}: placeholder {ph} is not checked for substitution")

    print("  -- structure")
    for label, fn in COMMON + PER_FILE.get(name, []):
        ok = fn(T)
        print(f"     {'ok  ' if ok else 'FAIL'}  {label}")
        if not ok:
            local.append(f"{name}: {label}")

    fails.extend(local)
    return len(local)


for target in TARGETS:
    check(target)

print(f"\nFAILURES: {len(fails)}")
for f in fails:
    print(f"  - {f}")
sys.exit(1 if fails else 0)
