#!/usr/bin/env python3
"""Offline check for scripts/d5b/PROBE-sceneasset-v2.ps1.

It re-implements the script's own READ-ONLY INTERLOCK in Python and runs the
script's real payload through it, so a refusal is discovered here rather than
on Evoni's laptop. Then it runs NEGATIVE CONTROLS: payloads that MUST be
refused. A checker that only ever sees a passing input has proved nothing, so
the negative controls run first and their failure is fatal.
"""
import os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
PATH = os.path.join(HERE, "PROBE-sceneasset-v2.ps1")
T = open(PATH, encoding="utf-8").read()
fails = []


def bad(msg):
    fails.append(msg)


# --- the interlock, transcribed from the script ---------------------------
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


# --- lift the script's real payload ---------------------------------------
m = re.search(r"\$SQL = @'\n(.*?)\n'@", T, re.S)
if not m:
    print("FATAL: could not find the payload here-string")
    sys.exit(1)
raw = m.group(1)
payload = (raw.replace('__EPISODE__', 'addd05f8-0b80-43a9-a242-d6bcd9522154')
              .replace('__APPROVAL__', 'cee9ba74-e998-4df9-b3d8-7a017f469660')
              .replace('__PLACEMENT__', 'f56e0518-9d86-40a1-8239-e3509dbe08fb'))

# --- NEGATIVE CONTROLS: these must be refused -----------------------------
print("=== negative controls (each MUST be refused) ===")
NEG = [
    ("a single-quoted q call the old counter could not see",
     payload + "\nq 'UPDATE episode_scene_clips SET duration_ms = 3000'\n"),
    ("an INSERT inside a double-quoted statement",
     payload.replace('q "SELECT 1"', 'q "INSERT INTO episode_scene_clips (episode_id) VALUES (1)"')),
    ("a statement that does not start with SELECT or WITH",
     payload.replace('q "SELECT 1"', 'q "TABLE episode_scene_clips"')),
    ("a DELETE FROM",
     payload + '\nq "DELETE FROM timeline_items"\n'),
    ("a FOR UPDATE lock",
     payload + '\nq "SELECT id FROM timeline_items FOR UPDATE"\n'),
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
for name, p in NEG:
    why = interlock(p)
    if why is None:
        bad(f"NEGATIVE CONTROL NOT REFUSED: {name}")
        print(f"  NOT REFUSED  {name}")
    else:
        print(f"  refused      {name}  ->  {why}")

# --- POSITIVE: the real payload must pass ---------------------------------
print("\n=== the real payload ===")
why = interlock(payload)
if why is None:
    stmts = re.findall(r'q "([^"]*)"', payload)
    print(f"  PASSES the interlock: {len(stmts)} statements, every one a SELECT")
else:
    bad(f"the real payload is REFUSED by its own interlock: {why}")
    print(f"  REFUSED: {why}")

# --- structural assertions on the script ----------------------------------
print("\n=== structure ===")
checks = [
    ("every placeholder is substituted before sending",
     "foreach ($ph in @('__EPISODE__','__APPROVAL__','__PLACEMENT__'))" in T),
    ("the payload's end marker is required",
     "PROBE-DONE" in T and "did not reach its end marker" in T),
    ("an unreadable database is NOT read as absent rows",
     "this is NOT the same as the rows being absent" in T),
    ("the placement is verified live and unchanged",
     "the section 28 placement is live and unchanged" in T),
    ("the placement's created_at is checked, not just its id",
     "$PLACEMENT_AT" in T and "notmatch [regex]::Escape($PLACEMENT_AT)" in T),
    ("a locked beat 1 shorter than the take is reported NO",
     "beat 1 is locked SHORTER than the take" in T),
    ("prime_footage_missing is predicted from beat 1's mode",
     "prime_footage_missing" in T and "gameplay_only" in T),
    ("the missing-source option is presented SEPARATELY",
     "the missing-source alternative, and why it is NOT recommended" in T),
    ("the missing-source option states it bypasses the route",
     "bypass the route" in T),
    ("the S3 limit is stated rather than glossed",
     "NOTHING here reads S3" in T),
    ("the script claims no write of its own",
     "This script wrote nothing" in T),
    ("no assignment re-arms the window guard",
     not re.search(r'AUTHORIZED_TO_RUN\s*=', T)),
    ("every answer has an UNKNOWN branch",
     T.count("'UNKNOWN'") >= 6),
    ("the unlinked-sets count is reported but not acted on",
     "Linking one is a write to scene_set_episodes and is NOT authorized" in T),
    ("the enum is cast before coalesce (the v1 defect)",
     "generation_status::text" in T and "coalesce(a.generation_status,'-')" not in T),
    ("no beat_production row is read as a measured fact, not UNKNOWN",
     "no beat_production row at all" in T and "modeOf defaults" in T),
    ("the link route's four refusals are all read",
     all(s in T for s in ("EPISODE_ACCEPTED", "assertUsable", "LOC-LIVE", "usable ")) ),
    ("a locations save that would replace existing links says so",
     "soft-deletes every link not resent" in T),
    ("ascii only",
     all(ord(c) < 128 for c in T)),
]
for name, ok in checks:
    print(f"  {'ok  ' if ok else 'FAIL'}  {name}")
    if not ok:
        bad(name)

print(f"\nFAILURES: {len(fails)}")
for f in fails:
    print(f"  - {f}")
sys.exit(1 if fails else 0)
