#!/usr/bin/env python3
"""
Offline proof that RELOCATE-w6-v1.ps1 is disarmed, and that a disarmed script
cannot reach SSM.

Evoni, "section 41 Accepted, Final Safety Preparation" (2026-12-09),
Priority 1: a default-disabled, dated authorization guard, with meaningful
tests proving a disarmed script cannot reach SSM, and with the existing
payloads, path checks, hashes, source/destination assertions and verification
behaviour preserved.

Nothing here runs PowerShell, AWS or SSM. It reads the script's own source.

Two kinds of check, because either alone would be weak:

  REACHABILITY -- structural, over the real source. Where the guard is called
  from, and whether any `aws` invocation exists that the guard does not
  dominate. A re-implementation cannot prove this; only the file's shape can.

  DECISION -- the guard's own logic, re-implemented from the source's literals
  and exercised against negative and positive controls. Structure cannot prove
  this; only inputs and outputs can.

  PRESERVATION -- the two payload here-strings, the four path literals, the
  two authorized renames and the read-only systemctl verb allowlist, pinned by
  value, so "the guard changed nothing else" is measured and not asserted.

Run:  python -I scripts/d5b/test-relocate-guard.py
"""

import datetime
import hashlib
import io
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
PATH = os.path.join(HERE, "RELOCATE-w6-v1.ps1")

RAW = io.open(PATH, encoding="utf-8").read()
# The working tree is LF here and CRLF on her laptop (.gitattributes has
# * text=auto), so every check below sees LF only -- the same normalisation
# the script's own Interlock does first, and for the same reason.
T = RAW.replace("\r\n", "\n").replace("\r", "\n")
# Comment-stripped source, so a check can never pass or fail on the strength
# of a sentence in a header. That defect class cost five fixes in the probe
# harness; it is designed out here rather than watched for.
CODE = "\n".join(ln for ln in T.splitlines() if not ln.lstrip().startswith("#"))

fails = []
oks = []


def ok(name):
    oks.append(name)
    print("     ok    %s" % name)


def bad(name, detail):
    fails.append("%s -- %s" % (name, detail))
    print("     FAIL  %s  ->  %s" % (name, detail))


def check(name, cond, detail=""):
    if cond:
        ok(name)
    else:
        bad(name, detail or "condition did not hold")


# ---------------------------------------------------------------------------
# The script's own literals, read out of the source rather than retyped.
# ---------------------------------------------------------------------------

def scalar(var):
    """The literal assigned to a top-level $VAR, or None."""
    m = re.search(r"(?m)^\$" + re.escape(var) + r"\s*=\s*(.+?)\s*$", CODE)
    return m.group(1) if m else None


def herestring(var):
    """A @'...'@ body, LF-normalised, or None."""
    m = re.search(r"\$" + re.escape(var) + r" = @'\n(.*?)\n'@", T, re.S)
    return m.group(1) if m else None


def body_of(func):
    """The brace-matched body of `function <func>`, from the source with
    comments kept (the body's own strings matter), or None."""
    m = re.search(r"(?m)^function\s+" + re.escape(func) + r"\s*\(", T)
    if not m:
        return None
    i = T.index("{", m.end() - 1)
    depth = 0
    for j in range(i, len(T)):
        if T[j] == "{":
            depth += 1
        elif T[j] == "}":
            depth -= 1
            if depth == 0:
                return T[i + 1:j]
    return None


print("\n########## RELOCATE-w6-v1.ps1 : the execution guard ##########")
print("  -- the committed state is DISARMED")

AUTHORIZED = scalar("RELOCATION_AUTHORIZED")
AUTH_DATE = scalar("RELOCATION_AUTH_DATE")
AUTH_NOTE = scalar("RELOCATION_AUTH_NOTE")

check("the guard constant exists at all", AUTHORIZED is not None,
      "no top-level $RELOCATION_AUTHORIZED assignment found")
check("$RELOCATION_AUTHORIZED is committed as $false",
      AUTHORIZED == "$false", "it is %r" % (AUTHORIZED,))
check("$RELOCATION_AUTH_DATE is committed empty",
      AUTH_DATE == "''", "it is %r" % (AUTH_DATE,))
check("$RELOCATION_AUTH_NOTE is committed empty",
      AUTH_NOTE == "''", "it is %r" % (AUTH_NOTE,))
check("nothing else in the file assigns the three constants",
      len(re.findall(r"(?m)^\s*\$(?:script:)?RELOCATION_AUTH(?:ORIZED|_DATE|_NOTE)\s*=", CODE)) == 3,
      "found %d assignments, expected exactly the three declarations"
      % len(re.findall(r"(?m)^\s*\$(?:script:)?RELOCATION_AUTH(?:ORIZED|_DATE|_NOTE)\s*=", CODE)))

# ---------------------------------------------------------------------------
# REACHABILITY: can a disarmed script reach SSM?
# ---------------------------------------------------------------------------
print("  -- reachability: no aws invocation escapes the guard")

SSM = body_of("Ssm")
GUARD = body_of("AssertArmed")

check("function Ssm is present and brace-matched", SSM is not None, "could not span its body")
check("function AssertArmed is present and brace-matched", GUARD is not None, "could not span its body")

if SSM is not None:
    first = [ln.strip() for ln in SSM.splitlines()
             if ln.strip() and not ln.strip().startswith("#")]
    check("AssertArmed is the FIRST statement of Ssm",
          bool(first) and first[0] == "AssertArmed $label",
          "the first statement is %r" % (first[0] if first else None,))
    # Dominance, stated as an ordering: the guard call precedes the interlock,
    # the temp-file write and every aws invocation inside the function.
    gi = SSM.index("AssertArmed $label")
    for what, needle in (("the interlock", "Interlock $payload"),
                         ("the temp-file write", "WriteAllText"),
                         ("the first aws invocation", "& aws")):
        if needle in SSM:
            check("the guard runs before %s" % what, SSM.index(needle) > gi,
                  "%s appears at %d, the guard at %d" % (what, SSM.index(needle), gi))
        else:
            bad("the guard runs before %s" % what, "%r is not in Ssm at all" % needle)

# Every aws invocation in the whole file must lie inside Ssm's body. If one
# were ever added elsewhere -- a PHASE 0 identity check, a quick describe --
# the guard would no longer dominate it, and this is the check that notices.
aws_sites = [m.start() for m in re.finditer(r"&\s*aws\b", T)]
check("the file has at least one aws invocation to reason about",
      len(aws_sites) > 0, "none found, so this check would be vacuous")
if SSM is not None and aws_sites:
    lo = T.index(SSM)
    hi = lo + len(SSM)
    outside = [s for s in aws_sites if not (lo <= s < hi)]
    check("every aws invocation is inside Ssm",
          not outside,
          "%d aws invocation(s) outside Ssm, at offsets %s" % (len(outside), outside))

check("no aws invocation hides in a payload here-string",
      not any("aws " in (herestring(v) or "") for v in ("READ", "MOVE")),
      "a payload names aws")
check("the interlock still forbids 'aws ' inside any payload",
      "'aws '" in CODE, "the forbidden-token list no longer names 'aws '")

# ---------------------------------------------------------------------------
# DECISION: the guard's logic, re-implemented from the source's own literals.
# ---------------------------------------------------------------------------
print("  -- decision: negative controls (each MUST refuse)")

# The date rule is read out of the guard, not retyped, so a change to the
# pattern in the script shows up here as a changed decision.
m = re.search(r"\$d -cnotmatch '([^']+)'", GUARD or "")
DATE_RE = m.group(1) if m else None
check("the guard's date pattern was read from its source", DATE_RE == r"^\d{4}-\d{2}-\d{2}$",
      "read %r" % (DATE_RE,))
m = re.search(r"\$age -gt (\d+)", GUARD or "")
MAX_AGE = int(m.group(1)) if m else None
check("the guard's maximum authorization age was read from its source",
      MAX_AGE == 1, "read %r" % (MAX_AGE,))


def assert_armed(authorized, date, note, today):
    """Returns None when the guard would permit, or the reason it refuses.
    A faithful re-implementation of AssertArmed, in its own order."""
    if not isinstance(authorized, bool) or authorized is not True:
        return "not armed"
    d = str(date).strip()
    if not re.match(DATE_RE, d):
        return "date is not YYYY-MM-DD"
    try:
        parsed = datetime.datetime.strptime(d, "%Y-%m-%d").date()
    except ValueError:
        return "date is not a real calendar date"
    age = (today - parsed).days
    if age < 0:
        return "date is in the future"
    if age > MAX_AGE:
        return "authorization has expired"
    if not str(note).strip():
        return "no authorization is named"
    return None


TODAY = datetime.date(2026, 12, 9)
NOTE = "Evoni, section 41 Accepted, Final Safety Preparation"

NEGATIVE = [
    ("the committed state: disarmed, no date, no note", False, "", ""),
    ("armed flag left $false but a valid date and note added", False, "2026-12-09", NOTE),
    ("a truthy string instead of the boolean $true", "true", "2026-12-09", NOTE),
    ("the integer 1 instead of the boolean $true", 1, "2026-12-09", NOTE),
    ("armed, but no date at all", True, "", NOTE),
    ("armed, but the date is a word", True, "today", NOTE),
    ("armed, but the date is the wrong way round", True, "09-12-2026", NOTE),
    ("armed, but the date has no zero padding", True, "2026-12-9", NOTE),
    ("armed, but the date is not a real day", True, "2026-02-30", NOTE),
    ("armed, but the date is tomorrow", True, "2026-12-10", NOTE),
    ("armed, but the date is next year", True, "2027-12-09", NOTE),
    ("armed with a date two days old", True, "2026-12-07", NOTE),
    ("armed with last month's date", True, "2026-11-09", NOTE),
    ("armed and dated today, but no authorization named", True, "2026-12-09", ""),
    ("armed and dated today, but the note is only whitespace", True, "2026-12-09", "   "),
]

for name, a, d, n in NEGATIVE:
    why = assert_armed(a, d, n, TODAY)
    if why is None:
        bad("refused: %s" % name, "the guard would have PERMITTED this")
    else:
        print("     refused      %s  ->  %s" % (name, why))
        oks.append("refused: %s" % name)

print("  -- decision: positive controls (each MUST permit)")
POSITIVE = [
    ("armed, dated today, authorization named", True, "2026-12-09", NOTE),
    ("armed, dated yesterday (a sitting that crossed midnight)", True, "2026-12-08", NOTE),
]
for name, a, d, n in POSITIVE:
    why = assert_armed(a, d, n, TODAY)
    if why is None:
        print("     permitted    %s" % name)
        oks.append("permitted: %s" % name)
    else:
        bad("permitted: %s" % name, "the guard refused: %s" % why)

# The file as committed must refuse. This is the one control that joins the
# re-implementation to the real literals: it feeds the guard what the script
# actually holds.
committed = assert_armed(
    True if AUTHORIZED == "$true" else (False if AUTHORIZED == "$false" else AUTHORIZED),
    "" if AUTH_DATE == "''" else (AUTH_DATE or "").strip("'"),
    "" if AUTH_NOTE == "''" else (AUTH_NOTE or "").strip("'"),
    TODAY)
check("the file AS COMMITTED refuses", committed is not None,
      "the committed literals would PERMIT a run")

# ---------------------------------------------------------------------------
# PRESERVATION: the guard changed nothing else.
# ---------------------------------------------------------------------------
print("  -- preservation: the payloads and checks are byte-identical")

PAYLOAD_SHA = {
    "READ": "90854ce4f2e6e1edcacace84490be59168efb6f3e9eb5379b055f23426651a02",
    "MOVE": "34d137a59ec6d4d70144a1e8af675fa374db920ff1bf3a9bf0ad1694230eedff",
}
for var, want in PAYLOAD_SHA.items():
    body = herestring(var)
    if body is None:
        bad("the $%s payload is still present" % var, "here-string not found")
        continue
    got = hashlib.sha256(body.encode()).hexdigest()
    check("the $%s payload is unchanged" % var, got == want, "sha256 %s" % got)

PATHS = {
    "SRC_B": "/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-twogate",
    "DST_B": "/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-twogate.w6",
    "SRC_F": "/root/d5b-e1-twogate-failsafe.sh",
    "DST_F": "/root/d5b-e1-twogate-failsafe.sh.w6",
    "RETAINED_BACKUP": "/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-stageA",
    "RETAINED_FAILSAFE": "/root/d5b-e1-failsafe.sh",
}
for var, want in PATHS.items():
    check("$%s still names its reviewed path" % var,
          scalar(var) == "'%s'" % want, "it is %r" % (scalar(var),))

check("only the two authorized renames are permitted",
      scalar("MV_OK") == """@(('mv "$B" "$BW"'), ('mv "$F2" "$F2W"'))""",
      "$MV_OK is %r" % (scalar("MV_OK"),))
check("the recorded dev.env baseline fingerprint is unchanged",
      scalar("REC_FP") == "'f4840e3b60bb419d8c1420c5ab010d0a11818138f4ab1e022e7cfd6e9db58612'",
      "it is %r" % (scalar("REC_FP"),))
check("the recorded installed revision is unchanged",
      scalar("REC_REV") == "'5cb756789dad23383dd8001dc4ec8132340bd0b2'",
      "it is %r" % (scalar("REC_REV"),))
check("the read-only systemctl verb allowlist is unchanged",
      "^(is-active|is-enabled|is-failed|list-timers|show|cat|status)$" in CODE,
      "the verb allowlist no longer reads as reviewed")
for verb in ("systemctl stop", "systemctl start", "systemctl restart",
             "systemctl enable", "systemctl disable", "systemctl mask",
             "systemctl unmask", "systemctl daemon-reload", "systemctl kill",
             "systemctl reset-failed", "systemctl set-", "systemd-run"):
    check("the interlock still forbids '%s'" % verb, "'%s'" % verb in CODE,
          "it is no longer in the forbidden list")
check("STEP 4's independent confirmation still reuses the READ payload",
      "$AFTER = $READ.Replace(" in CODE, "the STEP 4 derivation changed")
check("the three Ssm call sites are unchanged in number",
      len(re.findall(r"Ssm '", CODE)) == 3,
      "found %d" % len(re.findall(r"Ssm '", CODE)))
check("the file still refuses to re-arm the E1 window",
      "$AUTHORIZED_TO_RUN stays $false" in T,
      "the closing statement about the E1 window is gone")
check("ascii only", all(ord(c) < 128 for c in RAW), "a non-ascii character is present")

print("\nCHECKS: %d" % len(oks))
print("FAILURES: %d" % len(fails))
for f in fails:
    print("  - %s" % f)
sys.exit(1 if fails else 0)
