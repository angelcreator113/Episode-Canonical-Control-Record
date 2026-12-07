/**
 * Voice Studio B1 on Postgres (Evoni, 2026-10-27; design read
 * docs/reads/2026-10-27-voice-studio-timeline-design.md, R5.5 B1-1..B1-12).
 * The six tables, the service and the routes, with only the media faked
 * (ffprobe, S3): a "file" here is JSON naming its audio and length. Real
 * audio, ffprobe and the S3 adapter: voiceStudioMedia.integration.test.js.
 */
jest.unmock('uuid');

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const request = require('supertest');
const app = require('../../src/app');
const TokenService = require('../../src/services/tokenService');
const models = require('../../src/models');
const studio = require('../../src/services/voiceStudioService');
const { saveEpisodeScript } = require('../../src/services/scriptSave');
const migration = require('../../src/migrations/20261027200000-create-voice-studio-tables');
// Timeline C1's dialogue placements hold foreign keys to these tables, so its (empty) tables come down
// first and go back up after: the order a rollback runs in.
const editMigration = require('../../src/migrations/20261028100000-create-episode-edit-tables');
const footageMigration = require('../../src/migrations/20261030120000-create-voice-footage-jobs');
// Phase 1's identity column lives on line_voice_associations, which B1-1 drops
// and recreates: it goes back on after, or every later associate() in this
// file writes a column that is no longer there.
const identityMigration = require('../../src/migrations/20261205120000-add-line-voice-association-registry-character');

const { sequelize } = models;

// #3966: these suites drop tables. The table set is snapshotted here, before
// anything runs, and checked at the very bottom of the file, after the
// suite's own restore — so an incomplete rollback fails in THIS file instead
// of in whichever later file happens to read the missing table first.
// Declaration order matters: Jest runs beforeAll and afterAll in the order
// they are declared, so this call must stay first and `check()` last.
const { tableSetGuard } = require('../helpers/migrationDatabase');
const schemaGuard = tableSetGuard({ label: 'voiceStudio.integration' });
schemaGuard.snapshot();
const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

const uuid = () => crypto.randomUUID();
const run = (sql, replacements = {}) => sequelize.query(sql, { replacements });
const rows = async (sql, replacements = {}) => (await run(sql, replacements))[0];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-b1-'));

// ── fake media: a file's JSON says whether it has audio and how long it is ──
const uploads = [];
const stored = new Map();
// The query parameter a presigned GET carries. Named here once so the tests can
// say "signed" and "not signed" without a real signature anywhere near them.
const SIG = 'X-Amz-Signature';
// Held in a name so a test can swap one function and put the rest back.
const MEDIA = {
  async probe(p) {
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    return { hasAudio: !!j.audio, duration_ms: j.ms || null, sample_rate: j.audio ? 48000 : null, channels: j.audio ? 1 : null };
  },
  sha256File: async (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'),
  async upload(p, key) { uploads.push(key); stored.set(key, fs.readFileSync(p)); return `https://s3.example/${key}`; },
  // Sources play from a short-lived signed GET (D5b). The stub stands in for the
  // signature so no test signs for real; it is async, as the real signer is.
  url: async (key) => `https://s3.example/${key}?${SIG}=stub`,
  async download(key, p) { if (!stored.has(key)) throw new Error(`no such key ${key}`); fs.writeFileSync(p, stored.get(key)); },
  tmpPath: async (name) => path.join(TMP, `${name}-${uuid()}`),
  removeFile: async (p) => { try { fs.unlinkSync(p); } catch (err) { if (err.code !== 'ENOENT') console.error('remove', err.message); } },
};
studio.setMedia(MEDIA);
// What assetBucket.requireAssetBucket throws when no bucket is configured: the
// only way signing fails before it reaches AWS.
const noBucket = () => { const e = new Error('No S3 bucket is set on the server (S3_PRIMARY_BUCKET)'); e.status = 503; throw e; };
const withNoBucket = async (fn) => {
  studio.setMedia({ ...MEDIA, url: async () => noBucket() });
  try { return await fn(); } finally { studio.setMedia(MEDIA); }
};
const audioFile = (ms, { audio = true, name = 'take.wav', salt = uuid() } = {}) => {
  const p = path.join(TMP, `${uuid()}${path.extname(name)}`);
  fs.writeFileSync(p, JSON.stringify({ audio, ms, salt }));
  return { path: p, originalname: name, mimetype: 'audio/wav', size: fs.statSync(p).size };
};

const beat = (n, ...lines) => [`## BEAT: ${n} · Beat ${n}`, ...lines].join('\n');
const SCRIPT = [
  beat(6, 'Lala: "This is my moment."', 'Guest: "Love the look!"', 'Lala: Okay.', 'Prime: right', 'Lala: Okay.'),
  beat(8, 'Lala: "Closet time."'),
].join('\n\n');

(shouldSkip ? describe.skip : describe)('Voice Studio B1 (Postgres)', () => {
  const show = uuid();
  const episodes = [];
  const USER = 'test-b1-admin';
  let adminToken;
  let userToken;

  beforeAll(async () => {
    await run('INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:id, :n, :n, NOW(), NOW())', { id: show, n: `b1-${show.slice(0, 8)}` });
    adminToken = TokenService.generateTokenPair({ id: USER, email: 'a@b1.dev', name: 'Admin', groups: ['ADMIN'], role: 'ADMIN' }).accessToken;
    userToken = TokenService.generateTokenPair({ id: 'test-b1-user', email: 'u@b1.dev', name: 'User', groups: ['USER'], role: 'USER' }).accessToken;
  });

  afterAll(async () => {
    if (episodes.length) {
      const e = { e: episodes };
      await run(`DELETE FROM line_voice_reconfirmations WHERE approval_id IN (SELECT id FROM line_voice_approvals WHERE episode_id IN (:e))`, e);
      await run('UPDATE line_voice_approvals SET superseded_by = NULL WHERE episode_id IN (:e)', e);
      await run('DELETE FROM line_voice_approvals WHERE episode_id IN (:e)', e);
      await run('DELETE FROM line_voice_candidate_revisions WHERE candidate_id IN (SELECT id FROM line_voice_candidates WHERE episode_id IN (:e))', e);
      await run('UPDATE line_voice_associations SET superseded_by = NULL WHERE episode_id IN (:e)', e);
      await run('DELETE FROM line_voice_associations WHERE episode_id IN (:e)', e);
      await run('DELETE FROM line_voice_candidates WHERE episode_id IN (:e)', e);
      await run('DELETE FROM voice_source_assets WHERE episode_id IN (:e)', e);
      await run('DELETE FROM script_voice_clips WHERE episode_id IN (:e)', e);
      await run('DELETE FROM episode_script_versions WHERE episode_id IN (:e)', e);
      await run('DELETE FROM episodes WHERE id IN (:e)', e);
    }
    await run('DELETE FROM shows WHERE id = :show', { show });
    fs.rmSync(TMP, { recursive: true, force: true });
    await sequelize.close();
  });

  const makeEpisode = async (script = SCRIPT) => {
    const ep = uuid();
    episodes.push(ep);
    await run(`INSERT INTO episodes (id, show_id, title, episode_number, status, script_content, script_locked_beats, created_at, updated_at)
      VALUES (:ep, :show, 'B1', :n, 'draft', :script, '[]'::jsonb, NOW(), NOW())`, { ep, show, n: 5000 + episodes.length, script });
    return ep;
  };
  const stateOf = (ep) => studio.episodeState(sequelize, ep);
  // A take tied to (beat, index) and its latest revision.
  const takeAt = async (ep, b, i, { ms = 2000 } = {}) => {
    const { source } = await studio.createSource(sequelize, { episodeId: ep, kind: 'uploaded', file: audioFile(ms), userId: USER });
    const { candidate, revision } = await studio.createCandidate(sequelize, { episodeId: ep, sourceAssetId: source.id, userId: USER });
    const { revision: rev } = await stateOf(ep);
    await studio.associate(sequelize, { episodeId: ep, candidateId: candidate.id, scriptRevision: rev, beatNumber: b, lineIndex: i, userId: USER });
    return { source, candidate, revision };
  };
  const approveTake = async (ep, take, expected = null) => studio.approve(sequelize, {
    episodeId: ep, candidateId: take.candidate.id, candidateRevisionId: take.revision.id, scriptRevision: (await stateOf(ep)).revision,
    expectedApprovalId: expected, userId: USER,
  });
  const saveScript = (ep, text, opts = {}) => saveEpisodeScript(models, ep, { writer: 'test', compose: async () => ({ script: text }), ...opts });
  const summaryOf = (ep) => studio.summary(sequelize, { episodeId: ep });
  const stateOfApproval = async (ep, id) => (await summaryOf(ep)).approvals.find((a) => a.approval_id === id);
  const approvalRow = async (id) => (await rows('SELECT * FROM line_voice_approvals WHERE id = :id', { id }))[0];
  const versionIds = async (ep) => (await rows('SELECT id FROM episode_script_versions WHERE episode_id = :ep', { ep })).map((r) => r.id);
  // The save number is a BIGINT: compared as a decimal string, counted with BigInt.
  const plus = (seq, n) => (BigInt(seq) + BigInt(n)).toString();
  const expectRefusal = async (promise, status, code) => {
    await expect(promise).rejects.toMatchObject({ status, ...(code ? { code } : {}) });
  };

  test('B1-1 migration: down refuses while a table has a row; empty, it drops and up recreates', async () => {
    const ep = await makeEpisode();
    await studio.createSource(sequelize, { episodeId: ep, kind: 'uploaded', file: audioFile(1000), userId: USER });
    await expect(migration.down(sequelize.getQueryInterface())).rejects.toThrow(/Refusing to drop voice_source_assets/);
    const [{ n }] = await rows('SELECT count(*)::int AS n FROM voice_source_assets WHERE episode_id = :ep', { ep });
    expect(n).toBe(1);
    // Empty the tables (only this suite writes them), then down and up.
    // Tables that reference Voice Studio's (C1's edit tables; V2's footage jobs) go down first and come back after.
    const [{ footage }] = await rows("SELECT to_regclass('public.voice_footage_jobs') IS NOT NULL AS footage");
    if (footage) await run('DELETE FROM voice_footage_jobs');
    await run('DELETE FROM line_voice_candidate_revisions'); await run('DELETE FROM line_voice_candidates'); await run('DELETE FROM voice_source_assets');
    const [{ edit }] = await rows("SELECT to_regclass('public.timeline_items') IS NOT NULL AS edit");
    if (footage) await footageMigration.down(sequelize.getQueryInterface());
    if (edit) await editMigration.down(sequelize.getQueryInterface());
    await migration.down(sequelize.getQueryInterface());
    const [{ reg }] = await rows("SELECT to_regclass('public.voice_source_assets') AS reg");
    expect(reg).toBeNull();
    await migration.up(sequelize.getQueryInterface());
    await identityMigration.up(sequelize.getQueryInterface());
    if (edit) await editMigration.up(sequelize.getQueryInterface());
    if (footage) await footageMigration.up(sequelize.getQueryInterface());
    for (const table of ['voice_source_assets', 'line_voice_candidates', 'line_voice_associations', 'line_voice_candidate_revisions', 'line_voice_approvals', 'line_voice_reconfirmations']) {
      const [{ reg: there }] = await rows('SELECT to_regclass(:name)::text AS reg', { name: `public.${table}` });
      expect(there).toBe(table);
    }
    const [{ col }] = await rows(`SELECT count(*)::int AS col FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'line_voice_associations' AND column_name = 'registry_character_id'`);
    expect(col).toBe(1);
  });

  test('B1-2 upload: bad type and no audio refused before S3; duration from the probe; sha256 stored', async () => {
    const ep = await makeEpisode();
    const before = uploads.length;
    await expectRefusal(studio.createSource(sequelize, { episodeId: ep, kind: 'uploaded', file: audioFile(1000, { name: 'take.txt' }) }), 400, 'BAD_TYPE');
    await expectRefusal(studio.createSource(sequelize, { episodeId: ep, kind: 'uploaded', file: audioFile(1000, { audio: false }) }), 400, 'NO_AUDIO');
    await expectRefusal(studio.createSource(sequelize, { episodeId: ep, kind: 'uploaded', file: audioFile(601000) }), 400, 'TOO_LONG');
    expect(uploads.length).toBe(before);
    const file = audioFile(1234);
    const { source } = await studio.createSource(sequelize, { episodeId: ep, kind: 'uploaded', file, userId: USER });
    expect(source.duration_ms).toBe(1234);
    expect(source.sha256).toBe(crypto.createHash('sha256').update(fs.readFileSync(file.path)).digest('hex'));
    expect(source.s3_key).toBe(`episodes/${ep}/voice/sources/${source.sha256}.wav`);
    // The same file again is the same source, not a second upload.
    const again = await studio.createSource(sequelize, { episodeId: ep, kind: 'uploaded', file, userId: USER });
    expect(again).toMatchObject({ existed: true, source: { id: source.id } });
    expect(uploads.length).toBe(before + 1);
  });

  test('B1-2 routes: off unless switched on; writes need ADMIN; the upload goes through multipart', async () => {
    const ep = await makeEpisode();
    const prev = process.env.VOICE_STUDIO;
    try {
      delete process.env.VOICE_STUDIO;
      const off = await request(app).get(`/api/v1/voice-studio/${ep}/summary`).set('Authorization', `Bearer ${adminToken}`);
      expect(off.status).toBe(404);
      expect(off.body.code).toBe('VOICE_STUDIO_OFF');
      process.env.VOICE_STUDIO = 'on';
      const read = await request(app).get(`/api/v1/voice-studio/${ep}/summary`).set('Authorization', `Bearer ${userToken}`);
      expect(read.status).toBe(403); // Voice Studio is for admins only (2026-10-28)
      expect((await request(app).get(`/api/v1/voice-studio/${ep}/summary`).set('Authorization', `Bearer ${adminToken}`)).status).toBe(200);
      const f = audioFile(1500);
      const forbidden = await request(app).post(`/api/v1/voice-studio/${ep}/sources`).set('Authorization', `Bearer ${userToken}`)
        .field('kind', 'uploaded').attach('audio', f.path, 'line.wav');
      expect(forbidden.status).toBe(403);
      const ok = await request(app).post(`/api/v1/voice-studio/${ep}/sources`).set('Authorization', `Bearer ${adminToken}`)
        .field('kind', 'uploaded').attach('audio', f.path, 'line.wav');
      expect(ok.status).toBe(201);
      expect(ok.body.data.source.duration_ms).toBe(1500);
      const badType = await request(app).post(`/api/v1/voice-studio/${ep}/sources`).set('Authorization', `Bearer ${adminToken}`)
        .field('kind', 'uploaded').attach('audio', f.path, 'line.exe');
      expect(badType.status).toBe(400);
    } finally {
      if (prev === undefined) delete process.env.VOICE_STUDIO; else process.env.VOICE_STUDIO = prev;
    }
  });

  test('B1-3 a second take for the same line leaves the first and its source untouched', async () => {
    const ep = await makeEpisode();
    const first = await takeAt(ep, 6, 0);
    const srcBefore = (await rows('SELECT * FROM voice_source_assets WHERE id = :id', { id: first.source.id }))[0];
    const second = await takeAt(ep, 6, 0);
    expect(second.candidate.id).not.toBe(first.candidate.id);
    const takes = await studio.listTakes(sequelize, { episodeId: ep });
    expect(takes.filter((t) => t.beat_number === 6 && t.line_index === 0)).toHaveLength(2);
    expect((await rows('SELECT * FROM voice_source_assets WHERE id = :id', { id: first.source.id }))[0]).toEqual(srcBefore);
  });

  test('B1-4 associate: stale or missing revision 409; mismatched line, Prime line, beat out of range refused', async () => {
    const ep = await makeEpisode();
    const { source } = await studio.createSource(sequelize, { episodeId: ep, kind: 'uploaded', file: audioFile(1000), userId: USER });
    const { candidate } = await studio.createCandidate(sequelize, { episodeId: ep, sourceAssetId: source.id, userId: USER });
    const stale = (await stateOf(ep)).revision;
    await saveScript(ep, SCRIPT.replace('Lala: "Closet time."', 'Lala: "Closet!"'));
    const args = { episodeId: ep, candidateId: candidate.id, beatNumber: 6, lineIndex: 0, userId: USER };
    await expectRefusal(studio.associate(sequelize, { ...args, scriptRevision: stale }), 409, 'SCRIPT_CHANGED');
    await expectRefusal(studio.associate(sequelize, { ...args, scriptRevision: undefined }), 409, 'SCRIPT_REVISION_REQUIRED');
    const rev = (await stateOf(ep)).revision;
    await expectRefusal(studio.associate(sequelize, { ...args, scriptRevision: rev, lineIndex: 3 }), 409, 'PRIME_LINE');
    await expectRefusal(studio.associate(sequelize, { ...args, scriptRevision: rev, lineIndex: 40 }), 409, 'NO_SUCH_LINE');
    await expectRefusal(studio.associate(sequelize, { ...args, scriptRevision: rev, beatNumber: 15 }), 400, 'BAD_BEAT');
    await expectRefusal(studio.associate(sequelize, { ...args, scriptRevision: rev, beatNumber: 7 }), 409, 'NO_SUCH_LINE');
    const [{ n }] = await rows('SELECT count(*)::int AS n FROM line_voice_associations WHERE candidate_id = :c', { c: candidate.id });
    expect(n).toBe(0);
    // Another episode's take is not found here.
    const other = await makeEpisode();
    await expectRefusal(studio.associate(sequelize, { ...args, episodeId: other, scriptRevision: (await stateOf(other)).revision }), 404);
  });

  test('B1-6 approve needs bound, current association and latest revision; a re-trim makes it outdated_take', async () => {
    const ep = await makeEpisode();
    const take = await takeAt(ep, 6, 2);
    const { approval_id: id } = await approveTake(ep, take);
    expect((await stateOfApproval(ep, id))).toMatchObject({ state: 'current', playable: true });
    await studio.reviseCandidate(sequelize, { episodeId: ep, candidateId: take.candidate.id, settings: { in_ms: 100 }, userId: USER });
    expect((await stateOfApproval(ep, id))).toMatchObject({ state: 'outdated_take', reason: 'take_changed', playable: false });
    // The old revision cannot be approved; the new one can.
    await expectRefusal(approveTake(ep, take, id), 409, 'NOT_LATEST_REVISION');
    const latest = (await rows('SELECT id FROM line_voice_candidate_revisions WHERE candidate_id = :c ORDER BY revision_no DESC LIMIT 1', { c: take.candidate.id }))[0];
    const again = await approveTake(ep, { ...take, revision: latest }, id);
    expect(again.superseded).toEqual([id]);
    expect(await approvalRow(id)).toMatchObject({ invalidated_reason: 'take_changed', superseded_by: again.approval_id });
    // A take with no line cannot be approved; nor can a write that does not say what it expects at the line.
    const { source } = await studio.createSource(sequelize, { episodeId: ep, kind: 'uploaded', file: audioFile(900), userId: USER });
    const loose = await studio.createCandidate(sequelize, { episodeId: ep, sourceAssetId: source.id, userId: USER });
    await expectRefusal(approveTake(ep, loose), 409, 'NOT_ASSOCIATED');
    await expectRefusal(studio.approve(sequelize, { episodeId: ep, candidateId: take.candidate.id, candidateRevisionId: latest.id, scriptRevision: (await stateOf(ep)).revision, userId: USER }), 400, 'EXPECTED_APPROVAL_REQUIRED');
  });

  test('B1-6 revision ranges are checked against the probed source length', async () => {
    const ep = await makeEpisode();
    const take = await takeAt(ep, 6, 0, { ms: 1000 });
    const revise = (settings) => studio.reviseCandidate(sequelize, { episodeId: ep, candidateId: take.candidate.id, settings, userId: USER });
    await expectRefusal(revise({ out_ms: 1001 }), 400, 'BAD_RANGE');
    await expectRefusal(revise({ in_ms: 500, out_ms: 500 }), 400, 'BAD_RANGE');
    await expectRefusal(revise({ gain_db: 13 }), 400, 'BAD_GAIN');
    await expectRefusal(revise({ fade_in_ms: 600, fade_out_ms: 600 }), 400, 'BAD_FADE');
    const { revision } = await revise({ gain_db: 0.3, fade_in_ms: 40 });
    expect(revision).toMatchObject({ revision_no: 2, gain_db: '0.3', fade_in_ms: 40, in_ms: 0, out_ms: 1000 });
  });

  test('B1-7 a script save puts approvals up for review; a stale batch writes nothing; a current one confirms them', async () => {
    const ep = await makeEpisode();
    const { approval_id: idA } = await approveTake(ep, await takeAt(ep, 6, 0));
    const { approval_id: idB } = await approveTake(ep, await takeAt(ep, 6, 1));
    const stale = (await stateOf(ep)).revision;
    // Beat 8 edited: beat 6's lines unchanged.
    await saveScript(ep, SCRIPT.replace('Lala: "Closet time."', 'Lala: "Closet, now!"'));
    const sum = await summaryOf(ep);
    expect(sum.counts).toEqual({ needs_review: 2 });
    expect(sum.approvals.map((a) => [a.reason, a.playable])).toEqual([['script_saved', false], ['script_saved', false]]);
    const items = sum.approvals.map((x) => ({ approval_id: x.approval_id, context_hash: x.context_hash }));
    await expectRefusal(studio.reconfirm(sequelize, { episodeId: ep, scriptRevision: stale, items, userId: USER }), 409, 'SCRIPT_CHANGED');
    const [{ n }] = await rows('SELECT count(*)::int AS n FROM line_voice_reconfirmations WHERE approval_id IN (:ids)', { ids: [idA, idB] });
    expect(n).toBe(0);
    const out = await studio.reconfirm(sequelize, { episodeId: ep, scriptRevision: sum.script_revision, items, userId: USER });
    expect(out.confirmed.sort()).toEqual([idA, idB].sort());
    expect((await summaryOf(ep)).counts).toEqual({ current: 2 });
  });

  test('B1-7 a neighbour edited: the unchanged line is reviewed, never invalidated; the edited line is', async () => {
    const ep = await makeEpisode();
    const { approval_id: idA } = await approveTake(ep, await takeAt(ep, 6, 0));
    const { approval_id: idB } = await approveTake(ep, await takeAt(ep, 6, 1));
    // Guest's line (B) edited: A keeps its words and place, its neighbour changed.
    await saveScript(ep, SCRIPT.replace('Guest: "Love the look!"', 'Guest: "Love it!"'));
    const sum = await summaryOf(ep);
    const a = sum.approvals.find((x) => x.approval_id === idA);
    expect(a).toMatchObject({ state: 'needs_review', reason: 'neighbours_changed', playable: false });
    expect(a.context_hash).not.toBe(a.approved_context_hash);
    expect(sum.approvals.find((x) => x.approval_id === idB)).toMatchObject({ state: 'unbound', reason: 'words_changed' });
    // Shown with the line as it is now; confirmed against that context.
    const items = sum.approvals.map((x) => ({ approval_id: x.approval_id, context_hash: x.context_hash }));
    const out = await studio.reconfirm(sequelize, { episodeId: ep, scriptRevision: sum.script_revision, items, userId: USER });
    expect(out.confirmed).toEqual([idA]);
    expect(out.refused).toEqual([expect.objectContaining({ approval_id: idB, state: 'unbound', reason: 'words_changed' })]);
    expect(await approvalRow(idA)).toMatchObject({ invalidated_at: null, superseded_at: null, revoked_at: null });
    expect((await approvalRow(idB)).invalidated_reason).toBe('words_changed');
    expect((await stateOfApproval(ep, idA))).toMatchObject({ state: 'current', playable: true });
    // The Guest line put back: B stays invalid (recorded); A is up for review again, not invalidated.
    await saveScript(ep, SCRIPT);
    expect((await stateOfApproval(ep, idB)).state).toBe('invalid');
    // Against its approved context it is unchanged; the script was saved since its re-confirmation.
    expect((await stateOfApproval(ep, idA))).toMatchObject({ state: 'needs_review', reason: 'script_saved' });
  });

  test('B1-7 an already current approval is not confirmed again; a wrong context is refused', async () => {
    const ep = await makeEpisode();
    const { approval_id: id } = await approveTake(ep, await takeAt(ep, 6, 0));
    const confirm = async (hash) => studio.reconfirm(sequelize, { episodeId: ep, scriptRevision: (await stateOf(ep)).revision, items: [{ approval_id: id, context_hash: hash }], userId: USER });
    expect((await confirm((await stateOfApproval(ep, id)).context_hash)).refused).toEqual([{ approval_id: id, reason: 'already_current' }]);
    await saveScript(ep, SCRIPT.replace('Lala: "Closet time."', 'Lala: "Closet, now!"'));
    const x = await stateOfApproval(ep, id);
    expect(x.state).toBe('needs_review');
    expect((await confirm('f'.repeat(64))).refused).toEqual([{ approval_id: id, reason: 'context_mismatch' }]);
    expect((await confirm(x.context_hash)).confirmed).toEqual([id]);
    expect((await stateOfApproval(ep, id)).state).toBe('current');
  });

  test('B1-8 A -> B -> A: the restored script has the approved revision, but the approval is not current again by itself', async () => {
    const ep = await makeEpisode();
    const B = SCRIPT.replace('This is my moment.', 'This is my time.');
    const take = await takeAt(ep, 6, 0);
    const { approval_id: id } = await approveTake(ep, take);
    const approved = await stateOf(ep);
    expect(String((await approvalRow(id)).pinned_script_seq)).toBe(approved.seq);
    // B: the line changed, and nothing observed it. Then A again.
    await saveScript(ep, B);
    await saveScript(ep, SCRIPT);
    const restored = await stateOf(ep);
    expect(restored.revision).toBe(approved.revision);
    expect(restored.seq).toBe(plus(approved.seq, 2));
    expect((await stateOfApproval(ep, id))).toMatchObject({ state: 'needs_review', reason: 'script_saved', playable: false });

    // Observed: at B, approving another take for that line records the approval invalid; A again does not revive it.
    await saveScript(ep, B);
    const other = await takeAt(ep, 6, 0);
    const { approval_id: next } = await approveTake(ep, other, id);
    await saveScript(ep, SCRIPT);
    expect(await approvalRow(id)).toMatchObject({ invalidated_reason: 'words_changed', superseded_by: next });
    const listed = (await summaryOf(ep)).approvals.filter((a) => a.beat_number === 6 && a.line_index === 0);
    expect(listed.map((a) => a.candidate_id)).toEqual([other.candidate.id]);
    const out = await studio.reconfirm(sequelize, { episodeId: ep, scriptRevision: (await stateOf(ep)).revision, items: [{ approval_id: id, context_hash: 'a'.repeat(64) }], userId: USER });
    expect(out.confirmed).toEqual([]);
  });

  test('B1-8 an edited line with an identical twin is not guessed: it waits for a person, then is withdrawn and replaced', async () => {
    const ep = await makeEpisode();
    const { approval_id: id } = await approveTake(ep, await takeAt(ep, 6, 2));
    await saveScript(ep, SCRIPT.replace('Lala: Okay.\nPrime', 'Lala: Fine then.\nPrime'));
    expect(await stateOfApproval(ep, id)).toMatchObject({ state: 'ambiguous', reason: 'moved_or_edited', playable: false, resolution: { candidates: [4] } });
    const other = await takeAt(ep, 6, 2);
    await expectRefusal(approveTake(ep, other, id), 409, 'LINE_HAS_UNRESOLVED_APPROVAL');
    await studio.revokeApproval(sequelize, { episodeId: ep, approvalId: id, userId: USER });
    const { approval_id: next } = await approveTake(ep, other, null);
    expect(await approvalRow(id)).toMatchObject({ superseded_by: next, invalidated_at: null });
    expect((await approvalRow(id)).revoked_at).not.toBeNull();
  });

  test('A -> empty -> A, repeated: the save number moves on each time, so an old approval never comes back by itself', async () => {
    const ep = await makeEpisode();
    // An earlier empty round trip first: after it the newest version already holds A (the case version rows missed).
    await saveScript(ep, '');
    await saveScript(ep, SCRIPT);
    const take = await takeAt(ep, 6, 2);
    const { approval_id: id } = await approveTake(ep, take);
    const approved = await stateOf(ep);
    for (let cycle = 0; cycle < 3; cycle += 1) {
      await saveScript(ep, '');
      expect((await stateOfApproval(ep, id)).state).toBe('unbound');
      await saveScript(ep, SCRIPT);
      const now = await stateOf(ep);
      expect(now.revision).toBe(approved.revision);
      expect(now.seq).toBe(plus(approved.seq, 2 * (cycle + 1)));
      expect(await stateOfApproval(ep, id)).toMatchObject({ state: 'needs_review', reason: 'script_saved', playable: false });
    }
    expect((await studio.playableApprovals(sequelize, { episodeId: ep })).takes).toEqual([]);
    // Only a person's re-confirmation makes it current again, pinned to the new save number.
    const x = await stateOfApproval(ep, id);
    await studio.reconfirm(sequelize, { episodeId: ep, scriptRevision: (await stateOf(ep)).revision, items: [{ approval_id: id, context_hash: x.context_hash }], userId: USER });
    expect((await stateOfApproval(ep, id)).state).toBe('current');
    const [conf] = await rows('SELECT pinned_script_seq::text AS seq FROM line_voice_reconfirmations WHERE approval_id = :id', { id });
    expect(conf.seq).toBe((await stateOf(ep)).seq);
  });

  test('version rows with the same time, or a frozen clock, do not decide anything: the save number does', async () => {
    const ep = await makeEpisode();
    await saveScript(ep, SCRIPT.replace('This is my moment.', 'This is my moment 0.'));
    const { approval_id: id } = await approveTake(ep, await takeAt(ep, 8, 0));
    // Saves with the clock frozen: their version rows all share one created_at, the approval's own version's too.
    jest.useFakeTimers({ now: new Date('2026-10-27T12:00:00.000Z'), doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'hrtime', 'performance'] });
    try {
      await saveScript(ep, SCRIPT.replace('This is my moment.', 'This is my moment 1.'));
      await saveScript(ep, SCRIPT.replace('This is my moment.', 'This is my moment 0.'));
    } finally {
      jest.useRealTimers();
    }
    await run('UPDATE episode_script_versions SET created_at = :t WHERE episode_id = :ep', { ep, t: '2026-10-27T12:00:00.000Z' });
    expect((await rows('SELECT DISTINCT created_at FROM episode_script_versions WHERE episode_id = :ep', { ep }))).toHaveLength(1);
    // Back to the approved text, every version at one time: still a save since, so still for review.
    expect(await stateOfApproval(ep, id)).toMatchObject({ state: 'needs_review', reason: 'script_saved' });
  });

  test('saves at once around an approval: each moves the save number on, and the approval needs review after any of them', async () => {
    const ep = await makeEpisode();
    const { approval_id: id } = await approveTake(ep, await takeAt(ep, 8, 0));
    const before = (await stateOf(ep)).seq;
    await Promise.all([1, 2, 3, 4].map((n) => saveScript(ep, SCRIPT.replace('This is my moment.', `At once ${n}.`))));
    expect((await stateOf(ep)).seq).toBe(plus(before, 4));
    expect((await stateOfApproval(ep, id)).state).toBe('needs_review');
  });

  test('every save that changes the text moves the save number on (save, lock, generate, restore); nothing else does', async () => {
    const ep = await makeEpisode();
    const take = await takeAt(ep, 8, 0);
    const seen = [];
    const step = async (fn) => { await fn(); const v = (await stateOf(ep)).seq; expect(seen).not.toContain(v); seen.push(v); };
    const line = (n) => SCRIPT.replace('This is my moment.', `This is my moment ${n}.`);
    await step(() => saveScript(ep, line(1), { source: 'save' }));
    await step(() => saveScript(ep, line(2), { source: 'lock' }));
    await step(() => saveScript(ep, line(3), { source: 'generate' }));
    const restoreTo = (await rows("SELECT id, script_content FROM episode_script_versions WHERE episode_id = :ep AND script_content = :t", { ep, t: line(1) }))[0];
    await step(() => saveEpisodeScript(models, ep, { writer: 'test', source: 'save', restoredFrom: restoreTo.id, compose: async () => ({ script: restoreTo.script_content }) }));
    const sources = (await rows('SELECT source FROM episode_script_versions WHERE episode_id = :ep', { ep })).map((r) => r.source).sort();
    expect(sources).toEqual(['generate', 'lock', 'restore', 'save']);

    // Approved now; then a lock-only save (same text) and edits to the episode that are not the script.
    const { approval_id: id } = await approveTake(ep, take);
    const pinned = (await stateOf(ep)).seq;
    await saveEpisodeScript(models, ep, { writer: 'test', source: 'lock', compose: async (row) => ({ script: row.script_content, lockedBeats: [6] }) });
    await run(`UPDATE episodes SET title = 'Renamed', episode_title = 'New', air_date = NOW(), total_income = 1200, total_expenses = 300,
      money_plan = '{"coins": 50}'::jsonb, distribution_metadata = '{"x": 1}'::jsonb, description = 'd', updated_at = NOW() WHERE id = :ep`, { ep });
    expect((await stateOf(ep)).seq).toBe(pinned);
    expect((await stateOfApproval(ep, id))).toMatchObject({ state: 'current', playable: true });
  });

  test('B1-9 two approvals sent with the same expected approval race: exactly one is saved, the other is a 409', async () => {
    for (let round = 0; round < 5; round += 1) {
      const ep = await makeEpisode();
      const a = await takeAt(ep, 6, 0);
      const b = await takeAt(ep, 6, 0);
      const results = await Promise.allSettled([approveTake(ep, a, null), approveTake(ep, b, null)]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const refused = results.filter((r) => r.status === 'rejected');
      expect(refused).toHaveLength(1);
      expect(refused[0].reason).toMatchObject({ status: 409, code: 'APPROVAL_CHANGED' });
      const inForce = await rows('SELECT id FROM line_voice_approvals WHERE episode_id = :ep AND superseded_at IS NULL AND invalidated_at IS NULL AND revoked_at IS NULL', { ep });
      expect(inForce).toHaveLength(1);
      // The loser's view is stale; with the winner as its expected approval it can replace it.
      const winner = inForce[0].id;
      const loser = results[0].status === 'rejected' ? a : b;
      expect((await approveTake(ep, loser, winner)).superseded).toEqual([winner]);
    }
    // The same take sent twice at once from one view, and a made-up expected approval.
    const ep = await makeEpisode();
    const c = await takeAt(ep, 6, 0);
    const twice = await Promise.allSettled([approveTake(ep, c, null), approveTake(ep, c, null)]);
    expect(twice.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(twice.find((r) => r.status === 'rejected').reason).toMatchObject({ status: 409, code: 'APPROVAL_CHANGED' });
    await expectRefusal(approveTake(ep, c, uuid()), 409, 'APPROVAL_CHANGED');
  });

  test('B1-10 an approval racing a script save waits for it, then is refused against the new revision', async () => {
    const ep = await makeEpisode();
    const take = await takeAt(ep, 6, 0);
    const rev = (await stateOf(ep)).revision;
    let release;
    const gate = new Promise((r) => { release = r; });
    // The save holds the episode row (FOR UPDATE) while it composes.
    const saving = saveEpisodeScript(models, ep, { writer: 'test', compose: async () => { await gate; return { script: SCRIPT.replace('Lala: "Closet time."', 'Lala: "Closet!"') }; } });
    await sleep(150);
    const approving = studio.approve(sequelize, { episodeId: ep, candidateId: take.candidate.id, candidateRevisionId: take.revision.id, scriptRevision: rev, expectedApprovalId: null, userId: USER });
    let settled = false;
    approving.then(() => { settled = true; }, () => { settled = true; });
    await sleep(300);
    expect(settled).toBe(false); // waiting on the save's row lock
    release();
    await saving;
    await expectRefusal(approving, 409, 'SCRIPT_CHANGED');
    const [{ n }] = await rows('SELECT count(*)::int AS n FROM line_voice_approvals WHERE episode_id = :ep', { ep });
    expect(n).toBe(0);
  });

  test('B1-10 a script save racing an approval waits for it; the approval keeps the save number it saw and then needs review', async () => {
    const ep = await makeEpisode();
    await saveScript(ep, SCRIPT.replace('This is my moment.', 'This is my moment!'));
    const take = await takeAt(ep, 8, 0);
    const rev = (await stateOf(ep)).revision;
    const before = (await stateOf(ep)).seq;
    // Hold the line's lock elsewhere, so the approval stops inside its transaction, after FOR SHARE on the episode.
    let releaseLine;
    const lineHeld = new Promise((r) => { releaseLine = r; });
    let held;
    const heldReady = new Promise((r) => { held = r; });
    const holder = sequelize.transaction(async (t) => {
      await sequelize.query('SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))', { replacements: { key: `voice-line:${ep}:8:0` }, transaction: t });
      held();
      await lineHeld;
    });
    await heldReady;
    const approving = studio.approve(sequelize, { episodeId: ep, candidateId: take.candidate.id, candidateRevisionId: take.revision.id, scriptRevision: rev, expectedApprovalId: null, userId: USER });
    await sleep(200);
    let saved = false;
    const saving = saveScript(ep, SCRIPT).then(() => { saved = true; });
    await sleep(300);
    expect(saved).toBe(false); // the save waits for the approval's FOR SHARE
    releaseLine();
    await holder;
    const { approval_id: id } = await approving;
    await saving;
    expect(String((await approvalRow(id)).pinned_script_seq)).toBe(before);
    expect((await stateOf(ep)).seq).toBe(plus(before, 1));
    expect((await stateOfApproval(ep, id)).state).toBe('needs_review');
  });

  test('repeated dialogue: identical lines are approved apart by index; occurrence is stored, not part of the identity', async () => {
    const REPEAT = beat(4, 'Lala: Okay.', 'Prime: Go.', 'Lala: Okay.', 'Lala: Okay.');
    const ep = await makeEpisode(REPEAT);
    const ids = {};
    for (const i of [0, 2, 3]) ids[i] = (await approveTake(ep, await takeAt(ep, 4, i))).approval_id;
    let sum = await summaryOf(ep);
    expect(sum.approvals.map((a) => [a.line_index, a.occurrence, a.state])).toEqual([[0, 1, 'current'], [2, 2, 'current'], [3, 3, 'current']]);
    // A second take for the second "Okay.": the page must name the approval it replaces.
    const second = await takeAt(ep, 4, 2);
    await expectRefusal(approveTake(ep, second, null), 409, 'APPROVAL_CHANGED');
    const replaced = await approveTake(ep, second, ids[2]);
    expect(replaced.superseded).toEqual([ids[2]]);
    sum = await summaryOf(ep);
    expect(sum.approvals.map((a) => a.approval_id)).toEqual([ids[0], replaced.approval_id, ids[3]]);
    expect(sum.counts).toEqual({ current: 3 });

    // The first "Okay." deleted: every remaining "Okay." could be any of the takes. None plays, none is invalidated.
    await saveScript(ep, beat(4, 'Prime: Go.', 'Lala: Okay.', 'Lala: Okay.'));
    sum = await summaryOf(ep);
    expect(sum.approvals.map((a) => [a.line_index, a.state, a.playable])).toEqual([[0, 'ambiguous', false], [2, 'ambiguous', false], [3, 'ambiguous', false]]);
    expect(sum.approvals[0].resolution.candidates).toEqual([1, 2]);
    expect((await studio.playableApprovals(sequelize, { episodeId: ep })).takes).toEqual([]);
    // An ambiguous take is not approved again by itself either.
    const a0 = (await rows('SELECT candidate_id, candidate_revision_id FROM line_voice_approvals WHERE id = :id', { id: ids[0] }))[0];
    await expectRefusal(studio.approve(sequelize, { episodeId: ep, candidateId: a0.candidate_id, candidateRevisionId: a0.candidate_revision_id, scriptRevision: (await stateOf(ep)).revision, expectedApprovalId: ids[0], userId: USER }), 409, 'NOT_BOUND');
    const rev = (await stateOf(ep)).revision;
    const resolve = (approvalId, lineIndex, expected = null) => studio.resolveApproval(sequelize, { episodeId: ep, approvalId, scriptRevision: rev, lineIndex, expectedApprovalId: expected, userId: USER });
    // A person picks: the first take is for the line now at 1, the second stays at 2.
    await expectRefusal(resolve(ids[0], 0), 409, 'NOT_A_CANDIDATE');
    const r0 = await resolve(ids[0], 1);
    const r2 = await resolve(replaced.approval_id, 2);
    // The third take could be for either, and both are taken.
    await expectRefusal(resolve(ids[3], 1), 409, 'APPROVAL_CHANGED');
    await expectRefusal(resolve(ids[3], 1, r0.approval_id), 409, 'LINE_ALREADY_APPROVED');
    await studio.revokeApproval(sequelize, { episodeId: ep, approvalId: ids[3], userId: USER });
    sum = await summaryOf(ep);
    expect(sum.approvals.map((a) => [a.line_index, a.state])).toEqual([[1, 'current'], [2, 'current'], [3, 'revoked']]);
    expect((await approvalRow(ids[0])).superseded_by).toBe(r0.approval_id);
    expect((await approvalRow(replaced.approval_id)).superseded_by).toBe(r2.approval_id);
  });

  test('a moved line waits for a person: not invalidated, not playable; put back it is up for review; confirmed it moves', async () => {
    const ep = await makeEpisode();
    const { approval_id: id } = await approveTake(ep, await takeAt(ep, 6, 0));
    const inserted = SCRIPT.replace('## BEAT: 6 · Beat 6\n', '## BEAT: 6 · Beat 6\nGuest: "Hi!"\n');
    await saveScript(ep, inserted);
    expect(await stateOfApproval(ep, id)).toMatchObject({ state: 'moved', playable: false, resolution: { candidates: [1] } });
    // Nothing approves it where it was: the take's association is not bound now.
    const latest = (await rows('SELECT candidate_id, candidate_revision_id FROM line_voice_approvals WHERE id = :id', { id }))[0];
    await expectRefusal(studio.approve(sequelize, { episodeId: ep, candidateId: latest.candidate_id, candidateRevisionId: latest.candidate_revision_id, scriptRevision: (await stateOf(ep)).revision, expectedApprovalId: id, userId: USER }), 409, 'NOT_BOUND');
    expect((await studio.playableApprovals(sequelize, { episodeId: ep })).takes).toEqual([]);
    // Reconfirming cannot move it.
    const sum = await summaryOf(ep);
    const out = await studio.reconfirm(sequelize, { episodeId: ep, scriptRevision: sum.script_revision, items: [{ approval_id: id, context_hash: 'b'.repeat(64) }], userId: USER });
    expect(out.refused).toEqual([expect.objectContaining({ approval_id: id, state: 'moved' })]);
    // Put back: the same place again, for review (never silently current).
    await saveScript(ep, SCRIPT);
    expect(await stateOfApproval(ep, id)).toMatchObject({ state: 'needs_review', reason: 'script_saved' });
    expect((await approvalRow(id)).invalidated_at).toBeNull();

    // Moved again, and a new take approved for the new line at its old place: the moved approval is resolved first.
    await saveScript(ep, inserted);
    const guest = await takeAt(ep, 6, 0);
    await expectRefusal(approveTake(ep, guest, null), 409, 'APPROVAL_CHANGED');
    await expectRefusal(approveTake(ep, guest, id), 409, 'LINE_HAS_UNRESOLVED_APPROVAL');
    const rev = (await stateOf(ep)).revision;
    const moved = await studio.resolveApproval(sequelize, { episodeId: ep, approvalId: id, scriptRevision: rev, lineIndex: 1, expectedApprovalId: null, userId: USER });
    expect(await stateOfApproval(ep, moved.approval_id)).toMatchObject({ state: 'current', line_index: 1 });
    expect(await approvalRow(id)).toMatchObject({ superseded_by: moved.approval_id, invalidated_at: null });
    await approveTake(ep, guest, null);
    expect((await summaryOf(ep)).counts).toEqual({ current: 2 });
    const history = await studio.approvalHistory(sequelize, { episodeId: ep });
    expect(history.map((h) => h.id)).toContain(id);
    expect(history).toHaveLength(3);
    // A stale page cannot confirm a move.
    await expectRefusal(studio.resolveApproval(sequelize, { episodeId: ep, approvalId: moved.approval_id, scriptRevision: rev.replace(/.$/, rev.endsWith('0') ? '1' : '0'), lineIndex: 1, expectedApprovalId: null, userId: USER }), 409, 'SCRIPT_CHANGED');
  });

  test('revoked: kept as history, never playable, once only; the line can then be approved afresh', async () => {
    const ep = await makeEpisode();
    const { approval_id: id } = await approveTake(ep, await takeAt(ep, 6, 0));
    await studio.revokeApproval(sequelize, { episodeId: ep, approvalId: id, userId: USER });
    expect(await stateOfApproval(ep, id)).toMatchObject({ state: 'revoked', playable: false, revoked_by: USER });
    await expectRefusal(studio.revokeApproval(sequelize, { episodeId: ep, approvalId: id, userId: USER }), 409, 'APPROVAL_CHANGED');
    expect((await studio.playableApprovals(sequelize, { episodeId: ep })).takes).toEqual([]);
    const { approval_id: next } = await approveTake(ep, await takeAt(ep, 6, 0), null);
    expect(await approvalRow(id)).toMatchObject({ superseded_by: next });
    expect((await approvalRow(id)).revoked_at).not.toBeNull();
    expect((await summaryOf(ep)).approvals.map((a) => a.approval_id)).toEqual([next]);
  });

  test('only current approvals are playable: review, unbound, moved, ambiguous and revoked never are', async () => {
    const ep = await makeEpisode();
    const { approval_id: a0 } = await approveTake(ep, await takeAt(ep, 6, 0));
    const { approval_id: a1 } = await approveTake(ep, await takeAt(ep, 6, 1));
    const { approval_id: a4 } = await approveTake(ep, await takeAt(ep, 6, 4));
    const { approval_id: b0 } = await approveTake(ep, await takeAt(ep, 8, 0));
    expect((await studio.playableApprovals(sequelize, { episodeId: ep })).takes).toHaveLength(4);
    // Guest's words changed (a1 unbound, a0 neighbours changed); an "Okay." added after line 4 (a4 ambiguous).
    await saveScript(ep, SCRIPT.replace('Guest: "Love the look!"', 'Guest: "Wow."').replace('Lala: Okay.\n\n', 'Lala: Okay.\nLala: Okay.\n\n'));
    let sum = await summaryOf(ep);
    const stateOf2 = (id) => sum.approvals.find((x) => x.approval_id === id).state;
    expect([stateOf2(a0), stateOf2(a1), stateOf2(a4), stateOf2(b0)]).toEqual(['needs_review', 'unbound', 'ambiguous', 'needs_review']);
    expect((await studio.playableApprovals(sequelize, { episodeId: ep })).takes).toEqual([]);
    const b = sum.approvals.find((x) => x.approval_id === b0);
    await studio.reconfirm(sequelize, { episodeId: ep, scriptRevision: sum.script_revision, items: [{ approval_id: b0, context_hash: b.context_hash }], userId: USER });
    const play = await studio.playableApprovals(sequelize, { episodeId: ep });
    expect(play.takes.map((x) => x.approval_id)).toEqual([b0]);
    expect(play.takes[0]).toMatchObject({ beat_number: 8, line_index: 0, in_ms: 0, out_ms: 2000 });
    sum = await summaryOf(ep);
    expect(sum.approvals.filter((x) => x.playable).map((x) => x.approval_id)).toEqual([b0]);
  });

  test('version pruning ignores Voice Studio; an approval stays readable once every version of its day is pruned', async () => {
    const { KEEP } = require('../../src/services/scriptVersions');
    const ep = await makeEpisode();
    await saveScript(ep, SCRIPT.replace('This is my moment.', 'This is my moment 0.'));
    const ofItsDay = await versionIds(ep);
    const { approval_id: id } = await approveTake(ep, await takeAt(ep, 8, 0));
    const pinned = await approvalRow(id);
    for (let i = 1; i <= KEEP + 5; i += 1) await saveScript(ep, SCRIPT.replace('This is my moment.', `This is my moment ${i}.`));
    const kept = await versionIds(ep);
    expect(kept).toHaveLength(KEEP);
    for (const v of ofItsDay) expect(kept).not.toContain(v);
    // The approval reads as it did: what was approved, where, against which text and save number.
    expect(await approvalRow(id)).toEqual(pinned);
    expect(await stateOfApproval(ep, id)).toMatchObject({ state: 'needs_review', reason: 'script_saved', words: 'Closet time.', speaker: 'Lala', beat_number: 8, line_index: 0 });
    const [hist] = await studio.approvalHistory(sequelize, { episodeId: ep });
    expect(hist).toMatchObject({ id, beat_number: 8, line_index: 0, words: 'Closet time.', speaker: 'Lala', pinned_script_seq: String(pinned.pinned_script_seq) });
    expect(hist.pinned_script_revision).toMatch(/^sr1-[0-9a-f]{40}$/);
    expect(hist).not.toHaveProperty('pinned_script_version_id');
    // A person can still re-confirm it; then withdraw it, and it stays in the history.
    const x = await stateOfApproval(ep, id);
    await studio.reconfirm(sequelize, { episodeId: ep, scriptRevision: (await stateOf(ep)).revision, items: [{ approval_id: id, context_hash: x.context_hash }], userId: USER });
    expect((await stateOfApproval(ep, id)).state).toBe('current');
    await studio.revokeApproval(sequelize, { episodeId: ep, approvalId: id, userId: USER });
    await saveScript(ep, SCRIPT.replace('This is my moment.', 'This is my moment last.'));
    expect((await studio.approvalHistory(sequelize, { episodeId: ep }))[0]).toMatchObject({ id, revoked_by: USER, words: 'Closet time.' });
  });

  test('an episode still at save number 0 is approved against 0; the text and the number are both needed for current', async () => {
    const ep = await makeEpisode();
    expect((await stateOf(ep)).seq).toBe('0');
    const { approval_id: id } = await approveTake(ep, await takeAt(ep, 8, 0));
    expect(String((await approvalRow(id)).pinned_script_seq)).toBe('0');
    expect((await stateOfApproval(ep, id)).state).toBe('current');
    // The text changed with no save number (a write around the save; guard 1 forbids it in the code): not current.
    await run('UPDATE episodes SET script_content = :t WHERE id = :ep', { ep, t: SCRIPT.replace('This is my moment.', 'Changed around the save.') });
    expect(await stateOfApproval(ep, id)).toMatchObject({ state: 'needs_review', reason: 'script_saved' });
    await run('UPDATE episodes SET script_content = :t WHERE id = :ep', { ep, t: SCRIPT });
    expect((await stateOfApproval(ep, id)).state).toBe('current');
    // The same text with a later save number: not current either.
    await run('UPDATE episodes SET script_seq = script_seq + 1 WHERE id = :ep', { ep });
    expect(await stateOfApproval(ep, id)).toMatchObject({ state: 'needs_review', reason: 'script_saved' });
    // And the line context: the take's own line edited, the number and the text both new. Not current, never.
    await saveScript(ep, SCRIPT.replace('Lala: "Closet time."', 'Lala: "Closet, now."'));
    expect((await stateOfApproval(ep, id)).state).toBe('unbound');
  });

  test('migration order: without A1c the Voice Studio migration refuses and creates nothing; after A1c it runs (an isolated schema)', async () => {
    const { Sequelize } = require('sequelize');
    const a1c = require('../../src/migrations/20261027190000-add-episode-script-seq');
    const schema = `vs_order_${uuid().slice(0, 8)}`;
    await run(`CREATE SCHEMA "${schema}"`);
    const own = new Sequelize(process.env.DATABASE_URL, {
      logging: false, pool: { max: 1, min: 0 },
      hooks: { afterConnect: (conn) => conn.query(`SET search_path TO "${schema}", public`) },
    });
    // One text value, whatever row shape this connection returns.
    const tablesIn = async () => {
      const [[row]] = await own.query("SELECT coalesce(string_agg(table_name::text, ',' ORDER BY table_name), '') AS t FROM information_schema.tables WHERE table_schema = :schema", { replacements: { schema } });
      const text = Array.isArray(row) ? row[0] : row.t;
      return text ? text.split(',') : [];
    };
    try {
      // The tables the Voice Studio tables point at, as they are before A1c (no script_seq).
      await own.query('CREATE TABLE episodes (id UUID PRIMARY KEY, script_content TEXT); CREATE TABLE episode_raw_clips (id UUID PRIMARY KEY); CREATE TABLE script_voice_clips (id UUID PRIMARY KEY)');
      const before = await tablesIn();
      expect(before).toEqual(['episode_raw_clips', 'episodes', 'script_voice_clips']);
      await expect(migration.up(own.getQueryInterface())).rejects.toThrow(/needs episodes\.script_seq.*Nothing was created/);
      expect(await tablesIn()).toEqual(before);
      await a1c.up(own.getQueryInterface());
      await migration.up(own.getQueryInterface());
      expect(await tablesIn()).toEqual(expect.arrayContaining(['voice_source_assets', 'line_voice_candidates', 'line_voice_associations',
        'line_voice_candidate_revisions', 'line_voice_approvals', 'line_voice_reconfirmations']));
      // And back: Voice Studio first (empty), then A1c.
      await migration.down(own.getQueryInterface());
      expect(await tablesIn()).toEqual(before);
      await a1c.down(own.getQueryInterface());
    } finally {
      await own.close();
      await run(`DROP SCHEMA "${schema}" CASCADE`);
    }
  });

  test('B1-11 legacy import twice: one set of rows, none associated, none approved; old rows untouched', async () => {
    const ep = await makeEpisode();
    const clipKey = `episodes/${ep}/voice-clips/${uuid()}.webm`;
    stored.set(clipKey, Buffer.from(JSON.stringify({ audio: true, ms: 3200 })));
    const clipId = uuid();
    await run(`INSERT INTO script_voice_clips (id, episode_id, beat_number, line_index, speaker, line_text, s3_key, url, content_type, created_at, updated_at)
      VALUES (:id, :ep, 6, 0, 'Lala', 'This is my moment.', :key, 'https://x/y', 'audio/webm', NOW(), NOW())`, { id: clipId, ep, key: clipKey });
    const before = (await rows('SELECT * FROM script_voice_clips WHERE id = :id', { id: clipId }))[0];
    const first = await studio.importLegacy(sequelize, { episodeId: ep, userId: USER });
    expect(first.imported).toHaveLength(1);
    const second = await studio.importLegacy(sequelize, { episodeId: ep, userId: USER });
    expect(second.imported).toHaveLength(0);
    expect(second.legacy_sources).toBe(1);
    const takes = await studio.listTakes(sequelize, { episodeId: ep });
    expect(takes).toHaveLength(1);
    expect(takes[0]).toMatchObject({ source_kind: 'legacy', association_id: null, source_duration_ms: 3200 });
    expect((await summaryOf(ep)).approvals).toEqual([]);
    expect((await rows('SELECT * FROM script_voice_clips WHERE id = :id', { id: clipId }))[0]).toEqual(before);
  });

  test('removing a take keeps its source and records its approval invalid; reassigning a take invalidates its approval', async () => {
    const ep = await makeEpisode();
    const a = await takeAt(ep, 6, 0);
    const { approval_id: idA } = await approveTake(ep, a);
    await studio.associate(sequelize, { episodeId: ep, candidateId: a.candidate.id, scriptRevision: (await stateOf(ep)).revision, beatNumber: 6, lineIndex: 2, userId: USER });
    expect((await approvalRow(idA)).invalidated_reason).toBe('take_reassigned');
    const b = await takeAt(ep, 8, 0);
    const { approval_id: idB } = await approveTake(ep, b);
    const out = await studio.removeCandidate(sequelize, { episodeId: ep, candidateId: b.candidate.id });
    expect(out.approvals_invalidated).toEqual([idB]);
    expect((await rows('SELECT deleted_at FROM voice_source_assets WHERE id = :id', { id: b.source.id }))[0].deleted_at).toBeNull();
  });

  test('routes: approve needs the expected approval; resolve, revoke, playable and history answer', async () => {
    const ep = await makeEpisode();
    const take = await takeAt(ep, 6, 0);
    const prev = process.env.VOICE_STUDIO;
    process.env.VOICE_STUDIO = 'on';
    try {
      const auth = (r) => r.set('Authorization', `Bearer ${adminToken}`);
      const body = { candidate_revision_id: take.revision.id, script_revision: (await stateOf(ep)).revision };
      const missing = await auth(request(app).post(`/api/v1/voice-studio/${ep}/candidates/${take.candidate.id}/approve`)).send(body);
      expect(missing.status).toBe(400);
      expect(missing.body.code).toBe('EXPECTED_APPROVAL_REQUIRED');
      const ok = await auth(request(app).post(`/api/v1/voice-studio/${ep}/candidates/${take.candidate.id}/approve`)).send({ ...body, expected_approval_id: null });
      expect(ok.status).toBe(200);
      const id = ok.body.data.approval_id;
      const play = await auth(request(app).get(`/api/v1/voice-studio/${ep}/playable`));
      expect(play.body.data.takes.map((t) => t.approval_id)).toEqual([id]);
      const notMoved = await auth(request(app).post(`/api/v1/voice-studio/${ep}/approvals/${id}/resolve`)).send({ script_revision: body.script_revision, line_index: 0, expected_approval_id: null });
      expect(notMoved.status).toBe(409);
      expect(notMoved.body.code).toBe('NOT_MOVED');
      const userRevoke = await request(app).post(`/api/v1/voice-studio/${ep}/approvals/${id}/revoke`).set('Authorization', `Bearer ${userToken}`);
      expect(userRevoke.status).toBe(403);
      const revoke = await auth(request(app).post(`/api/v1/voice-studio/${ep}/approvals/${id}/revoke`));
      expect(revoke.status).toBe(200);
      const history = await auth(request(app).get(`/api/v1/voice-studio/${ep}/approvals/history`));
      expect(history.body.data).toEqual([expect.objectContaining({ id, revoked_by: USER })]);
    } finally {
      if (prev === undefined) delete process.env.VOICE_STUDIO; else process.env.VOICE_STUDIO = prev;
    }
  });

  // ── B2: the page's one read ──────────────────────────────────────────────────

  test('B2 studio view: lines by beat from the one rule, takes with their audio and binding, approvals, all for one saved script', async () => {
    const ep = await makeEpisode([beat(6, 'Lala: "Hi."', 'Prime: right', '(She waves.)'), beat(15, 'Lala: "Too far."')].join('\n\n'));
    const t = await takeAt(ep, 6, 0);
    await approveTake(ep, t);
    const loose = await studio.createCandidate(sequelize, { episodeId: ep, sourceAssetId: (await studio.createSource(sequelize, { episodeId: ep, kind: 'uploaded', file: audioFile(900), userId: USER })).source.id, userId: USER });
    const v = await studio.studioView(sequelize, { episodeId: ep });
    const state = await stateOf(ep);
    expect(v).toMatchObject({ script_revision: state.revision, script_seq: state.seq, episode: { id: ep } });
    expect(v.beats.map((b) => [b.beat_number, b.usable, b.duplicate])).toEqual([[6, true, false], [15, false, false]]);
    expect(v.beats[0].lines.map((l) => [l.line_index, l.speaker_key, l.spoken, l.prime])).toEqual([[0, 'lala', true, false], [1, 'justawoman', false, true], [2, null, false, false]]);
    expect(v.beats[0].lines[0].context_hash).toMatch(/^[0-9a-f]{64}$/);
    const tied = v.takes.find((x) => x.id === t.candidate.id);
    expect(tied).toMatchObject({ binding: { status: 'bound', line_index: 0 }, revision_id: t.revision.id });
    expect(tied.audio_url).toContain(t.source.s3_key);
    expect(tied).not.toHaveProperty('s3_key');
    expect(v.takes.find((x) => x.id === loose.candidate.id).binding).toBeNull();
    expect(v.summary.approvals.map((a) => a.state)).toEqual(['current']);
  });

  test('B2 studio view after a script edit: a moved line\'s take is bound where the line is now, never at its old place', async () => {
    const ep = await makeEpisode(beat(6, 'Lala: "One."', 'Guest: "Two."'));
    const t = await takeAt(ep, 6, 0);
    await approveTake(ep, t);
    await saveScript(ep, beat(6, 'Guest: "New first."', 'Lala: "One."', 'Guest: "Two."'));
    const v = await studio.studioView(sequelize, { episodeId: ep });
    const tk = v.takes.find((x) => x.id === t.candidate.id);
    expect(tk.binding).toMatchObject({ status: 'moved', line_index: 1, candidates: [1] });
    expect(tk.line_index).toBe(0); // the stored tie is unchanged: nothing is re-tied by reading
    expect(v.summary.approvals[0]).toMatchObject({ state: 'moved', playable: false });
    expect(v.beats[0].lines[0]).toMatchObject({ speaker_key: 'guest', words: 'New first.' });
    // Duplicate beats are shown, never usable.
    await saveScript(ep, [beat(6, 'Lala: "One."'), beat(6, 'Lala: "Again."')].join('\n\n'));
    const dup = await studio.studioView(sequelize, { episodeId: ep });
    expect(dup.beats.map((b) => [b.beat_number, b.duplicate, b.usable])).toEqual([[6, true, false]]);
  });

  test('B2 routes: /status answers only while switched on; /studio says whether this person may edit; a viewer\'s write is refused', async () => {
    const ep = await makeEpisode();
    const prev = process.env.VOICE_STUDIO;
    try {
      delete process.env.VOICE_STUDIO;
      const off = await request(app).get('/api/v1/voice-studio/status').set('Authorization', `Bearer ${adminToken}`);
      expect(off.status).toBe(404);
      expect(off.body.code).toBe('VOICE_STUDIO_OFF');
      expect((await request(app).get(`/api/v1/voice-studio/${ep}/studio`).set('Authorization', `Bearer ${adminToken}`)).status).toBe(404);
      process.env.VOICE_STUDIO = 'on';
      const on = await request(app).get('/api/v1/voice-studio/status').set('Authorization', `Bearer ${userToken}`);
      expect(on.status).toBe(200);
      expect((await request(app).get('/api/v1/voice-studio/status')).status).toBe(401);
      const admin = await request(app).get(`/api/v1/voice-studio/${ep}/studio`).set('Authorization', `Bearer ${adminToken}`);
      expect(admin.status).toBe(200);
      expect(admin.body.data.can_edit).toBe(true);
      const viewer = await request(app).get(`/api/v1/voice-studio/${ep}/studio`).set('Authorization', `Bearer ${userToken}`);
      expect(viewer.status).toBe(403);
      expect(viewer.body.code).toBe('AUTH_GROUP_REQUIRED');
      const refused = await request(app).post(`/api/v1/voice-studio/${ep}/reconfirm`).set('Authorization', `Bearer ${userToken}`).send({ script_revision: admin.body.data.script_revision, items: [] });
      expect(refused.status).toBe(403);
      const missing = await request(app).get(`/api/v1/voice-studio/${uuid()}/studio`).set('Authorization', `Bearer ${adminToken}`);
      expect(missing.status).toBe(404);
    } finally {
      if (prev === undefined) delete process.env.VOICE_STUDIO; else process.env.VOICE_STUDIO = prev;
    }
  });

  test('B2 studio view is read only: reading changes no row, records nothing invalid', async () => {
    const ep = await makeEpisode(beat(6, 'Lala: "One."'));
    const t = await takeAt(ep, 6, 0);
    await approveTake(ep, t);
    await saveScript(ep, beat(6, 'Lala: "Changed."'));
    const before = await rows('SELECT id, invalidated_at, superseded_at FROM line_voice_approvals WHERE episode_id = :ep', { ep });
    const v = await studio.studioView(sequelize, { episodeId: ep });
    expect(v.summary.approvals[0].state).toBe('unbound');
    expect(await rows('SELECT id, invalidated_at, superseded_at FROM line_voice_approvals WHERE episode_id = :ep', { ep })).toEqual(before);
  });

  // ── B2b: the Teleprompter's one list ─────────────────────────────────────────
  test('B2b playable: the approved revision\'s trim and its audio URL; held approvals listed without audio; nothing else', async () => {
    const ep = await makeEpisode();
    const t0 = await takeAt(ep, 6, 0, { ms: 5000 });
    const { revision: trimmed } = await studio.reviseCandidate(sequelize, { episodeId: ep, candidateId: t0.candidate.id, settings: { in_ms: 1200, out_ms: 3700 }, userId: USER });
    const { approval_id: a0 } = await approveTake(ep, { ...t0, revision: trimmed });
    const { approval_id: a1 } = await approveTake(ep, await takeAt(ep, 6, 1));
    await studio.revokeApproval(sequelize, { episodeId: ep, approvalId: a1, userId: USER });
    const play = await studio.playableApprovals(sequelize, { episodeId: ep });
    expect(play.script_revision).toBe((await stateOf(ep)).revision);
    expect(play.takes).toHaveLength(1);
    expect(play.takes[0]).toMatchObject({ approval_id: a0, beat_number: 6, line_index: 0, revision_id: trimmed.id, in_ms: 1200, out_ms: 3700 });
    // D5b: a signed GET computed on every read, not the bucket's public URL.
    expect(play.takes[0].audio_url).toBe(`https://s3.example/${play.takes[0].s3_key}?${SIG}=stub`);
    // ...and s3_key stays in this payload: the render manifest carries it
    // (frontend/src/lib/editTimeline.js:395), so it is not stripped here.
    expect(play.takes[0].s3_key).toEqual(expect.any(String));
    expect(play.held).toEqual([expect.objectContaining({ approval_id: a1, beat_number: 6, line_index: 1, state: 'revoked' })]);
    expect(Object.keys(play.held[0]).sort()).toEqual(['approval_id', 'beat_number', 'line_index', 'reason_text', 'state']);
  });

  test('B2b playable after a script save: the approval is held for review, not played; re-confirmed it plays again', async () => {
    const ep = await makeEpisode();
    const { approval_id: id } = await approveTake(ep, await takeAt(ep, 8, 0));
    expect((await studio.playableApprovals(sequelize, { episodeId: ep })).takes.map((x) => x.approval_id)).toEqual([id]);
    await saveScript(ep, SCRIPT.replace('Guest: "Love the look!"', 'Guest: "Wow."'));
    const held = await studio.playableApprovals(sequelize, { episodeId: ep });
    expect(held.takes).toEqual([]);
    expect(held.held).toEqual([expect.objectContaining({ approval_id: id, state: 'needs_review' })]);
    const a = (await summaryOf(ep)).approvals[0];
    await studio.reconfirm(sequelize, { episodeId: ep, scriptRevision: held.script_revision, items: [{ approval_id: id, context_hash: a.context_hash }], userId: USER });
    expect((await studio.playableApprovals(sequelize, { episodeId: ep })).takes.map((x) => x.approval_id)).toEqual([id]);
  });

  test('B2b routes: /playable answers only while switched on, for the script revision the episode page reads', async () => {
    const ep = await makeEpisode();
    await approveTake(ep, await takeAt(ep, 6, 0));
    const prev = process.env.VOICE_STUDIO;
    try {
      delete process.env.VOICE_STUDIO;
      expect((await request(app).get(`/api/v1/voice-studio/${ep}/playable`).set('Authorization', `Bearer ${userToken}`)).status).toBe(404);
      process.env.VOICE_STUDIO = 'on';
      // Evoni, 2026-11-16: /playable is an ADMIN's (a non-admin got a list without held approvals until then, #3626).
      expect((await request(app).get(`/api/v1/voice-studio/${ep}/playable`).set('Authorization', `Bearer ${userToken}`)).status).toBe(403);
      const res = await request(app).get(`/api/v1/voice-studio/${ep}/playable`).set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      expect(res.body.data.takes[0].audio_url).toMatch(new RegExp(`^https://.*/voice/sources/[0-9a-f]{64}\\.wav\\?${SIG}=`));
      const page = await request(app).get(`/api/v1/episodes/${ep}`).set('Authorization', `Bearer ${adminToken}`);
      expect(page.status).toBe(200);
      expect(page.body.script_revision).toBe(res.body.data.script_revision);
      // An admin's list carries the held approvals, as before.
      expect(res.body.data).toHaveProperty('held');
    } finally {
      if (prev === undefined) delete process.env.VOICE_STUDIO; else process.env.VOICE_STUDIO = prev;
    }
  });

  // Evoni, 2026-11-16: /playable is an ADMIN's too (a non-admin got a reduced list until then).
  test('admins only (2026-10-28, 2026-11-16): every studio read and /playable is ADMIN; only /status answers any signed-in user', async () => {
    const ep = await makeEpisode();
    await approveTake(ep, await takeAt(ep, 6, 0));
    const prev = process.env.VOICE_STUDIO;
    process.env.VOICE_STUDIO = 'on';
    try {
      const get = (url, token) => {
        const r = request(app).get(`/api/v1/voice-studio${url}`);
        return token ? r.set('Authorization', `Bearer ${token}`) : r;
      };
      for (const url of [`/${ep}/studio`, `/${ep}/summary`, `/${ep}/approvals/history`, `/${ep}/takes`, `/${ep}/playable`]) {
        expect([url, (await get(url, userToken)).status]).toEqual([url, 403]);
        expect([url, (await get(url, adminToken)).status]).toEqual([url, 200]);
        expect([url, (await get(url, null)).status]).toEqual([url, 401]);
      }
      for (const url of ['/status']) {
        expect([url, (await get(url, userToken)).status]).toEqual([url, 200]);
        expect([url, (await get(url, null)).status]).toEqual([url, 401]);
      }
      // A refused /playable carries nothing of the list, and the list is not read for it.
      const fake = { script_revision: 'sr1-x', takes: [{ approval_id: 'a', beat_number: 6, line_index: 0, revision_id: 'r', in_ms: 0, out_ms: 900, s3_key: 'k', sha256: 'h', state: 'current', audio_url: 'https://bucket.example/take.wav' }],
        held: [{ approval_id: 'b', beat_number: 6, line_index: 1, state: 'revoked', reason_text: 'The approval was withdrawn.' }] };
      const spy = jest.spyOn(studio, 'playableApprovals').mockResolvedValue(fake);
      try {
        const asUser = await get(`/${ep}/playable`, userToken);
        expect(asUser.status).toBe(403);
        expect(asUser.body.data).toBeUndefined();
        expect(JSON.stringify(asUser.body)).not.toMatch(/takes|held|audio_url|s3_key|sha256|withdrawn/);
        expect(spy).not.toHaveBeenCalled();
        // An ADMIN gets the list whole, as before.
        const asAdmin = (await get(`/${ep}/playable`, adminToken)).body.data;
        expect(asAdmin).toEqual(fake);
      } finally { spy.mockRestore(); }
      const real = (await get(`/${ep}/playable`, adminToken)).body.data;
      expect(real.takes).toHaveLength(1);
      expect(real).toHaveProperty('held');
    } finally {
      if (prev === undefined) delete process.env.VOICE_STUDIO; else process.env.VOICE_STUDIO = prev;
    }
  });

  test('a soft-deleted episode is not found', async () => {
    const ep = await makeEpisode();
    await run('UPDATE episodes SET deleted_at = NOW() WHERE id = :ep', { ep });
    await expectRefusal(summaryOf(ep), 404);
  });

  // ── D5b: what an unconfigured bucket costs (measured, not assumed) ──────────
  //
  // signedUrl calls requireAssetBucket, which throws 503 when no bucket is set.
  // publicUrl never threw: it returned a dead string and the payload came
  // through. The first measurement of that difference (4a2329f86) found the
  // blast radius was NOT narrow: one unsignable key rejected the promise that
  // also carried the beats, and the 503 arrived as a 500. Both are fixed here
  // (Evoni, 2026-12-07), and these tests are the fix's evidence. M1-M8.
  //
  // The rule under test: exactly ONE failure is recognised -- assetBucket's
  // 503 by its exact message -- and only that one costs the audio instead of
  // the page. Everything else still fails the request.
  const NO_BUCKET = 'No S3 bucket is set on the server (S3_PRIMARY_BUCKET)';
  // Swap the signer for the duration of fn, then put the real stub back.
  const withSigner = async (url, fn) => {
    studio.setMedia({ ...MEDIA, url });
    try { return await fn(); } finally { studio.setMedia(MEDIA); }
  };
  const withStudioOn = async (fn) => {
    const prev = process.env.VOICE_STUDIO;
    process.env.VOICE_STUDIO = 'on';
    try { return await fn(); } finally {
      if (prev === undefined) delete process.env.VOICE_STUDIO; else process.env.VOICE_STUDIO = prev;
    }
  };
  const asAdmin = (ep, p) => request(app).get(`/api/v1/voice-studio/${ep}${p}`).set('Authorization', `Bearer ${adminToken}`);
  // An episode with one beat of two lines and an approved take on the first.
  const episodeWithTake = async () => {
    const ep = await makeEpisode(beat(6, 'Lala: "Hi."', 'Guest: "Hello."'));
    const t = await takeAt(ep, 6, 0);
    const { approval } = await approveTake(ep, t);
    return { ep, take: t, approval };
  };

  test('M1 no bucket: /studio still answers 200 with its beats, lines and approvals; only the audio is marked unavailable', async () => {
    const { ep } = await episodeWithTake();
    await withStudioOn(async () => {
      const ok = await asAdmin(ep, '/studio');
      expect(ok.status).toBe(200);
      expect(ok.body.data.beats[0].lines).toHaveLength(2);

      await withSigner(async () => noBucket(), async () => {
        const view = await asAdmin(ep, '/studio');
        // The read survives: beats, lines and approvals are the operator's and
        // have nothing to do with S3.
        expect(view.status).toBe(200);
        expect(view.body.data.beats[0].lines).toHaveLength(2);
        expect(view.body.data.beats[0].lines[0].speaker_key).toBe('lala');
        expect(view.body.data.beats[0].lines[0].context_hash).toMatch(/^[0-9a-f]{64}$/);
        expect(view.body.data.summary.approvals.map((a) => a.state)).toEqual(['current']);
        expect(view.body.data.takes).toHaveLength(1);
        // The audio alone is gone, and says so rather than looking absent.
        expect(view.body.data.takes[0].audio_url).toBeNull();
        expect(view.body.data.takes[0].audio_unavailable).toBe('BUCKET_NOT_CONFIGURED');
        // Nothing in the body is a link or a key.
        const body = JSON.stringify(view.body);
        expect(body).not.toContain(SIG);
        expect(body).not.toContain('s3.example');
      });

      // /takes answers the same way, and the bucket coming back restores both.
      await withSigner(async () => noBucket(), async () => {
        const takes = await asAdmin(ep, '/takes');
        expect(takes.status).toBe(200);
        expect(takes.body.data).toHaveLength(1);
        expect(takes.body.data[0].audio_url).toBeNull();
        expect(takes.body.data[0].audio_unavailable).toBe('BUCKET_NOT_CONFIGURED');
      });
      const back = await asAdmin(ep, '/takes');
      expect(back.status).toBe(200);
      expect(back.body.data[0].audio_url).toContain(`${SIG}=stub`);
      expect(back.body.data[0]).not.toHaveProperty('audio_unavailable');
    });
  });

  test('M2 no bucket: /playable answers 200, flags the take, and STILL carries s3_key for the render timeline', async () => {
    const { ep } = await episodeWithTake();
    await withStudioOn(async () => {
      const ok = await asAdmin(ep, '/playable');
      expect(ok.status).toBe(200);
      expect(ok.body.data.takes).toHaveLength(1);
      const key = ok.body.data.takes[0].s3_key;
      expect(key).toBeTruthy();

      await withSigner(async () => noBucket(), async () => {
        const play = await asAdmin(ep, '/playable');
        expect(play.status).toBe(200);
        expect(play.body.data.takes).toHaveLength(1);
        expect(play.body.data.takes[0].audio_url).toBeNull();
        expect(play.body.data.takes[0].audio_unavailable).toBe('BUCKET_NOT_CONFIGURED');
        // The durable reference survives: editTimeline's cut events carry it
        // into the render manifest, so losing it would silently lose dialogue.
        expect(play.body.data.takes[0].s3_key).toBe(key);
        expect(play.body.data.script_revision).toBe(ok.body.data.script_revision);
        expect(play.body.data.held).toEqual(ok.body.data.held);
      });
    });
  });

  test('M3 with the bucket configured the payloads are unchanged: the same object, and no unavailability marker anywhere', async () => {
    const { ep } = await episodeWithTake();
    await withStudioOn(async () => {
      const first = await asAdmin(ep, '/studio');
      const second = await asAdmin(ep, '/studio');
      expect(first.status).toBe(200);
      // Signed afresh on each read, so the urls are equal only because the stub
      // is deterministic -- which is what makes toEqual meaningful here.
      expect(second.body).toEqual(first.body);
      expect(JSON.stringify(first.body)).not.toContain('audio_unavailable');
      expect(first.body.data.takes[0].audio_url).toContain(`${SIG}=stub`);

      const play = await asAdmin(ep, '/playable');
      expect(play.status).toBe(200);
      expect(JSON.stringify(play.body)).not.toContain('audio_unavailable');
      expect(play.body.data.takes[0].audio_url).toContain(`${SIG}=stub`);
    });
  });

  test('M4 an unexpected programming error is NOT softened: the read fails 500, generically, with no marker', async () => {
    const { ep } = await episodeWithTake();
    await withStudioOn(async () => {
      // A TypeError is a mistake of ours, not a configuration fact. Swallowing
      // it would turn a bug into a page that quietly plays nothing.
      await withSigner(async () => { throw new TypeError("Cannot read properties of undefined (reading 'bucket')"); }, async () => {
        const view = await asAdmin(ep, '/studio');
        expect(view.status).toBe(500);
        expect(view.body.data).toBeUndefined();
        expect(view.body.error).toBe('Something went wrong. Nothing was changed.');
        expect(JSON.stringify(view.body)).not.toContain('audio_unavailable');
        expect(JSON.stringify(view.body)).not.toContain('bucket');
      });
    });
  });

  test('M5 a storage or credentials failure is not the recognised one: it still fails, and its internal message is not sent on', async () => {
    const { ep } = await episodeWithTake();
    await withStudioOn(async () => {
      // Same status, different message: an unresolved credential chain, not a
      // missing setting. Only the exact recognised pair is softened.
      await withSigner(async () => {
        const e = new Error('Could not load credentials from any providers');
        e.status = 503;
        throw e;
      }, async () => {
        const view = await asAdmin(ep, '/studio');
        expect(view.status).toBe(503); // the status the thrower meant is kept
        expect(view.body.data).toBeUndefined();
        // ... but a 5xx message is internal: the client gets the generic line.
        expect(view.body.error).toBe('Something went wrong. Nothing was changed.');
        expect(view.body.error).not.toContain('credentials');
        expect(JSON.stringify(view.body)).not.toContain('audio_unavailable');
      });

      // An S3 403 has no status of its own in the SDK's shape; it is not
      // recognised either, so the request fails rather than returning a page
      // that claims the audio is merely unconfigured.
      await withSigner(async () => { throw Object.assign(new Error('AccessDenied'), { name: 'AccessDenied' }); }, async () => {
        const view = await asAdmin(ep, '/studio');
        expect(view.status).toBe(500);
        expect(JSON.stringify(view.body)).not.toContain('audio_unavailable');
      });
    });
  });

  test('M6 an unauthorized request is refused before anything is signed, and is never told the audio is unavailable', async () => {
    const { ep } = await episodeWithTake();
    await withStudioOn(async () => {
      let signs = 0;
      await withSigner(async (key) => { signs += 1; return `https://s3.example/${key}?${SIG}=stub`; }, async () => {
        const out = await request(app).get(`/api/v1/voice-studio/${ep}/studio`);
        expect(out.status).toBe(401);
        const viewer = await request(app).get(`/api/v1/voice-studio/${ep}/studio`).set('Authorization', `Bearer ${userToken}`);
        expect(viewer.status).toBe(403);
        const play = await request(app).get(`/api/v1/voice-studio/${ep}/playable`).set('Authorization', `Bearer ${userToken}`);
        expect(play.status).toBe(403);
        // The group check is middleware: it is settled before a row is read.
        expect(signs).toBe(0);
        for (const r of [out, viewer, play]) {
          expect(JSON.stringify(r.body)).not.toContain('audio_unavailable');
          expect(JSON.stringify(r.body)).not.toContain(SIG);
        }
      });
      // And a refusal is still a refusal with no bucket at all: the softening
      // cannot turn an authorization failure into a success.
      await withSigner(async () => noBucket(), async () => {
        const viewer = await request(app).get(`/api/v1/voice-studio/${ep}/studio`).set('Authorization', `Bearer ${userToken}`);
        expect(viewer.status).toBe(403);
        expect(viewer.body.data).toBeUndefined();
      });
    });
  });

  test('M8 the route sender: a recognised 503 keeps its status AND its message; an ordinary error is still a generic 500', async () => {
    const ep = await makeEpisode();
    await withStudioOn(async () => {
      // The upload is where a missing bucket still surfaces as a request-level
      // error: rawClipMedia.uploadFile calls requireAssetBucket, and
      // createSource does not wrap that throw (it wraps only the probe). So
      // this is the real path, not a contrived one. A fresh file each time:
      // the key is the content's sha256, so a repeat would dedupe and return.
      const send = async (ms) => {
        const f = audioFile(ms);
        return request(app).post(`/api/v1/voice-studio/${ep}/sources`)
          .set('Authorization', `Bearer ${adminToken}`).field('kind', 'uploaded').attach('audio', f.path, 'line.wav');
      };

      studio.setMedia({ ...MEDIA, upload: async () => noBucket() });
      try {
        const res = await send(1200);
        expect(res.status).toBe(503); // not flattened to 500 any more
        expect(res.body.error).toBe(NO_BUCKET); // the setting is named, so it can be fixed
      } finally { studio.setMedia(MEDIA); }

      // An unrecognised 5xx: the status is kept, the message is not sent on.
      studio.setMedia({ ...MEDIA, upload: async () => { const e = new Error('the S3 put failed from /srv/app/tmp'); e.status = 502; throw e; } });
      try {
        const res = await send(1300);
        expect(res.status).toBe(502);
        expect(res.body.error).toBe('Something went wrong. Nothing was changed.');
        expect(res.body.error).not.toContain('/srv/app');
      } finally { studio.setMedia(MEDIA); }

      // And an error with no status at all is a 500, exactly as before.
      studio.setMedia({ ...MEDIA, upload: async () => { throw new Error('something internal'); } });
      try {
        const res = await send(1400);
        expect(res.status).toBe(500);
        expect(res.body.error).toBe('Something went wrong. Nothing was changed.');
      } finally { studio.setMedia(MEDIA); }
    });
  });

  test('M9 the untyped branch exposes no error code, however the thrower labelled it; the typed branch still carries its own', async () => {
    const ep = await makeEpisode();
    await withStudioOn(async () => {
      const send = async (ms) => {
        const f = audioFile(ms);
        return request(app).post(`/api/v1/voice-studio/${ep}/sources`)
          .set('Authorization', `Bearer ${adminToken}`).field('kind', 'uploaded').attach('audio', f.path, 'line.wav');
      };

      // An untyped error's `code` is whatever threw it. A Node errno, a Postgres
      // SQLSTATE and an SDK name are all internal detail: the status is the
      // answer, the code is not the client's business (Evoni, 2026-12-07).
      const internal = [
        { status: 503, message: NO_BUCKET, code: 'ENOENT' },
        { status: 500, message: 'insert into voice_source_assets failed', code: '23505' },
        { status: 502, message: 'the S3 put failed', code: 'AccessDenied' },
        { status: 409, message: 'that take is already there', code: 'SequelizeUniqueConstraintError' },
      ];
      let ms = 1500;
      for (const spec of internal) {
        ms += 1;
        studio.setMedia({ ...MEDIA, upload: async () => { throw Object.assign(new Error(spec.message), { status: spec.status, code: spec.code }); } });
        try {
          const res = await send(ms);
          expect(res.status).toBe(spec.status); // the status it meant is still kept
          expect(res.body).not.toHaveProperty('code');
          const body = JSON.stringify(res.body);
          expect(body).not.toContain(spec.code);
          // And a 5xx that is not the recognised one still says nothing of itself.
          if (spec.status >= 500 && spec.message !== NO_BUCKET) {
            expect(res.body.error).toBe('Something went wrong. Nothing was changed.');
          }
        } finally { studio.setMedia(MEDIA); }
      }

      // The recognised 503 still names its setting, with no code beside it.
      studio.setMedia({ ...MEDIA, upload: async () => noBucket() });
      try {
        const res = await send(1600);
        expect(res.status).toBe(503);
        expect(res.body.error).toBe(NO_BUCKET);
        expect(res.body).not.toHaveProperty('code');
      } finally { studio.setMedia(MEDIA); }

      // A 4xx keeps its message, as before, and still no code from this branch.
      studio.setMedia({ ...MEDIA, upload: async () => { throw Object.assign(new Error('that episode is closed'), { status: 403, code: 'EACCES' }); } });
      try {
        const res = await send(1700);
        expect(res.status).toBe(403);
        expect(res.body.error).toBe('that episode is closed');
        expect(res.body).not.toHaveProperty('code');
      } finally { studio.setMedia(MEDIA); }

      // The typed branch is untouched: VoiceStudioError's code is deliberately
      // public and every page reads it. createSource throws BAD_KIND for this.
      const f = audioFile(1800);
      const typed = await request(app).post(`/api/v1/voice-studio/${ep}/sources`)
        .set('Authorization', `Bearer ${adminToken}`).field('kind', 'nonsense').attach('audio', f.path, 'line.wav');
      expect(typed.status).toBe(400);
      expect(typed.body.code).toBe('BAD_KIND');
      expect(typed.body.error).toContain('"uploaded"');
    });
  });

  test('D5b: reads that carry no audio are unaffected by a missing bucket', async () => {
    const ep = await makeEpisode(beat(6, 'Lala: "Hi."'));
    await withStudioOn(async () => {
      await withNoBucket(async () => {
        // /summary and the approval history never sign: they carry no key.
        expect((await asAdmin(ep, '/summary')).status).toBe(200);
        expect((await asAdmin(ep, '/approvals/history')).status).toBe(200);
        // The episode itself is untouched by any of this.
        const page = await request(app).get(`/api/v1/episodes/${ep}`).set('Authorization', `Bearer ${adminToken}`);
        expect(page.status).toBe(200);
        expect(page.body.script_revision).toBeDefined();
        // An episode with no takes has nothing to sign, so /studio still answers.
        const view = await asAdmin(ep, '/studio');
        expect(view.status).toBe(200);
        expect(view.body.data.beats[0].lines).toHaveLength(1);
        expect(JSON.stringify(view.body)).not.toContain('audio_unavailable');
      });
    });
  });

  test('D5b: a missing bucket leaks no link, no key and no credential into any body or log line', async () => {
    const { ep, take } = await episodeWithTake();
    const spyErr = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await withStudioOn(async () => {
        await withNoBucket(async () => {
          const res = await asAdmin(ep, '/playable');
          expect(res.status).toBe(200);
          const body = JSON.stringify(res.body);
          expect(body).not.toContain(SIG);
          expect(body).not.toContain('s3.example');
        });
      });
      const logged = spyErr.mock.calls.flat().map(String).join(' ');
      // One line per request, not one per take, and it names the setting only.
      expect(logged).toContain(NO_BUCKET);
      expect(logged).not.toContain(SIG);
      expect(logged).not.toContain(take.source.s3_key || 'episodes/');
    } finally { spyErr.mockRestore(); }
  });
});

// #3966: declared last, so it runs after the suite's own restore.
schemaGuard.check();
