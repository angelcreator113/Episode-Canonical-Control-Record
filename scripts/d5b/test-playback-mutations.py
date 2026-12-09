#!/usr/bin/env python3
"""Mutation harness for previewPlayback.zeroDuration.test.js.

Each mutation is a one-line change to a SHIPPED module that would make the
claim under test false. The suite must fail for it. A positive control runs
first: the unmutated tree must PASS, or every "caught" below would be
meaningless (the mut_w6.py lesson -- a harness that certifies itself).

Application files are patched in place and restored with `git checkout --`
in a finally block; the harness ends by asserting `git status --porcelain`
reports no change to any of them.
"""
import subprocess, sys, os

# The repository root, two levels up from scripts/d5b, so this runs from any
# checkout and on either machine.
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
FE = os.path.join(ROOT, "frontend")
TEST = "src/components/EpisodeEditor/previewPlayback.zeroDuration.test.js"

ET = "frontend/src/lib/editTimeline.js"
PP = "frontend/src/lib/previewPlan.js"
UP = "frontend/src/components/EpisodeEditor/usePreviewPlayback.js"
FILES = [ET, PP, UP]

MUTATIONS = [
    ("M1  beatTimeline invents a duration when there is nothing to measure", ET,
     "  return { beats, duration: t };",
     "  return { beats, duration: t || 3000 };"),
    ("M2  trim keeps an event that starts exactly at the end of a 0-length edit", ET,
     "    if (ev.timeline_start_ms >= to || ev.timeline_end_ms <= from) return null;",
     "    if (ev.timeline_start_ms > to || ev.timeline_end_ms <= from) return null;"),
    ("M3  the Play guard admits duration 0", UP,
     "    if (!(latest.current.duration > 0)) return;",
     "    if (!(latest.current.duration >= 0)) return;"),
    ("M4  the clock runs past the end instead of stopping on it", UP,
     "    if (t >= end) {",
     "    if (t > end) {"),
    ("M5  a sound stays active for ever once it has started", PP,
     "    const active = t >= ev.timeline_start_ms && t < ev.timeline_end_ms;",
     "    const active = t >= ev.timeline_start_ms;"),
    ("M6  eventSource invents a URL for a take that has none", PP,
     "    if (take?.audio_url) return { url: take.audio_url };",
     "    if (take) return { url: take.audio_url || 'https://cdn.example/invented.webm' };"),
    ("M7  applySounds builds an element for a sound with no file", UP,
     "      if (!s.url) continue;",
     "      if (!s.url && false) continue;"),
    ("M8  a muted lane is played anyway", UP,
     "      if (!isPlaying || !s.active || s.muted) { safePause(el); continue; }",
     "      if (!isPlaying || !s.active) { safePause(el); continue; }"),
    ("M9  dialogue_beyond_edit stops firing for a placement past the end", ET,
     "    if (d.start < 0 || d.end > timeline.duration) {",
     "    if (d.start < 0 || d.end > timeline.duration + 100000) {"),
    ("M10 placedDialogue ignores an unplayable take", ET,
     "    else if (!take.playable) problem = { state: take.state || 'not_playable', reason: take.reason || null };",
     "    else if (!take.playable && false) problem = { state: take.state || 'not_playable', reason: take.reason || null };"),
    ("M11 a locked beat length stops cutting its clips", ET,
     "    t = locked == null ? at : limit;",
     "    t = at;"),
    ("M12 modeOf treats every beat as gameplay_only, so Prime is never required", ET,
     "const modeOf = (edit, beat) => (edit.beatModes && edit.beatModes[beat] === 'gameplay_only' ? 'gameplay_only' : 'required');",
     "const modeOf = () => 'gameplay_only';"),
]


def run_suite():
    p = subprocess.run(["npx", "vitest", "run", TEST], cwd=FE,
                       capture_output=True, text=True)
    return p.returncode, p.stdout + p.stderr


def restore():
    subprocess.run(["git", "checkout", "--"] + FILES, cwd=ROOT, check=True)


def patch(path, old, new):
    full = os.path.join(ROOT, path)
    with open(full, encoding="utf-8") as f:
        t = f.read()
    n = t.count(old)
    if n != 1:
        raise SystemExit(f"ANCHOR NOT UNIQUE: {n} occurrences in {path}:\n  {old!r}")
    with open(full, "w", encoding="utf-8") as f:
        f.write(t.replace(old, new))


def main():
    dirty = subprocess.run(["git", "status", "--porcelain"] + FILES, cwd=ROOT,
                           capture_output=True, text=True).stdout.strip()
    if dirty:
        raise SystemExit("REFUSED: application files already modified:\n" + dirty)

    print("=== POSITIVE CONTROL: unmutated tree must PASS ===")
    rc, out = run_suite()
    tail = [l for l in out.splitlines() if "Tests" in l or "Test Files" in l]
    print("\n".join(tail) or out[-800:])
    if rc != 0:
        raise SystemExit("POSITIVE CONTROL FAILED -- every result below would be meaningless")
    print("positive control: PASS\n")

    caught = missed = 0
    try:
        for label, path, old, new in MUTATIONS:
            patch(path, old, new)
            rc, out = run_suite()
            restore()
            if rc != 0:
                fails = [l.strip() for l in out.splitlines() if l.strip().startswith("×")]
                print(f"CAUGHT  {label}")
                for l in fails[:3]:
                    print(f"          {l}")
                if len(fails) > 3:
                    print(f"          ... and {len(fails) - 3} more failing test(s)")
                caught += 1
            else:
                print(f"MISSED  {label}   <-- the suite passes with this defect")
                missed += 1
    finally:
        restore()

    left = subprocess.run(["git", "status", "--porcelain"] + FILES, cwd=ROOT,
                          capture_output=True, text=True).stdout.strip()
    print(f"\nafter restoration, git status for the three modules: {left!r}")
    if left:
        raise SystemExit("RESTORATION FAILED -- application files still modified")
    print(f"CAUGHT: {caught}   MISSED: {missed}   of {len(MUTATIONS)}")
    sys.exit(1 if missed else 0)


main()
