/**
 * Phase A non-regression (Evoni, 2026-12-16, section 6): "This phase must not
 * intentionally change the visual output of existing processing."
 *
 * Diagnostics were added to rawClipsService, rawClipErrors and rawClipMedia.
 * Those are the files that build every ffmpeg command and make every key
 * decision, so the risk is not that the diagnostics are wrong - it is that
 * touching those files changed a command or a decision by accident. These
 * tests pin the arguments and the decisions as literals.
 *
 * The literals below were taken from the code at origin/main 69f47c0c, the
 * commit deployed to development, and compared against the modified code over
 * 200+ cases before being written down here. A difference in any of them is a
 * change to what ffmpeg does to Lala's footage, whatever the intent.
 *
 * Nothing here runs ffmpeg, touches a database or reads footage. The
 * "database" is a stub that records the SQL it was handed.
 */

const clips = require('../../../src/services/rawClipsService');
const diag = require('../../../src/services/rawClipDiagnostics');

const SCALE = "scale='if(gte(iw,ih),min(1920,iw),-2)':'if(gte(iw,ih),-2,min(1920,ih))'";
const ENCODER = [
  '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '30',
  '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1', '-threads', '2', '-auto-alt-ref', '0',
  '-c:a', 'libopus', '-b:a', '128k',
];
const RECONNECT = ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5', '-rw_timeout', '30000000'];

describe('the processing settings Phase A must not move', () => {
  test('are exactly the deployed values', () => {
    expect(clips.DEFAULT_KEY_COLOR).toBe('0x00B140');
    expect(clips.KEY_BLEND).toBe(0.0636);
    expect(clips.KEY_SAFETY_MARGIN).toBe(0.0318);
    expect(clips.KEY_MAX_FPS).toBe(30);
    expect(clips.KEY_PACE_SHARE).toBe(0.9);
    expect(clips.CHROMA_LIMITED_RANGE).toBeCloseTo(224 / 255, 10);
  });

  test('map each strength to the similarity it always has', () => {
    expect(clips.similarityFor('low')).toBe(0.1);
    expect(clips.similarityFor('medium')).toBe(0.16);
    expect(clips.similarityFor('high')).toBe(0.24);
    // An unknown strength falls back to Normal, as before.
    expect(clips.similarityFor('turbo')).toBe(0.16);
    expect(clips.similarityFor(undefined)).toBe(0.16);
  });
});

describe('unchanged ffmpeg argument generation', () => {
  test('the keying command at Normal, from a local file', () => {
    expect(clips.chromakeyArgs('/tmp/in.mp4', '/tmp/out.webm', { strength: 'medium' })).toEqual([
      '-hide_banner', '-y', '-i', '/tmp/in.mp4',
      '-vf', `${SCALE},chromakey=color=0x00B140:similarity=0.16:blend=0.0636,despill=type=green,format=yuva420p`,
      ...ENCODER, '/tmp/out.webm',
    ]);
  });

  test('the keying command at Gentle, with the 30 fps cap engaged', () => {
    expect(clips.chromakeyArgs('/tmp/in.mp4', '/tmp/out.webm', { strength: 'low', sourceFps: 60 })).toEqual([
      '-hide_banner', '-y', '-i', '/tmp/in.mp4',
      '-vf', `${SCALE},fps=30,chromakey=color=0x00B140:similarity=0.1:blend=0.0636,despill=type=green,format=yuva420p`,
      ...ENCODER, '/tmp/out.webm',
    ]);
  });

  test('the keying command at Strong, streamed, with a sampled colour', () => {
    expect(clips.chromakeyArgs('http://h/a.mp4', '/tmp/out.webm', { strength: 'high', color: '0x14BE50' })).toEqual([
      '-hide_banner', '-y', ...RECONNECT, '-i', 'http://h/a.mp4',
      '-vf', `${SCALE},chromakey=color=0x14BE50:similarity=0.24:blend=0.0636,despill=type=green,format=yuva420p`,
      ...ENCODER, '/tmp/out.webm',
    ]);
  });

  test('the fps cap engages only above 30.5, exactly as before', () => {
    const hasFps = (fps) => clips.chromakeyArgs('/tmp/in.mp4', '/tmp/o.webm', { sourceFps: fps })
      .join(' ').includes('fps=30,');
    expect([null, 23.976, 25, 29.97, 30, 30.5].map(hasFps)).toEqual([false, false, false, false, false, false]);
    expect([30.51, 50, 59.94, 60, 120].map(hasFps)).toEqual([true, true, true, true, true]);
  });

  test('the filter order is scale, fps, chromakey, despill, format', () => {
    // Not split on commas: the scale expression contains its own, inside
    // if(gte(iw,ih),...). Order is read from where each stage starts.
    const vf = clips.chromakeyArgs('/tmp/in.mp4', '/tmp/o.webm', { sourceFps: 60 })[5];
    const at = ['scale=', ',fps=30,', ',chromakey=', ',despill=type=green,', ',format=yuva420p']
      .map((stage) => vf.indexOf(stage));
    expect(at).not.toContain(-1);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(vf.endsWith(',format=yuva420p')).toBe(true);
  });

  test('the key-colour sample command', () => {
    expect(clips.sampleFrameArgs('/tmp/in.mp4')).toEqual([
      '-hide_banner', '-ss', '1', '-i', '/tmp/in.mp4', '-frames:v', '1',
      '-vf', 'scale=16:16', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1',
    ]);
    expect(clips.sampleFrameArgs('/tmp/in.mp4', 2, 8)).toEqual([
      '-hide_banner', '-ss', '2', '-i', '/tmp/in.mp4', '-frames:v', '1',
      '-vf', 'scale=8:8', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1',
    ]);
  });

  test('the alpha inspection command, still explicitly libvpx-vp9', () => {
    // The native vp9 decoder reports a fully opaque alpha plane; only
    // libvpx-vp9 reads the alpha out of BlockAdditional. Phase A reuses this
    // command and adds none of its own.
    expect(clips.cutoutAlphaArgs('/tmp/c.webm', 3)).toEqual([
      '-hide_banner', '-v', 'error', '-nostdin', '-ss', '3', '-c:v', 'libvpx-vp9', '-i', '/tmp/c.webm',
      '-vf', 'alphaextract,scale=160:320:force_original_aspect_ratio=decrease:flags=neighbor',
      '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1',
    ]);
  });

  test('the probe command and the network input options', () => {
    expect(clips.probeArgs('/tmp/in.mp4')).toEqual(['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '/tmp/in.mp4']);
    expect(clips.netInputArgs('/tmp/in.mp4')).toEqual([]);
    expect(clips.netInputArgs('http://h/a.mp4')).toEqual(RECONNECT);
    expect(clips.netInputArgs('https://h/a.mp4')).toEqual(RECONNECT);
  });

  test('every strength and input kind still produces the same command', () => {
    // A broad sweep, so a change nobody looked at cannot slip through the
    // handful of cases spelled out above.
    for (const strength of ['low', 'medium', 'high', 'unknown', undefined]) {
      for (const input of ['/tmp/in.mp4', 'https://h/a.mp4']) {
        for (const fps of [null, 24, 30, 60]) {
          const args = clips.chromakeyArgs(input, '/tmp/o.webm', { strength, sourceFps: fps });
          expect(args[0]).toBe('-hide_banner');
          expect(args[1]).toBe('-y');
          expect(args[args.length - 1]).toBe('/tmp/o.webm');
          expect(args.slice(-1 - ENCODER.length, -1)).toEqual(ENCODER);
          expect(args[args.indexOf('-vf') + 1]).toContain(`blend=${clips.KEY_BLEND}`);
          expect(args[args.indexOf('-vf') + 1]).toContain(`similarity=${clips.similarityFor(strength)}`);
        }
      }
    }
  });
});

describe('unchanged key-colour decisions', () => {
  const frame = (rgb, size = 16) => {
    const buf = Buffer.alloc(size * size * 3);
    for (let i = 0; i < size * size; i += 1) buf.set(rgb, i * 3);
    return buf;
  };

  test('a safe green is still accepted and a washed-out one still refused', () => {
    expect(clips.pickKeyColor(frame([20, 190, 80]), { similarity: 0.16 })).toBe('0x14BE50');
    expect(clips.pickKeyColor(frame([101, 159, 110]), { similarity: 0.16 })).toBe(clips.DEFAULT_KEY_COLOR);
    expect(clips.pickKeyColor(frame([128, 128, 128]), { similarity: 0.16 })).toBe(clips.DEFAULT_KEY_COLOR);
  });

  test('a size-only caller still gets the unguarded average', () => {
    expect(clips.pickKeyColor(frame([101, 159, 110]), 16)).toBe('0x659F6E');
    expect(clips.pickKeyColor(frame([101, 159, 110]))).toBe('0x659F6E');
  });

  test('the safety bound is unchanged at every strength', () => {
    const colours = ['0x00B140', '0x65A86F', '0x3BB143', '0x00FF00', '0x2E8B57', '0x14BE50', '0x619F6E'];
    const table = colours.map((c) => [0.1, 0.16, 0.24].map((s) => clips.keyColorIsSafe(c, s)));
    expect(table).toEqual([
      [true, true, false], // 0x00B140  d 0.2442 - the default, not safe at Strong
      [false, false, false], // 0x65A86F  d 0.0938
      [true, false, false], // 0x3BB143  d 0.1674
      [true, true, true], // 0x00FF00  d 0.3666 - pure green, safe everywhere
      [false, false, false], // 0x2E8B57  d 0.1285
      [true, true, false], // 0x14BE50  d 0.2345
      [false, false, false], // 0x619F6E  d 0.0862 - clip 51773057's sample
    ]);
  });

  test('an unreadable colour is still never treated as safe', () => {
    for (const bad of ['', null, 'green', '0x12']) {
      expect(clips.keyChromaDistance(bad)).toBe(0);
      expect(clips.keyColorIsSafe(bad, 0.1)).toBe(false);
    }
  });

  test('the pace guard still reaches the same verdicts', () => {
    // keyPaceVerdict(progressView(...), limitMs, totalSeconds). The matrix
    // below is the guard's whole behaviour over a 184.26 s recording - the
    // length of 4481.mp4, the clip it actually stopped three times.
    const LIMIT = 4 * 60 * 60 * 1000;
    const TOTAL = 184.26;
    const NOW = 1700000000000;
    const at = (elapsed, done) => {
      const view = clips.progressView({ startedAt: NOW - elapsed * 1000, doneSeconds: done, totalSeconds: TOTAL }, NOW);
      const verdict = clips.keyPaceVerdict(view, LIMIT, TOTAL);
      return [elapsed, String(done), view.percent, view.eta_seconds, verdict.stop, verdict.projectedSeconds];
    };
    const matrix = [];
    for (const elapsed of [60, 299, 300, 600, 1800]) {
      for (const done of [null, 0, 0.5, 4.2, 60, 180]) matrix.push(at(elapsed, done));
    }
    expect(matrix).toEqual([
      // before KEY_PACE_MIN_SECONDS (300 s) the pace is not trusted at all
      [60, 'null', null, null, false, null],
      [60, '0', 0, null, false, null],
      [60, '0.5', 0, null, false, null],
      [60, '4.2', 2, 2572, false, 2632],
      [60, '60', 32, 124, false, 184],
      [60, '180', 97, 1, false, 61],
      [299, 'null', null, null, false, null],
      [299, '0', 0, null, false, null],
      [299, '0.5', 0, null, false, null],
      [299, '4.2', 2, 12819, false, 13118], // one second short: still running
      [299, '60', 32, 619, false, 918],
      [299, '180', 97, 7, false, 306],
      // at 300 s the projection bites: 4.2 s of 184.26 projects to 13161 s,
      // past the 12960 s budget though inside the 14400 s limit. This row is
      // 4481.mp4's case.
      [300, 'null', null, null, false, null],
      [300, '0', 0, null, false, null],
      [300, '0.5', 0, null, false, null],
      [300, '4.2', 2, 12861, true, 13161],
      [300, '60', 32, 621, false, 921],
      [300, '180', 97, 7, false, 307],
      // at KEY_NO_PROGRESS_SECONDS (600 s) a run that has reported nothing
      // stops with no projection at all - a stall, not a slow run
      [600, 'null', null, null, true, null],
      [600, '0', 0, null, true, null],
      [600, '0.5', 0, null, true, null],
      [600, '4.2', 2, 25723, true, 26323],
      [600, '60', 32, 1243, false, 1843],
      [600, '180', 97, 14, false, 614],
      [1800, 'null', null, null, true, null],
      [1800, '0', 0, null, true, null],
      [1800, '0.5', 0, null, true, null],
      [1800, '4.2', 2, 77169, true, 78969],
      [1800, '60', 32, 3728, false, 5528],
      [1800, '180', 97, 43, false, 1843],
    ]);
  });

  test('the guard thresholds themselves are unchanged', () => {
    expect(clips.KEY_PACE_MIN_SECONDS).toBe(300);
    expect(clips.KEY_NO_PROGRESS_SECONDS).toBe(600);
    expect(clips.KEY_PACE_SHARE).toBe(0.9);
  });
});

describe('the diagnostics column is additive', () => {
  // The three additive columns already in this service are read through
  // to_jsonb(row) so a row from a database without the column simply has no
  // key, and shapeRow leaves the field out. key_diagnostics is the fourth.
  const shape = (row) => clips.shapeRow(row);

  test('a row from before the migration carries no diagnostics field at all', () => {
    const out = shape({ id: 'c1', key_status: 'done' });
    expect(out).not.toHaveProperty('key_diagnostics');
    expect(out).not.toHaveProperty('has_key_diagnostics');
    expect(out.key_status).toBe('done');
  });

  test('a clip keyed before Phase A reads as null, which is not a problem', () => {
    const out = shape({ id: 'c1', key_status: 'done', has_key_diagnostics: true, key_diagnostics: null });
    expect(out.key_diagnostics).toBeNull();
    expect(out).not.toHaveProperty('has_key_diagnostics');
  });

  test('a stored record comes back as it was written', () => {
    const record = diag.buildKeyDiagnostics({ attemptId: 'a1', selectedKeyColor: '0x00B140', termination: 'completed' });
    const out = shape({ id: 'c1', has_key_diagnostics: true, key_diagnostics: record });
    expect(out.key_diagnostics).toEqual(record);
  });

  test('an array or a scalar in the column is dropped, not passed on', () => {
    // Data this code did not write. Reading it as a record would put unchecked
    // values in front of a person as measurements.
    for (const bad of [[1, 2], 'text', 42, true]) {
      expect(shape({ id: 'c1', has_key_diagnostics: true, key_diagnostics: bad }).key_diagnostics).toBeNull();
    }
  });

  test('the column is never part of what a browser is given as media', () => {
    const names = clips.MEDIA_REFERENCES.flatMap((m) => [m.url, m.key, m.unavailable]);
    expect(names).not.toContain('key_diagnostics');
    expect(clips.MEDIA_REFERENCES).toHaveLength(3);
  });

  test('the missing-column message says the cut-out itself is safe', () => {
    expect(clips.DIAGNOSTICS_MISSING).toMatch(/cut-out itself is saved/);
    expect(clips.DIAGNOSTICS_MISSING).toMatch(/20261216120000/);
  });
});

describe('writing diagnostics never endangers the job state', () => {
  // A stub database: records each statement, answers with whatever is queued.
  const stubDb = (answers) => {
    const seen = [];
    return {
      seen,
      query: async (sql, opts) => {
        seen.push({ sql, replacements: opts && opts.replacements });
        const next = answers.shift();
        if (next instanceof Error) throw next;
        return next;
      },
    };
  };
  const row = (extra = {}) => ({ id: 'c1', key_status: 'done', has_key_diagnostics: true, key_diagnostics: null, ...extra });
  const record = () => diag.buildKeyDiagnostics({ attemptId: 'a1', termination: 'completed' });

  test('the state write and the diagnostics write are separate statements', async () => {
    const db = stubDb([[[row()]], [[{ id: 'c1' }]]]);
    const out = await clips.setKeyState(db, 'c1', 'done', { cutoutKey: 'k', cutoutUrl: 'u', diagnostics: record() });
    expect(db.seen).toHaveLength(2);
    expect(db.seen[0].sql).toMatch(/key_status = :status/);
    expect(db.seen[1].sql).toMatch(/key_diagnostics = CAST\(:diag AS JSONB\)/);
    expect(out.key_diagnostics.attempt_id).toBe('a1');
  });

  test('both statements are scoped to one clip and skip deleted rows', async () => {
    const db = stubDb([[[row()]], [[{ id: 'c1' }]]]);
    await clips.setKeyState(db, 'c1', 'done', { cutoutKey: 'k', cutoutUrl: 'u', diagnostics: record() });
    for (const { sql, replacements } of db.seen) {
      expect(sql).toMatch(/WHERE id = :clipId AND deleted_at IS NULL/);
      expect(replacements.clipId).toBe('c1');
    }
  });

  test('a failed diagnostics write leaves a successful job successful', async () => {
    // The case that matters most: the migration has not run, so the second
    // statement raises undefined_column. The cut-out is still done.
    const boom = Object.assign(new Error('column "key_diagnostics" does not exist'), { code: '42703' });
    const db = stubDb([[[row()]], boom]);
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const out = await clips.setKeyState(db, 'c1', 'done', { cutoutKey: 'k', cutoutUrl: 'u', diagnostics: record() });
    spy.mockRestore();
    expect(out).not.toBeNull();
    expect(out.key_status).toBe('done');
    // Nothing is reflected back that the database did not take.
    expect(out.key_diagnostics).toBeNull();
  });

  test('a failed diagnostics write leaves a failed job failed, with its message', async () => {
    const boom = new Error('nope');
    const db = stubDb([[[row({ key_status: 'failed', key_error: 'The video tool failed.' })]], boom]);
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const out = await clips.setKeyState(db, 'c1', 'failed', { error: 'The video tool failed.', diagnostics: record() });
    spy.mockRestore();
    expect(out.key_status).toBe('failed');
    expect(out.key_error).toBe('The video tool failed.');
  });

  test('no diagnostics means no second statement at all', async () => {
    const db = stubDb([[[row()]]]);
    await clips.setKeyState(db, 'c1', 'done', { cutoutKey: 'k', cutoutUrl: 'u' });
    expect(db.seen).toHaveLength(1);
  });

  test('a non-record is refused before any statement is sent', async () => {
    for (const bad of [[1, 2], 'text', 42]) {
      const db = stubDb([]);
      expect(await clips.setKeyDiagnostics(db, 'c1', bad)).toBe(false);
      expect(db.seen).toHaveLength(0);
    }
  });

  test('an older attempt cannot write over a newer attempt\u2019s record', async () => {
    // The guard is key_started_at: setKeyState('processing') stamps it, and
    // the write lands only while the row still carries the value this attempt
    // claimed it with. A newer attempt has stamped a different one, so the
    // older write matches no row and takes nothing.
    const db = stubDb([[[row()]], [[]]]);
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const out = await clips.setKeyState(db, 'c1', 'done', {
      cutoutKey: 'k', cutoutUrl: 'u', diagnostics: record(), attemptStartedAt: '2026-12-16T10:00:00.000Z',
    });
    spy.mockRestore();
    expect(db.seen[1].sql).toMatch(/key_started_at IS NOT DISTINCT FROM/);
    expect(db.seen[1].replacements.startedAt).toBe('2026-12-16T10:00:00.000Z');
    // Nothing was stored, so nothing is reflected back as though it had been.
    expect(out.key_diagnostics).toBeNull();
    expect(out.key_status).toBe('done');
  });

  test('the guard never blocks the attempt that owns the row', async () => {
    const db = stubDb([[[row()]], [[{ id: 'c1' }]]]);
    const out = await clips.setKeyState(db, 'c1', 'done', {
      cutoutKey: 'k', cutoutUrl: 'u', diagnostics: record(), attemptStartedAt: '2026-12-16T10:00:00.000Z',
    });
    expect(out.key_diagnostics.attempt_id).toBe('a1');
  });

  test('a caller that never reached the processing row still writes', async () => {
    // Nothing claimed the clip, so there is no newer attempt to collide with.
    const db = stubDb([[[row()]], [[{ id: 'c1' }]]]);
    await clips.setKeyState(db, 'c1', 'failed', { error: 'x', diagnostics: record() });
    expect(db.seen[1].replacements.startedAt).toBeNull();
  });

  test('a soft-deleted clip takes no diagnostics', async () => {
    // deleted_at IS NULL is on both statements, so a clip deleted while its
    // job ran matches neither.
    const db = stubDb([[[]], [[]]]);
    const out = await clips.setKeyState(db, 'c1', 'done', { cutoutKey: 'k', cutoutUrl: 'u', diagnostics: record() });
    expect(out).toBeNull();
    // The state write found no row, so no diagnostics write is even attempted.
    expect(db.seen).toHaveLength(1);
    expect(db.seen[0].sql).toMatch(/deleted_at IS NULL/);
  });

  test('a diagnostics write is never retried, so it cannot land late', async () => {
    const db = stubDb([[[row()]], [[]]]);
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    await clips.setKeyState(db, 'c1', 'done', {
      cutoutKey: 'k', cutoutUrl: 'u', diagnostics: record(), attemptStartedAt: '2026-12-16T10:00:00.000Z',
    });
    spy.mockRestore();
    expect(db.seen).toHaveLength(2);
  });

  test('the stored JSON carries no link, token or storage path', async () => {
    const db = stubDb([[[row()]], [[{ id: 'c1' }]]]);
    const built = diag.buildKeyDiagnostics({
      attemptId: 'a1', termination: diag.TERMINATION.SOURCE_ACCESS_FAILURE,
      detail: `could not read ${`htt${'ps://'}`}b.s3.amazonaws.com/episodes/aaaaaaaa-bbbb/raw-clips/x/original.mp4?X-Amz-Sig${'nature'}=abc`,
      recipe: diag.recipeOf(clips.chromakeyArgs('/tmp/in.mp4', '/tmp/o.webm', {}), { input: '/tmp/in.mp4', output: '/tmp/o.webm' }),
    });
    await clips.setKeyState(db, 'c1', 'failed', { error: 'x', diagnostics: built });
    const json = db.seen[1].replacements.diag;
    for (const forbidden of ['amazonaws', 'X-Amz', 'episodes/', 'raw-clips', '/tmp/']) {
      expect(json).not.toContain(forbidden);
    }
    expect(JSON.parse(json).detail).toContain('[redacted]');
  });
});
