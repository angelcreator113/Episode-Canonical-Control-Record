# Stage 2A keying baseline — the reference every future chromakey change is compared against

Accepted by Evoni, 2026-12-13. Living doc (not the audit register): cite code by stable
name. Nothing here may be deleted or re-keyed without her explicit say-so.

The point of this file: before Stage 2A, the pipeline could sample a key colour so close
to neutral that it erased the performer, and the UI still said "Background removed".
Stage 2A refuses such a colour. This is the first *measured, visually confirmed* good
cut-out the pipeline has produced, so it is the thing to diff against.

## The code this baseline was produced by

- Commit `ced1ad731c746e449eb4344c4330e23d4af51ca8` on `main` (PR #4039), deployed to
  development 2026-12-13T18:53:05Z. Not on production.
- Guard: `keyColorIsSafe` / `keyChromaDistance` / `KEY_SAFETY_MARGIN` in
  `src/services/rawClipsService.js`; wired at the one call site in `keyClip`
  (`src/services/rawClipMedia.js`) via `pickKeyColor(stdout, { similarity })`.
- Strength map, blend and the Stage 1 thresholds are **unchanged** from before Stage 2A.

## The objects (dev asset bucket, prefix `episodes/addd05f8-…/raw-clips/51773057-…/`)

Keep all four. The two invalid cut-outs are evidence of the failure mode and are as
important as the good one.

| role | key | bytes | ETag |
|---|---|---|---|
| source fixture | `original.mp4` | 10,258,042 | `c068a925dd0a3bed9456b30b6e308665-2` |
| invalid Normal (pre-fix) | `cutout-20261213T161444278Z-jyqo.webm` | 5,564,584 | `dfe445a5be1e24d99fd6bb285487203d` |
| invalid Strong (pre-fix) | `cutout-20261213T162403556Z-ylpu.webm` | 5,564,584 | `a04e85f234817386bf52010270732d68` |
| **valid Normal (the baseline)** | `cutout-20261213T191511476Z-mf1m.webm` | **13,036,776** | `00f3785ef25073a09383066379e73c41` |

Clip `51773057-9212-4b7d-922b-13209178ab3d`, episode `addd05f8-0b80-43a9-a242-d6bcd9522154`
("D5B-20261207-STAGEB ep", draft). Source is 1080×1920, 8.41 s, h264.

**The source is 12 unique frames repeated 20×.** It therefore cannot test motion of any
kind. Treat every number below as a still-pose measurement.

## What the pipeline chose, and why

```
similarity (Normal/medium)   0.16          blend 0.08
safety bar = similarity + KEY_BLEND/2  =    0.200
sampled average (unguarded)  0x65A86F      chroma distance 0.0938   -> REFUSED
fallback used                0x00B140      chroma distance 0.2442
emitted: chromakey=color=0x00B140:similarity=0.16:blend=0.08,despill=type=green,format=yuva420p
```

`pickKeyColor` is deterministic for a given frame and similarity; re-running it on the
stored source reproduces this exactly.

## What is blend-dependent here, and what is not

This file records the baseline **as produced at `KEY_BLEND = 0.08`**. C5 changes
that constant to 0.0636, so read the figures below with this split in mind:

- **Chroma distances** (`0x00B140` = 0.2442 modelled / 0.232 measured, `0x65A86F`
  = 0.0938, and the rest) are properties of a colour. They do **not** change with
  the blend, and the guard's accept/refuse decisions on every colour measured so
  far are the same at either blend.
- **Opacity outcomes** — every alpha mean, solid/clear/partial share and
  neutral-patch figure in this file — were measured at blend 0.08 and **do**
  change. Under C5 the same frame gives: whole frame solid 3.97% -> 15.39%, the
  garment region 7.07% -> 100.00% fully opaque (mean 228.9 -> 255.0), head region
  solid 44.26% -> 60.33%, lower-left folds mean 15.0 -> 19.0 (still 0.00% fully
  opaque), cleared background 69.72% -> 69.63%.
- **The safety margin** is `KEY_BLEND / 2`, so it follows the blend from 0.04 to
  0.0318 on its own. That coupling is the point: the half-opacity bound survives
  a blend change without anyone editing a second number.

Strong is unaffected by the blend in either direction: `0x00B140`'s measured
distance (0.232) is below Strong's similarity (0.24), and once diff <= similarity
a pixel is fully transparent whatever the blend does above that point. Measured on
this fixture at Strong, 0.08 -> 0.0636 moves whole-frame mean alpha 0.84 -> 1.06.

## Alpha, measured — decode with `-c:v libvpx-vp9` BEFORE `-i`

Never use `format=yuva420p,alphaextract` to read alpha: it silently fabricates an
all-255 plane. Never judge validity from `pix_fmt` (a good file reads `yuv420p`); the
container tag is `alpha_mode=1`.

Six samples, Stage 1 functions, flag off (read directly from the stored object):

| frame | t (s) | solid % | clear % | mean | max |
|---|---|---|---|---|---|
| 1 | 0.701 | 8.86 | 77.63 | 40.9 | 255 |
| 2 | 2.102 | 9.47 | 77.07 | 42.5 | 255 |
| 3 | 3.504 | 8.88 | 77.59 | 41.0 | 255 |
| 4 | 4.905 | 9.50 | 77.00 | 42.5 | 255 |
| 5 | 6.306 | 8.83 | 77.62 | 40.9 | 255 |
| 6 | 7.708 | 9.54 | 76.94 | 42.5 | 255 |

**Stage 1 verdict: `valid` — 6 of 6 frames usable, most solid 9.54%, most see-through 77.63%.**

Full-resolution regional alpha, one frame at t=4.2 s (1080×1920 plane):

| region | mean | opaque % | clear % | partial % |
|---|---|---|---|---|
| whole frame | 41.9 | 3.98 | 69.75 | 26.28 |
| performer column (380–700 x, 300–1500 y) | 158.2 | 15.00 | 25.06 | 59.94 |
| lower-left floor folds | 15.0 | **0.00** | 66.04 | 33.96 |
| lower-right floor folds | 3.2 | **0.00** | 92.15 | 7.85 |

The compare-against for a *broken* result is the pre-fix cut-out: mean 0.0, solid 0.00%,
clear 100.00%, max 0, every frame.

## Colour fidelity, source → cut-out (same frame, same pixels)

| region | source RGB | cut-out RGB |
|---|---|---|
| face | 142.6, 123.8, 98.9 | 140.6, 117.9, 97.0 |
| white pyjama | 235.0, 234.2, 233.7 | 233.5, 231.4, 232.7 |

**What this table does and does not say.** It was taken with `format=rgb24`, which
discards the alpha plane, so it measures only the *colour* the cut-out carries where it
carries any. It shows no tint and no wash-out in the colour channels — true, and still
true. It says nothing whatever about **opacity**, and during Stage 2A I read it as though
it did. See the correction under Visual findings.

A raised-hand sample appeared desaturated but the sampling box was mostly backdrop, so
that measurement is confounded — **do not cite it**.

## Visual findings (confirmed by looking, not inferred from statistics)

Good, and unchallenged since: face and skin intact, no holes, no green cast; all five
fingers on both hands with the gaps between them keyed through; curls keep individual
strand detail with a soft falloff; nothing missing.

### Correction — the garment was NOT opaque (Stage 2B, 2026-12-13)

Stage 2A recorded the white pyjamas as "opaque and colour-true". **The first half of
that was wrong.** The controlled C5 comparison measured the same garment region on the
same frame and found the baseline at **mean alpha 228.9 with only 7.07% of pixels fully
opaque** — 92.93% of it partial, passing roughly a tenth of whatever sits behind it.
Over magenta the pyjamas visibly read **pink**: that was background bleeding through, not
the garment's own pink bow print as Stage 2A concluded.

Two things produced the wrong reading, and both are worth avoiding again:

- The judgement came from a composite over **blue**, where a 10% bleed into white is
  nearly invisible. Magenta exposes it immediately. **Check a pale garment against a
  saturated background, not a muted one.**
- The colour-fidelity table above was taken with alpha discarded, so "no tint" was a
  statement about colour that I extended to opacity, which it could not support.

Under C5 (`KEY_BLEND` 0.0636) the same region measures **mean alpha 255.0, 100.00% fully
opaque**, and the garment reads white over magenta — while the curls, strand detail,
finger separation and face recorded above are preserved unchanged.

Every measurement in this file stands as recorded; it is the Stage 2A *interpretation* of
the garment that is corrected here.

Defect: **backdrop fold ghosting in the lower third** — a faint veil at roughly 6%
opacity tracing the fold creases, with *zero* fully-opaque pixels. Visible against flat
colour, much less so over busy footage. Pre-existing; Stage 2A neither caused nor fixed it.

### Compositing method — use this one

An overlay without aligned timestamps emits only the background and will show a flat
frame for **any** input, which reads as "nothing was kept". Always:

```
[0:v]setpts=PTS-STARTPTS[bg];[1:v]setpts=PTS-STARTPTS,format=yuva420p[fg];[bg][fg]overlay=0:0:format=auto
```

and always run the known-bad object through the same command as a control. Here that
control produced 12,521 bytes (flat) against the baseline's 1,049,250 bytes.

## Timing baseline (2 vCPU Xeon 8259CL @ 2.50 GHz, ffmpeg 4.4.2, `-threads 2`)

Whole job 444 s for 8.4 s of 1080×1920. Measured splits on a local copy:

- decode only — **2.47 s**
- decode + full chromakey filter chain — **34.69 s** (so filtering ≈ **32 s**)
- VP9 alpha encode — **≈ 405 s, about 91% of the job** (by difference; corroborated by an
  earlier end-to-end filter+encode measurement of 438 s on the same box and source)

**A fast run is now a bad sign.** The broken all-transparent cut-out took ~71 s because
encoding an empty alpha plane is trivial. Length of encode tracks how much real content
survived.

## Open, and not addressed by Stage 2A

- **Strong is still broken.** At similarity 0.24 the bar is 0.28 and `0x00B140` scores
  0.2442, so the fallback does not clear it either; the fixture at Strong is still
  `invalid — nothing was kept anywhere`. A product decision, not a bug fix.
- Floor-fold residue (above).
- One fixture is not a corpus; motion, camera distance and hair movement are untested.
