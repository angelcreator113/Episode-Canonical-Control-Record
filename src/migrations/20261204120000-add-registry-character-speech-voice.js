'use strict';

/**
 * registry_characters.speech_voice (Evoni's Voice Identity PR1 authorization,
 * 2026-12-04): which provider voice says a character's lines out loud, kept
 * on the character and never per episode.
 *
 *   speech_voice  { provider, voice_id, voice_name, model_id, settings,
 *                   confirmed_by, confirmed_at }
 *
 * It is NOT a writing voice. voice_signature and demographic_voice_signature
 * on this same table are writing style and are not touched here; neither are
 * pulse_voices or the learned prose-voice tables. The shape and its checks
 * live in src/utils/speechVoice.js.
 *
 * Nullable with no database default, so every existing character reads as
 * "no speech voice" and nothing is backfilled. ADD COLUMN with no default is
 * metadata-only on PostgreSQL 11 and later, so on production's 17 this is an
 * instant catalogue change with no table rewrite.
 *
 * No foreign key and no index: the value is a provider's own identifier, not
 * a row in this database, and it is read one character at a time.
 *
 * Storing an identity here changes no audio, no voice take, no approval and
 * no episode history. Nothing in this migration reads or writes any other
 * table. ADD COLUMN IF NOT EXISTS, and skipped when the table is absent, so
 * it can run twice.
 */
const tableExists = async (queryInterface, table) => {
  const [rows] = await queryInterface.sequelize.query(
    'SELECT to_regclass(:name) AS reg',
    { replacements: { name: `public.${table}` } },
  );
  return Boolean(rows[0] && rows[0].reg);
};

module.exports = {
  async up(queryInterface) {
    if (!(await tableExists(queryInterface, 'registry_characters'))) return;
    await queryInterface.sequelize.query('ALTER TABLE registry_characters ADD COLUMN IF NOT EXISTS speech_voice JSONB');
  },

  async down(queryInterface) {
    // This migration creates the column, so its rollback drops it. Any
    // binding stored in it is lost; the characters, their takes, approvals
    // and episodes are untouched, and a character with no binding is the
    // state before this migration ran.
    if (!(await tableExists(queryInterface, 'registry_characters'))) return;
    await queryInterface.sequelize.query('ALTER TABLE registry_characters DROP COLUMN IF EXISTS speech_voice');
  },
};
