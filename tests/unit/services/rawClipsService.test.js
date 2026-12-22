/**
 * Raw clips (episode_raw_clips; Evoni, 2026-10-17): validation, the SQL the
 * service sends, and the pure green-removal pieces (key colour, ffmpeg
 * arguments, ffprobe reading). No database: sequelize.query is mocked.
 */

const crypto = require('crypto');
const clips = require('../../../src/services/rawClipsService');
// A1.3-0 (C1): the attach reads the upload's own row first (none here), then
// the episode's deleted_at (live here), then inserts.
const attachDefault = (sql) => {
  if (/FROM episode_raw_clips WHERE id = :id/.test(sql)) return [[]];
  if (/SELECT deleted_at FROM episodes/.test(sql)) return [[{ deleted_at: null }]];
  return [[{ id: 'ep' }]];
};

const seq = (...results) => {
  const query = jest.fn();
  results.forEach((r) => query.mockResolvedValueOnce(r));
  return { query };
};

describe('readFields', () => {
  test('accepts the three performers and drops guest_name for non-guests', () => {
    expect(clips.readFields({ performer: 'guest', guest_name: '  Sage  ' }, { requirePerformer: true }))
      .toEqual({ performer: 'guest', guest_name: 'Sage' });
    expect(clips.readFields({ performer: 'lala', guest_name: 'Sage' }, { requirePerformer: true }))
      .toEqual({ performer: 'lala', guest_name: null });
    expect(clips.readFields({ performer: 'justawoman' }, { requirePerformer: true })).toEqual({ performer: 'justawoman', guest_name: null });
  });

  test('rejects an unknown or missing performer with a 400', () => {
    expect(() => clips.readFields({ performer: 'host' })).toThrow(clips.RawClipError);
    expect(() => clips.readFields({}, { requirePerformer: true })).toThrow(/performer must be one of lala, justawoman, guest/);
  });

  test('beat_number links a scene 1-14; null or empty unlinks; anything else is a 400', () => {
    expect(clips.readFields({ beat_number: '7' })).toEqual({ beat_number: 7 });
    expect(clips.readFields({ beat_number: null })).toEqual({ beat_number: null });
    expect(clips.readFields({ beat_number: '' })).toEqual({ beat_number: null });
    expect(() => clips.readFields({ beat_number: 15 })).toThrow(/beat_number must be a whole number from 1 to 14/);
    expect(() => clips.readFields({ beat_number: 2.5 })).toThrow(clips.RawClipError);
  });

  test('label is trimmed and capped at 200', () => {
    expect(clips.readFields({ label: ` ${'x'.repeat(250)} ` }).label).toHaveLength(200);
    expect(clips.readFields({ label: '   ' }).label).toBeNull();
  });
});

describe('take fields: is_favorite and start_line (Teleprompter batch 2)', () => {
  test('readFields: is_favorite is a boolean; start_line a whole number from 0, or null', () => {
    expect(clips.readFields({ is_favorite: true })).toEqual({ is_favorite: true });
    expect(clips.readFields({ is_favorite: 'false' })).toEqual({ is_favorite: false });
    expect(() => clips.readFields({ is_favorite: 'yes' })).toThrow(/is_favorite must be true or false/);
    expect(clips.readFields({ start_line: 0 })).toEqual({ start_line: 0 });
    expect(clips.readFields({ start_line: '4' })).toEqual({ start_line: 4 });
    expect(clips.readFields({ start_line: null })).toEqual({ start_line: null });
    expect(() => clips.readFields({ start_line: -1 })).toThrow(/start_line must be a whole number from 0/);
    expect(() => clips.readFields({ start_line: 1.5 })).toThrow(clips.RawClipError);
  });

  test('shapeRow sends the fields only when the columns exist, never has_take_fields', () => {
    expect(clips.shapeRow({ id: 'c1', is_favorite: null, start_line: null, has_take_fields: false })).toEqual({ id: 'c1' });
    expect(clips.shapeRow({ id: 'c1', is_favorite: true, start_line: '3', has_take_fields: true })).toEqual({ id: 'c1', is_favorite: true, start_line: 3 });
    expect(clips.shapeRow({ id: 'c1', is_favorite: false, start_line: null, has_take_fields: true })).toEqual({ id: 'c1', is_favorite: false, start_line: null });
    expect(clips.shapeRow(undefined)).toBeUndefined();
  });

  test('listing reads the fields through to_jsonb, so it works before the migration', async () => {
    const s = seq([[]], [[{ id: 'c1', has_take_fields: false, is_favorite: null, start_line: null }, { id: 'c2', has_take_fields: true, is_favorite: true, start_line: 2 }]]);
    await expect(clips.listClips(s, 'ep')).resolves.toEqual([{ id: 'c1' }, { id: 'c2', is_favorite: true, start_line: 2 }]);
    expect(s.query.mock.calls[1][0]).toMatch(/to_jsonb\(episode_raw_clips\) -> 'is_favorite' AS is_favorite/);
  });

  test('starring a take un-stars the other takes of its beat, in one transaction', async () => {
    const query = jest.fn()
      .mockResolvedValueOnce([[{ id: 'c2', beat_number: 8, is_favorite: true, start_line: null, has_take_fields: true }]])
      .mockResolvedValueOnce([[], 1]);
    const transaction = jest.fn(async (fn) => fn('tx'));
    const row = await clips.updateClip({ query, transaction }, 'ep', 'c2', { is_favorite: true });
    expect(row).toEqual({ id: 'c2', beat_number: 8, is_favorite: true, start_line: null });
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toMatch(/SET is_favorite = :is_favorite, updated_at = NOW\(\)/);
    expect(query.mock.calls[0][1].transaction).toBe('tx');
    const [unstar, opts] = query.mock.calls[1];
    expect(unstar).toMatch(/SET is_favorite = false/);
    expect(unstar).toMatch(/beat_number = :beat AND id <> :clipId/);
    expect(opts).toMatchObject({ replacements: { episodeId: 'ep', clipId: 'c2', beat: 8 }, transaction: 'tx' });
  });

  test('un-starring, or starring a take with no beat, touches only that take', async () => {
    const query = jest.fn().mockResolvedValue([[{ id: 'c2', beat_number: null, has_take_fields: true, is_favorite: true, start_line: null }]]);
    const transaction = jest.fn(async (fn) => fn('tx'));
    await clips.updateClip({ query, transaction }, 'ep', 'c2', { is_favorite: true });
    expect(query).toHaveBeenCalledTimes(1);
    await clips.updateClip({ query, transaction }, 'ep', 'c2', { is_favorite: false, start_line: 3 });
    expect(query).toHaveBeenCalledTimes(2);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[1][0]).toMatch(/SET is_favorite = :is_favorite, start_line = :start_line/);
  });

  test('before the migration, a PATCH of the fields is a 409 with a plain message (and is logged)', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const pgErr = Object.assign(new Error('column "start_line" of relation "episode_raw_clips" does not exist'), { original: { code: '42703', message: 'column "start_line" of relation "episode_raw_clips" does not exist' } });
    const query = jest.fn().mockRejectedValue(pgErr);
    await expect(clips.updateClip({ query, transaction: async (fn) => fn('tx') }, 'ep', 'c1', { start_line: 2 }))
      .rejects.toMatchObject({ status: 409, message: clips.TAKE_FIELDS_MISSING });
    await expect(clips.updateClip({ query, transaction: async (fn) => fn('tx') }, 'ep', 'c1', { is_favorite: true }))
      .rejects.toBeInstanceOf(clips.RawClipError);
    const other = new Error('connection reset');
    await expect(clips.updateClip({ query: jest.fn().mockRejectedValue(other) }, 'ep', 'c1', { label: 'x' })).rejects.toBe(other);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('beat_marks: a full-episode take\'s beat markers (Record whole episode, 2026-10-23)', () => {
  test('readFields: a list of { beat 1-14, t 0-36000 }, sorted by time, t to one decimal; null clears', () => {
    expect(clips.readFields({ beat_marks: [{ beat: 3, t: 90.04 }, { beat: 1, t: 0 }, { beat: 2, t: 41.26 }] }))
      .toEqual({ beat_marks: [{ beat: 1, t: 0 }, { beat: 2, t: 41.3 }, { beat: 3, t: 90 }] });
    expect(clips.readFields({ beat_marks: [] })).toEqual({ beat_marks: [] });
    expect(clips.readFields({ beat_marks: null })).toEqual({ beat_marks: null });
    // As a multipart form sends it: JSON text, numbers as strings.
    expect(clips.readFields({ beat_marks: '[{"beat":"14","t":"36000"}]' })).toEqual({ beat_marks: [{ beat: 14, t: 36000 }] });
  });

  test('readFields: anything else is a 400', () => {
    const bad = [
      'not json', 5, { beat: 1, t: 0 }, [null], [[1, 0]], [{ beat: 0, t: 1 }], [{ beat: 15, t: 1 }], [{ beat: 2.5, t: 1 }],
      [{ beat: 1 }], [{ beat: 1, t: -0.1 }], [{ beat: 1, t: 36000.1 }], [{ beat: 1, t: 'soon' }], [{ beat: 1, t: Infinity }],
      [{ beat: 1, t: 0 }, { beat: 1, t: 5 }],
      Array.from({ length: 31 }, (_, i) => ({ beat: (i % 14) + 1, t: i })),
    ];
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    bad.forEach((v) => {
      expect(() => clips.readFields({ beat_marks: v })).toThrow(clips.RawClipError);
      try { clips.readFields({ beat_marks: v }); } catch (err) { expect(err.status).toBe(400); }
    });
    spy.mockRestore();
    expect(clips.MAX_BEAT_MARKS).toBe(30);
  });

  test('shapeRow sends beat_marks only when its column exists, never has_beat_marks', () => {
    expect(clips.shapeRow({ id: 'c1', beat_marks: null, has_beat_marks: false })).toEqual({ id: 'c1' });
    expect(clips.shapeRow({ id: 'c1', beat_marks: null, has_beat_marks: true })).toEqual({ id: 'c1', beat_marks: null });
    expect(clips.shapeRow({ id: 'c1', beat_marks: [{ beat: 1, t: 0 }], has_beat_marks: true })).toEqual({ id: 'c1', beat_marks: [{ beat: 1, t: 0 }] });
    // Both migrations' fields, each on its own.
    expect(clips.shapeRow({ id: 'c1', is_favorite: false, start_line: null, has_take_fields: true, beat_marks: null, has_beat_marks: false }))
      .toEqual({ id: 'c1', is_favorite: false, start_line: null });
    expect(clips.shapeRow({ id: 'c1', is_favorite: null, start_line: null, has_take_fields: false, beat_marks: [], has_beat_marks: true }))
      .toEqual({ id: 'c1', beat_marks: [] });
  });

  test('listing reads beat_marks through to_jsonb (key present = column exists)', async () => {
    const s = seq([[]], [[{ id: 'c1', has_take_fields: false, has_beat_marks: false, beat_marks: null }, { id: 'c2', has_take_fields: false, has_beat_marks: true, beat_marks: [{ beat: 1, t: 0 }] }]]);
    await expect(clips.listClips(s, 'ep')).resolves.toEqual([{ id: 'c1' }, { id: 'c2', beat_marks: [{ beat: 1, t: 0 }] }]);
    const sql = s.query.mock.calls[1][0];
    expect(sql).toMatch(/to_jsonb\(episode_raw_clips\) -> 'beat_marks' AS beat_marks/);
    expect(sql).toMatch(/\(to_jsonb\(episode_raw_clips\) -> 'beat_marks'\) IS NOT NULL AS has_beat_marks/);
  });

  test('updateClip casts beat_marks to jsonb from its JSON text; null stays null', async () => {
    const s = seq([[{ id: 'c1', has_beat_marks: true, beat_marks: [{ beat: 1, t: 0 }] }]], [[{ id: 'c1', has_beat_marks: true, beat_marks: null }]]);
    await expect(clips.updateClip(s, 'ep', 'c1', { beat_marks: [{ beat: 1, t: 0 }] })).resolves.toEqual({ id: 'c1', beat_marks: [{ beat: 1, t: 0 }] });
    expect(s.query.mock.calls[0][0]).toMatch(/SET beat_marks = CAST\(:beat_marks AS jsonb\), updated_at = NOW\(\)/);
    expect(s.query.mock.calls[0][1].replacements.beat_marks).toBe('[{"beat":1,"t":0}]');
    await clips.updateClip(s, 'ep', 'c1', { beat_marks: null });
    expect(s.query.mock.calls[1][1].replacements.beat_marks).toBeNull();
  });

  test('before the migration, a PATCH of beat_marks is a logged 409 that says the update has not run', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const pgErr = Object.assign(new Error('column "beat_marks" of relation "episode_raw_clips" does not exist'), { original: { code: '42703', message: 'column "beat_marks" of relation "episode_raw_clips" does not exist' } });
    await expect(clips.updateClip({ query: jest.fn().mockRejectedValue(pgErr) }, 'ep', 'c1', { beat_marks: [{ beat: 1, t: 0 }] }))
      .rejects.toMatchObject({ status: 409, message: clips.BEAT_MARKS_MISSING });
    expect(clips.BEAT_MARKS_MISSING).toMatch(/database update .* hasn't run yet/);
    expect(spy).toHaveBeenCalledWith(expect.stringMatching(/migration 20261023235900 not run/), expect.any(String));
    spy.mockRestore();
  });
});

describe('readStrength and truthy', () => {
  test('strength defaults to medium and must be low, medium or high', () => {
    expect(clips.readStrength(undefined)).toBe('medium');
    expect(clips.readStrength('high')).toBe('high');
    expect(() => clips.readStrength('max')).toThrow(/strength must be one of low, medium, high/);
  });

  test('multipart truthy values', () => {
    ['true', '1', 'on', true, 1].forEach((v) => expect(clips.truthy(v)).toBe(true));
    ['false', '0', '', undefined, null].forEach((v) => expect(clips.truthy(v)).toBe(false));
  });
});

describe('database calls', () => {
  test('findEpisode returns the episode or throws 404', async () => {
    await expect(clips.findEpisode(seq([[{ id: 'ep', show_id: 'sh' }]]), 'ep')).resolves.toEqual({ id: 'ep', show_id: 'sh' });
    await expect(clips.findEpisode(seq([[]]), 'ep')).rejects.toMatchObject({ status: 404 });
  });

  test('listClips marks stale jobs failed (sparing running ones), then lists oldest first', async () => {
    const s = seq([[]], [[{ id: 'c1' }]]);
    await expect(clips.listClips(s, 'ep', { activeIds: ['c9'] })).resolves.toEqual([{ id: 'c1' }]);
    const [staleSql, staleOpts] = s.query.mock.calls[0];
    expect(staleSql).toMatch(/key_status IN \('queued', 'processing'\)/);
    expect(staleSql).toMatch(/id NOT IN \(:activeIds\)/);
    expect(staleOpts.replacements).toMatchObject({ episodeId: 'ep', activeIds: ['c9'], message: clips.STALE_MESSAGE });
    expect(s.query.mock.calls[1][0]).toMatch(/ORDER BY created_at ASC/);
  });

  test('listClips leaves out the NOT IN clause when nothing is running', async () => {
    const s = seq([[]], [[]]);
    await clips.listClips(s, 'ep');
    expect(s.query.mock.calls[0][0]).not.toMatch(/NOT IN/);
  });

  test('updateClip sets only the fields sent; nothing to change is a 400', async () => {
    const s = seq([[{ id: 'c1', performer: 'guest' }]]);
    await clips.updateClip(s, 'ep', 'c1', { performer: 'guest', guest_name: 'Sage' });
    expect(s.query.mock.calls[0][0]).toMatch(/SET performer = :performer, guest_name = :guest_name, updated_at = NOW\(\)/);
    await expect(clips.updateClip(seq(), 'ep', 'c1', {})).rejects.toMatchObject({ status: 400 });
  });

  test('setKeyState: done stores the cut-out; failed stores the reason; queued clears the last error', async () => {
    const s = seq([[{ id: 'c1' }]], [[{ id: 'c1' }]], [[{ id: 'c1' }]]);
    await clips.setKeyState(s, 'c1', 'done', { cutoutKey: 'k', cutoutUrl: 'u' });
    expect(s.query.mock.calls[0][0]).toMatch(/s3_key_cutout = :cutoutKey, url_cutout = :cutoutUrl/);
    await clips.setKeyState(s, 'c1', 'failed', { error: 'ffmpeg is not installed on the server' });
    expect(s.query.mock.calls[1][1].replacements.error).toBe('ffmpeg is not installed on the server');
    await clips.setKeyState(s, 'c1', 'queued', { strength: 'high' });
    expect(s.query.mock.calls[2][0]).toMatch(/key_strength = :strength.*key_error = NULL/s);
    await expect(clips.setKeyState(s, 'c1', 'nope')).rejects.toBeInstanceOf(clips.RawClipError);
  });

  // removeClip (Evoni, 2026-11-12): what it asks, in what order, and that it
  // only ever soft-deletes. The Postgres behaviour (every use, both lock
  // orders) is in tests/integration/rawClipDeleteSafe.integration.test.js.
  describe('removeClip', () => {
    const EP = '11111111-1111-4111-8111-111111111111';
    const CLIP = '22222222-2222-4222-8222-222222222222';
    // A recorder: answers each statement by what it is; `uses` puts rows where a use is asked for.
    const db = ({ live = true, uses = {} } = {}) => {
      const calls = [];
      const answer = (sql) => {
        if (/^SELECT id FROM episode_raw_clips WHERE id = :clipId AND episode_id = :episodeId AND deleted_at IS NULL$/.test(sql)) return live ? [{ id: CLIP }] : [];
        if (/^INSERT INTO episode_edit_state/.test(sql)) return [];
        if (/FROM episode_edit_state WHERE episode_id = :episodeId FOR UPDATE$/.test(sql)) return [{ episode_id: EP }];
        if (/^SELECT id, label FROM episode_raw_clips .* FOR UPDATE$/.test(sql)) return live ? [{ id: CLIP, label: 'Intro' }] : [];
        if (/FROM episode_prime_segments r/.test(sql)) return uses.segments || [];
        if (/FROM episode_scene_clips r/.test(sql)) return uses.sceneClips || [];
        if (/FROM timeline_items r/.test(sql)) return uses.items || [];
        if (/FROM edit_versions v/.test(sql)) return uses.versions || [];
        if (/FROM voice_source_assets s/.test(sql)) return uses.sources || [];
        if (/FROM voice_footage_jobs/.test(sql)) return uses.jobs || [];
        if (/^UPDATE episode_raw_clips SET deleted_at = NOW\(\), updated_at = NOW\(\)/.test(sql)) return [{ id: CLIP }];
        throw new Error(`unexpected query: ${sql}`);
      };
      const sequelize = {
        query: jest.fn(async (sql, opts = {}) => {
          const text = sql.replace(/\s+/g, ' ').trim();
          calls.push({ sql: text, transaction: opts.transaction || null });
          return [answer(text), 1];
        }),
        transaction: jest.fn(async (fn) => fn('tx')),
      };
      return { sequelize, calls };
    };
    const writes = (calls) => calls.filter((c) => /^(UPDATE|DELETE)\b/.test(c.sql));

    test('an unused take: the edit is locked, then the take, then every use is asked, then one soft delete, all in one transaction', async () => {
      const { sequelize, calls } = db();
      await expect(clips.removeClip(sequelize, EP, CLIP)).resolves.toBe(true);
      const order = calls.map((c) => c.sql);
      const at = (re) => order.findIndex((q) => re.test(q));
      const lock = at(/FROM episode_edit_state .* FOR UPDATE$/);
      const take = at(/^SELECT id, label FROM episode_raw_clips .* FOR UPDATE$/);
      const asked = [/FROM episode_prime_segments r/, /FROM episode_scene_clips r/, /FROM timeline_items r/, /FROM edit_versions v/, /FROM voice_source_assets s/, /FROM voice_footage_jobs/].map(at);
      const removed = at(/^UPDATE episode_raw_clips SET deleted_at = NOW\(\)/);
      expect(lock).toBeGreaterThan(0);
      expect(take).toBeGreaterThan(lock);
      for (const i of asked) { expect(i).toBeGreaterThan(take); expect(i).toBeLessThan(removed); }
      // Everything after the first look runs in the one transaction.
      expect(calls.slice(1).every((c) => c.transaction === 'tx')).toBe(true);
      expect(sequelize.transaction).toHaveBeenCalledTimes(1);
      // Soft only: one UPDATE of the take, no DELETE anywhere.
      expect(writes(calls).map((c) => c.sql)).toEqual([expect.stringMatching(/^UPDATE episode_raw_clips SET deleted_at = NOW\(\), updated_at = NOW\(\) WHERE id = :clipId AND episode_id = :episodeId AND deleted_at IS NULL RETURNING id$/)]);
    });

    test('the live edit\'s rows are asked for by the edit\'s own live filters: a superseded or removed row is not a use', async () => {
      const { sequelize, calls } = db();
      await clips.removeClip(sequelize, EP, CLIP);
      const sql = (re) => calls.find((c) => re.test(c.sql)).sql;
      expect(sql(/FROM episode_prime_segments r/)).toMatch(/r\.deleted_at IS NULL AND r\.superseded_at IS NULL AND r\.raw_clip_id = :clipId/);
      expect(sql(/FROM episode_scene_clips r/)).toMatch(/r\.deleted_at IS NULL AND r\.source_kind = 'raw_clip' AND r\.source_id = :clipId/);
      expect(sql(/FROM timeline_items r/)).toMatch(/r\.deleted_at IS NULL AND r\.kind = 'performer_clip'/);
      expect(sql(/FROM edit_versions v/)).toMatch(/v\.deleted_at IS NULL/);
      expect(sql(/FROM voice_source_assets s/)).toMatch(/s\.source_raw_clip_id = :clipId AND s\.deleted_at IS NULL/);
      expect(sql(/FROM voice_footage_jobs/)).toMatch(/status IN \('queued', 'running'\) AND deleted_at IS NULL/);
    });

    test.each([
      ['a Prime segment', { segments: [{ id: 's1', beat: 1 }] }, 'prime_segment'],
      ['a scene clip', { sceneClips: [{ id: 'sc1', beat: 2 }] }, 'scene_clip'],
      ['a timeline placement', { items: [{ id: 'i1', beat: 3 }] }, 'performer_clip'],
      ['a saved version', { versions: [{ id: 'v1', name: 'First cut' }] }, 'edit_version'],
      ['a voice source', { sources: [{ source_id: 'vs1', takes: 2, approved: 1 }] }, 'voice_source'],
      ['a voice job', { jobs: [{ id: 'j1', kind: 'extract', status: 'running' }] }, 'voice_job'],
    ])('%s holds the take: CLIP_IN_USE with blocked_by, and nothing is written', async (_name, uses, kind) => {
      const { sequelize, calls } = db({ uses });
      const err = await clips.removeClip(sequelize, EP, CLIP).then(() => null, (e) => e);
      expect(err).toBeInstanceOf(clips.RawClipError);
      expect(err).toMatchObject({ status: 409, code: 'CLIP_IN_USE', clip: { id: CLIP, label: 'Intro' } });
      expect(err.blocked_by.map((b) => b.kind)).toEqual([kind]);
      expect(err.message).toMatch(/^"Intro" can't be deleted\. .+\. Nothing was deleted\.$/);
      expect(writes(calls)).toEqual([]);
    });

    test('every use at once: all six are named, in a person\'s words', async () => {
      const { sequelize } = db({ uses: {
        segments: [{ id: 's1', beat: 1 }, { id: 's2', beat: 4 }], sceneClips: [{ id: 'sc1', beat: 2 }], items: [{ id: 'i1', beat: null }],
        versions: [{ id: 'v1', name: 'A' }, { id: 'v2', name: 'B' }, { id: 'v3', name: 'C' }, { id: 'v4', name: 'D' }],
        sources: [{ source_id: 'vs1', takes: 0, approved: 0 }], jobs: [{ id: 'j1', kind: 'extract', status: 'queued' }],
      } });
      const err = await clips.removeClip(sequelize, EP, CLIP).then(() => null, (e) => e);
      expect(err.blocked_by.map((b) => b.label)).toEqual([
        'The edit uses it for 2 Prime segments (beats 1, 4)',
        'The edit uses it as 1 scene clip (beat 2)',
        'The edit places it on the timeline once',
        '4 saved versions of the edit use it: "A", "B", "C" and 1 more',
        'Its sound is a Voice Studio source',
        'Its voice is waiting to be prepared',
      ]);
    });

    test('no such live take, or ids that are not ids: false, with no lock taken and nothing written', async () => {
      const gone = db({ live: false });
      await expect(clips.removeClip(gone.sequelize, EP, CLIP)).resolves.toBe(false);
      expect(gone.sequelize.transaction).not.toHaveBeenCalled();
      expect(gone.calls).toHaveLength(1);
      for (const [ep, id] of [['ep', CLIP], [EP, 'gone'], [EP, null], [undefined, CLIP]]) {
        const d = db();
        // eslint-disable-next-line no-await-in-loop
        await expect(clips.removeClip(d.sequelize, ep, id)).resolves.toBe(false);
        expect(d.calls).toEqual([]);
      }
    });
  });
});

describe('green removal pieces', () => {
  const frame = (edge, center = [224, 104, 159], size = 16) => {
    const buf = Buffer.alloc(size * size * 3);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const onEdge = y === 0 || y === size - 1 || x === 0 || x === size - 1;
        buf.set(onEdge ? edge : center, (y * size + x) * 3);
      }
    }
    return buf;
  };

  test('pickKeyColor averages the green edge of the frame', () => {
    expect(clips.pickKeyColor(frame([59, 177, 67]))).toBe('0x3BB143');
  });

  test('pickKeyColor falls back to chroma-key green when the edge is not green, or the frame is short', () => {
    expect(clips.pickKeyColor(frame([240, 240, 240]))).toBe(clips.DEFAULT_KEY_COLOR);
    expect(clips.pickKeyColor(Buffer.alloc(10))).toBe(clips.DEFAULT_KEY_COLOR);
  });

  test('chromakeyArgs keys the colour at the strength, despills, and writes VP9 with alpha and Opus audio', () => {
    const args = clips.chromakeyArgs('in.mp4', 'out.webm', { color: '0x3BB143', strength: 'high' });
    const vf = args[args.indexOf('-vf') + 1];
    // Blend read from the constant, not written down, so C5-style changes to
    // KEY_BLEND cannot leave this expectation quietly asserting the old value.
    expect(vf).toContain(`chromakey=color=0x3BB143:similarity=${clips.STRENGTH_SIMILARITY.high}:blend=${clips.KEY_BLEND}`);
    expect(vf).toContain('despill=type=green');
    expect(vf).toContain('min(1920,iw)');
    expect(args).toEqual(expect.arrayContaining(['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-c:a', 'libopus']));
    expect(args[args.indexOf('-i') + 1]).toBe('in.mp4');
    expect(args[args.length - 1]).toBe('out.webm');
  });

  test('readProbe reads length and size, and says when there is no video', () => {
    const json = JSON.stringify({ format: { duration: '12.3456' }, streams: [{ codec_type: 'audio' }, { codec_type: 'video', width: 1920, height: 1080 }] });
    expect(clips.readProbe(json)).toEqual({ duration_seconds: 12.35, width: 1920, height: 1080, hasVideo: true });
    expect(clips.readProbe({ format: {}, streams: [{ codec_type: 'audio' }] }).hasVideo).toBe(false);
    expect(clips.readProbe('not json').hasVideo).toBe(false);
  });
});

describe('Teleprompter audit 8 and 14 (2026-10-24): take fields with the upload', () => {
  const missing = (col) => Object.assign(new Error(`column "${col}" of relation "episode_raw_clips" does not exist`), { original: { code: '42703' } });

  test('createClip inserts beat_number with the row', async () => {
    // A1.1: the INSERT runs in its own transaction, after the episode's share lock.
    const query = jest.fn(async (sql) => (/INSERT INTO episode_raw_clips/.test(sql) ? [[{ id: 'c1', beat_number: 4 }]] : attachDefault(sql)));
    const db = { query, transaction: async (fn) => fn({}) };
    await clips.createClip(db, { id: 'c1', episode_id: 'ep', performer: 'lala', s3_key_raw: 'k', beat_number: 4 });
    const inserts = () => query.mock.calls.filter(([sql]) => /INSERT INTO episode_raw_clips/.test(sql));
    const [sql, { replacements }] = inserts()[0];
    expect(sql).toMatch(/label, beat_number, original_filename/);
    expect(replacements.beatNumber).toBe(4);
    await clips.createClip(db, { id: 'c2', episode_id: 'ep', performer: 'lala', s3_key_raw: 'k' });
    expect(inserts()[1][1].replacements.beatNumber).toBeNull();
  });

  test('storeTakeExtras keeps each field in its own UPDATE and reports one whose column is missing; never throws', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const query = jest.fn(async (sql) => {
      if (/beat_marks = CAST/.test(sql)) throw missing('beat_marks');
      return [[{ id: 'c1', start_line: 3, is_favorite: false, has_take_fields: true }]];
    });
    const out = await clips.storeTakeExtras({ query, transaction: async (fn) => fn() }, 'ep', 'c1', { start_line: 3, beat_marks: [{ beat: 1, t: 0 }] });
    expect(out.stored).toEqual(['start_line']);
    expect(out.notStored).toEqual(['beat_marks']);
    expect(out.row).toMatchObject({ id: 'c1', start_line: 3 });
    expect(query).toHaveBeenCalledTimes(2);
    const boom = jest.fn(async () => { throw new Error('connection reset'); });
    const out2 = await clips.storeTakeExtras({ query: boom }, 'ep', 'c1', { start_line: 0 });
    expect(out2).toEqual({ row: null, stored: [], notStored: ['start_line'] });
    expect(spy).toHaveBeenCalledWith(expect.stringMatching(/start_line not kept with the upload/), 'connection reset');
    const none = await clips.storeTakeExtras({ query }, 'ep', 'c1', {});
    expect(none).toEqual({ row: null, stored: [], notStored: [] });
    spy.mockRestore();
  });

  test('readTakeSeconds: above 0 and at most ten hours, to two decimals; anything else is left out (logged)', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(clips.readTakeSeconds('63.456')).toBe(63.46);
    expect(clips.readTakeSeconds(36000)).toBe(36000);
    [undefined, null, ''].forEach((v) => expect(clips.readTakeSeconds(v)).toBeNull());
    expect(warn).not.toHaveBeenCalled();
    ['0', '-4', '36001', 'abc', 'Infinity'].forEach((v) => expect(clips.readTakeSeconds(v)).toBeNull());
    expect(warn).toHaveBeenCalledTimes(5);
    warn.mockRestore();
  });
});

describe('green removal safety, pure pieces (P0, 2026-10-30)', () => {
  const MB = 1024 * 1024;

  test('keyRoomNeeded: the cut-out (1.2 MB a second, at least 200 MB) plus 500 MB kept free; ten minutes when the length is unknown', () => {
    expect(Math.round(clips.keyRoomNeeded(184) / MB)).toBe(721); // 4481.mp4, 3:04
    expect(clips.keyRoomNeeded(10)).toBe(700 * MB); // the 200 MB floor
    expect(clips.keyRoomNeeded(null)).toBe(clips.keyRoomNeeded(600));
    expect(clips.keyRoomNeeded('nonsense')).toBe(clips.keyRoomNeeded(600));
  });

  test('cutoutKeyFor: a new file per run, under the clip, never the old fixed cutout.webm', () => {
    const at = new Date('2026-10-30T12:34:56.789Z');
    expect(clips.cutoutKeyFor('episodes/e/raw-clips/c', at, 'ab12')).toBe('episodes/e/raw-clips/c/cutout-20261030T123456789Z-ab12.webm');
  });

  // The suffix used to be four base-36 characters from Math.random, and the
  // test for it drew 50 keys and asked for 50 distinct ones: about one run in
  // 1,372 saw a duplicate, and one did on main (run 51087230487). The draws
  // below are controlled instead, so what is asserted is the mechanism and the
  // whole key, not the luck of a sample.
  describe('cutoutKeyFor: the run identifier', () => {
    const at = new Date('2026-10-30T12:34:56.789Z');
    const STAMP = '20261030T123456789Z';
    const U1 = '11111111-2222-4333-8444-555555555555';
    const U2 = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    let uuid;

    beforeEach(() => { uuid = jest.spyOn(crypto, 'randomUUID'); });
    afterEach(() => { uuid.mockRestore(); });

    test('with no suffix given, the key carries the complete UUID the generator returned', () => {
      uuid.mockReturnValue(U1);
      const key = clips.cutoutKeyFor('episodes/e/raw-clips/c', at);
      expect(key).toBe(`episodes/e/raw-clips/c/cutout-${STAMP}-${U1}.webm`);
      expect(uuid).toHaveBeenCalledTimes(1);
      // The whole identifier, not a slice of it.
      expect(key).toContain(U1);
      expect(key.split(`cutout-${STAMP}-`)[1]).toBe(`${U1}.webm`);
    });

    test('one generated key, one call to the generator', () => {
      uuid.mockReturnValueOnce(U1).mockReturnValueOnce(U2);
      clips.cutoutKeyFor('p', at);
      clips.cutoutKeyFor('p', at);
      expect(uuid).toHaveBeenCalledTimes(2);
    });

    test('two different identifiers, same prefix and millisecond, give two different whole keys', () => {
      uuid.mockReturnValueOnce(U1).mockReturnValueOnce(U2);
      const a = clips.cutoutKeyFor('p', at);
      const b = clips.cutoutKeyFor('p', at);
      expect(a).toBe(`p/cutout-${STAMP}-${U1}.webm`);
      expect(b).toBe(`p/cutout-${STAMP}-${U2}.webm`);
      expect(a).not.toBe(b);
    });

    test('a suffix given by the caller is used as it is, and the generator is never asked', () => {
      expect(clips.cutoutKeyFor('p', at, 'ab12')).toBe(`p/cutout-${STAMP}-ab12.webm`);
      expect(uuid).not.toHaveBeenCalled();
    });

    test('the key is prefix, cutout-, the millisecond stamp, the identifier and .webm', () => {
      uuid.mockReturnValue(U1);
      const key = clips.cutoutKeyFor('episodes/ep1/raw-clips/c1', at);
      expect(key.startsWith('episodes/ep1/raw-clips/c1/cutout-')).toBe(true);
      expect(key.endsWith('.webm')).toBe(true);
      expect(key).toMatch(/^episodes\/ep1\/raw-clips\/c1\/cutout-\d{8}T\d{9}Z-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webm$/);
      expect(key).toBe(`episodes/ep1/raw-clips/c1/cutout-${STAMP}-${U1}.webm`);
    });

    test('the same inputs give the same key: the function mints a name, it does not detect a duplicate', () => {
      // Deliberate: distinct controlled identifiers above are evidence that two
      // runs are named apart, not that a collision is impossible. Nothing here
      // checks the destination, and no conditional write guards it.
      expect(clips.cutoutKeyFor('p', at, U1)).toBe(clips.cutoutKeyFor('p', at, U1));
      expect(uuid).not.toHaveBeenCalled();
    });

    test('a key stored with the earlier short suffix is still read as it is', () => {
      const stored = `p/cutout-${STAMP}-ab12.webm`;
      // Nothing parses the suffix: the stored key round-trips through the
      // explicit argument unchanged, so old rows need no migration.
      expect(clips.cutoutKeyFor('p', at, 'ab12')).toBe(stored);
      expect(stored.endsWith('.webm')).toBe(true);
    });
  });

  test('netInputArgs: reconnect and a read timeout for a link, nothing for a file; used by the key and the frame sample', () => {
    const net = ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5', '-rw_timeout', '30000000'];
    expect(clips.netInputArgs('http://127.0.0.1:1/x')).toEqual(net);
    expect(clips.netInputArgs('/tmp/in.mp4')).toEqual([]);
    const key = clips.chromakeyArgs('http://127.0.0.1:1/x', 'out.webm');
    expect(key.slice(key.indexOf('-reconnect'), key.indexOf('-i'))).toEqual(net);
    expect(clips.chromakeyArgs('in.mp4', 'out.webm')).not.toContain('-reconnect');
    const sample = clips.sampleFrameArgs('http://127.0.0.1:1/x', 1);
    expect(sample.indexOf('-reconnect')).toBeLessThan(sample.indexOf('-i'));
  });

  test('cutoutComplete: within half a second (or 1% of a long clip); an unreadable cut-out is never complete', () => {
    expect(clips.cutoutComplete(184.02, 184.0)).toBe(true);
    expect(clips.cutoutComplete(182.2, 184.0)).toBe(true); // 1% of 184 s is 1.84 s
    expect(clips.cutoutComplete(61.2, 184.0)).toBe(false);
    expect(clips.cutoutComplete(5.4, 6)).toBe(false);
    expect(clips.cutoutComplete(5.6, 6)).toBe(true);
    expect(clips.cutoutComplete(null, 6)).toBe(false);
    expect(clips.cutoutComplete(3, null)).toBe(true); // no length to check against
    expect(new clips.CutoutIncompleteError('x').code).toBe('CUTOUT_INCOMPLETE');
  });
});

describe('green removal failures in plain words (rawClipErrors, P0)', () => {
  const errors = require('../../../src/services/rawClipErrors');
  const say = (err, hadCutout = false) => errors.friendlyKeyError(err, { hadCutout });

  test('each says what was kept, and never shows a system code', () => {
    const cases = [
      [new Error('ENOSPC: no space left on device, write'), /^The server ran out of space while removing the green\./],
      [new Error('ffmpeg failed: Error writing trailer: No space left on device'), /^The server ran out of space/],
      [Object.assign(new Error('x'), { code: 'EDQUOT' }), /^The server ran out of space/],
      [Object.assign(new Error('NotFound'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } }), /^The original video could not be found in storage/],
      [new Error('ffmpeg failed: took too long and was stopped'), /^Removing the green took longer than four hours/],
      [new Error('ffmpeg failed: Error opening input: Server returned 403 Forbidden (access denied)'), /^The server could not read the original video from storage/],
      [Object.assign(new Error('reset'), { code: 'ECONNRESET' }), /^The server could not read the original video from storage/],
      [new clips.CutoutIncompleteError('a'), /^The original video could not be read to the end, so the cut-out was not kept\./],
      [new Error('ffmpeg is not installed on the server'), /^ffmpeg is not installed on the server\. Nothing was changed/],
      [new Error('ffmpeg failed: Conversion failed!'), /^Removing the green failed\./],
    ];
    for (const [err, want] of cases) {
      const msg = say(err);
      expect(msg).toMatch(want);
      expect(msg).toContain('Nothing was changed: the original is as it was.');
      expect(msg).not.toMatch(/ENOSPC|EDQUOT|ECONNRESET|ffmpeg failed|403/);
    }
    expect(say(new Error('ENOSPC'), true)).toContain('Nothing was changed: the original and the earlier cut-out are as they were.');
  });

  test('the free-space refusal gives the numbers and is a 507', () => {
    const err = new errors.KeyNoRoomError(721 * 1048576, 300 * 1048576, true);
    expect(err.status).toBe(507);
    expect(say(err)).toBe('Not enough space on the server to remove the green (needs about 721 MB, 300 MB free). Nothing was changed: the original and the earlier cut-out are as they were. Space has to be freed on the server before Retry will work.');
    expect(errors.friendlyError(err)).toEqual({ status: 507, message: err.message });
  });

  test('isDiskFull also knows ffmpeg\'s wording', () => {
    expect(errors.isDiskFull(new Error('av_interleaved_write_frame(): No space left on device'))).toBe(true);
    expect(errors.isDiskFull(new Error('Disk quota exceeded'))).toBe(true);
    expect(errors.isDiskFull(new Error('Invalid data'))).toBe(false);
  });
});

describe('green removal progress, pure pieces (Evoni, 2026-10-30: "no way of knowing how long")', () => {
  test('progressSeconds: reads out_time_us (and the older out_time_ms, also microseconds); nothing else', () => {
    expect(clips.progressSeconds('out_time_us=92000000')).toBe(92);
    expect(clips.progressSeconds('out_time_ms=1500000')).toBe(1.5);
    expect(clips.progressSeconds('out_time=00:01:32.000000')).toBeNull();
    expect(clips.progressSeconds('progress=continue')).toBeNull();
    expect(clips.progressSeconds('out_time_us=N/A')).toBeNull();
    expect(clips.progressSeconds(undefined)).toBeNull();
  });

  test('progressView: percent, time so far, and time left once there is a pace to go on', () => {
    const t0 = 1_000_000;
    expect(clips.progressView({ startedAt: t0, doneSeconds: 46, totalSeconds: 184 }, t0 + 600_000))
      .toEqual({ percent: 25, elapsed_seconds: 600, eta_seconds: 1800 });
    // Too early for a fair guess: no time left yet.
    expect(clips.progressView({ startedAt: t0, doneSeconds: 2, totalSeconds: 184 }, t0 + 60_000))
      .toEqual({ percent: 1, elapsed_seconds: 60, eta_seconds: null });
    expect(clips.progressView({ startedAt: t0, doneSeconds: 20, totalSeconds: 184 }, t0 + 10_000).eta_seconds).toBeNull();
  });

  test('progressView: never 100 before the cut-out is checked and stored; no percent without a length or a report', () => {
    const t0 = 0;
    expect(clips.progressView({ startedAt: t0, doneSeconds: 184, totalSeconds: 184 }, 900_000).percent).toBe(99);
    expect(clips.progressView({ startedAt: t0, doneSeconds: 250, totalSeconds: 184 }, 900_000).percent).toBe(99);
    expect(clips.progressView({ startedAt: t0, doneSeconds: 40, totalSeconds: null }, 900_000)).toEqual({ percent: null, elapsed_seconds: 900, eta_seconds: null });
    expect(clips.progressView({ startedAt: t0, doneSeconds: null, totalSeconds: 184 }, 900_000)).toEqual({ percent: null, elapsed_seconds: 900, eta_seconds: null });
  });
});

describe('green removal speed (Evoni, 2026-10-31: 4481.mp4 ran past the time limit)', () => {
  test('readFrameRate: avg_frame_rate, else r_frame_rate, as a fraction or a number; null when unreadable', () => {
    const json = (v) => ({ streams: [{ codec_type: 'audio', avg_frame_rate: '0/0' }, { codec_type: 'video', ...v }] });
    expect(clips.readFrameRate(json({ avg_frame_rate: '60000/1001' }))).toBe(59.94);
    expect(clips.readFrameRate(json({ avg_frame_rate: '0/0', r_frame_rate: '30/1' }))).toBe(30);
    expect(clips.readFrameRate(json({ avg_frame_rate: '25' }))).toBe(25);
    expect(clips.readFrameRate(JSON.stringify(json({ avg_frame_rate: '60/1' })))).toBe(60);
    expect(clips.readFrameRate(json({}))).toBeNull();
    expect(clips.readFrameRate({ streams: [{ codec_type: 'audio' }] })).toBeNull();
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(clips.readFrameRate('not json')).toBeNull();
    errors.mockRestore();
  });

  test('chromakeyArgs: VP9 at realtime speed (cpu-used 8, crf 30), alpha and the size cap kept', () => {
    const args = clips.chromakeyArgs('in.mp4', 'out.webm', { color: '0x00b140' });
    const at = (flag) => args[args.indexOf(flag) + 1];
    expect(at('-deadline')).toBe('realtime');
    expect(at('-cpu-used')).toBe('8');
    expect(at('-crf')).toBe('30');
    expect(at('-pix_fmt')).toBe('yuva420p');
    expect(at('-vf')).toMatch(/min\(1920,iw\)/);
    expect(at('-vf')).toMatch(/format=yuva420p$/);
  });

  test('chromakeyArgs: a clip over 30 fps is keyed at 30; 30 fps or less, or unknown, is left at its own rate', () => {
    const vf = (sourceFps) => { const a = clips.chromakeyArgs('in.mp4', 'out.webm', { sourceFps }); return a[a.indexOf('-vf') + 1]; };
    expect(clips.KEY_MAX_FPS).toBe(30);
    expect(vf(59.94)).toMatch(/,fps=30,chromakey=/);
    expect(vf(60)).toMatch(/,fps=30,chromakey=/);
    for (const fps of [30, 29.97, 25, 24, null, undefined]) expect(vf(fps)).not.toMatch(/fps=/);
  });
});

describe('green removal reliability (Evoni, 2026-10-31)', () => {
  const errors = require('../../../src/services/rawClipErrors');

  test('listClips with since: a job left from before this process started fails at once (no 3-hour wait); running ones are spared', async () => {
    const since = new Date('2026-10-31T03:00:00Z');
    const s = seq([[]], [[{ id: 'c1' }]]);
    await clips.listClips(s, 'ep', { activeIds: ['c9'], since });
    const [sql, opts] = s.query.mock.calls[0];
    expect(sql).toMatch(/updated_at < NOW\(\) - INTERVAL '3 hours' OR updated_at < :since/);
    expect(sql).toMatch(/id NOT IN \(:activeIds\)/);
    expect(opts.replacements).toMatchObject({ since, activeIds: ['c9'], message: clips.STALE_MESSAGE });
  });

  test('listClips without since keeps the 3-hour rule only', async () => {
    const s = seq([[]], [[]]);
    await clips.listClips(s, 'ep');
    const [sql, opts] = s.query.mock.calls[0];
    expect(sql).not.toMatch(/:since/);
    expect(opts.replacements).not.toHaveProperty('since');
  });

  test('a cut-out that could not be stored says so (not "could not read the original"); a stop says Stopped', () => {
    const s3 = Object.assign(new Error('InternalError'), { name: 'InternalError', $metadata: { httpStatusCode: 500 }, stage: 'store' });
    expect(errors.friendlyKeyError(s3)).toMatch(/^The cut-out was made, but it could not be saved to storage\. .*Press Retry in a few minutes\.$/);
    expect(errors.friendlyKeyError(s3)).not.toMatch(/original video/);
    expect(clips.CANCELLED_MESSAGE).toMatch(/^Stopped\. The original and any earlier cut-out are unchanged\./);
  });
});

describe('green removal stops early when it cannot finish in time (Evoni, 2026-11-02)', () => {
  const errors = require('../../../src/services/rawClipErrors');
  const LIMIT_MS = 4 * 60 * 60 * 1000;
  const MIN = 60;
  const view = (elapsedMin, fraction) => clips.progressView(
    { startedAt: 0, doneSeconds: fraction == null ? null : 184 * fraction, totalSeconds: 184 }, elapsedMin * MIN * 1000,
  );

  test('under five minutes never stops, however slow the pace', () => {
    expect(clips.keyPaceVerdict(view(4.9, 0.02), LIMIT_MS, 184).stop).toBe(false);
    expect(clips.keyPaceVerdict(view(4.9, null), LIMIT_MS, 184).stop).toBe(false);
  });

  test('a pace that finishes within the limit never stops', () => {
    // 20 minutes for half: about 40 minutes in all.
    const v = clips.keyPaceVerdict(view(20, 0.5), LIMIT_MS, 184);
    expect(v).toEqual({ stop: false, projectedSeconds: 40 * MIN });
    // Just under 90% of the limit (3.6 hours) still runs.
    expect(clips.keyPaceVerdict({ percent: 10, elapsed_seconds: 21 * MIN, eta_seconds: 3.5 * 3600 - 21 * MIN }, LIMIT_MS, 184).stop).toBe(false);
  });

  test('a pace that would pass 90% of the limit stops, with the time it would have taken', () => {
    // 6 minutes for 2%: about five hours in all.
    const v = clips.keyPaceVerdict(view(6, 0.02), LIMIT_MS, 184);
    expect(v.stop).toBe(true);
    expect(v.projectedSeconds).toBe(300 * MIN);
    // 3.7 hours is past 90% of four hours.
    expect(clips.keyPaceVerdict({ percent: 10, elapsed_seconds: 6 * MIN, eta_seconds: 3.7 * 3600 - 6 * MIN }, LIMIT_MS, 184).stop).toBe(true);
  });

  test('no progress at ten minutes stops (percent null or 0), with no projection', () => {
    expect(clips.keyPaceVerdict(view(10, null), LIMIT_MS, 184)).toEqual({ stop: true, projectedSeconds: null });
    expect(clips.keyPaceVerdict(view(10, 0), LIMIT_MS, 184)).toEqual({ stop: true, projectedSeconds: null });
    expect(clips.keyPaceVerdict(view(9.9, null), LIMIT_MS, 184).stop).toBe(false);
  });

  test('a clip whose length is unknown never trips the no-progress rule', () => {
    const unknown = clips.progressView({ startedAt: 0, doneSeconds: 30, totalSeconds: null }, 60 * MIN * 1000);
    expect(unknown.percent).toBeNull();
    expect(clips.keyPaceVerdict(unknown, LIMIT_MS, null).stop).toBe(false);
    expect(clips.keyPaceVerdict(unknown, LIMIT_MS).stop).toBe(false);
  });

  test('KeyTooSlowError carries its code and projection', () => {
    const err = new clips.KeyTooSlowError(5 * 3600);
    expect(err.code).toBe('KEY_TOO_SLOW');
    expect(err.projectedSeconds).toBe(5 * 3600);
    expect(new clips.KeyTooSlowError().projectedSeconds).toBeNull();
  });

  test('the card names the projected hours, rounded up to the half hour, and what was kept', () => {
    expect(errors.friendlyKeyError(new clips.KeyTooSlowError(5 * 3600 + 60))).toBe(
      'At this pace removing the green would take about 5.5 hours, longer than the four-hour limit, so it was stopped. Nothing was changed: the original is as it was.',
    );
    expect(errors.friendlyKeyError(new clips.KeyTooSlowError(9 * 3600), { hadCutout: true })).toBe(
      'At this pace removing the green would take about 9 hours, longer than the four-hour limit, so it was stopped. Nothing was changed: the original and the earlier cut-out are as they were.',
    );
    // Stopped at 3.7 hours: never reads as under the limit.
    expect(errors.friendlyKeyError(new clips.KeyTooSlowError(3.7 * 3600))).toMatch(/^At this pace removing the green would take about 4 hours, too close to the four-hour limit, so it was stopped\./);
    expect(errors.friendlyKeyError(new clips.KeyTooSlowError(null))).toMatch(/^Removing the green made no progress in ten minutes, so it was stopped\. Nothing was changed/);
  });
});

describe('A1.1: a clip attaches under its episode\'s share lock, once per upload id', () => {
  const lockTimeout = () => Object.assign(new Error('canceling statement due to lock timeout'), { original: { code: '55P03' } });
  const clip = { id: 'c1', episode_id: 'ep', performer: 'lala', s3_key_raw: 'episodes/ep/raw-clips/c1/original.mp4' };
  const db = (query) => ({ query, transaction: async (fn) => fn({}) });

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

  test('the share lock comes first, then the INSERT ... ON CONFLICT (id) DO NOTHING', async () => {
    const query = jest.fn(async (sql) => (/INSERT INTO episode_raw_clips/.test(sql) ? [[{ id: 'c1' }]] : attachDefault(sql)));
    await clips.createClip(db(query), clip);
    const sqls = query.mock.calls.map(([sql]) => sql);
    expect(sqls[0]).toMatch(/SET LOCAL lock_timeout/);
    expect(sqls[1]).toMatch(/FROM episodes WHERE id IN \(:ids\) ORDER BY id FOR SHARE/);
    // A1.3-0 (C1): the same upload's row first, then the episode's deleted check, then the insert.
    expect(sqls[2]).toMatch(/FROM episode_raw_clips WHERE id = :id/);
    expect(sqls[3]).toMatch(/SELECT deleted_at FROM episodes WHERE id = :episodeId/);
    // The first-take check (2026-11-12): is the episode filmed already? It is here, so nothing more is asked.
    expect(sqls[4]).toMatch(/SELECT 1 FROM episode_raw_clips WHERE episode_id = :episodeId LIMIT 1/);
    expect(sqls[5]).toMatch(/ON CONFLICT \(id\) DO NOTHING/);
  });

  test('a lock wait that times out is tried again with the same id; it attaches on a later try', async () => {
    let tries = 0;
    const query = jest.fn(async (sql, opts) => {
      if (/INSERT INTO episode_raw_clips/.test(sql)) {
        tries += 1;
        if (tries < 3) throw lockTimeout();
        return [[{ id: opts.replacements.id }]];
      }
      return attachDefault(sql);
    });
    const pending = clips.createClip(db(query), clip);
    await jest.runAllTimersAsync();
    expect(await pending).toMatchObject({ id: 'c1' });
    const ids = query.mock.calls.filter(([sql]) => /INSERT INTO episode_raw_clips/.test(sql)).map(([, o]) => o.replacements.id);
    expect(ids).toEqual(['c1', 'c1', 'c1']);
  });

  test('still busy after three tries: a 503 that says the file is uploaded; no other error is retried', async () => {
    const busy = jest.fn(async (sql) => { if (/INSERT INTO episode_raw_clips/.test(sql)) throw lockTimeout(); return attachDefault(sql); });
    const pending = clips.createClip(db(busy), clip);
    const outcome = expect(pending).rejects.toMatchObject({ status: 503, message: expect.stringMatching(/file is uploaded: tap Retry/) });
    await jest.runAllTimersAsync();
    await outcome;
    expect(busy.mock.calls.filter(([sql]) => /INSERT INTO/.test(sql))).toHaveLength(3);

    const checkErr = Object.assign(new Error('violates check constraint'), { original: { code: '23514' } });
    const bad = jest.fn(async (sql) => { if (/INSERT INTO/.test(sql)) throw checkErr; return attachDefault(sql); });
    await expect(clips.createClip(db(bad), clip)).rejects.toBe(checkErr);
    expect(bad.mock.calls.filter(([sql]) => /INSERT INTO/.test(sql))).toHaveLength(1);
  });

  test('the id taken by the same upload returns that row; by another upload (key or episode) it is refused', async () => {
    const taken = (row) => jest.fn(async (sql) => {
      if (/INSERT INTO episode_raw_clips/.test(sql)) return [[]];
      if (/FROM episode_raw_clips WHERE id = :id/.test(sql)) return [[row]];
      return attachDefault(sql);
    });
    const same = await clips.createClip(db(taken({ id: 'c1', episode_id: 'ep', attached_key: clip.s3_key_raw, attached_deleted_at: null })), clip);
    expect(same).toMatchObject({ id: 'c1' });
    expect(same).not.toHaveProperty('attached_key');
    await expect(clips.createClip(db(taken({ id: 'c1', episode_id: 'ep', attached_key: 'other/key.mp4', attached_deleted_at: null })), clip))
      .rejects.toMatchObject({ status: 409 });
    await expect(clips.createClip(db(taken({ id: 'c1', episode_id: 'ep-2', attached_key: clip.s3_key_raw, attached_deleted_at: null })), clip))
      .rejects.toMatchObject({ status: 409 });
    await expect(clips.createClip(db(taken({ id: 'c1', episode_id: 'ep', attached_key: clip.s3_key_raw, attached_deleted_at: '2026-11-06' })), clip))
      .rejects.toMatchObject({ status: 409, message: expect.stringMatching(/removed/) });
  });
});

describe('A1.3-0 (C1): an episode deleted while the take uploaded', () => {
  const clip = { id: 'c1', episode_id: 'ep', performer: 'lala', s3_key_raw: 'episodes/ep/raw-clips/c1/original.mp4' };
  const db = (query) => ({ query, transaction: async (fn) => fn({}) });
  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  test('a deleted (or missing) episode refuses the take with CLIP_EPISODE_DELETED; nothing is inserted', async () => {
    for (const episodeRows of [[{ deleted_at: '2026-11-06T10:00:00Z' }], []]) {
      const query = jest.fn(async (sql) => {
        if (/FROM episode_raw_clips WHERE id = :id/.test(sql)) return [[]];
        if (/SELECT deleted_at FROM episodes/.test(sql)) return [episodeRows];
        return [[{ id: 'ep' }]];
      });
      await expect(clips.createClip(db(query), clip)).rejects.toMatchObject({ status: 409, code: clips.CLIP_EPISODE_DELETED });
      expect(query.mock.calls.filter(([sql]) => /INSERT INTO/.test(sql))).toHaveLength(0);
    }
  });

  test('the same upload\'s row is returned before the deleted check: an attached clip is never refused', async () => {
    const query = jest.fn(async (sql) => {
      if (/FROM episode_raw_clips WHERE id = :id/.test(sql)) return [[{ id: 'c1', episode_id: 'ep', attached_key: clip.s3_key_raw, attached_deleted_at: null }]];
      if (/SELECT deleted_at FROM episodes/.test(sql)) return [[{ deleted_at: '2026-11-06T10:00:00Z' }]];
      return [[{ id: 'ep' }]];
    });
    expect(await clips.createClip(db(query), clip)).toMatchObject({ id: 'c1' });
    expect(query.mock.calls.some(([sql]) => /SELECT deleted_at FROM episodes/.test(sql))).toBe(false);
    expect(query.mock.calls.filter(([sql]) => /INSERT INTO/.test(sql))).toHaveLength(0);
  });
});
