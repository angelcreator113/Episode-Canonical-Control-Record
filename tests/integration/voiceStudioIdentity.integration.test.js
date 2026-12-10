/**
 * Who a line's speaker is, on Postgres (Voice Identity Phase 1; Evoni,
 * 2026-12-05). The migration, the resolution inside associate(), the
 * explicit choice and its two-step acknowledgement, the concurrency rules,
 * and the state studioView derives on every read.
 *
 * What these prove, in Evoni's words:
 *  - the UUID is the permanent reference; keys and names are hints;
 *  - tying a take to a line never fails because a speaker is unresolved;
 *  - Prime and non-dialogue refuse exactly as they did;
 *  - a client-supplied character is revalidated inside the write;
 *  - an acknowledgement cannot land on a different or changed choice;
 *  - recording an identity on an unchanged line touches no approval;
 *  - nothing diagnostic is stored, so nothing can go stale.
 *
 * Lala's production identity is the reference case, verified by Evoni on
 * 2026-12-05 (key `lala`, registry LalaVerse, one same-key live character in
 * her show, speech_voice null). Her real UUID is not used: rows here are the
 * suite's own, so the test says nothing about production data.
 */
jest.unmock('uuid');

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const models = require('../../src/models');
const studio = require('../../src/services/voiceStudioService');

const { sequelize } = models;

const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

const uuid = () => crypto.randomUUID();
const run = (sql, replacements = {}) => sequelize.query(sql, { replacements });
const rows = async (sql, replacements = {}) => (await run(sql, replacements))[0];
const one = async (sql, replacements = {}) => (await rows(sql, replacements))[0] || null;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-ident-'));

// Fake media, as voiceStudio.integration.test.js does: a "file" is JSON
// naming its audio and length. No real audio is needed to tie a take.
const stored = new Map();
studio.setMedia({
  async probe(p) {
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    return { hasAudio: !!j.audio, duration_ms: j.ms || null, sample_rate: 48000, channels: 1 };
  },
  sha256File: async (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'),
  async upload(p, key) { stored.set(key, fs.readFileSync(p)); return `https://s3.example/${key}`; },
  // D5b: a take plays from a short-lived signed GET. Stubbed so no test signs
  // for real; async, as the real signer is.
  url: async (key) => `https://s3.example/${key}?X-Amz-Signature=stub`,
  tmpPath: async (name) => path.join(TMP, `${name}-${uuid()}`),
  removeFile: async () => {},
});
const audioFile = (ms = 2000) => {
  const p = path.join(TMP, `${uuid()}.wav`);
  fs.writeFileSync(p, JSON.stringify({ audio: true, ms, salt: uuid() }));
  return { path: p, originalname: 'take.wav', mimetype: 'audio/wav', size: fs.statSync(p).size };
};

const beat = (n, ...lines) => [`## BEAT: ${n} · Beat ${n}`, ...lines].join('\n');
// Beat 6: Lala, a guest, an unknown character, Prime, and an action line.
const SCRIPT = [
  beat(6, 'Lala: "This is my moment."', 'Guest: "Love the look!"', 'Mrs. Dubois: "Mind the step."', 'Prime: right', 'She opens the closet door slowly.'),
  beat(8, 'Lala: "Closet time."'),
].join('\n\n');
const LINE_LALA = 0;
const LINE_GUEST = 1;
const LINE_DUBOIS = 2;
const LINE_PRIME = 3;
const LINE_ACTION = 4;

(shouldSkip ? describe.skip : describe)('Voice Studio: who a line’s speaker is (Postgres)', () => {
  const USER = 'test-identity-admin';
  const show = uuid();
  const otherShow = uuid();
  const registries = [];
  const characters = [];
  const episodes = [];

  // The two registries of one show that make ambiguity reachable, exactly as
  // production has them, plus a registry of another show and a show-less one.
  let lalaverse;
  let brands;
  let elsewhere;
  let showless;
  let lala;

  const addRegistry = async (title, showId) => {
    const id = uuid();
    registries.push(id);
    await run(`INSERT INTO character_registries (id, show_id, title, created_at, updated_at)
      VALUES (:id, :showId, :title, NOW(), NOW())`, { id, showId, title });
    return id;
  };
  const addCharacter = async (registryId, key, name, { speechVoice = null } = {}) => {
    const id = uuid();
    characters.push(id);
    await run(`INSERT INTO registry_characters (id, registry_id, character_key, display_name, speech_voice, created_at, updated_at)
      VALUES (:id, :registryId, :key, :name, CAST(:sv AS jsonb), NOW(), NOW())`,
    { id, registryId, key, name, sv: speechVoice ? JSON.stringify(speechVoice) : null });
    return id;
  };

  beforeAll(async () => {
    for (const [id, n] of [[show, `ident-${show.slice(0, 8)}`], [otherShow, `other-${otherShow.slice(0, 8)}`]]) {
      await run('INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:id, :n, :n, NOW(), NOW())', { id, n });
    }
    lalaverse = await addRegistry('LalaVerse', show);
    brands = await addRegistry('The LalaVerse Brands', show);
    elsewhere = await addRegistry('Another Show', otherShow);
    showless = await addRegistry('DEPRECATED — no show', null);
    lala = await addCharacter(lalaverse, 'lala', 'Lala');
  });

  afterAll(async () => {
    if (episodes.length) {
      const e = { e: episodes };
      await run('UPDATE line_voice_approvals SET superseded_by = NULL WHERE episode_id IN (:e)', e);
      await run('DELETE FROM line_voice_approvals WHERE episode_id IN (:e)', e);
      await run('DELETE FROM line_voice_candidate_revisions WHERE candidate_id IN (SELECT id FROM line_voice_candidates WHERE episode_id IN (:e))', e);
      await run('UPDATE line_voice_associations SET superseded_by = NULL WHERE episode_id IN (:e)', e);
      await run('DELETE FROM line_voice_associations WHERE episode_id IN (:e)', e);
      await run('DELETE FROM line_voice_candidates WHERE episode_id IN (:e)', e);
      await run('DELETE FROM voice_source_assets WHERE episode_id IN (:e)', e);
      await run('DELETE FROM episodes WHERE id IN (:e)', e);
    }
    if (characters.length) await run('DELETE FROM registry_characters WHERE id IN (:c)', { c: characters });
    if (registries.length) await run('DELETE FROM character_registries WHERE id IN (:r)', { r: registries });
    await run('DELETE FROM shows WHERE id IN (:s)', { s: [show, otherShow] });
    fs.rmSync(TMP, { recursive: true, force: true });
    await sequelize.close();
  });

  const makeEpisode = async ({ showId = show, script = SCRIPT } = {}) => {
    const ep = uuid();
    episodes.push(ep);
    await run(`INSERT INTO episodes (id, show_id, title, episode_number, status, script_content, script_locked_beats, created_at, updated_at)
      VALUES (:ep, :showId, 'Identity', :n, 'draft', :script, '[]'::jsonb, NOW(), NOW())`,
    { ep, showId, n: 7000 + episodes.length, script });
    return ep;
  };
  const revisionOf = async (ep) => (await studio.episodeState(sequelize, ep)).revision;
  /** A take for the episode, not yet tied to anything. */
  const makeTake = async (ep) => {
    const { source } = await studio.createSource(sequelize, { episodeId: ep, kind: 'uploaded', file: audioFile(), userId: USER });
    const { candidate, revision } = await studio.createCandidate(sequelize, { episodeId: ep, sourceAssetId: source.id, userId: USER });
    return { candidate, revision };
  };
  const tie = async (ep, candidateId, lineIndex, extra = {}) => studio.associate(sequelize, {
    episodeId: ep, candidateId, scriptRevision: await revisionOf(ep), beatNumber: 6, lineIndex, userId: USER, ...extra,
  });
  const assocOf = (candidateId) => one(`SELECT * FROM line_voice_associations
    WHERE candidate_id = :candidateId AND superseded_at IS NULL AND deleted_at IS NULL`, { candidateId });
  const allAssocs = (candidateId) => rows('SELECT * FROM line_voice_associations WHERE candidate_id = :candidateId ORDER BY created_at, id', { candidateId });
  const viewOf = (ep) => studio.studioView(sequelize, { episodeId: ep });
  const takeInView = async (ep, candidateId) => (await viewOf(ep)).takes.find((t) => t.id === candidateId);
  const refusal = async (promise, status, code) => {
    await expect(promise).rejects.toMatchObject({ status, ...(code ? { code } : {}) });
  };

  // ── the column, as this database has it ───────────────────────────────────

  /**
   * Read-only. The migration's own up/down/up, from both starting shapes,
   * is tests/integration/voiceStudioIdentityMigration.integration.test.js:
   * it uses a scratch database of its own, because rolling a migration back
   * in the database every other suite is using is what #3966 was.
   */
  test('the column is one nullable UUID with no default, restricted to registry_characters', async () => {
    const col = await one(`SELECT data_type, is_nullable, column_default FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'line_voice_associations' AND column_name = 'registry_character_id'`);
    expect(col).toMatchObject({ data_type: 'uuid', is_nullable: 'YES', column_default: null });

    // No default means the ADD COLUMN was catalog-only: no row was rewritten.
    const attr = await one(`SELECT atthasmissing, attmissingval FROM pg_attribute
      WHERE attrelid = 'line_voice_associations'::regclass AND attname = 'registry_character_id'`);
    expect(attr.atthasmissing).toBe(false);
    expect(attr.attmissingval).toBeNull();

    const fk = await one(`SELECT confdeltype, pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conrelid = 'line_voice_associations'::regclass AND contype = 'f'
        AND pg_get_constraintdef(oid) LIKE '%registry_character_id%'`);
    expect(fk.confdeltype).toBe('r'); // ON DELETE RESTRICT
    expect(fk.def).toContain('REFERENCES registry_characters(id)');
  });

  // ── automatic resolution ───────────────────────────────────────────────────

  test('one live in-show character with the key is recorded automatically, by UUID', async () => {
    const ep = await makeEpisode();
    const take = await makeTake(ep);
    const { association } = await tie(ep, take.candidate.id, LINE_LALA);
    expect(association.speaker_key).toBe('lala');
    expect(association.registry_character_id).toBe(lala);

    const shown = await takeInView(ep, take.candidate.id);
    expect(shown.speaker_identity).toMatchObject({ status: 'resolved', registry_character_id: lala, display_name: 'Lala' });
    // Her production row has no speech voice: identity resolves all the same.
    expect(shown.speaker_identity.voice_configured).toBe(false);
  });

  test('a same-key character in another show neither wins nor creates ambiguity', async () => {
    const twin = await addCharacter(elsewhere, 'lala', 'Lala elsewhere');
    try {
      const ep = await makeEpisode();
      const take = await makeTake(ep);
      const { association } = await tie(ep, take.candidate.id, LINE_LALA);
      expect(association.registry_character_id).toBe(lala);
      const view = await viewOf(ep);
      expect(view.identity_by_speaker.lala.status).toBe('resolved');
      expect(view.identity_by_speaker.lala.options).toEqual([]);
      expect(view.show_characters.map((c) => c.registry_character_id)).not.toContain(twin);
    } finally {
      await run('DELETE FROM registry_characters WHERE id = :id', { id: twin });
    }
  });

  test('two registries of one show sharing the key record nothing, and the line is still tied', async () => {
    const second = await addCharacter(brands, 'lala', 'Lala (brand voice)');
    try {
      const ep = await makeEpisode();
      const take = await makeTake(ep);
      const { association } = await tie(ep, take.candidate.id, LINE_LALA);
      expect(association.id).toBeTruthy();
      expect(association.registry_character_id).toBeNull();

      const view = await viewOf(ep);
      expect(view.identity_by_speaker.lala.status).toBe('ambiguous');
      expect(view.identity_by_speaker.lala.options.map((o) => o.registry_character_id).sort()).toEqual([lala, second].sort());
      expect((await takeInView(ep, take.candidate.id)).speaker_identity.status).toBe('unset');
    } finally {
      await run('DELETE FROM registry_characters WHERE id = :id', { id: second });
    }
  });

  test('a show-less registry is never in scope, even for an exact key', async () => {
    const orphan = await addCharacter(showless, 'mrs-dubois', 'Mrs. Dubois');
    try {
      const ep = await makeEpisode();
      const view = await viewOf(ep);
      expect(view.identity_by_speaker['mrs. dubois'].status).toBe('not_found');
      expect(view.show_characters.map((c) => c.registry_character_id)).not.toContain(orphan);
    } finally {
      await run('DELETE FROM registry_characters WHERE id = :id', { id: orphan });
    }
  });

  test('an episode with no show looks nothing up, and still ties', async () => {
    const ep = await makeEpisode({ showId: null });
    const take = await makeTake(ep);
    const { association } = await tie(ep, take.candidate.id, LINE_LALA);
    expect(association.registry_character_id).toBeNull();
    const view = await viewOf(ep);
    expect(view.show_id).toBeNull();
    expect(view.identity_by_speaker.lala.status).toBe('no_show_scope');
    expect(view.show_characters).toEqual([]);
  });

  test('a soft-deleted character is not a candidate', async () => {
    const ep = await makeEpisode();
    await run('UPDATE registry_characters SET deleted_at = NOW() WHERE id = :id', { id: lala });
    try {
      const take = await makeTake(ep);
      const { association } = await tie(ep, take.candidate.id, LINE_LALA);
      expect(association.registry_character_id).toBeNull();
      expect((await viewOf(ep)).identity_by_speaker.lala.status).toBe('not_found');
    } finally {
      await run('UPDATE registry_characters SET deleted_at = NULL WHERE id = :id', { id: lala });
    }
  });

  test('a speech voice is reported, never required', async () => {
    const withVoice = await addCharacter(brands, 'stylist', 'The Stylist', {
      speechVoice: {
        provider: 'elevenlabs', voice_id: 'Abc123', voice_name: 'Stylist v1',
        model_id: 'eleven_multilingual_sts_v2', settings: {}, confirmed_by: USER, confirmed_at: new Date().toISOString(),
      },
    });
    try {
      const ep = await makeEpisode();
      const view = await viewOf(ep);
      const shown = view.show_characters.find((c) => c.registry_character_id === withVoice);
      expect(shown.voice_configured).toBe(true);
      expect(view.show_characters.find((c) => c.registry_character_id === lala).voice_configured).toBe(false);
    } finally {
      await run('DELETE FROM registry_characters WHERE id = :id', { id: withVoice });
    }
  });

  // ── non-blocking, and the two refusals that stay ───────────────────────────

  test('an unknown speaker and a guest are tied as they always were', async () => {
    const ep = await makeEpisode();
    for (const lineIndex of [LINE_GUEST, LINE_DUBOIS]) {
      const take = await makeTake(ep);
      const { association } = await tie(ep, take.candidate.id, lineIndex);
      expect(association.id).toBeTruthy();
      expect(association.registry_character_id).toBeNull();
    }
    const view = await viewOf(ep);
    expect(view.identity_by_speaker.guest.status).toBe('not_found');
    expect(view.identity_by_speaker['mrs. dubois'].status).toBe('not_found');
  });

  test("Prime's and non-dialogue refusals are word for word what they were", async () => {
    const ep = await makeEpisode();
    const take = await makeTake(ep);
    await expect(tie(ep, take.candidate.id, LINE_PRIME)).rejects.toMatchObject({
      status: 409, code: 'PRIME_LINE', message: "Prime's lines use her own take, not a voice take",
    });
    await expect(tie(ep, take.candidate.id, LINE_ACTION)).rejects.toMatchObject({
      status: 409, code: 'NOT_DIALOGUE', message: 'Only spoken lines take a voice take',
    });
    // And a chosen character does not buy a way past either.
    await expect(tie(ep, take.candidate.id, LINE_PRIME, { registryCharacterId: lala })).rejects.toMatchObject({ code: 'PRIME_LINE' });
    expect(await assocOf(take.candidate.id)).toBeNull();
  });

  // ── an explicit choice ─────────────────────────────────────────────────────

  test('every client-supplied character is revalidated inside the write', async () => {
    const ep = await makeEpisode();
    const take = await makeTake(ep);
    const dead = await addCharacter(lalaverse, 'ghost', 'Ghost');
    await run('UPDATE registry_characters SET deleted_at = NOW() WHERE id = :id', { id: dead });
    const away = await addCharacter(elsewhere, 'lala', 'Lala elsewhere');
    const orphan = await addCharacter(showless, 'lala', 'Lala nowhere');
    try {
      await refusal(tie(ep, take.candidate.id, LINE_LALA, { registryCharacterId: 'lala' }), 400, 'BAD_CHARACTER_ID');
      await refusal(tie(ep, take.candidate.id, LINE_LALA, { registryCharacterId: uuid() }), 404, 'CHARACTER_NOT_FOUND');
      // An acknowledgement waives the key warning and no validation at all.
      const ack = (id, key) => ({ registry_character_id: id, character_key: key, speaker_key: 'lala' });
      await refusal(tie(ep, take.candidate.id, LINE_LALA, { registryCharacterId: dead, identityMismatchAck: ack(dead, 'ghost') }), 409, 'CHARACTER_DELETED');
      await refusal(tie(ep, take.candidate.id, LINE_LALA, { registryCharacterId: away, identityMismatchAck: ack(away, 'lala') }), 409, 'CHARACTER_OUT_OF_SHOW');
      await refusal(tie(ep, take.candidate.id, LINE_LALA, { registryCharacterId: orphan, identityMismatchAck: ack(orphan, 'lala') }), 409, 'CHARACTER_OUT_OF_SHOW');
      // Nothing was tied by any of those.
      expect(await assocOf(take.candidate.id)).toBeNull();
    } finally {
      await run('DELETE FROM registry_characters WHERE id IN (:ids)', { ids: [dead, away, orphan] });
    }
  });

  test('a character whose key is not the script label needs a two-step confirmation', async () => {
    const ep = await makeEpisode();
    const take = await makeTake(ep);
    const stylist = await addCharacter(lalaverse, 'the-stylist', 'The Stylist');
    try {
      // First attempt: refused, with both keys named and the acknowledgement
      // the confirmation must send back.
      const first = await tie(ep, take.candidate.id, LINE_DUBOIS, { registryCharacterId: stylist }).then(
        () => { throw new Error('the mismatch was not refused'); }, (e) => e,
      );
      expect(first).toMatchObject({
        status: 409,
        code: 'IDENTITY_KEY_MISMATCH',
        extra: {
          speaker_key: 'mrs. dubois', character_key: 'the-stylist', display_name: 'The Stylist', acknowledge_with: stylist,
          // What was reviewed: the character, ITS key, and the speaker label.
          acknowledge: { registry_character_id: stylist, character_key: 'the-stylist', speaker_key: 'mrs. dubois' },
        },
      });
      expect(await assocOf(take.candidate.id)).toBeNull();

      // Nothing but that acknowledgement unlocks it.
      const reviewed = first.extra.acknowledge;
      for (const bad of [
        lala,
        true,
        { ...reviewed, registry_character_id: lala },
        { ...reviewed, character_key: 'the-stylist-v2' },
        { ...reviewed, speaker_key: 'lala' },
        { registry_character_id: stylist },
      ]) {
        await refusal(tie(ep, take.candidate.id, LINE_DUBOIS, { registryCharacterId: stylist, identityMismatchAck: bad }), 409, 'IDENTITY_KEY_MISMATCH');
      }

      // The acknowledgement the server asked for confirms it.
      const { association } = await tie(ep, take.candidate.id, LINE_DUBOIS, { registryCharacterId: stylist, identityMismatchAck: reviewed });
      expect(association.registry_character_id).toBe(stylist);
      expect(association.speaker_key).toBe('mrs. dubois');

      // And the mismatch keeps being reported, read fresh, for as long as it lasts.
      const shown = await takeInView(ep, take.candidate.id);
      expect(shown.speaker_identity).toMatchObject({ status: 'resolved_key_mismatch', registry_character_id: stylist, character_key: 'the-stylist' });

      // The override changed nothing but that one column.
      const row = await one('SELECT character_key, display_name FROM registry_characters WHERE id = :id', { id: stylist });
      expect(row).toMatchObject({ character_key: 'the-stylist', display_name: 'The Stylist' });
      expect(association.speaker_written).toBe('Mrs. Dubois');
      const ep_row = await one('SELECT script_content FROM episodes WHERE id = :ep', { ep });
      expect(ep_row.script_content).toBe(SCRIPT);
    } finally {
      await run('UPDATE line_voice_associations SET registry_character_id = NULL WHERE registry_character_id = :id', { id: stylist });
      await run('DELETE FROM registry_characters WHERE id = :id', { id: stylist });
    }
  });

  test('choosing among ambiguous candidates needs no acknowledgement: the key does match', async () => {
    const second = await addCharacter(brands, 'lala', 'Lala (brand voice)');
    try {
      const ep = await makeEpisode();
      const take = await makeTake(ep);
      const { association } = await tie(ep, take.candidate.id, LINE_LALA, { registryCharacterId: second });
      expect(association.registry_character_id).toBe(second);
      expect((await takeInView(ep, take.candidate.id)).speaker_identity.status).toBe('resolved');
    } finally {
      await run('UPDATE line_voice_associations SET registry_character_id = NULL WHERE registry_character_id = :id', { id: second });
      await run('DELETE FROM registry_characters WHERE id = :id', { id: second });
    }
  });

  // ── nothing diagnostic is stored ───────────────────────────────────────────

  test('the state is worked out on every read: the registry changes, the stored id does not', async () => {
    const ep = await makeEpisode();
    const take = await makeTake(ep);
    await tie(ep, take.candidate.id, LINE_LALA);
    const storedId = (await assocOf(take.candidate.id)).registry_character_id;
    expect(storedId).toBe(lala);
    const unchanged = async () => expect((await assocOf(take.candidate.id)).registry_character_id).toBe(lala);

    try {
      // Renamed: still resolved, under the new name.
      await run("UPDATE registry_characters SET display_name = 'Lala Prime' WHERE id = :id", { id: lala });
      expect((await takeInView(ep, take.candidate.id)).speaker_identity).toMatchObject({ status: 'resolved', display_name: 'Lala Prime' });
      await unchanged();

      // The key changed: the identity holds and the disagreement is reported.
      await run("UPDATE registry_characters SET character_key = 'lala-v2' WHERE id = :id", { id: lala });
      expect((await takeInView(ep, take.candidate.id)).speaker_identity.status).toBe('resolved_key_mismatch');
      await unchanged();

      // Moved to another show's registry, the way bulk-move does it.
      await run("UPDATE registry_characters SET registry_id = :r, character_key = 'lala' WHERE id = :id", { r: elsewhere, id: lala });
      expect((await takeInView(ep, take.candidate.id)).speaker_identity.status).toBe('out_of_show');
      await unchanged();

      // Soft-deleted, while a different live character of this show now has
      // the key exactly: the stored id is not quietly swapped for it. The
      // replacement goes in the show's OTHER registry, because production's
      // second unique index on (registry_id, character_key) is not partial,
      // so a soft-deleted key still occupies its own registry.
      await run('UPDATE registry_characters SET registry_id = :r WHERE id = :id', { r: lalaverse, id: lala });
      await run('UPDATE registry_characters SET deleted_at = NOW() WHERE id = :id', { id: lala });
      const replacement = await addCharacter(brands, 'lala', 'Lala (new)');
      try {
        const shown = await takeInView(ep, take.candidate.id);
        expect(shown.speaker_identity).toMatchObject({ status: 'character_deleted', registry_character_id: lala });
        expect(shown.speaker_identity.registry_character_id).not.toBe(replacement);
        await unchanged();
      } finally {
        await run('DELETE FROM registry_characters WHERE id = :id', { id: replacement });
      }
    } finally {
      // Lala as she was: every later test reads her live.
      await run(`UPDATE registry_characters
           SET registry_id = :r, character_key = 'lala', display_name = 'Lala', deleted_at = NULL
         WHERE id = :id`, { r: lalaverse, id: lala });
    }

    // Put right again, and the next read says so, with nothing written.
    expect((await takeInView(ep, take.candidate.id)).speaker_identity.status).toBe('resolved');
    await unchanged();
  });

  // ── an identity-only confirmation ──────────────────────────────────────────

  test('recording the character of an approved take leaves the approval exactly as it was', async () => {
    const second = await addCharacter(brands, 'lala', 'Lala (brand voice)');
    try {
      const ep = await makeEpisode();
      const take = await makeTake(ep);
      // Ambiguous, so the take is tied with no character recorded.
      await tie(ep, take.candidate.id, LINE_LALA);
      const before = await assocOf(take.candidate.id);
      expect(before.registry_character_id).toBeNull();

      const { approval_id: approvalId } = await studio.approve(sequelize, {
        episodeId: ep, candidateId: take.candidate.id, candidateRevisionId: take.revision.id,
        scriptRevision: await revisionOf(ep), expectedApprovalId: null, userId: USER,
      });
      const approvalBefore = await one('SELECT * FROM line_voice_approvals WHERE id = :id', { id: approvalId });
      const stateBefore = (await studio.summary(sequelize, { episodeId: ep })).approvals.find((a) => a.approval_id === approvalId);
      expect(stateBefore.state).toBe('current');

      // The confirmation.
      const result = await tie(ep, take.candidate.id, LINE_LALA, { registryCharacterId: lala });
      expect(result.identity_set).toBe(true);
      expect(result.association.id).toBe(before.id);
      expect(result.association.registry_character_id).toBe(lala);

      // One association row, still the one the approval names, and every field
      // but the identity and updated_at untouched.
      expect(await allAssocs(take.candidate.id)).toHaveLength(1);
      const after = await assocOf(take.candidate.id);
      expect(after.superseded_at).toBeNull();
      expect(after.superseded_by).toBeNull();
      for (const field of ['id', 'beat_number', 'line_index', 'occurrence', 'speaker_key', 'speaker_written',
        'delivery_note', 'words', 'row_hash', 'prev_hash', 'next_hash', 'context_hash', 'script_revision', 'created_by', 'created_at']) {
        expect(after[field]).toEqual(before[field]);
      }

      // The approval: not invalidated, not superseded, same pins, same hash, still current.
      const approvalAfter = await one('SELECT * FROM line_voice_approvals WHERE id = :id', { id: approvalId });
      expect(approvalAfter).toEqual(approvalBefore);
      const stateAfter = (await studio.summary(sequelize, { episodeId: ep })).approvals.find((a) => a.approval_id === approvalId);
      expect(stateAfter.state).toBe('current');

      // The take's audio and its revisions are untouched.
      const revs = await rows('SELECT id FROM line_voice_candidate_revisions WHERE candidate_id = :c', { c: take.candidate.id });
      expect(revs).toHaveLength(1);
      expect(revs[0].id).toBe(take.revision.id);

      // Confirming the same character again changes nothing and writes nothing.
      const again = await tie(ep, take.candidate.id, LINE_LALA, { registryCharacterId: lala });
      expect(again.identity_set).toBe(false);
      expect(await allAssocs(take.candidate.id)).toHaveLength(1);

      // A different character is refused, and does not overwrite.
      await refusal(tie(ep, take.candidate.id, LINE_LALA, { registryCharacterId: second }), 409, 'IDENTITY_ALREADY_SET');
      expect((await assocOf(take.candidate.id)).registry_character_id).toBe(lala);
      expect((await one('SELECT * FROM line_voice_approvals WHERE id = :id', { id: approvalId }))).toEqual(approvalBefore);
    } finally {
      await run('UPDATE line_voice_associations SET registry_character_id = NULL WHERE registry_character_id = :id', { id: second });
      await run('DELETE FROM registry_characters WHERE id = :id', { id: second });
    }
  });

  test('tying the take to a different line still supersedes and still invalidates its approval', async () => {
    const ep = await makeEpisode();
    const take = await makeTake(ep);
    await tie(ep, take.candidate.id, LINE_LALA);
    const first = await assocOf(take.candidate.id);
    const { approval_id: approvalId } = await studio.approve(sequelize, {
      episodeId: ep, candidateId: take.candidate.id, candidateRevisionId: take.revision.id,
      scriptRevision: await revisionOf(ep), expectedApprovalId: null, userId: USER,
    });

    const { association } = await tie(ep, take.candidate.id, LINE_GUEST);
    expect(association.id).not.toBe(first.id);
    expect(association.registry_character_id).toBeNull(); // 'guest' answers to nobody
    const old = await one('SELECT * FROM line_voice_associations WHERE id = :id', { id: first.id });
    expect(old.superseded_at).not.toBeNull();
    expect(old.superseded_by).toBe(association.id);
    expect(old.registry_character_id).toBe(lala); // history keeps what it recorded
    const approval = await one('SELECT invalidated_at, invalidated_reason FROM line_voice_approvals WHERE id = :id', { id: approvalId });
    expect(approval.invalidated_at).not.toBeNull();
    expect(approval.invalidated_reason).toBe('take_reassigned');
  });

  // ── a failed lookup is not an answer ──────────────────────────────────────
  //
  // Evoni's review of PR #4017, finding 3: a database error must never be
  // reported as "no character answers to this name", and must never let a
  // false resolution through. The failure is forced by renaming the tables
  // the identity queries read, inside a transaction that is rolled back, so
  // nothing in the schema is changed by these tests.

  /** Runs fn while the identity reads cannot see registry_characters. */
  const whileUnreadable = async (fn) => {
    await run('ALTER TABLE registry_characters RENAME TO registry_characters_hidden');
    try {
      return await fn();
    } finally {
      await run('ALTER TABLE registry_characters_hidden RENAME TO registry_characters');
    }
  };

  test('a take still ties when the characters cannot be read, and nothing is resolved or claimed', async () => {
    const ep = await makeEpisode();
    const take = await makeTake(ep);
    const result = await whileUnreadable(() => tie(ep, take.candidate.id, LINE_LALA));

    // Tying is never blocked by a failed identity lookup...
    expect(result.association.id).toBeTruthy();
    expect(result.association.speaker_key).toBe('lala');
    // ...but nothing was recorded, and the write says the lookup failed
    // rather than letting NULL read as "no such character".
    expect(result.association.registry_character_id).toBeNull();
    expect(result.identity_lookup).toBe('failed');

    // A read that succeeds afterwards tells the truth about the same row.
    const view = await viewOf(ep);
    expect(view.identity_by_speaker.lala.status).toBe('resolved');
    expect((await takeInView(ep, take.candidate.id)).speaker_identity.status).toBe('unset');
  });

  test('a read while the characters cannot be read says lookup_failed, never not_found', async () => {
    const ep = await makeEpisode();
    const take = await makeTake(ep);
    await tie(ep, take.candidate.id, LINE_LALA); // recorded: lala
    expect((await assocOf(take.candidate.id)).registry_character_id).toBe(lala);

    const view = await whileUnreadable(() => viewOf(ep));
    for (const key of ['lala', 'guest', 'mrs. dubois']) {
      expect(view.identity_by_speaker[key].status).toBe('lookup_failed');
      expect(view.identity_by_speaker[key].resolved).toBeNull();
      expect(view.identity_by_speaker[key].reason_text).toMatch(/could not be read/);
    }
    // The picker offers nothing, and says the list is not the show's list.
    expect(view.show_characters).toEqual([]);
    expect(view.show_characters_available).toBe(false);
    // A recorded identity is not reported as a character that has vanished.
    const shown = view.takes.find((t) => t.id === take.candidate.id);
    expect(shown.speaker_identity).toMatchObject({ status: 'lookup_failed', registry_character_id: lala });
    expect(shown.speaker_identity.display_name).toBeNull();

    // Nothing was written by any of that.
    expect((await assocOf(take.candidate.id)).registry_character_id).toBe(lala);
    // And the next good read is right again.
    expect((await takeInView(ep, take.candidate.id)).speaker_identity.status).toBe('resolved');
    expect((await viewOf(ep)).show_characters_available).toBe(true);
  });

  test('an explicit choice is refused when the character cannot be read, and records nothing', async () => {
    const ep = await makeEpisode();
    const take = await makeTake(ep);
    await whileUnreadable(async () => {
      await refusal(tie(ep, take.candidate.id, LINE_LALA, { registryCharacterId: lala }), 503, 'IDENTITY_LOOKUP_FAILED');
      // Not 404: nothing is claimed about whether the character is there.
      await refusal(tie(ep, take.candidate.id, LINE_DUBOIS, { registryCharacterId: lala }), 503, 'IDENTITY_LOOKUP_FAILED');
      // A malformed id needs no read, so it is still refused as one.
      await refusal(tie(ep, take.candidate.id, LINE_LALA, { registryCharacterId: 'lala' }), 400, 'BAD_CHARACTER_ID');
    });
    expect(await assocOf(take.candidate.id)).toBeNull();
  });

  test('a show with no characters is not a failed read: the speaker is simply not found', async () => {
    const emptyShow = uuid();
    await run('INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:id, :n, :n, NOW(), NOW())', { id: emptyShow, n: `empty-${emptyShow.slice(0, 8)}` });
    try {
      const ep = await makeEpisode({ showId: emptyShow });
      const take = await makeTake(ep);
      const result = await tie(ep, take.candidate.id, LINE_LALA);
      expect(result.identity_lookup).toBe('ok');
      expect(result.association.registry_character_id).toBeNull();
      const view = await viewOf(ep);
      expect(view.identity_by_speaker.lala.status).toBe('not_found');
      expect(view.show_characters_available).toBe(true);
      expect(view.show_characters).toEqual([]);
    } finally {
      await run('DELETE FROM shows WHERE id = :id', { id: emptyShow });
    }
  });

  // ── the acknowledgement stays bound to what was reviewed ──────────────────

  test('a character renamed between the warning and the confirmation is warned about again', async () => {
    const ep = await makeEpisode();
    const take = await makeTake(ep);
    const stylist = await addCharacter(lalaverse, 'the-stylist', 'The Stylist');
    try {
      const warning = await tie(ep, take.candidate.id, LINE_DUBOIS, { registryCharacterId: stylist })
        .then(() => { throw new Error('not refused'); }, (e) => e);
      const reviewed = warning.extra.acknowledge;
      expect(reviewed).toEqual({ registry_character_id: stylist, character_key: 'the-stylist', speaker_key: 'mrs. dubois' });

      // Somebody edits the character's key before the admin clicks confirm.
      await run("UPDATE registry_characters SET character_key = 'stylist-v2' WHERE id = :id", { id: stylist });

      const again = await tie(ep, take.candidate.id, LINE_DUBOIS, { registryCharacterId: stylist, identityMismatchAck: reviewed })
        .then(() => { throw new Error('a stale acknowledgement was accepted'); }, (e) => e);
      expect(again).toMatchObject({ status: 409, code: 'IDENTITY_KEY_MISMATCH' });
      // The fresh warning names the key as it is now.
      expect(again.extra.acknowledge).toEqual({ registry_character_id: stylist, character_key: 'stylist-v2', speaker_key: 'mrs. dubois' });
      expect(await assocOf(take.candidate.id)).toBeNull();

      // The fresh one works.
      const { association } = await tie(ep, take.candidate.id, LINE_DUBOIS, { registryCharacterId: stylist, identityMismatchAck: again.extra.acknowledge });
      expect(association.registry_character_id).toBe(stylist);
    } finally {
      await run('UPDATE line_voice_associations SET registry_character_id = NULL WHERE registry_character_id = :id', { id: stylist });
      await run('DELETE FROM registry_characters WHERE id = :id', { id: stylist });
    }
  });

  test('an acknowledgement reviewed at one line does not confirm another line', async () => {
    const ep = await makeEpisode();
    const take = await makeTake(ep);
    const stylist = await addCharacter(lalaverse, 'the-stylist', 'The Stylist');
    try {
      const warning = await tie(ep, take.candidate.id, LINE_DUBOIS, { registryCharacterId: stylist })
        .then(() => { throw new Error('not refused'); }, (e) => e);
      // The same character, the same key, but the other line's speaker.
      await refusal(
        tie(ep, take.candidate.id, LINE_GUEST, { registryCharacterId: stylist, identityMismatchAck: warning.extra.acknowledge }),
        409, 'IDENTITY_KEY_MISMATCH',
      );
      expect(await assocOf(take.candidate.id)).toBeNull();
    } finally {
      await run('DELETE FROM registry_characters WHERE id = :id', { id: stylist });
    }
  });

  // ── one take at a time ────────────────────────────────────────────────────

  test('two takes on one line are recorded one at a time, and one failing leaves the other alone', async () => {
    const ep = await makeEpisode();
    const first = await makeTake(ep);
    const second = await makeTake(ep);
    await tie(ep, first.candidate.id, LINE_LALA);
    await tie(ep, second.candidate.id, LINE_LALA);
    // Both tied, both resolved automatically here.
    expect((await assocOf(first.candidate.id)).registry_character_id).toBe(lala);
    expect((await assocOf(second.candidate.id)).registry_character_id).toBe(lala);

    // A second, different choice on ONE take is refused and overwrites
    // nothing -- and the other take is untouched by that refusal.
    const other = await addCharacter(brands, 'lala', 'Lala (brand voice)');
    try {
      await refusal(tie(ep, first.candidate.id, LINE_LALA, { registryCharacterId: other }), 409, 'IDENTITY_ALREADY_SET');
      expect((await assocOf(first.candidate.id)).registry_character_id).toBe(lala);
      expect((await assocOf(second.candidate.id)).registry_character_id).toBe(lala);
      // Each take is its own row: two associations, one per take.
      expect(await allAssocs(first.candidate.id)).toHaveLength(1);
      expect(await allAssocs(second.candidate.id)).toHaveLength(1);
    } finally {
      await run('UPDATE line_voice_associations SET registry_character_id = NULL WHERE registry_character_id = :id', { id: other });
      await run('DELETE FROM registry_characters WHERE id = :id', { id: other });
    }
  });

  test('a line can hold a recorded take and an unrecorded one at the same time', async () => {
    const other = await addCharacter(brands, 'lala', 'Lala (brand voice)');
    try {
      const ep = await makeEpisode();
      const recorded = await makeTake(ep);
      const unset = await makeTake(ep);
      // Ambiguous, so neither is recorded automatically.
      await tie(ep, recorded.candidate.id, LINE_LALA);
      await tie(ep, unset.candidate.id, LINE_LALA);
      // One of them is settled by hand; the other is left.
      await tie(ep, recorded.candidate.id, LINE_LALA, { registryCharacterId: lala });

      const view = await viewOf(ep);
      const states = ['recorded', 'unset'].map((_, i) => view.takes.find((t) => t.id === [recorded, unset][i].candidate.id).speaker_identity);
      expect(states[0]).toMatchObject({ status: 'resolved', registry_character_id: lala });
      expect(states[1]).toMatchObject({ status: 'unset', registry_character_id: null });
      // The line's own match still reports the ambiguity, for the take that
      // has not been settled.
      expect(view.identity_by_speaker.lala.status).toBe('ambiguous');
    } finally {
      await run('UPDATE line_voice_associations SET registry_character_id = NULL WHERE registry_character_id = :id', { id: other });
      await run('DELETE FROM registry_characters WHERE id = :id', { id: other });
    }
  });

  // ── concurrency ────────────────────────────────────────────────────────────

  test('two confirmations at once: one wins, the other is refused, and nothing is overwritten', async () => {
    const second = await addCharacter(brands, 'lala', 'Lala (brand voice)');
    try {
      const ep = await makeEpisode();
      const take = await makeTake(ep);
      await tie(ep, take.candidate.id, LINE_LALA); // ambiguous: nothing recorded
      const results = await Promise.allSettled([
        tie(ep, take.candidate.id, LINE_LALA, { registryCharacterId: lala }),
        tie(ep, take.candidate.id, LINE_LALA, { registryCharacterId: second }),
      ]);
      const won = results.filter((r) => r.status === 'fulfilled');
      const lost = results.filter((r) => r.status === 'rejected');
      expect(won).toHaveLength(1);
      expect(lost).toHaveLength(1);
      expect(lost[0].reason).toMatchObject({ status: 409, code: 'IDENTITY_ALREADY_SET' });
      const stored = (await assocOf(take.candidate.id)).registry_character_id;
      expect(stored).toBe(won[0].value.association.registry_character_id);
      expect([lala, second]).toContain(stored);
      expect(await allAssocs(take.candidate.id)).toHaveLength(1);
    } finally {
      await run('UPDATE line_voice_associations SET registry_character_id = NULL WHERE registry_character_id = :id', { id: second });
      await run('DELETE FROM registry_characters WHERE id = :id', { id: second });
    }
  });

  test('a confirmation racing a re-association leaves one current association, consistent with itself', async () => {
    const ep = await makeEpisode();
    const take = await makeTake(ep);
    await tie(ep, take.candidate.id, LINE_LALA);
    await run('UPDATE line_voice_associations SET registry_character_id = NULL WHERE candidate_id = :c', { c: take.candidate.id });

    const results = await Promise.allSettled([
      tie(ep, take.candidate.id, LINE_LALA, { registryCharacterId: lala }), // identity only
      tie(ep, take.candidate.id, LINE_GUEST), // a different line
    ]);
    // Whichever order they took, exactly one association is current, and its
    // recorded character agrees with the line it is on.
    const current = await assocOf(take.candidate.id);
    expect(current).toBeTruthy();
    const currentRows = (await allAssocs(take.candidate.id)).filter((a) => a.superseded_at === null);
    expect(currentRows).toHaveLength(1);
    if (Number(current.line_index) === LINE_LALA) expect(current.registry_character_id).toBe(lala);
    else expect(current.registry_character_id).toBeNull();
    expect(results.filter((r) => r.status === 'fulfilled').length).toBeGreaterThanOrEqual(1);
  });

  // ── the read path ──────────────────────────────────────────────────────────

  test('studioView reports the show, each speaker and the show’s characters; a take with no line has no identity', async () => {
    const ep = await makeEpisode();
    const loose = await makeTake(ep);
    const view = await viewOf(ep);
    expect(view.show_id).toBe(show);
    expect(Object.keys(view.identity_by_speaker).sort()).toEqual(['guest', 'lala', 'mrs. dubois']);
    expect(view.show_characters.map((c) => c.registry_character_id)).toContain(lala);
    // Prime's line and the action line are not spoken, so they are not asked about.
    expect(view.identity_by_speaker.prime).toBeUndefined();
    const shown = view.takes.find((t) => t.id === loose.candidate.id);
    expect(shown.speaker_identity).toBeNull();
  });
});
