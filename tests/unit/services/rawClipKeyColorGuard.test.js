/**
 * Stage 2A (Evoni, 2026-12-13): the key-colour safety guard.
 *
 * Phase B keyed an approved 1080x1920 green-screen fixture on dev and the
 * cut-out came back entirely transparent - the performer erased - while the UI
 * reported "Background removed". The cause was not the encoder: the pre-encode
 * matte already measured alpha 0 everywhere. pickKeyColor had sampled
 * 0x65A86F, a washed-out green whose own chroma sits only 0.0938 from neutral,
 * and chromakey keys out every pixel closer to the key than `similarity`, so
 * at Normal (0.16) the white pyjamas, skin and grey floor all went
 * transparent.
 *
 * The numbers below were measured against ffmpeg 4.4.2 by keying a solid
 * neutral patch (0x808080, whose chroma is exactly neutral in any matrix) and
 * finding the similarity at which it flips to fully transparent. That flip IS
 * the key colour's own chroma distance.
 */

const clips = require('../../../src/services/rawClipsService');

// An all-one-colour frame: pickKeyColor only reads the edge, so this is enough.
const frame = (rgb, size = 16) => {
  const buf = Buffer.alloc(size * size * 3);
  for (let i = 0; i < size * size; i += 1) buf.set(rgb, i * 3);
  return buf;
};
const rgbOf = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(2 + i, 4 + i), 16));

// colour     -> distance measured from ffmpeg 4.4.2 (see the header)
const MEASURED = {
  '0x00B140': 0.232, // the default; proven good in Phase B at Normal
  '0x65A86F': 0.094, // the colour that erased the performer
  '0x3BB143': 0.170,
  '0x00FF00': 0.378,
  '0x2E8B57': 0.120,
};

describe('key colour safety: the chroma model', () => {
  test('matches what ffmpeg actually does, within 0.013 on every measured colour', () => {
    for (const [color, measured] of Object.entries(MEASURED)) {
      const modelled = clips.keyChromaDistance(color);
      expect(Math.abs(modelled - measured)).toBeLessThan(0.013);
    }
  });

  test('the margin is half the blend the filter uses', () => {
    // C5 (2026-12-13) narrowed the blend to keep white clothing fully opaque.
    // These two move together ON PURPOSE: the margin is derived, not written
    // down, so the half-opacity bound below survives the change. Updating
    // either number alone is a mistake.
    expect(clips.KEY_BLEND).toBe(0.0636);
    expect(clips.KEY_SAFETY_MARGIN).toBe(0.0318);
    // The bound is where a perfectly neutral pixel keeps half its opacity:
    // alpha = (diff - similarity) / blend, so alpha >= 0.5 at similarity + blend/2.
    expect(clips.KEY_SAFETY_MARGIN).toBe(clips.KEY_BLEND / 2);
  });

  test('anything unreadable is treated as unsafe, never as safe', () => {
    for (const bad of [null, undefined, '', 'green', '0xGGGGGG', '0x00B14', 123]) {
      expect(clips.keyChromaDistance(bad)).toBe(0);
      expect(clips.keyColorIsSafe(bad, 0.16)).toBe(false);
    }
    expect(clips.keyColorIsSafe('0x00B140', NaN)).toBe(false);
  });
});

describe('the verified failure', () => {
  const FAILED = '0x65A86F';

  test('0x65A86F at Normal (0.16) is refused and chroma-key green is used', () => {
    expect(clips.pickKeyColor(frame(rgbOf(FAILED)), { similarity: 0.16 })).toBe(clips.DEFAULT_KEY_COLOR);
    expect(clips.DEFAULT_KEY_COLOR).toBe('0x00B140');
  });

  test('it is refused at every strength - Gentle would have erased her too', () => {
    // Measured: a neutral patch keyed on 0x65A86F comes out alpha 0 at 0.10,
    // 0.16 and 0.24 alike, because 0.0938 is below even the lowest similarity.
    for (const strength of clips.KEY_STRENGTHS) {
      const similarity = clips.similarityFor(strength);
      expect(clips.keyColorIsSafe(FAILED, similarity)).toBe(false);
      expect(clips.pickKeyColor(frame(rgbOf(FAILED)), { similarity })).toBe(clips.DEFAULT_KEY_COLOR);
    }
  });

  test('the fallback is deterministic: the same frame and strength always agree', () => {
    const f = frame(rgbOf(FAILED));
    const answers = new Set(Array.from({ length: 20 }, () => clips.pickKeyColor(f, { similarity: 0.16 })));
    expect([...answers]).toEqual([clips.DEFAULT_KEY_COLOR]);
  });

  test('the colour the pipeline would otherwise have used is itself safe at Normal', () => {
    // Phase B measured this directly: keying the same fixture on 0x00B140 gave
    // solid 9.28% / clear 76.90%, a healthy matte, where 0x65A86F gave alpha 0.
    expect(clips.keyColorIsSafe(clips.DEFAULT_KEY_COLOR, clips.similarityFor('medium'))).toBe(true);
    expect(clips.keyColorIsSafe(clips.DEFAULT_KEY_COLOR, clips.similarityFor('low'))).toBe(true);
  });
});

describe('legitimate samples are still used', () => {
  test('a clearly saturated green keeps its own sampled colour at Normal', () => {
    const picked = clips.pickKeyColor(frame([0x0A, 0xB4, 0x46]), { similarity: 0.16 });
    expect(picked).toBe('0x0AB446');
    expect(picked).not.toBe(clips.DEFAULT_KEY_COLOR);
  });

  test('a vivid green is accepted at every strength', () => {
    for (const strength of clips.KEY_STRENGTHS) {
      expect(clips.pickKeyColor(frame([0, 255, 0]), { similarity: clips.similarityFor(strength) })).toBe('0x00FF00');
    }
  });

  test('the guard is not a blanket fallback: it accepts and refuses by strength', () => {
    // 0x3BB143 (0.167) clears Gentle's bar of 0.14 but not Normal's 0.20.
    expect(clips.pickKeyColor(frame([0x3B, 0xB1, 0x43]), { similarity: 0.1 })).toBe('0x3BB143');
    expect(clips.pickKeyColor(frame([0x3B, 0xB1, 0x43]), { similarity: 0.16 })).toBe(clips.DEFAULT_KEY_COLOR);
  });

  test('a stricter strength never accepts what a looser one refused', () => {
    for (const color of Object.keys(MEASURED)) {
      const atLow = clips.keyColorIsSafe(color, clips.similarityFor('low'));
      const atMedium = clips.keyColorIsSafe(color, clips.similarityFor('medium'));
      const atHigh = clips.keyColorIsSafe(color, clips.similarityFor('high'));
      if (!atLow) expect(atMedium).toBe(false);
      if (!atMedium) expect(atHigh).toBe(false);
    }
  });
});

describe('edge cases the sampler meets', () => {
  test('a pale background is refused', () => {
    // Pale green-grey: green-dominant enough to sample, far too close to neutral.
    expect(clips.pickKeyColor(frame([200, 235, 205]), { similarity: 0.16 })).toBe(clips.DEFAULT_KEY_COLOR);
  });

  test('a poorly lit green is refused rather than used', () => {
    expect(clips.pickKeyColor(frame([0x2E, 0x8B, 0x57]), { similarity: 0.16 })).toBe(clips.DEFAULT_KEY_COLOR);
  });

  test('non-green footage still falls back, as it always did', () => {
    expect(clips.pickKeyColor(frame([240, 240, 240]), { similarity: 0.16 })).toBe(clips.DEFAULT_KEY_COLOR);
    expect(clips.pickKeyColor(frame([61, 55, 56]), { similarity: 0.16 })).toBe(clips.DEFAULT_KEY_COLOR);
    expect(clips.pickKeyColor(Buffer.alloc(10), { similarity: 0.16 })).toBe(clips.DEFAULT_KEY_COLOR);
  });

  test('a mixed edge: too little green to sample still falls back', () => {
    const size = 16;
    const buf = Buffer.alloc(size * size * 3);
    let greens = 0;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const onEdge = y === 0 || y === size - 1 || x === 0 || x === size - 1;
        const green = onEdge && greens < 10;
        if (green) greens += 1;
        buf.set(green ? [0, 177, 64] : [120, 120, 120], (y * size + x) * 3);
      }
    }
    expect(clips.pickKeyColor(buf, { similarity: 0.16 })).toBe(clips.DEFAULT_KEY_COLOR);
  });
});

describe('nothing else moved', () => {
  test('a caller that passes no similarity gets the raw average, as before', () => {
    expect(clips.pickKeyColor(frame([0x65, 0xA8, 0x6F]))).toBe('0x65A86F');
    expect(clips.pickKeyColor(frame([59, 177, 67]), 16)).toBe('0x3BB143');
  });

  test('strength still maps to the same similarity, and blend is untouched', () => {
    expect(clips.STRENGTH_SIMILARITY).toEqual({ low: 0.1, medium: 0.16, high: 0.24 });
    expect(clips.similarityFor('low')).toBe(0.1);
    expect(clips.similarityFor('medium')).toBe(0.16);
    expect(clips.similarityFor('high')).toBe(0.24);
    expect(clips.similarityFor('nonsense')).toBe(0.16);
    for (const [strength, similarity] of [['low', 0.1], ['medium', 0.16], ['high', 0.24]]) {
      const args = clips.chromakeyArgs('in.mp4', 'out.webm', { strength });
      const vf = args[args.indexOf('-vf') + 1];
      expect(vf).toContain(`similarity=${similarity}`);
      expect(vf).toContain('blend=0.0636');
      expect(vf).toContain('despill=type=green');
      expect(vf).toContain('format=yuva420p');
    }
  });

  test('the alpha sampler still forces the libvpx-vp9 decoder before the input', () => {
    const args = clips.cutoutAlphaArgs('cutout.webm', 1);
    expect(args.indexOf('libvpx-vp9')).toBeGreaterThan(-1);
    expect(args.indexOf('libvpx-vp9')).toBeLessThan(args.indexOf('-i'));
    expect(args.join(' ')).not.toContain('format=yuva420p');
  });

  test('Stage 1 thresholds are untouched', () => {
    expect(clips.ALPHA_SOLID_AT_LEAST).toBe(250);
    expect(clips.ALPHA_CLEAR_AT_MOST).toBe(2);
    expect(clips.ALPHA_MIN_SOLID_SHARE).toBe(0.001);
    expect(clips.ALPHA_MIN_CLEAR_SHARE).toBe(0.05);
    expect(clips.ALPHA_MIN_PASSING_FRAMES).toBe(0.7);
  });
});

describe('what the guard does NOT promise at Strong', () => {
  // Chroma DISTANCES are properties of a colour and do not depend on the
  // blend. The OPACITIES below do, and were measured on a neutral patch
  // (0x808080) with ffmpeg 4.4.2 at the pre-C5 blend of 0.08:
  //   0x00B140  Gentle alpha 254   Normal alpha 223   Strong alpha 0
  //   0x65A86F  Gentle alpha   0   Normal alpha   0   Strong alpha 0
  // and on the fixture that failed, Strong keyed on 0x00B140 is still
  // "invalid - nothing was kept anywhere".
  //
  // C5 does not change any of that. 0x00B140's measured distance is 0.232,
  // below Strong's similarity of 0.24, so a neutral pixel is fully
  // transparent at Strong for ANY blend - blend only scales the ramp above
  // similarity. Re-measured on the fixture at Strong, 0.08 -> 0.0636 moves
  // whole-frame mean alpha 0.84 -> 1.06 and the garment 0.30 -> 0.38.

  test('the fallback is NOT held to the bar, and at Strong it does not clear it', () => {
    expect(clips.keyColorIsSafe(clips.DEFAULT_KEY_COLOR, clips.similarityFor('high'))).toBe(false);
    // ...yet it is still what pickKeyColor returns, because it is the colour the
    // pipeline has always used and there is no third option to reach for.
    expect(clips.pickKeyColor(frame(rgbOf('0x65A86F')), { similarity: clips.similarityFor('high') }))
      .toBe(clips.DEFAULT_KEY_COLOR);
  });

  test('at Strong neither the sampled colour nor the fallback satisfies the requirement', () => {
    const atHigh = clips.similarityFor('high');
    expect(clips.keyColorIsSafe('0x65A86F', atHigh)).toBe(false);
    expect(clips.keyColorIsSafe(clips.DEFAULT_KEY_COLOR, atHigh)).toBe(false);
  });

  test('the fallback IS decisively safer at Gentle and Normal, where this guard earns its keep', () => {
    for (const strength of ['low', 'medium']) {
      const similarity = clips.similarityFor(strength);
      expect(clips.keyColorIsSafe(clips.DEFAULT_KEY_COLOR, similarity)).toBe(true);
      expect(clips.keyColorIsSafe('0x65A86F', similarity)).toBe(false);
      expect(clips.keyChromaDistance(clips.DEFAULT_KEY_COLOR))
        .toBeGreaterThan(clips.keyChromaDistance('0x65A86F'));
    }
  });

  test('the fallback is never closer to neutral than the sample it replaced', () => {
    // If this ever failed, the guard would be swapping a colour for a worse one.
    for (const color of Object.keys(MEASURED)) {
      for (const strength of clips.KEY_STRENGTHS) {
        const similarity = clips.similarityFor(strength);
        if (clips.keyColorIsSafe(color, similarity)) continue;
        if (color === clips.DEFAULT_KEY_COLOR) continue;
        expect(clips.keyChromaDistance(clips.DEFAULT_KEY_COLOR))
          .toBeGreaterThan(clips.keyChromaDistance(color));
      }
    }
  });
});
