/**
 * line_voice_associations.registry_character_id: the migration itself (Voice
 * Identity Phase 1; Evoni, 2026-12-05).
 *
 * It runs the REAL migration
 * (20261205120000-add-line-voice-association-registry-character) against a
 * scratch database of its own, from both starting shapes:
 *   present  Voice Studio's association table exists -- one nullable UUID
 *            column is added, catalog-only (no table rewrite), with
 *            ON DELETE RESTRICT to registry_characters;
 *   absent   the table is not there (20261027200000 has not run) -- the
 *            migration adds nothing and fails over nothing.
 * `down` removes that one column and nothing else; `up` twice is harmless.
 *
 * A scratch database, not the shared test database, for the reason
 * jest.config.js gives (#3966): a file that rolls a migration back in the
 * database every other suite is using can leave the schema short. So this
 * file is destructive to nothing, needs no migration chain, and the same
 * file runs on PostgreSQL 15 (the Tests job) and PostgreSQL 17 (the
 * PostgreSQL 17 job; production is 17), which is where the catalog-only
 * ADD COLUMN and the foreign key are proven on production's major.
 */
jest.unmock('uuid');

const { Client } = require('pg');
const { Sequelize } = require('sequelize');
const migration = require('../../src/migrations/20261205120000-add-line-voice-association-registry-character');

const PG_URL = process.env.DATABASE_URL;
const shouldSkip = !PG_URL || PG_URL.includes('amazonaws.com') || !PG_URL.includes('episode_metadata_test');

const SCRATCH = `episode_metadata_test_voice_ident_${process.pid}`;
const CHAR_A = '11111111-1111-4111-8111-111111111111';
const CHAR_B = '22222222-2222-4222-8222-222222222222';
const ASSOC = '33333333-3333-4333-8333-333333333333';

(shouldSkip ? describe.skip : describe)('registry_character_id: the migration (Voice Identity Phase 1)', () => {
  jest.setTimeout(120000);
  let admin;
  let db;
  let scratch;
  let serverVersion;

  const scratchUrl = () => {
    const u = new URL(PG_URL);
    u.pathname = `/${SCRATCH}`;
    return u.toString();
  };
  const q = async (sql, params = []) => (await db.query(sql, params)).rows;
  const up = () => migration.up(scratch.getQueryInterface(), Sequelize);
  const down = () => migration.down(scratch.getQueryInterface(), Sequelize);

  const columns = () => q(
    `SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'line_voice_associations' ORDER BY column_name`);
  const theColumn = async () => (await columns()).find((c) => c.column_name === 'registry_character_id') || null;

  /**
   * The two tables the migration touches, at the shape that matters to it:
   * the association table it adds to, and the character table it points at.
   * Only the columns the foreign key and these assertions need; the whole
   * migration chain is not run here (see the file comment).
   */
  const makeTables = async () => {
    await db.query(`CREATE TABLE registry_characters (
      id UUID PRIMARY KEY,
      character_key VARCHAR(120) NOT NULL,
      deleted_at TIMESTAMPTZ NULL
    )`);
    await db.query(`CREATE TABLE line_voice_associations (
      id UUID PRIMARY KEY,
      candidate_id UUID NOT NULL,
      episode_id UUID NOT NULL,
      beat_number SMALLINT NOT NULL,
      line_index INTEGER NOT NULL,
      speaker_key VARCHAR(120) NULL,
      superseded_at TIMESTAMPTZ NULL,
      deleted_at TIMESTAMPTZ NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    await db.query('INSERT INTO registry_characters (id, character_key) VALUES ($1, $2), ($3, $4)', [CHAR_A, 'lala', CHAR_B, 'prime']);
    await db.query(
      `INSERT INTO line_voice_associations (id, candidate_id, episode_id, beat_number, line_index, speaker_key)
       VALUES ($1, gen_random_uuid(), gen_random_uuid(), 6, 0, 'lala')`, [ASSOC]);
  };
  const reset = async () => {
    await db.query('DROP TABLE IF EXISTS line_voice_associations');
    await db.query('DROP TABLE IF EXISTS registry_characters');
  };

  beforeAll(async () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    admin = new Client({ connectionString: PG_URL });
    await admin.connect();
    serverVersion = (await admin.query('SHOW server_version')).rows[0].server_version;
    await admin.query(`DROP DATABASE IF EXISTS ${SCRATCH}`);
    await admin.query(`CREATE DATABASE ${SCRATCH}`);
    db = new Client({ connectionString: scratchUrl() });
    await db.connect();
    scratch = new Sequelize(scratchUrl(), { logging: false, pool: { max: 3 } });
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    if (scratch) await scratch.close();
    if (db) await db.end();
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS ${SCRATCH} WITH (FORCE)`);
      await admin.end();
    }
  });
  beforeEach(reset);

  it('runs on PostgreSQL 15 or later, against its own scratch database', async () => {
    expect(Number(serverVersion.split('.')[0])).toBeGreaterThanOrEqual(15);
    expect((await q('SELECT current_database() AS name'))[0].name).toBe(SCRATCH);
  });

  it('adds one nullable UUID column with no default, catalog-only, and nothing else', async () => {
    await makeTables();
    const before = await columns();

    await up();

    expect(await theColumn()).toEqual({
      column_name: 'registry_character_id', data_type: 'uuid', is_nullable: 'YES', column_default: null,
    });
    // The one difference: the new column. Every other column is untouched.
    const after = await columns();
    expect(after.filter((c) => c.column_name !== 'registry_character_id')).toEqual(before);
    expect(after.length).toBe(before.length + 1);

    // No default means the ADD COLUMN was catalog-only: PostgreSQL stored no
    // missing value, so no existing row was rewritten (11+).
    const [attr] = await q(
      `SELECT atthasmissing, attmissingval FROM pg_attribute
        WHERE attrelid = 'line_voice_associations'::regclass AND attname = 'registry_character_id'`);
    expect(attr.atthasmissing).toBe(false);
    expect(attr.attmissingval).toBeNull();

    // The association that already existed reads NULL: no backfill, no guess.
    expect(await q('SELECT registry_character_id FROM line_voice_associations WHERE id = $1', [ASSOC]))
      .toEqual([{ registry_character_id: null }]);

    // No index was added (a lookup reaches an association by candidate_id).
    const indexes = await q("SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'line_voice_associations'");
    expect(indexes.filter((i) => i.indexdef.includes('registry_character_id'))).toEqual([]);
  });

  it('points at registry_characters(id) with ON DELETE RESTRICT, and only that', async () => {
    await makeTables();
    await up();

    const fks = await q(
      `SELECT conname, confdeltype, pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conrelid = 'line_voice_associations'::regclass AND contype = 'f'`);
    expect(fks.length).toBe(1);
    expect(fks[0].confdeltype).toBe('r');
    expect(fks[0].def).toContain('REFERENCES registry_characters(id)');

    // A value that is not a character is refused.
    await expect(db.query('UPDATE line_voice_associations SET registry_character_id = gen_random_uuid() WHERE id = $1', [ASSOC]))
      .rejects.toMatchObject({ code: '23503' });
    // One that is, is kept.
    await db.query('UPDATE line_voice_associations SET registry_character_id = $1 WHERE id = $2', [CHAR_A, ASSOC]);
    expect(await q('SELECT registry_character_id FROM line_voice_associations WHERE id = $1', [ASSOC]))
      .toEqual([{ registry_character_id: CHAR_A }]);

    // RESTRICT: a hard delete of a referenced character is refused, and an
    // unreferenced one still deletes. (In the application a character is only
    // ever soft-deleted, which this constraint does not notice.)
    await expect(db.query('DELETE FROM registry_characters WHERE id = $1', [CHAR_A])).rejects.toMatchObject({ code: '23503' });
    await db.query('DELETE FROM registry_characters WHERE id = $1', [CHAR_B]);
    // A soft delete is not refused, and leaves the reference standing.
    await db.query('UPDATE registry_characters SET deleted_at = NOW() WHERE id = $1', [CHAR_A]);
    expect(await q('SELECT registry_character_id FROM line_voice_associations WHERE id = $1', [ASSOC]))
      .toEqual([{ registry_character_id: CHAR_A }]);
  });

  it('down removes that one column and nothing else; up twice is harmless', async () => {
    await makeTables();
    const before = await columns();

    await up();
    await up(); // idempotent: ADD COLUMN IF NOT EXISTS
    expect(await theColumn()).toMatchObject({ data_type: 'uuid', is_nullable: 'YES' });
    expect((await q(
      `SELECT count(*)::int AS n FROM pg_constraint
        WHERE conrelid = 'line_voice_associations'::regclass AND contype = 'f'`))[0].n).toBe(1);

    await down();
    expect(await theColumn()).toBeNull();
    expect(await columns()).toEqual(before);
    // The foreign key went with the column; the character rows did not.
    expect((await q(
      `SELECT count(*)::int AS n FROM pg_constraint
        WHERE conrelid = 'line_voice_associations'::regclass AND contype = 'f'`))[0].n).toBe(0);
    expect((await q('SELECT count(*)::int AS n FROM registry_characters'))[0].n).toBe(2);
    expect((await q('SELECT count(*)::int AS n FROM line_voice_associations'))[0].n).toBe(1);

    await down(); // idempotent: DROP COLUMN IF EXISTS
    expect(await theColumn()).toBeNull();

    await up();
    expect(await columns()).toEqual([...before, {
      column_name: 'registry_character_id', data_type: 'uuid', is_nullable: 'YES', column_default: null,
    }].sort((a, b) => (a.column_name < b.column_name ? -1 : 1)));
  });

  it('with no association table there is nothing to add to, and nothing fails', async () => {
    expect((await q(
      "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'line_voice_associations'"))[0].n).toBe(0);

    await expect(up()).resolves.toBeUndefined();
    await expect(down()).resolves.toBeUndefined();

    // It created no table of its own.
    expect((await q(
      "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'"))[0].n).toBe(0);
  });
});
