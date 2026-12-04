/**
 * Character Registry Routes
 * CRUD for registries and their characters
 * Location: src/routes/characterRegistry.js
 */

'use strict';

const express = require('express');
const { SECTION_SCHEMAS } = require('../utils/characterSectionSchemas');
const router = express.Router();

const { requireAuth, userInGroup, authorize } = require('../middleware/auth');
// Every write here is ADMIN only; the reads stay requireAuth (Evoni, 2026-10-19:
// "this whole part of the site is admin only").
const { aiRateLimiter } = require('../middleware/aiRateLimiter');
const { hideAuthorOnlyFieldsFromNonAdmins } = require('../middleware/authorOnlyFields');
const { Op } = require('sequelize');
const {
  REGISTRY_CITY_KEYS, REGISTRY_ENUMS, registryCity, registryValue, registryChoices,
} = require('../utils/registryDemographics');
// Speech voice (PR1): which provider voice says their lines. Not a writing voice.
const { buildBinding, readBinding, SpeechVoiceError } = require('../utils/speechVoice');
let createFollowProfileFromDNA;
try {
  ({ createFollowProfileFromDNA } = require('../services/characterFollowService'));
} catch { /* characterFollowService not available yet */ }

// Safe extraction of text from Claude API response
function extractAIText(response) {
  if (!response?.content?.length || !response.content[0]?.text) {
    throw new Error('AI returned empty or malformed response');
  }
  return response.content[0].text;
}

/* ------------------------------------------------------------------ */
/*  Lazy model loader                                                  */
/* ------------------------------------------------------------------ */
let models = null;

// Every response from this router: the four author-only character fields
// (RegistryCharacter.AUTHOR_ONLY_FIELDS) go to the admin group only. The
// PUT /characters/:id write filter (isAuthor below) is the write half.
router.use(hideAuthorOnlyFieldsFromNonAdmins);

function getModels() {
  if (!models) {
    models = require('../models');
  }
  return models;
}

// The worlds a character can belong to (RegistryCharacter.world).
const WORLDS = ['book-1', 'lalaverse', 'series-2'];

/**
 * The world of a character made in a registry: the one asked for, else the
 * registry's. Only the Book 1 registry (book_tag "Book 1 · Before Lala") is
 * JustAWoman's world; every other registry is Lala's. Every new character
 * used to default to 'book-1', so Lala's-world characters read as Book 1.
 * Canon (Evoni, 2026-10-15): JustAWoman lives in her world and writes Lala's.
 */
/** Lala's species (docs/CANON.md: a sentient fashion game and AI character JustAWoman created). */
const LALA_SPECIES = 'sentient AI';

function worldForNewCharacter(body, registry) {
  const asked = body?.world || body?.layer;
  if (WORLDS.includes(asked)) return asked;
  return /book\s*1|before lala/i.test(registry?.book_tag || '') ? 'book-1' : 'lalaverse';
}

/**
 * A character's real name is their selected_name; on the feed it is the
 * linked profile's creator_name ("the real name behind the handle"). Saving
 * one sets the other, so The Pulse and the character page say the same.
 * A failure here is logged and never fails the character's save.
 */
async function syncRealNameToFeed(db, character) {
  if (!character?.feed_profile_id || !db.SocialProfile) return;
  try {
    // JustAWoman's hand-authored profile is locked (socialProfileRoutes
    // isLockedProfile): never written from here.
    await db.SocialProfile.update(
      { creator_name: character.selected_name || null },
      { where: { id: character.feed_profile_id, is_justawoman_record: { [Op.not]: true } } },
    );
  } catch (err) {
    console.error('[CharacterRegistry] real name sync to feed profile failed:', err.message);
  }
}

/* ================================================================== */
/*  REGISTRIES                                                         */
/* ================================================================== */

const SHOW_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /registries
 * List all registries with character-count + status summary
 */
router.get('/registries', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { CharacterRegistry, RegistryCharacter } = getModels();
    const limit = Math.min(parseInt(req.query.limit, 10) || 50, 100);
    const offset = parseInt(req.query.offset, 10) || 0;
    // ?show_id= lists one show's registries (the LalaVerse Overview's
    // Characters tile counts the show's cast, not every show's; wiring map,
    // fix-list item 16).
    const { show_id: showId } = req.query;
    if (showId !== undefined && !SHOW_ID_RE.test(String(showId))) {
      return res.status(400).json({ success: false, error: 'show_id must be a show id (UUID)' });
    }
    const { count, rows: registries } = await CharacterRegistry.findAndCountAll({
      ...(showId !== undefined ? { where: { show_id: showId } } : {}),
      include: [{ model: RegistryCharacter, as: 'characters', attributes: ['id', 'character_key', 'status', 'role_type', 'display_name', 'icon', 'sort_order', 'portrait_url', 'cover_url'] }],
      order: [['created_at', 'DESC']],
      limit,
      offset,
      distinct: true,
    });
    return res.json({ success: true, registries, total: count, limit, offset });
  } catch (err) {
    console.error('[CharacterRegistry] GET /registries error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /registries
 * Create a new registry (optionally with initial characters array)
 */
router.post('/registries', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { CharacterRegistry, RegistryCharacter } = getModels();
    const { title, book_tag, description, core_rule, show_id, characters } = req.body;

    const registry = await CharacterRegistry.create({
      title: title || 'Untitled Registry',
      book_tag: book_tag || null,
      description: description || null,
      core_rule: core_rule || null,
      show_id: show_id || null,
    });

    if (Array.isArray(characters) && characters.length > 0) {
      const charRows = characters.map((c, idx) => ({
        registry_id: registry.id,
        character_key: c.character_key || `char-${idx}`,
        icon: c.icon || null,
        display_name: c.display_name || `Character ${idx + 1}`,
        subtitle: c.subtitle || null,
        role_type: c.role_type || 'pressure',
        role_label: c.role_label || null,
        appearance_mode: c.appearance_mode || 'on_page',
        status: 'draft',
        core_belief: c.core_belief || null,
        pressure_type: c.pressure_type || null,
        pressure_quote: c.pressure_quote || null,
        personality: c.personality || null,
        job_options: c.job_options || null,
        description: c.description || null,
        name_options: c.name_options || null,
        selected_name: c.selected_name || null,
        personality_matrix: c.personality_matrix || null,
        extra_fields: c.extra_fields || null,
        sort_order: c.sort_order ?? idx,
      }));
      await RegistryCharacter.bulkCreate(charRows);
    }

    // Reload with characters
    const full = await CharacterRegistry.findByPk(registry.id, {
      include: [{ model: RegistryCharacter, as: 'characters' }],
    });

    return res.status(201).json({ success: true, registry: full });
  } catch (err) {
    console.error('[CharacterRegistry] POST /registries error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /registries/default
 * Auto-find the first registry (or create one)
 */
router.get('/registries/default', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { CharacterRegistry, RegistryCharacter } = getModels();
    let registry = await CharacterRegistry.findOne({
      include: [{ model: RegistryCharacter, as: 'characters', order: [['sort_order', 'ASC']] }],
      order: [['created_at', 'ASC']],
    });
    if (!registry) {
      registry = await CharacterRegistry.create({ title: 'My Registry', status: 'active' });
      registry = await CharacterRegistry.findByPk(registry.id, {
        include: [{ model: RegistryCharacter, as: 'characters' }],
      });
    }
    return res.json({ success: true, registry });
  } catch (err) {
    console.error('[CharacterRegistry] GET /registries/default error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /registries/:id
 * Get single registry with all characters
 */
router.get('/registries/:id', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { CharacterRegistry, RegistryCharacter } = getModels();
    const registry = await CharacterRegistry.findByPk(req.params.id, {
      include: [{ model: RegistryCharacter, as: 'characters', order: [['sort_order', 'ASC']] }],
    });
    if (!registry) return res.status(404).json({ success: false, error: 'Registry not found' });
    return res.json({ success: true, registry });
  } catch (err) {
    console.error('[CharacterRegistry] GET /registries/:id error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * PUT /registries/:id
 * Update registry metadata
 */
// ADMIN only (Evoni, 2026-10-19: this whole part of the site is admin only; the profile audit).
router.put('/registries/:id', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { CharacterRegistry, RegistryCharacter } = getModels();
    const registry = await CharacterRegistry.findByPk(req.params.id);
    if (!registry) return res.status(404).json({ success: false, error: 'Registry not found' });

    const allowed = ['title', 'book_tag', 'description', 'core_rule', 'status', 'show_id'];
    allowed.forEach(f => { if (req.body[f] !== undefined) registry[f] = req.body[f]; });
    await registry.save();

    const full = await CharacterRegistry.findByPk(registry.id, {
      include: [{ model: RegistryCharacter, as: 'characters' }],
    });
    return res.json({ success: true, registry: full });
  } catch (err) {
    console.error('[CharacterRegistry] PUT /registries/:id error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * DELETE /registries/:id
 * Soft-delete registry (cascades to characters)
 */
router.delete('/registries/:id', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { CharacterRegistry } = getModels();
    const registry = await CharacterRegistry.findByPk(req.params.id);
    if (!registry) return res.status(404).json({ success: false, error: 'Registry not found' });
    await registry.destroy();
    return res.json({ success: true, message: 'Registry deleted' });
  } catch (err) {
    console.error('[CharacterRegistry] DELETE /registries/:id error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/* ================================================================== */
/*  CHARACTERS                                                         */
/* ================================================================== */

/**
 * POST /registries/:id/characters
 * Add a character to a registry
 */
router.post('/registries/:id/characters', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { CharacterRegistry, RegistryCharacter } = getModels();
    const registry = await CharacterRegistry.findByPk(req.params.id);
    if (!registry) return res.status(404).json({ success: false, error: 'Registry not found' });

    const {
      character_key, icon, display_name, subtitle, role_type, role_label,
      appearance_mode, core_belief, pressure_type, pressure_quote,
      personality, job_options, description, name_options, selected_name,
      personality_matrix, extra_fields, sort_order,
    } = req.body;

    // current_city: a DREAM city (an old name reads as July mapped it),
    // outside_lalaverse or unknown; the column refuses anything else
    // (utils/registryDemographics).
    const currentCity = registryCity(req.body.current_city);
    if (req.body.current_city && !currentCity) {
      return res.status(400).json({ success: false, error: `current_city must be one of: ${REGISTRY_CITY_KEYS.join(', ')}` });
    }

    const count = await RegistryCharacter.count({ where: { registry_id: registry.id } });

    const character = await RegistryCharacter.create({
      registry_id: registry.id,
      character_key: character_key || `char-${Date.now()}`,
      icon: icon || null,
      display_name: display_name || 'New Character',
      subtitle: subtitle || null,
      world: worldForNewCharacter(req.body, registry),
      role_type: role_type || 'pressure',
      role_label: role_label || null,
      appearance_mode: appearance_mode || 'on_page',
      status: 'draft',
      created_from: 'manual',
      core_belief: core_belief || null,
      pressure_type: pressure_type || null,
      pressure_quote: pressure_quote || null,
      personality: personality || null,
      job_options: job_options || null,
      description: description || null,
      name_options: name_options || null,
      selected_name: selected_name || null,
      personality_matrix: personality_matrix || null,
      extra_fields: extra_fields || null,
      sort_order: sort_order ?? count,

      // Demographics defaults (pass-through from body or null)
      gender: req.body.gender || null,
      pronouns: req.body.pronouns || null,
      sexuality: req.body.sexuality || null,
      age: req.body.age || null,
      birth_year: req.body.birth_year || null,
      ethnicity: req.body.ethnicity || null,
      species: req.body.species || 'human',
      nationality: req.body.nationality || null,
      first_language: req.body.first_language || null,
      cultural_background: req.body.cultural_background || null,
      hometown: req.body.hometown || null,
      current_city: currentCity,
      relationship_status: req.body.relationship_status || null,

      // Essence profile
      core_desire: req.body.core_desire || null,
      core_fear: req.body.core_fear || null,
      core_wound: req.body.core_wound || null,
      hidden_want: req.body.hidden_want || null,
      mask_persona: req.body.mask_persona || null,
      truth_persona: req.body.truth_persona || null,
      character_archetype: req.body.character_archetype || null,
      signature_trait: req.body.signature_trait || null,
      emotional_baseline: req.body.emotional_baseline || null,

      // Death tracking defaults
      is_alive: req.body.is_alive !== undefined ? req.body.is_alive : true,
      intimate_eligible: req.body.intimate_eligible || false,

      // Section skeletons — initialize JSONB sections so they exist
      aesthetic_dna: req.body.aesthetic_dna || {},
      career_status: req.body.career_status || {},
      relationships_map: req.body.relationships_map || {},
      story_presence: req.body.story_presence || {},
      voice_signature: req.body.voice_signature || {},
      evolution_tracking: req.body.evolution_tracking || {},
      living_context: req.body.living_context || {},
    });

    // No Feed profile here (Evoni's ruling, 2026-10-08, "Only by proposal"):
    // a character gets one when its Feed proposal is confirmed
    // (characterGenerationRoutes POST /confirm-feed). This route used to
    // call feedAutoGeneration's autoCreateFeedProfile, whose insert always
    // failed on the INTEGER social_profiles.registry_character_id column.
    const db = getModels();

    // Auto-generate follow profile from character DNA (non-blocking)
    let followProfileResult = null;
    if (createFollowProfileFromDNA && db.CharacterFollowProfile) {
      try {
        const fpResult = await createFollowProfileFromDNA(db, character.character_key);
        followProfileResult = { created: fpResult.created, character_key: character.character_key };
      } catch (fpErr) {
        console.error('[CharacterRegistry] Follow profile auto-create failed (non-blocking):', fpErr.message);
      }
    }

    return res.status(201).json({
      success: true,
      character,
      followProfile: followProfileResult,
    });
  } catch (err) {
    console.error('[CharacterRegistry] POST characters error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /characters/scene-context/:characterKey
 * Returns living_context + relationship edges for scene brief auto-populate.
 * Query params: ?registry_id=UUID (required)
 */
router.get('/characters/scene-context/:characterKey', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { RegistryCharacter } = getModels();
    const db = require('../models');
    const { characterKey } = req.params;
    const { registry_id } = req.query;

    if (!registry_id) return res.status(400).json({ success: false, error: 'registry_id query param required' });

    // Find the character by key + registry
    const character = await RegistryCharacter.findOne({
      where: { character_key: characterKey, registry_id },
      attributes: ['id', 'character_key', 'display_name', 'living_context', 'career_status', 'hidden_want', 'core_wound', 'core_desire', 'core_belief', 'core_fear'],
    });
    if (!character) return res.status(404).json({ success: false, error: 'Character not found in registry' });

    // Fetch relationship edges involving this character
    const edges = await db.sequelize.query(
      `SELECT cr.id, cr.relationship_type, cr.role_tag, cr.status,
              cr.family_role, cr.is_blood_relation, cr.is_romantic,
              cr.situation, cr.tension_state, cr.conflict_summary,              cr.source_knows, cr.target_knows, cr.reader_knows,              cr.character_id_a, cr.character_id_b,
              ca.display_name AS char_a_name, ca.character_key AS char_a_key,
              cb.display_name AS char_b_name, cb.character_key AS char_b_key
       FROM character_relationships cr
       JOIN registry_characters ca ON ca.id = cr.character_id_a AND ca.deleted_at IS NULL
       JOIN registry_characters cb ON cb.id = cr.character_id_b AND cb.deleted_at IS NULL
       WHERE cr.confirmed = true
         AND (cr.character_id_a = :charId OR cr.character_id_b = :charId)
       ORDER BY cr.role_tag ASC NULLS LAST, cr.relationship_type ASC`,
      { replacements: { charId: character.id }, type: db.sequelize.QueryTypes.SELECT }
    );

    // Build readable relationship summaries relative to the queried character
    const relationships = edges.map(e => {
      const isA = e.character_id_a === character.id;
      const otherName = isA ? e.char_b_name : e.char_a_name;
      const otherKey = isA ? e.char_b_key : e.char_a_key;
      return {
        person: otherName,
        character_key: otherKey,
        type: e.relationship_type,
        role_tag: e.role_tag || null,
        family_role: e.family_role || null,
        status: e.status,
        situation: e.situation || null,
        tension: e.tension_state || null,
        conflict: e.conflict_summary || null,
        source_knows: isA ? e.source_knows : e.target_knows,
        target_knows: isA ? e.target_knows : e.source_knows,
        reader_knows: e.reader_knows || null,
      };
    });

    return res.json({
      success: true,
      character_key: characterKey,
      display_name: character.display_name,
      hidden_want: character.hidden_want || null,
      core_wound: character.core_wound || null,
      core_desire: character.core_desire || null,
      core_belief: character.core_belief || null,
      core_fear: character.core_fear || null,
      living_context: character.living_context || {},
      financial_status: character.career_status?.financial_status || null,
      relationships,
    });
  } catch (err) {
    console.error('[CharacterRegistry] GET /characters/scene-context/:characterKey error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /characters/:id
 * Get a single character by ID
 */
router.get('/characters/:id', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { RegistryCharacter } = getModels();
    // An ADMIN opening an archived character's link gets it, flagged, so the
    // page can offer "Bring back"; anyone else still gets 404 (the profile
    // audit, 2026-10-19: an archived link was a dead end).
    const admin = userInGroup(req.user, 'admin');
    const character = await RegistryCharacter.findByPk(req.params.id, admin ? { paranoid: false } : {});
    if (!character) return res.status(404).json({ success: false, error: 'Character not found' });
    if (typeof character.isSoftDeleted === 'function' && character.isSoftDeleted()) return res.json({ success: true, character, archived: true });
    return res.json({ success: true, character });
  } catch (err) {
    console.error('[CharacterRegistry] GET /characters/:id error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /characters/:id/plot-threads
 * Returns plot threads stored in extra_fields.plot_threads
 */
router.get('/characters/:id/plot-threads', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { RegistryCharacter } = getModels();
    const character = await RegistryCharacter.findByPk(req.params.id);
    if (!character) return res.status(404).json({ success: false, error: 'Character not found' });
    const threads = (character.extra_fields?.plot_threads) || [];
    return res.json({ success: true, threads });
  } catch (err) {
    console.error('[CharacterRegistry] GET plot-threads error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /characters/:id/plot-threads
 * Add a new plot thread
 */
router.post('/characters/:id/plot-threads', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const db = getModels();
    const { RegistryCharacter } = db;
    const character = await RegistryCharacter.findByPk(req.params.id);
    if (!character) return res.status(404).json({ success: false, error: 'Character not found' });

    const { title, description, status, source } = req.body;
    if (!title) return res.status(400).json({ success: false, error: 'title is required' });

    const newThread = {
      id: `pt-${Date.now()}`,
      title,
      description: description || '',
      status: status || 'open',
      source: source || '',
      created_at: new Date().toISOString(),
    };

    // F-Reg-2 fix group 2 (v1.2 R2), row 18: append in one UPDATE built from
    // the column, so a thread another request added since the read is kept.
    const [rows] = await db.sequelize.query(
      `UPDATE registry_characters
          SET extra_fields = jsonb_set(
                CASE WHEN jsonb_typeof(extra_fields) = 'object' THEN extra_fields ELSE CAST('{}' AS jsonb) END,
                '{plot_threads}',
                CASE WHEN jsonb_typeof(extra_fields->'plot_threads') = 'array'
                     THEN extra_fields->'plot_threads' ELSE CAST('[]' AS jsonb) END
                  || jsonb_build_array(CAST(:thread AS jsonb))
              ),
              updated_at = NOW()
        WHERE id = :id AND deleted_at IS NULL
        RETURNING extra_fields->'plot_threads' AS threads`,
      { replacements: { thread: JSON.stringify(newThread), id: character.id } }
    );
    if (!rows.length) return res.status(404).json({ success: false, error: 'Character not found' });

    return res.json({ success: true, thread: newThread, threads: rows[0].threads });
  } catch (err) {
    console.error('[CharacterRegistry] POST plot-threads error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * PUT /characters/:id/plot-threads/:threadId
 * Update a plot thread
 */
router.put('/characters/:id/plot-threads/:threadId', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const db = getModels();
    const { RegistryCharacter } = db;
    const { title, description, status, source } = req.body;

    // F-Reg-2 fix group 2 (v1.2 R2), row 19: read, edit and write under a row
    // lock, onto a copy of the current threads, so a change another request
    // made to the list since the read is kept.
    const result = await db.sequelize.transaction(async (transaction) => {
      const character = await RegistryCharacter.findByPk(req.params.id, {
        attributes: ['id', 'extra_fields'],
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!character) return { error: 'Character not found' };

      const current = character.extra_fields?.plot_threads;
      const threads = JSON.parse(JSON.stringify(Array.isArray(current) ? current : []));
      const idx = threads.findIndex(t => t.id === req.params.threadId);
      if (idx === -1) return { error: 'Thread not found' };

      if (title !== undefined) threads[idx].title = title;
      if (description !== undefined) threads[idx].description = description;
      if (status !== undefined) threads[idx].status = status;
      if (source !== undefined) threads[idx].source = source;
      threads[idx].updated_at = new Date().toISOString();

      await db.sequelize.query(
        `UPDATE registry_characters
            SET extra_fields = jsonb_set(
                  CASE WHEN jsonb_typeof(extra_fields) = 'object' THEN extra_fields ELSE CAST('{}' AS jsonb) END,
                  '{plot_threads}', CAST(:threads AS jsonb)
                ),
                updated_at = NOW()
          WHERE id = :id AND deleted_at IS NULL`,
        { replacements: { threads: JSON.stringify(threads), id: character.id }, transaction }
      );
      return { thread: threads[idx], threads };
    });
    if (result.error) return res.status(404).json({ success: false, error: result.error });

    return res.json({ success: true, thread: result.thread, threads: result.threads });
  } catch (err) {
    console.error('[CharacterRegistry] PUT plot-threads error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * DELETE /characters/:id/plot-threads/:threadId
 * Delete a plot thread
 */
router.delete('/characters/:id/plot-threads/:threadId', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const db = getModels();
    const { RegistryCharacter } = db;
    const character = await RegistryCharacter.findByPk(req.params.id);
    if (!character) return res.status(404).json({ success: false, error: 'Character not found' });

    // F-Reg-2 fix group 2 (v1.2 R2), row 20: filter in one UPDATE built from
    // the column, so a change another request made since the read is kept.
    const [rows] = await db.sequelize.query(
      `UPDATE registry_characters
          SET extra_fields = jsonb_set(
                CASE WHEN jsonb_typeof(extra_fields) = 'object' THEN extra_fields ELSE CAST('{}' AS jsonb) END,
                '{plot_threads}',
                COALESCE(
                  (SELECT jsonb_agg(t ORDER BY n)
                     FROM jsonb_array_elements(
                            CASE WHEN jsonb_typeof(extra_fields->'plot_threads') = 'array'
                                 THEN extra_fields->'plot_threads' ELSE CAST('[]' AS jsonb) END
                          ) WITH ORDINALITY AS e(t, n)
                    WHERE t->>'id' IS DISTINCT FROM :threadId),
                  CAST('[]' AS jsonb)
                )
              ),
              updated_at = NOW()
        WHERE id = :id AND deleted_at IS NULL
        RETURNING extra_fields->'plot_threads' AS threads`,
      { replacements: { threadId: req.params.threadId, id: character.id } }
    );
    if (!rows.length) return res.status(404).json({ success: false, error: 'Character not found' });

    return res.json({ success: true, threads: rows[0].threads });
  } catch (err) {
    console.error('[CharacterRegistry] DELETE plot-threads error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/* ------------------------------------------------------------------ */
/*  Speech voice: which provider voice SAYS their lines                */
/* ------------------------------------------------------------------ */

/**
 * GET /characters/:id/speech-voice
 * The character's stored speech voice identity, or null when they have none.
 *
 * Reading only. No provider is contacted here or anywhere in this pair of
 * routes: the binding is a name Prime Studios keeps, and nothing in PR1
 * dispatches on it. Writing-style fields (voice_signature,
 * demographic_voice_signature) are untouched and unrelated.
 */
router.get('/characters/:id/speech-voice', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { RegistryCharacter } = getModels();
    const character = await RegistryCharacter.findByPk(req.params.id, { attributes: ['id', 'speech_voice'] });
    if (!character) return res.status(404).json({ success: false, error: 'Character not found' });
    return res.json({ success: true, speech_voice: readBinding(character.speech_voice) });
  } catch (err) {
    console.error('[CharacterRegistry] GET speech-voice error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * PUT /characters/:id/speech-voice
 * Confirm the character's speech voice. ADMIN only.
 *
 * The provider's own voice_id is required: a voice is never chosen by its
 * display name (Evoni, 2026-12-04). confirmed_by and confirmed_at are taken
 * from the signed-in administrator and the server clock, never from the
 * request; a request that sends either is refused rather than quietly
 * overridden.
 *
 * This writes one column on one character row. It does not touch, re-render
 * or re-approve any audio: existing voice sources, takes, candidate
 * revisions, approvals and episode history are all independent of it, and a
 * later change of voice is not retroactive. The row is updated under a row
 * lock so two administrators confirming at once cannot interleave.
 */
router.put('/characters/:id/speech-voice', requireAuth, authorize(['ADMIN']), express.json(), async (req, res) => {
  try {
    const actor = req.user?.email || req.user?.id;
    let binding;
    try {
      binding = buildBinding(req.body, { actor });
    } catch (err) {
      if (err instanceof SpeechVoiceError) {
        return res.status(err.code === 'NO_ACTOR' ? 401 : 400).json({ success: false, error: err.message, code: err.code });
      }
      throw err;
    }

    const db = getModels();
    const { RegistryCharacter } = db;
    const saved = await db.sequelize.transaction(async (transaction) => {
      const character = await RegistryCharacter.findByPk(req.params.id, {
        attributes: ['id'], transaction, lock: transaction.LOCK.UPDATE,
      });
      if (!character) return null;
      await db.sequelize.query(
        `UPDATE registry_characters SET speech_voice = CAST(:binding AS jsonb), updated_at = NOW()
          WHERE id = :id AND deleted_at IS NULL`,
        { replacements: { binding: JSON.stringify(binding), id: character.id }, transaction },
      );
      return binding;
    });
    if (!saved) return res.status(404).json({ success: false, error: 'Character not found' });

    return res.json({ success: true, speech_voice: saved });
  } catch (err) {
    console.error('[CharacterRegistry] PUT speech-voice error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * PUT /characters/:id
 * Update any character fields
 */
// ADMIN only (Evoni, 2026-10-19: this whole part of the site is admin only; the profile audit).
router.put('/characters/:id', requireAuth, authorize(['ADMIN']), express.json(), async (req, res) => {
  try {
    // An empty body counts as none (app.js turns a missing body into {}).
    if (!req.body || typeof req.body !== 'object' || !Object.keys(req.body).length) {
      return res.status(400).json({ success: false, error: 'Request body is required' });
    }
    const { RegistryCharacter } = getModels();
    const character = await RegistryCharacter.findByPk(req.params.id);
    if (!character) return res.status(404).json({ success: false, error: 'Character not found' });

    // Author-only fields — only writable by authenticated authors (the model's list,
    // blind_spot included since the depth merge, 2026-10-17)
    const AUTHOR_ONLY = require('../models/RegistryCharacter').AUTHOR_ONLY_FIELDS;

    const allowed = [
      'character_key', 'icon', 'display_name', 'subtitle', 'world', 'role_type', 'role_label',
      'appearance_mode', 'status', 'core_belief', 'pressure_type', 'pressure_quote',
      'personality', 'job_options', 'description', 'name_options', 'selected_name',
      'personality_matrix', 'extra_fields', 'sort_order', 'portrait_url',
      // Section 1: Core Identity
      'canon_tier', 'first_appearance', 'era_introduced', 'creator',
      // Section 2: Essence Profile
      'core_desire', 'core_fear', 'core_wound', 'hidden_want', 'mask_persona',
      'truth_persona', 'character_archetype', 'signature_trait', 'emotional_baseline',
      // Sections 3-9: JSONB
      'aesthetic_dna', 'career_status', 'relationships_map',
      'story_presence', 'voice_signature', 'evolution_tracking',
      'living_context', 'deep_profile',
      // Registry Sync fields
      'wound_depth', 'belief_pressured', 'emotional_function', 'writer_notes',
      // Therapy
      'therapy_primary_defense', 'therapy_emotional_state', 'therapy_baseline',
      // Character Generation v2
      'depth_level', 'want_architecture', 'wound', 'the_mask', 'living_state',
      'triggers', 'blind_spot', 'change_capacity', 'self_narrative',
      'operative_cosmology', 'foreclosed_possibility', 'experience_of_joy',
      'time_orientation', 'dilemma', 'prose_overview',
      // Character Depth Engine v1: retired 2026-10-17 (migration
      // 20261017240000); only blind_spot_visible_to, with no twin, is kept.
      'blind_spot_visible_to',
      // Intimate eligibility
      'intimate_eligible',
      // Death Tracking
      'is_alive', 'death_date', 'death_cause', 'death_impact',
      // Demographics
      'gender', 'pronouns', 'sexuality', 'age', 'birth_year', 'ethnicity', 'species',
      // Heritage tags (utils/heritageTags; normalized below): ethnicity stays her wording.
      'heritage_tags',
      'cultural_background', 'nationality', 'first_language',
      'hometown', 'current_city', 'city_migration_history',
      'class_origin', 'current_class', 'class_mobility_direction',
      'family_structure', 'parents_status', 'sibling_position', 'sibling_count',
      'relationship_status', 'has_children', 'children_ages',
      'education_experience', 'career_history', 'years_posting',
      'physical_presence', 'demographic_voice_signature',
      'platform_primary', 'follower_tier',
      // Character Depth Engine v2 (de_* fields)
      'de_body_relationship', 'de_body_currency', 'de_body_control', 'de_body_comfort', 'de_body_history',
      'de_money_behavior', 'de_money_origin_class', 'de_money_current_class', 'de_class_gap_direction', 'de_money_wound',
      'de_time_orientation', 'de_time_wound',
      'de_world_belief', 'de_circumstance_advantages', 'de_circumstance_disadvantages', 'de_luck_interpretation', 'de_circumstance_wound',
      'de_self_narrative_origin', 'de_self_narrative_turning_point', 'de_self_narrative_villain', 'de_actual_narrative_gap', 'de_therapy_target',
      'de_blind_spot_category', 'de_blind_spot', 'de_blind_spot_evidence', 'de_blind_spot_crack_condition',
      'de_change_capacity', 'de_change_capacity_score', 'de_change_condition', 'de_change_witness', 'de_arc_function',
      'de_operative_cosmology', 'de_stated_religion', 'de_cosmology_conflict', 'de_meaning_making_style',
      'de_foreclosed_possibilities', 'de_foreclosure_origins', 'de_foreclosure_visibility', 'de_crack_conditions',
      'de_joy_trigger', 'de_joy_body_location', 'de_joy_origin', 'de_forbidden_joy', 'de_joy_threat_response', 'de_joy_current_access',
    ];

    // ENUM validation
    const ENUMS = {
      role_type: ['protagonist', 'pressure', 'mirror', 'support', 'shadow', 'special'],
      appearance_mode: ['on_page', 'composite', 'observed', 'invisible', 'brief'],
      status: ['draft', 'accepted', 'declined', 'finalized'],
      depth_level: ['sparked', 'breathing', 'active', 'alive'],
    };
    for (const [field, vals] of Object.entries(ENUMS)) {
      if (req.body[field] !== undefined && !vals.includes(req.body[field])) {
        return res.status(400).json({ success: false, error: `${field} must be one of: ${vals.join(', ')}` });
      }
    }
    // current_city, as on create; empty clears it.
    const currentCity = registryCity(req.body.current_city);
    if (req.body.current_city && !currentCity) {
      return res.status(400).json({ success: false, error: `current_city must be one of: ${REGISTRY_CITY_KEYS.join(', ')}` });
    }

    // Bounds check on numeric fields
    const BOUNDS = { de_body_currency: [0, 100], de_body_control: [0, 100], de_body_comfort: [0, 100], de_luck_interpretation: [0, 100], de_change_capacity_score: [0, 100], de_joy_current_access: [0, 100], wound_depth: [0, 10] };
    for (const [field, [min, max]] of Object.entries(BOUNDS)) {
      if (req.body[field] !== undefined) {
        const v = Number(req.body[field]);
        if (isNaN(v) || v < min || v > max) {
          return res.status(400).json({ success: false, error: `${field} must be between ${min} and ${max}` });
        }
      }
    }

    // Filter author-only fields unless the caller is in the Cognito admin group.
    // req.user carries groups, never a role; there is no 'author' group.
    const isAuthor = userInGroup(req.user, 'admin');
    const filteredAllowed = isAuthor ? allowed : allowed.filter(f => !AUTHOR_ONLY.includes(f));

    // A de_ field merged into an Inner life field is saved in its home
    // (services/characterDepthFields), the rest as given.
    const given = {};
    filteredAllowed.forEach(f => { if (req.body[f] !== undefined) given[f] = req.body[f]; });
    const current = typeof character.toJSON === 'function' ? character.toJSON() : character;
    for (const [f, v] of Object.entries(require('../services/characterDepthFields').withTwinsHome(current, given))) character[f] = v;
    if (req.body.current_city !== undefined) character.current_city = currentCity;
    if (req.body.heritage_tags !== undefined) {
      const tags = require('../utils/heritageTags').normalizeTags(req.body.heritage_tags);
      character.heritage_tags = tags.length ? tags : null;
    }
    await character.save();
    if (req.body.selected_name !== undefined) await syncRealNameToFeed(getModels(), character);

    return res.json({ success: true, character });
  } catch (err) {
    console.error('[CharacterRegistry] PUT characters/:id error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * DELETE /characters/:id
 * Soft-delete character
 */
// ADMIN only (Evoni, 2026-10-19: this whole part of the site is admin only; the profile audit).
router.delete('/characters/:id', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { RegistryCharacter } = getModels();
    const character = await RegistryCharacter.findByPk(req.params.id);
    if (!character) return res.status(404).json({ success: false, error: 'Character not found' });
    await character.destroy();
    return res.json({ success: true, message: 'Character deleted' });
  } catch (err) {
    console.error('[CharacterRegistry] DELETE characters/:id error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /characters/bulk-delete
 * Bulk soft-delete multiple characters by id array
 */
router.post('/characters/bulk-delete', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, error: 'ids must be a non-empty array' });
    }
    if (ids.length > 100) {
      return res.status(400).json({ success: false, error: 'Maximum 100 characters per bulk operation' });
    }
    const { RegistryCharacter } = getModels();
    const { Op } = require('sequelize');
    const deleted = await RegistryCharacter.destroy({ where: { id: { [Op.in]: ids } } });
    return res.json({ success: true, deleted, message: `${deleted} character(s) deleted` });
  } catch (err) {
    console.error('[CharacterRegistry] POST /characters/bulk-delete error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /characters/bulk-status
 * Bulk update status for multiple characters
 */
router.post('/characters/bulk-status', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { ids, status } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, error: 'ids must be a non-empty array' });
    }
    if (ids.length > 100) {
      return res.status(400).json({ success: false, error: 'Maximum 100 characters per bulk operation' });
    }
    const validStatuses = ['draft', 'accepted', 'finalized', 'declined'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ success: false, error: `status must be one of: ${validStatuses.join(', ')}` });
    }
    const { RegistryCharacter } = getModels();
    const [updated] = await RegistryCharacter.update({ status }, { where: { id: { [Op.in]: ids } } });
    return res.json({ success: true, updated, message: `${updated} character(s) updated to ${status}` });
  } catch (err) {
    console.error('[CharacterRegistry] POST /characters/bulk-status error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /characters/bulk-move
 * Move multiple characters to a different registry
 */
router.post('/characters/bulk-move', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { ids, registryId } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, error: 'ids must be a non-empty array' });
    }
    if (ids.length > 100) {
      return res.status(400).json({ success: false, error: 'Maximum 100 characters per bulk operation' });
    }
    if (!registryId) {
      return res.status(400).json({ success: false, error: 'registryId is required' });
    }
    const { RegistryCharacter, CharacterRegistry } = getModels();
    const registry = await CharacterRegistry.findByPk(registryId);
    if (!registry) return res.status(404).json({ success: false, error: 'Target registry not found' });
    const [moved] = await RegistryCharacter.update({ registry_id: registryId }, { where: { id: { [Op.in]: ids } } });
    return res.json({ success: true, moved, message: `${moved} character(s) moved to ${registry.title}` });
  } catch (err) {
    console.error('[CharacterRegistry] POST /characters/bulk-move error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /characters/:id/clone
 * Duplicate a character with all profile data
 */
router.post('/characters/:id/clone', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { RegistryCharacter } = getModels();
    const original = await RegistryCharacter.findByPk(req.params.id);
    if (!original) return res.status(404).json({ success: false, error: 'Character not found' });

    const data = original.toJSON();
    // Remove unique/identity fields
    delete data.id;
    delete data.created_at;
    delete data.updated_at;
    delete data.deleted_at;
    // Mark as draft copy
    data.display_name = `${data.display_name} (Copy)`;
    data.character_key = `${data.character_key}-copy-${Date.now()}`;
    data.status = 'draft';
    data.selected_name = null;
    data.sort_order = (data.sort_order || 0) + 1;
    // Clear data that belongs to the original character's story, not a clone
    data.relationships_map = {};
    data.evolution_tracking = {};
    data.story_presence = {};
    data.world_character_id = null;
    data.feed_profile_id = null;
    data.created_from = 'clone';

    const clone = await RegistryCharacter.create(data);
    return res.json({ success: true, character: clone, message: 'Character cloned' });
  } catch (err) {
    console.error('[CharacterRegistry] POST /characters/:id/clone error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /characters/:id/select-name
 * Select one of the name_options
 */
// ADMIN only (Evoni, 2026-10-19: this whole part of the site is admin only; the profile audit).
router.post('/characters/:id/select-name', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { RegistryCharacter } = getModels();
    const character = await RegistryCharacter.findByPk(req.params.id);
    if (!character) return res.status(404).json({ success: false, error: 'Character not found' });

    const { name } = req.body;
    if (!name) return res.status(400).json({ success: false, error: 'name is required' });

    character.selected_name = name;
    character.display_name = name;
    await character.save();

    return res.json({ success: true, character });
  } catch (err) {
    console.error('[CharacterRegistry] select-name error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /characters/:id/set-status
 * Accept / Decline / Finalize a character
 */
// ADMIN only (Evoni, 2026-10-19: this whole part of the site is admin only; the profile audit).
router.post('/characters/:id/set-status', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { RegistryCharacter } = getModels();
    const character = await RegistryCharacter.findByPk(req.params.id);
    if (!character) return res.status(404).json({ success: false, error: 'Character not found' });

    const { status } = req.body;
    if (!['draft', 'accepted', 'declined', 'finalized'].includes(status)) {
      return res.status(400).json({ success: false, error: 'Invalid status. Must be draft, accepted, declined, or finalized.' });
    }

    // Allow reverting from finalized (no longer permanently locked)

    character.status = status;
    await character.save();

    // NOTE: Finalization ONLY locks the record (HTTP 403 on future edits).
    // Promotion to LalaVerse canon is a separate, deliberate author action
    // via POST /characters/:charId/promote-to-canon.
    // Interior Monologue characters do not auto-promote. The author gate is intentional.

    return res.json({ success: true, character });
  } catch (err) {
    console.error('[CharacterRegistry] set-status error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /registries/:id/seed-book1
 * Seed a registry with the Book 1 characters from the mockup
 */
router.post('/registries/:id/seed-book1', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { CharacterRegistry, RegistryCharacter } = getModels();
    const registry = await CharacterRegistry.findByPk(req.params.id);
    if (!registry) return res.status(404).json({ success: false, error: 'Registry not found' });

    // ── TDD v1.0 — Book 1 PNOS Characters (7) ────────────────────────
    const seedCharacters = [
      {
        character_key: 'just-a-woman',
        icon: '♛',
        display_name: 'JustAWoman',
        selected_name: 'JustAWoman',
        role_type: 'protagonist',
        role_label: 'Self / Protagonist',
        appearance_mode: 'on_page',
        core_belief: 'Am I delusional for wanting more than what I\'ve already built?',
        description: 'The woman doing everything right and not being seen. Active, posting, building. Wound is invisibility while trying, not fear of starting.',
        personality: 'Active, consistent, showing up every day. Not blocked by fear — she is posting, creating, putting herself out there. The wound is visibility.',
        status: 'accepted',
        sort_order: 0,
      },
      {
        character_key: 'the-husband',
        icon: '⚖',
        display_name: 'The Husband',
        selected_name: 'The Husband',
        role_type: 'pressure',
        role_label: 'Stabilizer / Quiet Mirror',
        appearance_mode: 'on_page',
        core_belief: 'Is wanting more a betrayal of what I already have?',
        description: 'Practical love that lands like doubt. He means protect. She hears: quit. Supportive and caring — not the obstacle. His concern comes from love.',
        personality: 'Calm, protective, grounded. Not the villain. Says "you already have everything" meaning safety, not ceiling.',
        status: 'draft',
        sort_order: 1,
        intimate_eligible: true,
      },
      {
        character_key: 'comparison-creator',
        icon: '◈',
        display_name: 'The Comparison Creator',
        selected_name: 'Nia Vale',
        role_type: 'mirror',
        role_label: 'Haunting Mirror / Alt. Timeline',
        appearance_mode: 'composite',
        core_belief: 'Was my hesitation self-protection or self-sabotage?',
        description: 'The escalation mirror. Same content lane as JustAWoman, more extreme, less restrained. Not a villain: she escalates because she is not chosen unless she does. The comparison is JustAWoman\'s.',
        personality: 'No hesitation, no internal negotiation, no need to remain respectable. Wants to be undeniable without losing control.',
        status: 'draft',
        sort_order: 2,
      },
      {
        character_key: 'the-witness',
        icon: '👁',
        display_name: 'The Witness',
        selected_name: 'The Witness',
        role_type: 'mirror', // a mirror everywhere else (BOOK1_NODES, CHARACTER_DNA, the relationship map)
        role_label: 'Continuity / Pattern Holder',
        appearance_mode: 'brief',
        core_belief: 'Is this pattern a character flaw or creative searching?',
        description: 'Holds JustAWoman accountable to her own patterns without judgment. Reflects back what she cannot see about herself.',
        personality: 'Patient, observant, non-judgmental. Sees patterns others miss.',
        status: 'draft',
        sort_order: 3,
      },
      {
        character_key: 'the-digital-products-customer',
        icon: '☕',
        display_name: 'The Digital Products Customer',
        selected_name: 'The Digital Products Customer',
        role_type: 'support',
        role_label: 'Quiet Witness to Her Worth',
        appearance_mode: 'composite',
        core_belief: 'Do I actually have something unique to offer?',
        description: 'The person who buys what JustAWoman makes. Evidence that her work lands. She never sees them clearly but they are always there.',
        personality: 'Quiet, appreciative, unseen but present. Proof that the work matters.',
        status: 'draft',
        sort_order: 5,
      },
      {
        character_key: 'lala',
        icon: '✦',
        display_name: 'Lala',
        selected_name: 'Lala',
        role_type: 'special',
        role_label: 'Creative Self / World Container',
        // Canon (docs/CANON.md): a sentient fashion game and AI character, not human.
        species: LALA_SPECIES,
        appearance_mode: 'on_page',
        core_belief: 'What happens when the world I built becomes its own kind of control?',
        description: 'Being built by JustAWoman. One intrusive thought in Book 1. Proto-voice — styled, confident, brief. Arrives as tonal rupture, not a character entering.',
        personality: 'Styled, confident, brief. A voice that interrupts — not a person who arrives.',
        status: 'draft',
        sort_order: 6,
      },
    ];

    // Skeleton defaults for JSONB sections so dossier tabs are never empty
    const sectionDefaults = {
      aesthetic_dna: {},
      career_status: {},
      relationships_map: {},
      story_presence: {},
      voice_signature: {},
      evolution_tracking: {},
      is_alive: true,
      species: 'human',
    };

    const created = [];
    for (const c of seedCharacters) {
      const [record, _wasCreated] = await RegistryCharacter.findOrCreate({
        where: { registry_id: registry.id, character_key: c.character_key },
        defaults: { ...sectionDefaults, ...c, registry_id: registry.id },
      });
      created.push(record);
    }

    // Reload registry
    const full = await CharacterRegistry.findByPk(registry.id, {
      include: [{ model: RegistryCharacter, as: 'characters' }],
    });

    return res.json({ success: true, registry: full, seeded: created.length });
  } catch (err) {
    console.error('[CharacterRegistry] seed-book1 error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /registries/:id/backfill-sections
 * Backfill existing characters with skeleton JSONB sections and
 * set intimate_eligible based on role_label / extra_fields / relationships.
 */
router.post('/registries/:id/backfill-sections', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { CharacterRegistry, RegistryCharacter } = getModels();
    const registry = await CharacterRegistry.findByPk(req.params.id, {
      include: [{ model: RegistryCharacter, as: 'characters' }],
    });
    if (!registry) return res.status(404).json({ success: false, error: 'Registry not found' });

    const intimateRoles = ['love_interest', 'one_night_stand', 'partner', 'spouse', 'temptation', 'ex'];
    const intimateKeywords = /husband|wife|spouse|partner|lover|romantic|love.interest|ex-|boyfriend|girlfriend/i;

    let updated = 0;
    const updateBatch = [];
    for (const c of registry.characters) {
      const updates = {};

      // Initialize empty JSONB sections
      if (!c.aesthetic_dna || (typeof c.aesthetic_dna === 'object' && Object.keys(c.aesthetic_dna).length === 0 && c.aesthetic_dna.constructor === Object)) {
        // Keep existing if has data, otherwise ensure it exists
      }
      if (c.aesthetic_dna === null) updates.aesthetic_dna = {};
      if (c.career_status === null) updates.career_status = {};
      if (c.relationships_map === null) updates.relationships_map = {};
      if (c.story_presence === null) updates.story_presence = {};
      if (c.voice_signature === null) updates.voice_signature = {};
      if (c.evolution_tracking === null) updates.evolution_tracking = {};
      if (c.species === null) updates.species = 'human';
      if (c.is_alive === null) updates.is_alive = true;

      // Set intimate_eligible based on role_label, character_key, or extra_fields
      if (!c.intimate_eligible) {
        const roleLabel = (c.role_label || '').toLowerCase();
        const charKey = (c.character_key || '').toLowerCase();
        const displayName = (c.display_name || '').toLowerCase();
        const extra = typeof c.extra_fields === 'string' ? JSON.parse(c.extra_fields || '{}') : (c.extra_fields || {});

        if (
          intimateRoles.includes(roleLabel) ||
          intimateKeywords.test(roleLabel) ||
          intimateKeywords.test(charKey) ||
          intimateKeywords.test(displayName) ||
          extra.intimate_eligible === true
        ) {
          updates.intimate_eligible = true;
        }
      }

      if (Object.keys(updates).length > 0) {
        updateBatch.push({ id: c.id, updates });
        updated++;
      }
    }

    // Batch update instead of N+1 individual saves.
    // F-Reg-2 fix group 2 (v1.2 R2), row 30: each fill-if-null is a COALESCE
    // on the column itself, so a value set since the read is kept rather than
    // replaced by the default. intimate_eligible is written as before.
    const { sequelize } = getModels();
    const JSON_DEFAULTS = new Set(['aesthetic_dna', 'career_status', 'relationships_map', 'story_presence', 'voice_signature', 'evolution_tracking']);
    for (const { id, updates: upd } of updateBatch) {
      const values = {};
      for (const [field, value] of Object.entries(upd)) {
        if (JSON_DEFAULTS.has(field)) {
          values[field] = sequelize.fn('COALESCE', sequelize.col(field), sequelize.literal("CAST('{}' AS jsonb)"));
        } else if (field === 'species' || field === 'is_alive') {
          values[field] = sequelize.fn('COALESCE', sequelize.col(field), value);
        } else {
          values[field] = value;
        }
      }
      await RegistryCharacter.update(values, { where: { id } });
    }

    // Reload
    const full = await CharacterRegistry.findByPk(registry.id, {
      include: [{ model: RegistryCharacter, as: 'characters' }],
    });

    return res.json({ success: true, registry: full, updated, message: `${updated} character(s) backfilled` });
  } catch (err) {
    console.error('[CharacterRegistry] backfill-sections error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /characters/:charId/promote-to-canon
 * Manually promotes a character to LalaVerse universe level.
 * Creates a universe_characters record linking them to the universe.
 *
 * Body: { universe_id: string }
 */
router.post('/characters/:charId/promote-to-canon', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { charId } = req.params;
    const { universe_id } = req.body;
    const db = getModels();

    if (!universe_id) {
      return res.status(400).json({ error: 'universe_id is required' });
    }

    const character = await db.RegistryCharacter.findByPk(charId);
    if (!character) return res.status(404).json({ error: 'Character not found' });

    // Determine canon tier from role_type
    const canonTier = ['special'].includes(character.role_type)
      ? 'core_canon'
      : ['pressure', 'mirror'].includes(character.role_type)
      ? 'supporting_canon'
      : 'minor_canon';

    // Check if already promoted
    const existing = await db.UniverseCharacter?.findOne({
      where: { registry_character_id: charId, universe_id },
    });

    if (existing) {
      return res.json({ promoted: true, universe_character_id: existing.id, already_existed: true });
    }

    // Create universe character record
    const universeChar = await db.UniverseCharacter.create({
      universe_id,
      registry_character_id: charId,
      name:           character.selected_name || character.display_name,
      type:           character.role_type,
      canon_tier:     canonTier,
      role:           character.description,
      first_appeared: new Date(),
      status:         'active',
    });

    // Link existing Feed profile if one was auto-created
    const existingFeedProfile = character.feed_profile_id
      ? await db.SocialProfile?.findByPk(character.feed_profile_id)
      : null;

    res.json({
      promoted: true,
      universe_character_id: universeChar.id,
      feedProfile: existingFeedProfile || null,
      feedProfileNote: !existingFeedProfile
        ? 'No Feed profile — cap was reached at character creation. Create manually.'
        : null,
    });
  } catch (err) {
    console.error('POST /promote-to-canon error:', err);
    res.status(500).json({ error: err.message });
  }
});

/* ================================================================== */
/*  PORTRAIT UPLOAD                                                    */
/* ================================================================== */

const multer = require('multer');
const path = require('path');
const fs = require('fs');

const portraitStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(__dirname, '../../uploads/portraits');
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `portrait-${req.params.id}-${Date.now()}${ext}`);
  },
});

const portraitUpload = multer({
  storage: portraitStorage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
  fileFilter: (req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    cb(null, allowed.includes(file.mimetype));
  },
});

/**
 * POST /characters/:id/portrait
 * Upload a portrait image for a character
 */
// ADMIN only (Evoni, 2026-10-19: this whole part of the site is admin only; the profile audit).
router.post('/characters/:id/portrait', requireAuth, authorize(['ADMIN']), portraitUpload.single('portrait'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, error: 'No image uploaded' });

    const { RegistryCharacter } = getModels();
    const character = await RegistryCharacter.findByPk(req.params.id);
    if (!character) return res.status(404).json({ success: false, error: 'Character not found' });

    const portrait_url = `/uploads/portraits/${req.file.filename}`;
    character.portrait_url = portrait_url;
    await character.save();

    return res.json({ success: true, portrait_url });
  } catch (err) {
    console.error('[CharacterRegistry] POST portrait error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST   /characters/:id/photo?kind=portrait|cover   multipart, field "image"
 * DELETE /characters/:id/photo?kind=portrait|cover
 * The character's profile photo (portrait_url) or cover photo (cover_url),
 * set from Admin › The Pulse › Uploads › Characters (Task #2921). Stored in
 * the studio's storage (pulseImageService), not on this server's disk; the
 * disk portrait routes above and below are unchanged.
 */
const PHOTO_KINDS = {
  portrait: { field: 'portrait_url', maxSide: 1200, minSide: 200, label: 'The profile photo' },
  cover: { field: 'cover_url', maxSide: 2400, minSide: 400, label: 'The cover photo' },
};
const photoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } }).single('image');
const onePhoto = (req, res, next) => photoUpload(req, res, (err) => {
  if (!err) return next();
  console.error('[CharacterRegistry] photo upload rejected:', err.message);
  return res.status(400).json({ success: false, error: err.code === 'LIMIT_FILE_SIZE' ? 'The photo is 15 MB at most.' : err.message });
});

// ADMIN only (Evoni, 2026-10-19: this whole part of the site is admin only; the profile audit).
router.post('/characters/:id/photo', requireAuth, authorize(['ADMIN']), onePhoto, async (req, res) => {
  const { storePulseImage, PulseImageError } = require('../services/pulseImageService');
  try {
    const kind = PHOTO_KINDS[req.query.kind];
    if (!kind) return res.status(400).json({ success: false, error: 'kind is portrait or cover.', code: 'BAD_KIND' });
    const { RegistryCharacter } = getModels();
    const character = await RegistryCharacter.findByPk(req.params.id);
    if (!character) return res.status(404).json({ success: false, error: 'Character not found' });
    const { url } = await storePulseImage(req.file, { keyPrefix: `characters/${character.id}/${req.query.kind}`, ...kind });
    character[kind.field] = url;
    await character.save();
    return res.json({ success: true, [kind.field]: url });
  } catch (err) {
    console.error('[CharacterRegistry] POST photo error:', err);
    if (err instanceof PulseImageError) return res.status(err.status).json({ success: false, error: err.message, code: err.code });
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ADMIN only (Evoni, 2026-10-19: this whole part of the site is admin only; the profile audit).
router.delete('/characters/:id/photo', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const kind = PHOTO_KINDS[req.query.kind];
    if (!kind) return res.status(400).json({ success: false, error: 'kind is portrait or cover.', code: 'BAD_KIND' });
    const { RegistryCharacter } = getModels();
    const character = await RegistryCharacter.findByPk(req.params.id);
    if (!character) return res.status(404).json({ success: false, error: 'Character not found' });
    character[kind.field] = null;
    await character.save();
    return res.json({ success: true, [kind.field]: null });
  } catch (err) {
    console.error('[CharacterRegistry] DELETE photo error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * DELETE /characters/:id/portrait
 * Remove portrait image
 */
// ADMIN only (Evoni, 2026-10-19: this whole part of the site is admin only; the profile audit).
router.delete('/characters/:id/portrait', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { RegistryCharacter } = getModels();
    const character = await RegistryCharacter.findByPk(req.params.id);
    if (!character) return res.status(404).json({ success: false, error: 'Character not found' });

    // Delete file from disk if it exists
    if (character.portrait_url) {
      const filePath = path.join(__dirname, '../..', character.portrait_url);
      try { fs.unlinkSync(filePath); } catch { /* intentionally empty */ }
    }

    character.portrait_url = null;
    await character.save();

    return res.json({ success: true });
  } catch (err) {
    console.error('[CharacterRegistry] DELETE portrait error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /characters/:id/backfill-sections
 * Infer and populate empty JSONB sections (career, aesthetic, voice, story,
 * evolution, living_context) from whatever data already exists on the character.
 */
router.post('/characters/:id/backfill-sections', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const { id } = req.params;
  const db = getModels();
  try {
    const character = await db.RegistryCharacter.findByPk(id);
    if (!character) return res.status(404).json({ error: 'Character not found' });

    // Determine which JSONB sections are empty
    const hasData = (val) => val && typeof val === 'object' && Object.values(val).some(v => v && v !== '');
    const emptySections = [];
    if (!hasData(character.career_status))       emptySections.push('career_status');
    if (!hasData(character.aesthetic_dna))        emptySections.push('aesthetic_dna');
    if (!hasData(character.voice_signature))      emptySections.push('voice_signature');
    if (!hasData(character.story_presence))       emptySections.push('story_presence');
    if (!hasData(character.evolution_tracking))   emptySections.push('evolution_tracking');
    if (!hasData(character.living_context))       emptySections.push('living_context');
    if (!hasData(character.relationships_map))    emptySections.push('relationships_map');

    // Essence Profile fields (Section 2) — individual columns, not JSONB
    const essenceFields = [];
    if (!character.core_fear)            essenceFields.push('core_fear');
    if (!character.core_desire)          essenceFields.push('core_desire');
    if (!character.core_wound)           essenceFields.push('core_wound');
    if (!character.mask_persona)         essenceFields.push('mask_persona');
    if (!character.truth_persona)        essenceFields.push('truth_persona');
    if (!character.character_archetype)  essenceFields.push('character_archetype');
    if (!character.signature_trait)      essenceFields.push('signature_trait');
    if (!character.emotional_baseline)   essenceFields.push('emotional_baseline');

    // Demographics fields — individual columns tracked by completeness
    const demoFields = [];
    if (!character.gender)         demoFields.push('gender');
    if (!character.age)            demoFields.push('age');
    if (!character.ethnicity)      demoFields.push('ethnicity');
    if (!character.hometown)       demoFields.push('hometown');
    if (!character.current_city)   demoFields.push('current_city');
    if (!character.class_origin)   demoFields.push('class_origin');
    if (!character.pronouns)       demoFields.push('pronouns');
    if (!character.nationality)    demoFields.push('nationality');

    if (emptySections.length === 0 && essenceFields.length === 0 && demoFields.length === 0) {
      return res.json({ success: true, message: 'All sections already populated', filled: [] });
    }

    // Gather everything we know
    const known = {};
    const fields = [
      'display_name','selected_name','subtitle','role_type','role_label',
      'description','core_belief','core_wound','core_desire','core_fear',
      'hidden_want','mask_persona','truth_persona','personality',
      'signature_trait','emotional_baseline','pressure_type','pressure_quote',
      'character_archetype','writer_notes','ethnicity','gender',
    ];
    for (const f of fields) {
      if (character[f]) known[f] = character[f];
    }
    // Include populated JSONB sections as context
    if (hasData(character.career_status))     known.career_status = character.career_status;
    if (hasData(character.aesthetic_dna))      known.aesthetic_dna = character.aesthetic_dna;
    if (hasData(character.voice_signature))    known.voice_signature = character.voice_signature;
    if (hasData(character.deep_profile))       known.deep_profile_summary = character.deep_profile;
    // Its names from the story pairs (services/relationshipTruth), so a generator never reads a stale one.
    const relationshipsMap = await require('../services/relationshipTruth').relationshipsMapOf(db, character);
    if (hasData(relationshipsMap))  known.relationships_map = relationshipsMap;

    // One meaning per field, shared by every generator (utils/characterSectionSchemas).
    const sectionSchemas = SECTION_SCHEMAS;

    const sectionsToFill = emptySections.map(s => `"${s}": ${sectionSchemas[s]}`).join(',\n');

    // Essence Profile field descriptions for AI generation
    const essenceDescriptions = {
      core_fear: '"core_fear": "the deepest fear driving their behavior — not surface anxiety but the existential threat"',
      core_desire: '"core_desire": "what they want most — the real want beneath the stated want"',
      core_wound: '"core_wound": "the formative injury — what happened that made them who they are"',
      mask_persona: '"mask_persona": "who they pretend to be — the version the world sees"',
      truth_persona: '"truth_persona": "who they actually are — the version only intimates see"',
      character_archetype: '"character_archetype": "one of: Strategist, Dreamer, Performer, Caretaker, Rebel, Observer, Builder, Seeker"',
      signature_trait: '"signature_trait": "the one behavior that makes them unmistakable — not a quality, a specific thing they do"',
      emotional_baseline: '"emotional_baseline": "their default emotional register when nothing is happening — confident, guarded, restless, warm, watchful, etc."',
    };
    const essenceToFill = essenceFields.map(f => essenceDescriptions[f]).join(',\n');

    // Demographics field descriptions for AI generation
    const demoDescriptions = {
      gender: '"gender": "e.g. Female, Male, Non-binary"',
      age: '"age": "their current age as a number"',
      ethnicity: '"ethnicity": "their ethnic background"',
      hometown: '"hometown": "where they grew up"',
      current_city: `"current_city": "ENUM — must be one of: ${REGISTRY_CITY_KEYS.join(', ')}"`,
      class_origin: `"class_origin": "ENUM — must be one of: ${registryChoices('class_origin')}"`,
      pronouns: '"pronouns": "e.g. she/her, he/him, they/them"',
      nationality: '"nationality": "their country of origin or citizenship"',
    };
    const demoToFill = demoFields.map(f => demoDescriptions[f]).join(',\n');

    const Anthropic = require('@anthropic-ai/sdk');
    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

    const allFieldsToFill = [sectionsToFill, essenceToFill, demoToFill].filter(Boolean).join(',\n');
    // Their character file (services/characterFile): the facts the sections
    // quote, never invent, with their type, inner life, mask, people, events
    // and latest posts, so this section agrees with what the others decided.
    const { holdToFacts } = require('../services/characterFacts');
    const { facts, block: factsBlock } = await require('../services/characterFile').characterFilePrompt(db, { character });

    const response = await anthropic.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 4000,
      system: `You are filling in missing profile sections for an existing character in the LalaVerse franchise.

Here is everything currently known about this character:
${JSON.stringify(known, null, 2)}
${factsBlock ? `\n${factsBlock}\n` : ''}
Generate ONLY the following empty fields. Infer from existing data. Be specific to THIS character — no generic filler. Use null for fields you truly cannot infer.
${essenceFields.length ? 'For essence fields (core_fear, core_wound, mask_persona, etc.): return a single string value, not an object.' : ''}

Return ONLY valid JSON with these keys:
{
${allFieldsToFill}
}`,
      messages: [{ role: 'user', content: `Fill in the missing sections for ${known.display_name || 'this character'}.` }],
    });

    const raw = extractAIText(response);
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return res.status(500).json({ error: 'Failed to parse Claude response' });
    const generated = JSON.parse(jsonMatch[0]);

    // Collect each generated value; they are written below, under a row lock.
    const proposed = {};

    // Each generated JSONB section
    for (const section of emptySections) {
      if (generated[section] && typeof generated[section] === 'object') {
        // Clean nulls
        const clean = {};
        for (const [k, v] of Object.entries(holdToFacts(section, generated[section], facts))) {
          clean[k] = (v === null || v === undefined) ? '' : v;
        }
        proposed[section] = clean;
      }
    }

    // Each generated essence field (string columns)
    for (const field of essenceFields) {
      if (generated[field] && typeof generated[field] === 'string') {
        proposed[field] = generated[field];
      }
    }

    // Apply each generated demographics field
    for (const field of demoFields) {
      const val = generated[field];
      if (val !== null && val !== undefined && val !== '') {
        // age is an integer column
        if (field === 'age') {
          const parsed = parseInt(val, 10);
          if (!isNaN(parsed)) proposed[field] = parsed;
        } else if (typeof val === 'string') {
          // An ENUM field takes the registry's value (an old word or city
          // read as it means, utils/registryDemographics); one it cannot
          // read is skipped.
          const value = REGISTRY_ENUMS[field] ? registryValue(field, val) : val;
          if (!value) {
            console.warn(`[Backfill] Skipping invalid enum value for ${field}: "${val}"`);
            continue;
          }
          proposed[field] = value;
        }
      }
    }

    // F-Reg-2 fix group 2 (v1.2 R2), row 33: the AI call can take many seconds,
    // so each value is written only if its field is still empty on the row
    // read under a lock after the call, and anything filled meanwhile is kept.
    const filled = await db.sequelize.transaction(async (transaction) => {
      const current = await db.RegistryCharacter.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!current) return null;
      const upd = {};
      for (const [field, value] of Object.entries(proposed)) {
        const stillEmpty = emptySections.includes(field) ? !hasData(current[field]) : !current[field];
        if (stillEmpty) upd[field] = value;
      }
      if (Object.keys(upd).length) {
        await db.RegistryCharacter.update(upd, { where: { id }, transaction });
      }
      return Object.keys(upd);
    });
    if (!filled) return res.status(404).json({ error: 'Character not found' });
    await character.reload();

    // Also normalize relationships_map if it's in array format.
    // F-Reg-2 fix group 2 (v1.2 R2), row 34: flatten the row's current value,
    // read under a lock, and only while it is still an array, so a map written
    // since the read is kept.
    if (Array.isArray(character.relationships_map)) {
      const normalized = await db.sequelize.transaction(async (transaction) => {
        const current = await db.RegistryCharacter.findByPk(id, {
          attributes: ['id', 'relationships_map'], transaction, lock: transaction.LOCK.UPDATE,
        });
        if (!current || !Array.isArray(current.relationships_map)) return false;
        const rm = current.relationships_map;
        const flat = { allies: '', rivals: '', mentors: '', love_interests: '', business_partners: '', dynamic_notes: '' };
        const typeMap = { support: 'allies', familial: 'allies', pressure: 'rivals', shadow: 'rivals', mirror: 'mentors', romantic: 'love_interests', transactional: 'business_partners', creation: 'allies' };
        const notes = [];
        rm.forEach(r => {
          const cat = typeMap[r.type] || 'allies';
          const label = r.target || 'Unknown';
          const detail = r.feels ? `${label} (${r.feels})` : label;
          flat[cat] = flat[cat] ? `${flat[cat]}, ${detail}` : detail;
          if (r.note) notes.push(`${label}: ${r.note}`);
        });
        if (notes.length) flat.dynamic_notes = notes.join('. ');
        await db.RegistryCharacter.update({ relationships_map: flat }, { where: { id }, transaction });
        return true;
      });
      if (normalized) filled.push('relationships_map_normalized');
    }

    // Also backfill plot_threads into extra_fields if empty
    const ef = character.extra_fields || {};
    if (!ef.plot_threads || !ef.plot_threads.length) {
      try {
        const threadResp = await anthropic.messages.create({
          model: 'claude-sonnet-4-6',
          max_tokens: 1500,
          system: `Generate 2-4 plot threads for this character based on their profile. Each thread should be a specific unresolved situation.\n\nCharacter: ${JSON.stringify(known, null, 2)}\n${factsBlock ? `\n${factsBlock}\n` : ''}\nReturn ONLY valid JSON array:\n[\n  { "thread": "specific unresolved situation", "status": "open", "activation_condition": "what would bring this thread into a story" }\n]`,
          messages: [{ role: 'user', content: `Generate plot threads for ${known.display_name || 'this character'}.` }],
        });
        const ptRaw = extractAIText(threadResp);
        const ptMatch = ptRaw.match(/\[[\s\S]*\]/);
        if (ptMatch) {
          const ptArr = JSON.parse(ptMatch[0]);
          const plotThreads = ptArr.map((t, i) => ({
            id: `pt-${Date.now()}-${i}`,
            title: t.thread || t.title || '',
            description: t.activation_condition || t.description || '',
            status: t.status || 'open',
            source: 'auto-generated',
          }));
          // F-Reg-2 fix group 2 (v1.2 R2), row 35: set only the plot_threads
          // key, in one UPDATE built from the column, and only while the
          // threads are still empty, so extra_fields changes made during the
          // AI call are kept.
          const [written] = await db.sequelize.query(
            `UPDATE registry_characters
                SET extra_fields = jsonb_set(
                      CASE WHEN jsonb_typeof(extra_fields) = 'object' THEN extra_fields ELSE CAST('{}' AS jsonb) END,
                      '{plot_threads}', CAST(:threads AS jsonb)
                    ),
                    updated_at = NOW()
              WHERE id = :id AND deleted_at IS NULL
                AND jsonb_array_length(CASE WHEN jsonb_typeof(extra_fields->'plot_threads') = 'array'
                                            THEN extra_fields->'plot_threads' ELSE CAST('[]' AS jsonb) END) = 0
              RETURNING id`,
            { replacements: { threads: JSON.stringify(plotThreads), id } }
          );
          if (written.length) filled.push('plot_threads');
        }
      } catch (ptErr) {
        console.error('[Backfill] Plot threads generation failed:', ptErr.message);
      }
    }

    return res.json({
      success: true,
      character_id: id,
      character_name: character.display_name,
      filled,
      total_empty: emptySections.length,
    });
  } catch (err) {
    console.error('[CharacterRegistry] POST /backfill-sections error:', err);
    return res.status(500).json({ error: err.message });
  }
});

/**
 * POST /characters/:id/generate-section
 * Generate (or regenerate) a specific dossier section via AI.
 * Body: { section: 'demographics' | 'death' | 'dilemma' | 'plot_threads' | 'career_status' | ... }
 * Unlike backfill-sections, this overwrites existing data for the requested section.
 */
router.post('/characters/:id/generate-section', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const { id } = req.params;
  const { section } = req.body;
  const db = getModels();

  if (!section) return res.status(400).json({ error: 'Missing "section" in request body' });

  try {
    const character = await db.RegistryCharacter.findByPk(id);
    if (!character) return res.status(404).json({ error: 'Character not found' });

    // Gather known context
    const known = {};
    const contextFields = [
      'display_name','selected_name','subtitle','role_type','role_label',
      'description','core_belief','core_wound','core_desire','core_fear',
      'hidden_want','mask_persona','truth_persona','personality',
      'signature_trait','emotional_baseline','pressure_type','pressure_quote',
      'character_archetype','writer_notes','ethnicity','gender','age',
      'nationality','hometown','current_city','class_origin','current_class',
      'family_structure','relationship_status','profession','species',
    ];
    for (const f of contextFields) {
      if (character[f]) known[f] = character[f];
    }
    const hasData = (val) => val && typeof val === 'object' && Object.values(val).some(v => v && v !== '');
    if (hasData(character.career_status))     known.career_status = character.career_status;
    if (hasData(character.aesthetic_dna))      known.aesthetic_dna = character.aesthetic_dna;
    if (hasData(character.voice_signature))    known.voice_signature = character.voice_signature;
    // Its names from the story pairs (services/relationshipTruth).
    const relationshipsMap = await require('../services/relationshipTruth').relationshipsMapOf(db, character);
    if (hasData(relationshipsMap))  known.relationships_map = relationshipsMap;
    if (hasData(character.story_presence))     known.story_presence = character.story_presence;
    if (hasData(character.deep_profile))       known.deep_profile_summary = character.deep_profile;

    // Pull in world character data for richer context (if linked)
    if (character.world_character_id) {
      try {
        const sequelize = db.sequelize || require('../models').sequelize;
        const [wc] = await sequelize.query(
          `SELECT * FROM world_characters WHERE id = :id LIMIT 1`,
          { replacements: { id: character.world_character_id }, type: sequelize.QueryTypes.SELECT }
        );
        if (wc) {
          known.world_character = {
            occupation: wc.occupation, age_range: wc.age_range, world_location: wc.world_location,
            aesthetic: wc.aesthetic, signature: wc.signature, dynamic: wc.dynamic,
            surface_want: wc.surface_want, real_want: wc.real_want,
            moral_code: wc.moral_code, fidelity_pattern: wc.fidelity_pattern,
            origin_story: wc.origin_story, public_persona: wc.public_persona,
            private_reality: wc.private_reality, how_they_meet: wc.how_they_meet,
            attracted_to: wc.attracted_to, how_they_love: wc.how_they_love,
            speech_pattern: wc.speech_pattern, vocabulary_tone: wc.vocabulary_tone,
            catchphrases: wc.catchphrases, internal_monologue_style: wc.internal_monologue_style,
            color_palette: wc.color_palette, signature_silhouette: wc.signature_silhouette,
            signature_accessories: wc.signature_accessories, glam_energy: wc.glam_energy,
            career_goal: wc.career_goal, core_fear: wc.core_fear,
            character_archetype: wc.character_archetype, emotional_baseline: wc.emotional_baseline,
            at_their_best: wc.at_their_best, at_their_worst: wc.at_their_worst,
          };
        }
      } catch (_) { /* world_characters table may not exist in all environments */ }
    }

    const Anthropic = require('@anthropic-ai/sdk');
    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const charName = known.display_name || known.selected_name || 'this character';

    // extra_fields keys a section sets. F-Reg-2 fix group 1 (O-b): each key is
    // written by its own UPDATE after the save, built from the column itself.
    // Editing the loaded extra_fields in place and assigning an equal copy left
    // Sequelize nothing to write, so the dilemma and plot threads were lost
    // whenever extra_fields was already set, and it would let two concurrent
    // sections overwrite each other.
    const extraFieldsSets = [];

    // Section-specific schemas and prompts
    const sectionConfigs = {
      demographics: {
        prompt: `Generate demographics for ${charName}. Infer from their personality, career, aesthetic, and story context. Be specific and culturally grounded.`,
        schema: `{
  "gender": "their gender identity",
  "pronouns": "their pronouns",
  "age": "their age, a whole number",
  "birth_year": "inferred birth year, a whole number",
  "ethnicity": "their ethnic background",
  "cultural_background": "their cultural context",
  "nationality": "their nationality",
  "first_language": "their first language",
  "hometown": "where they grew up",
  "current_city": "ENUM — must be one of: ${REGISTRY_CITY_KEYS.join(', ')}",
  "city_migration_history": "how they got from hometown to current city",
  "class_origin": "ENUM — must be one of: ${registryChoices('class_origin')}",
  "current_class": "ENUM — must be one of: ${registryChoices('current_class')}",
  "class_mobility_direction": "ENUM — must be one of: ${registryChoices('class_mobility_direction')}",
  "family_structure": "ENUM — must be one of: ${registryChoices('family_structure')}",
  "parents_status": "together, divorced, deceased, estranged, etc.",
  "sibling_position": "ENUM — must be one of: ${registryChoices('sibling_position')}",
  "sibling_count": "number of siblings, a whole number",
  "relationship_status": "ENUM — must be one of: ${registryChoices('relationship_status')}",
  "has_children": false,
  "children_ages": "",
  "education_experience": "their educational background",
  "career_history": "career trajectory before current role",
  "physical_presence": "how they take up space — what people notice before they speak",
  "demographic_voice_signature": "how their demographics shape their speech",
  "platform_primary": "ENUM, how they are present online, not a platform name — must be one of: ${registryChoices('platform_primary')}",
  "follower_tier": "ENUM — must be one of: ${registryChoices('follower_tier')}"
}`,
        apply: (generated) => {
          // What each column takes: an ENUM the registry's value (an old
          // word or city read as it means, utils/registryDemographics), an
          // integer a whole number, has_children a yes or no. A value a
          // column cannot take is skipped, as it would fail the whole save.
          const INTEGER_FIELDS = ['age', 'birth_year', 'sibling_count'];
          const columnValue = (f, v) => {
            if (REGISTRY_ENUMS[f]) return registryValue(f, v);
            if (INTEGER_FIELDS.includes(f)) {
              const n = parseInt(v, 10);
              return Number.isNaN(n) ? null : n;
            }
            if (f === 'has_children') {
              if (typeof v === 'boolean') return v;
              const yes = /^(true|yes)$/i.test(String(v).trim());
              const no = /^(false|no)$/i.test(String(v).trim());
              return yes ? true : (no ? false : null);
            }
            return v;
          };
          const fields = ['gender','pronouns','age','birth_year','ethnicity','cultural_background',
            'nationality','first_language','hometown','current_city','city_migration_history',
            'class_origin','current_class','class_mobility_direction','family_structure',
            'parents_status','sibling_position','sibling_count','relationship_status',
            'has_children','children_ages','education_experience','career_history',
            'physical_presence','demographic_voice_signature','platform_primary','follower_tier'];
          const updated = [];
          for (const f of fields) {
            if (generated[f] !== null && generated[f] !== undefined && generated[f] !== '') {
              const value = columnValue(f, generated[f]);
              if (value === null) {
                console.warn(`[generate-section] Skipping a value ${f} does not take: ${JSON.stringify(generated[f])}`);
                continue;
              }
              character[f] = value;
              updated.push(f);
            }
          }
          return updated;
        },
      },
      death: {
        prompt: `Generate a compelling, narratively meaningful death for ${charName}. Consider their wound, role in the story, and thematic significance. The death should feel inevitable in hindsight.`,
        schema: `{
  "death_date": "narrative date of death (e.g. 'Winter 2025' or 'Episode 12')",
  "death_cause": "how they died — be specific and literary, not clinical",
  "death_impact": "2-3 sentences on how their death changes the story and affects other characters"
}`,
        apply: (generated) => {
          const updated = [];
          character.is_alive = false;
          updated.push('is_alive');
          if (generated.death_date)   { character.death_date = generated.death_date; updated.push('death_date'); }
          if (generated.death_cause)  { character.death_cause = generated.death_cause; updated.push('death_cause'); }
          if (generated.death_impact) { character.death_impact = generated.death_impact; updated.push('death_impact'); }
          return updated;
        },
      },
      dilemma: {
        prompt: `Generate a central moral dilemma for ${charName}. This should be a choice between two defensible options — both costly. The dilemma should emerge from their core wound and desire. Also generate 2-3 supporting scenario dilemmas.`,
        schema: `{
  "central_dilemma": "the core moral tension that defines this character — a sentence framing the impossible choice",
  "option_a": "first choice — what they could do and what it costs",
  "option_b": "second choice — what they could do and what it costs",
  "stakes": "what happens if they don't choose at all",
  "scenarios": [
    { "situation": "a specific scenario triggering this dilemma", "pressure": "what forces the choice", "reveal": "what their choice reveals about them" }
  ]
}`,
        apply: (generated) => {
          extraFieldsSets.push(['dilemma', generated]);
          return ['extra_fields.dilemma'];
        },
      },
      plot_threads: {
        prompt: `Generate 3-5 compelling plot threads for ${charName}. Each thread should be a specific unresolved situation that could activate in a story. Consider their relationships, wound, career, and current arc.`,
        schema: `[
  { "thread": "specific unresolved situation", "status": "open", "activation_condition": "what would bring this thread into a story" }
]`,
        apply: (generated) => {
          const threads = (Array.isArray(generated) ? generated : generated.threads || []).map((t, i) => ({
            id: `pt-${Date.now()}-${i}`,
            title: t.thread || t.title || '',
            description: t.activation_condition || t.description || '',
            status: t.status || 'open',
            source: 'ai-generated',
          }));
          extraFieldsSets.push(['plot_threads', threads]);
          return ['plot_threads'];
        },
      },
      // JSONB section regeneration (overwrites existing)
      career_status: {
        prompt: `Generate career and professional status for ${charName}. Be specific to their world and ambitions.`,
        schema: SECTION_SCHEMAS.career_status,
        apply: (generated) => { character.career_status = generated; return ['career_status']; },
      },
      aesthetic_dna: {
        prompt: `Generate aesthetic DNA for ${charName}. Define their visual identity and style.`,
        schema: SECTION_SCHEMAS.aesthetic_dna,
        apply: (generated) => { character.aesthetic_dna = generated; return ['aesthetic_dna']; },
      },
      voice_signature: {
        prompt: `Generate voice profile for ${charName}. Define how they speak and communicate.`,
        schema: SECTION_SCHEMAS.voice_signature,
        apply: (generated) => { character.voice_signature = generated; return ['voice_signature']; },
      },
      story_presence: {
        prompt: `Generate story presence data for ${charName}. Define how they exist in the narrative.`,
        schema: SECTION_SCHEMAS.story_presence,
        apply: (generated) => { character.story_presence = generated; return ['story_presence']; },
      },
      relationships_map: {
        prompt: `Generate relationships map for ${charName}. Define their social network and key dynamics.`,
        schema: SECTION_SCHEMAS.relationships_map,
        apply: (generated) => { character.relationships_map = generated; return ['relationships_map']; },
      },
    };

    const config = sectionConfigs[section];
    if (!config) {
      return res.status(400).json({ error: `Unknown section: ${section}. Valid: ${Object.keys(sectionConfigs).join(', ')}` });
    }

    // Their character file (services/characterFile): the facts the section
    // quotes, never invents, with the rest of who they are.
    const { holdToFacts } = require('../services/characterFacts');
    const { facts, block: factsBlock } = await require('../services/characterFile').characterFilePrompt(db, { character });

    const response = await anthropic.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 3000,
      system: `You are filling in a specific profile section for a character in the LalaVerse franchise.

Here is everything currently known about this character:
${JSON.stringify(known, null, 2)}
${factsBlock ? `\n${factsBlock}\n` : ''}
Generate the requested section. Be specific to THIS character — no generic filler. Use null for fields you truly cannot infer.

Return ONLY valid JSON matching this schema:
${config.schema}`,
      messages: [{ role: 'user', content: config.prompt }],
    });

    const raw = extractAIText(response);
    const jsonMatch = raw.match(/[[{][\s\S]*[\]}]/);
    if (!jsonMatch) return res.status(500).json({ error: 'Failed to parse AI response' });
    const generated = JSON.parse(jsonMatch[0]);

    const updated = config.apply(holdToFacts(section, generated, facts));
    await character.save();

    for (const [key, value] of extraFieldsSets) {
      await db.sequelize.query(
        `UPDATE registry_characters
            SET extra_fields = jsonb_set(
                  CASE WHEN jsonb_typeof(extra_fields) = 'object'
                       THEN extra_fields ELSE CAST('{}' AS jsonb) END,
                  ARRAY[CAST(:key AS text)],
                  CAST(:value AS jsonb)
                ),
                updated_at = NOW()
          WHERE id = :id AND deleted_at IS NULL`,
        { replacements: { key, value: JSON.stringify(value), id: character.id } }
      );
    }

    return res.json({
      success: true,
      section,
      character_id: id,
      character_name: charName,
      updated,
      generated,
    });
  } catch (err) {
    console.error('[CharacterRegistry] POST /generate-section error:', err);
    return res.status(500).json({ error: err.message });
  }
});

/**
 * POST /characters/:id/interior/generate
 * Fill in a character's missing inner life: want, wound, mask, living state,
 * triggers, dilemma, deep profile and the rest of the interior. A character
 * from the feed or the old system has none of it; until now only a character
 * made through character-generation /generate got one. Built from what the
 * character already is (their writing, voice and feed profile). Only empty
 * fields are written; nothing already there is touched.
 * Body: { fields?: [...] } — limit it to these (default: everything missing).
 * Then the depth level moves up to what the character now has.
 * { preview: true } writes nothing: it returns `proposed`, the values it
 * would write, for POST /interior/apply (Evoni, 2026-10-17, step 3: see
 * what Generate All would fill before it is saved).
 */
// ADMIN only (Evoni, 2026-10-19: this whole part of the site is admin only; the profile audit).
router.post('/characters/:id/interior/generate', requireAuth, authorize(['ADMIN']), aiRateLimiter, async (req, res) => {
  const { id } = req.params;
  const requested = req.body?.fields;
  const db = getModels();
  const gen = require('../services/characterGenerationService');

  if (requested !== undefined) {
    const bad = Array.isArray(requested) ? requested.filter((f) => !gen.INTERIOR_FIELDS.includes(f)) : ['fields'];
    if (bad.length) return res.status(400).json({ error: `Unknown fields: ${bad.join(', ')}. Valid: ${gen.INTERIOR_FIELDS.join(', ')}` });
  }

  try {
    const character = await db.RegistryCharacter.findByPk(id);
    if (!character) return res.status(404).json({ error: 'Character not found' });
    if (character.status === 'finalized') return res.status(409).json({ error: 'This character is finalized. Unlock them to change their inner life.' });

    const missing = gen.missingInteriorFields(character, requested);
    if (missing.length === 0) {
      return res.json({ success: true, filled: [], depth_level: character.depth_level, character, message: 'Nothing is missing.' });
    }

    let feedProfile = null;
    if (character.feed_profile_id && db.SocialProfile) {
      try {
        const fp = await db.SocialProfile.findByPk(character.feed_profile_id);
        feedProfile = fp ? (fp.toJSON ? fp.toJSON() : fp) : null;
      } catch (fpErr) {
        console.error('[CharacterRegistry] interior: feed profile load failed:', fpErr.message);
      }
    }
    // The events they host or attend, and what each is for (services/characterEvents).
    let events = [];
    if (character.feed_profile_id && typeof db.sequelize?.query === 'function') {
      try {
        events = await require('../services/characterEvents').eventsForProfile(db.sequelize, character.feed_profile_id);
      } catch (evErr) {
        console.error('[CharacterRegistry] interior: events load failed:', evErr.message);
      }
    }

    const plain = character.toJSON ? character.toJSON() : character;
    // A real name the feed profile already has is theirs: copied, not invented.
    const known = {};
    if (missing.includes('selected_name') && feedProfile?.creator_name) known.selected_name = feedProfile.creator_name;
    const toAsk = missing.filter((f) => !(f in known));
    // Their facts: what the new prose may say about followers, status, money and possessions.
    const { block: factsBlock } = await require('../services/characterFile').characterFilePrompt(db, { character, feedProfile: feedProfile || null });
    const updates = {
      ...known,
      ...(toAsk.length ? await gen.generateMissingInterior({ character: plain, feedProfile, events, fields: toAsk, factsBlock }) : {}),
    };
    if (Object.keys(updates).length === 0) {
      return res.status(502).json({ error: 'The writer came back with nothing usable. Try again.' });
    }

    if (req.body?.preview === true) {
      return res.json({ success: true, preview: true, proposed: updates, missing });
    }

    const result = await writeEmptyInterior(db, id, updates);
    if (!result) return res.status(404).json({ error: 'Character not found' });
    if (result.filled.includes('selected_name')) await syncRealNameToFeed(db, result.row);

    return res.json({
      success: true,
      filled: result.filled,
      depth_level: result.row.depth_level,
      character: result.row,
    });
  } catch (err) {
    console.error('[CharacterRegistry] POST /interior/generate error:', err);
    if (require('../utils/aiFailure').aiFailure(res, err)) return undefined;
    return res.status(500).json({ error: err.message });
  }
});

/**
 * Write generated inner life under a row lock, and only into fields still
 * empty, so a save or another generation made meanwhile is never
 * overwritten. Raises the depth level to what the character now has.
 * Returns { row, filled } (null when the character is gone).
 */
async function writeEmptyInterior(db, id, updates) {
  const gen = require('../services/characterGenerationService');
  return db.sequelize.transaction(async (transaction) => {
    const row = await db.RegistryCharacter.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!row) return null;
    const patch = {};
    for (const [field, value] of Object.entries(updates)) {
      if (!gen.isFilled(row[field])) patch[field] = value;
    }
    const after = { ...(row.toJSON ? row.toJSON() : row), ...patch };
    after.prose_overview = after.prose_overview || after.description;
    const reached = gen.calculateDepthLevel(after);
    const LEVELS = ['sparked', 'breathing', 'active', 'alive'];
    if (LEVELS.indexOf(reached) > LEVELS.indexOf(row.depth_level)) patch.depth_level = reached;
    if (Object.keys(patch).length) await row.update(patch, { transaction });
    return { row, filled: Object.keys(patch).filter((f) => f !== 'depth_level') };
  });
}

/**
 * POST /characters/:id/interior/apply
 * Save the values a preview (POST /interior/generate { preview: true })
 * proposed, as the author chose them. Each value is checked as the
 * generator's own are (interiorUpdates), written only into a field still
 * empty, and author-only fields only by the admin group. Returns `filled`
 * and `skipped` (written meanwhile, or not a value the field takes).
 * Body: { values: { field: value } }.
 */
// ADMIN only (Evoni, 2026-10-19: this whole part of the site is admin only; the profile audit).
router.post('/characters/:id/interior/apply', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const { id } = req.params;
  const values = req.body?.values;
  const gen = require('../services/characterGenerationService');
  if (!values || typeof values !== 'object' || Array.isArray(values) || !Object.keys(values).length) {
    return res.status(400).json({ error: 'values must be an object of inner life fields' });
  }
  const bad = Object.keys(values).filter((f) => !gen.INTERIOR_FIELDS.includes(f));
  if (bad.length) return res.status(400).json({ error: `Unknown fields: ${bad.join(', ')}. Valid: ${gen.INTERIOR_FIELDS.join(', ')}` });

  try {
    const db = getModels();
    const character = await db.RegistryCharacter.findByPk(id);
    if (!character) return res.status(404).json({ error: 'Character not found' });
    if (character.status === 'finalized') return res.status(409).json({ error: 'This character is finalized. Unlock them to change their inner life.' });

    const AUTHOR_ONLY = require('../models/RegistryCharacter').AUTHOR_ONLY_FIELDS;
    const isAuthor = userInGroup(req.user, 'admin');
    const fields = Object.keys(values).filter((f) => isAuthor || !AUTHOR_ONLY.includes(f));
    // The generator asks for the real name as real_name (interiorUpdates reads it so).
    const updates = gen.interiorUpdates({ ...values, real_name: values.selected_name }, fields);

    const result = await writeEmptyInterior(db, id, updates);
    if (!result) return res.status(404).json({ error: 'Character not found' });
    if (result.filled.includes('selected_name')) await syncRealNameToFeed(db, result.row);

    return res.json({
      success: true,
      filled: result.filled,
      skipped: Object.keys(values).filter((f) => !result.filled.includes(f)),
      depth_level: result.row.depth_level,
      character: result.row,
    });
  } catch (err) {
    console.error('[CharacterRegistry] POST /interior/apply error:', err);
    return res.status(500).json({ error: err.message });
  }
});

/**
 * POST /registries/:registryId/backfill-all
 * Bulk backfill: iterate every character in a registry and fill empty JSONB sections.
 */
router.post('/registries/:registryId/backfill-all', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const { registryId } = req.params;
  const db = getModels();
  try {
    const registry = await db.CharacterRegistry.findByPk(registryId, {
      include: [{ model: db.RegistryCharacter, as: 'characters' }],
    });
    if (!registry) return res.status(404).json({ error: 'Registry not found' });

    const chars = registry.characters || [];
    if (chars.length === 0) return res.json({ success: true, results: [], message: 'No characters in registry' });

    const hasData = (val) => val && typeof val === 'object' && Object.values(val).some(v => v && v !== '');
    const fields = [
      'display_name','selected_name','subtitle','role_type','role_label',
      'description','core_belief','core_wound','core_desire','core_fear',
      'hidden_want','mask_persona','truth_persona','personality',
      'signature_trait','emotional_baseline','pressure_type','pressure_quote',
      'character_archetype','writer_notes','ethnicity','gender',
    ];
    // One meaning per field, shared by every generator (utils/characterSectionSchemas).
    const sectionSchemas = SECTION_SCHEMAS;

    const Anthropic = require('@anthropic-ai/sdk');
    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const results = [];
    const { holdToFacts } = require('../services/characterFacts');

    for (const character of chars) {
      const emptySections = [];
      if (!hasData(character.career_status))       emptySections.push('career_status');
      if (!hasData(character.aesthetic_dna))        emptySections.push('aesthetic_dna');
      if (!hasData(character.voice_signature))      emptySections.push('voice_signature');
      if (!hasData(character.story_presence))       emptySections.push('story_presence');
      if (!hasData(character.evolution_tracking))   emptySections.push('evolution_tracking');
      if (!hasData(character.living_context))       emptySections.push('living_context');

      if (emptySections.length === 0) {
        results.push({ id: character.id, name: character.display_name, filled: [], skipped: true });
        continue;
      }

      const known = {};
      for (const f of fields) {
        if (character[f]) known[f] = character[f];
      }
      if (hasData(character.career_status))     known.career_status = character.career_status;
      if (hasData(character.aesthetic_dna))      known.aesthetic_dna = character.aesthetic_dna;
      if (hasData(character.voice_signature))    known.voice_signature = character.voice_signature;
      if (hasData(character.deep_profile))       known.deep_profile_summary = character.deep_profile;

      const sectionsToFill = emptySections.map(s => `"${s}": ${sectionSchemas[s]}`).join(',\n');
      // Their character file (services/characterFile): facts, type, inner life, mask, people, events, posts.
      const { facts, block: factsBlock } = await require('../services/characterFile').characterFilePrompt(db, { character });

      try {
        const response = await anthropic.messages.create({
          model: 'claude-sonnet-4-6',
          max_tokens: 4000,
          system: `You are filling in missing profile sections for an existing character in the LalaVerse franchise.\n\nHere is everything currently known about this character:\n${JSON.stringify(known, null, 2)}\n${factsBlock ? `\n${factsBlock}\n` : ''}\nGenerate ONLY the following empty sections. Infer from existing data. Be specific to THIS character — no generic filler. Use null for fields you truly cannot infer.\n\nReturn ONLY valid JSON with these keys:\n{\n${sectionsToFill}\n}`,
          messages: [{ role: 'user', content: `Fill in the missing sections for ${known.display_name || 'this character'}.` }],
        });

        const raw = extractAIText(response);
        const jsonMatch = raw.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
          results.push({ id: character.id, name: character.display_name, filled: [], error: 'Parse error' });
          continue;
        }
        const generated = JSON.parse(jsonMatch[0]);

        const updateData = {};
        for (const section of emptySections) {
          if (generated[section] && typeof generated[section] === 'object') {
            const clean = {};
            for (const [k, v] of Object.entries(holdToFacts(section, generated[section], facts))) {
              clean[k] = (v === null || v === undefined) ? '' : v;
            }
            updateData[section] = clean;
          }
        }
        // F-Reg-2 fix group 2 (v1.2 R2), row 37: the registry was read before
        // the AI call, so each section is written only if it is still empty on
        // the row read under a lock after the call; a section filled meanwhile
        // is kept.
        const filled = await db.sequelize.transaction(async (transaction) => {
          const current = await db.RegistryCharacter.findByPk(character.id, { transaction, lock: transaction.LOCK.UPDATE });
          if (!current) return [];
          const upd = {};
          for (const [section, value] of Object.entries(updateData)) {
            if (!hasData(current[section])) upd[section] = value;
          }
          if (Object.keys(upd).length) {
            await db.RegistryCharacter.update(upd, { where: { id: character.id }, transaction });
          }
          return Object.keys(upd);
        });

        // Normalize array-format relationships_map.
        // F-Reg-2 fix group 2 (v1.2 R2), row 38: flatten the row's current
        // value, read under a lock, and only while it is still an array.
        if (Array.isArray(character.relationships_map)) {
          const normalized = await db.sequelize.transaction(async (transaction) => {
            const current = await db.RegistryCharacter.findByPk(character.id, {
              attributes: ['id', 'relationships_map'], transaction, lock: transaction.LOCK.UPDATE,
            });
            if (!current || !Array.isArray(current.relationships_map)) return false;
            const rm = current.relationships_map;
            const flat = { allies: '', rivals: '', mentors: '', love_interests: '', business_partners: '', dynamic_notes: '' };
            const typeMap = { support: 'allies', familial: 'allies', pressure: 'rivals', shadow: 'rivals', mirror: 'mentors', romantic: 'love_interests', transactional: 'business_partners', creation: 'allies' };
            const notes = [];
            rm.forEach(r => {
              const cat = typeMap[r.type] || 'allies';
              const label = r.target || 'Unknown';
              const detail = r.feels ? `${label} (${r.feels})` : label;
              flat[cat] = flat[cat] ? `${flat[cat]}, ${detail}` : detail;
              if (r.note) notes.push(`${label}: ${r.note}`);
            });
            if (notes.length) flat.dynamic_notes = notes.join('. ');
            await db.RegistryCharacter.update({ relationships_map: flat }, { where: { id: character.id }, transaction });
            return true;
          });
          if (normalized) filled.push('relationships_map_normalized');
        }

        // Backfill plot_threads
        const ef = character.extra_fields || {};
        if (!ef.plot_threads || !ef.plot_threads.length) {
          try {
            const threadResp = await anthropic.messages.create({
              model: 'claude-sonnet-4-6',
              max_tokens: 1500,
              system: `Generate 2-4 plot threads for this character based on their profile. Each thread should be a specific unresolved situation.\n\nCharacter: ${JSON.stringify(known, null, 2)}\n${factsBlock ? `\n${factsBlock}\n` : ''}\nReturn ONLY valid JSON array:\n[\n  { "thread": "specific unresolved situation", "status": "open", "activation_condition": "what would bring this thread into a story" }\n]`,
              messages: [{ role: 'user', content: `Generate plot threads for ${known.display_name || 'this character'}.` }],
            });
            const ptRaw = extractAIText(threadResp);
            const ptMatch = ptRaw.match(/\[[\s\S]*\]/);
            if (ptMatch) {
              const ptArr = JSON.parse(ptMatch[0]);
              const plotThreads = ptArr.map((t, i) => ({
                id: `pt-${Date.now()}-${i}`,
                title: t.thread || t.title || '',
                description: t.activation_condition || t.description || '',
                status: t.status || 'open',
                source: 'auto-generated',
              }));
              // F-Reg-2 fix group 2 (v1.2 R2), row 39: set only the plot_threads
              // key, in one UPDATE built from the column, and only while the
              // threads are still empty, so extra_fields changes made during
              // the AI call are kept.
              const [written] = await db.sequelize.query(
                `UPDATE registry_characters
                    SET extra_fields = jsonb_set(
                          CASE WHEN jsonb_typeof(extra_fields) = 'object' THEN extra_fields ELSE CAST('{}' AS jsonb) END,
                          '{plot_threads}', CAST(:threads AS jsonb)
                        ),
                        updated_at = NOW()
                  WHERE id = :id AND deleted_at IS NULL
                    AND jsonb_array_length(CASE WHEN jsonb_typeof(extra_fields->'plot_threads') = 'array'
                                                THEN extra_fields->'plot_threads' ELSE CAST('[]' AS jsonb) END) = 0
                  RETURNING id`,
                { replacements: { threads: JSON.stringify(plotThreads), id: character.id } }
              );
              if (written.length) filled.push('plot_threads');
            }
          } catch (ptErr) {
            console.error(`[Backfill-all] Plot threads failed for ${character.display_name}:`, ptErr.message);
          }
        }

        results.push({ id: character.id, name: character.display_name, filled });
      } catch (aiErr) {
        console.error(`[Backfill-all] Error for ${character.display_name}:`, aiErr.message);
        results.push({ id: character.id, name: character.display_name, filled: [], error: aiErr.message });
      }
    }

    const totalFilled = results.reduce((sum, r) => sum + r.filled.length, 0);
    return res.json({
      success: true,
      registry_id: registryId,
      total_characters: chars.length,
      total_sections_filled: totalFilled,
      results,
    });
  } catch (err) {
    console.error('[CharacterRegistry] POST /backfill-all error:', err);
    return res.status(500).json({ error: err.message });
  }
});

/**
 * POST /characters/:id/deep-profile/generate
 * DEPRECATED: This is the legacy 14-dimension anthropology system.
 * The canonical system is the 10-dimension Character Depth Engine (de_* columns)
 * served by /api/v1/character-depth routes. This endpoint is retained for
 * backward compatibility but new integrations should use the Depth Engine.
 *
 * Returns a PREVIEW only — call POST /deep-profile/accept to persist.
 * Backfill: infer deep_profile from a character's existing profile fields.
 * For characters created before the deep_profile system existed.
 */
router.post('/characters/:id/deep-profile/generate', requireAuth, authorize(['ADMIN']), aiRateLimiter, async (req, res) => {
  const { id } = req.params;
  const db = getModels();
  try {
    const character = await db.RegistryCharacter.findByPk(id);
    if (!character) return res.status(404).json({ error: 'Character not found' });

    const existing = character.deep_profile || {};
    const filledDims = Object.keys(existing).filter(k => {
      const v = existing[k];
      return v && typeof v === 'object' && Object.values(v).some(fv => fv !== null && fv !== undefined && fv !== '');
    });
    if (filledDims.length >= 10) {
      return res.status(400).json({ error: 'Deep profile already substantially populated', filled: filledDims.length });
    }

    // Gather everything we know about this character
    const dossier = {
      name: character.display_name || character.selected_name,
      role_type: character.role_type,
      role_label: character.role_label,
      subtitle: character.subtitle,
      gender: character.gender,
      ethnicity: character.ethnicity,
      personality: character.personality,
      description: character.description,
      core_wound: character.core_wound,
      core_desire: character.core_desire,
      core_fear: character.core_fear,
      core_belief: character.core_belief,
      hidden_want: character.hidden_want,
      mask_persona: character.mask_persona,
      truth_persona: character.truth_persona,
      character_archetype: character.character_archetype,
      signature_trait: character.signature_trait,
      emotional_baseline: character.emotional_baseline,
      pressure_type: character.pressure_type,
      pressure_quote: character.pressure_quote,
      aesthetic_dna: character.aesthetic_dna,
      career_status: character.career_status,
      voice_signature: character.voice_signature,
      living_context: character.living_context,
      relationships_map: character.relationships_map,
      story_presence: character.story_presence,
      writer_notes: character.writer_notes,
    };

    // Remove null/undefined/empty entries
    const cleanDossier = {};
    for (const [k, v] of Object.entries(dossier)) {
      if (v !== null && v !== undefined && v !== '') cleanDossier[k] = v;
    }

    const isMinor = character.age != null && character.age < 18;

    const Anthropic = require('@anthropic-ai/sdk');
    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

    const minorSexualityRule = isMinor
      ? `\n\nIMPORTANT — MINOR SAFEGUARD: This character is a minor (age ${character.age}). Do NOT generate the "sexuality_and_desire" dimension. Instead, set it to: { "note": "Dimension deferred — character is a minor." }\n`
      : '';

    // Their facts (Character Consistency Engine step 5): class_and_money and ambition agree with them.
    const { block: factsBlock } = await require('../services/characterFile').characterFilePrompt(db, { character });
    const response = await anthropic.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 6000,
      system: `You are generating a 14-dimension deep character anthropology for an existing character.

Here is everything currently known about this character:
${JSON.stringify(cleanDossier, null, 2)}
${factsBlock ? `\n${factsBlock}\n` : ''}
${filledDims.length > 0 ? `EXISTING deep_profile dimensions (do NOT overwrite — only fill empty dimensions):\n${JSON.stringify(existing, null, 2)}` : ''}
${minorSexualityRule}
Generate the deep_profile. Infer what you can from the existing data. Use null for fields you genuinely cannot infer — do NOT fabricate generic filler. Every non-null field should be specific to THIS person.

Return ONLY a JSON object matching this structure (include ALL 14 top-level dimensions):
{ "life_stage": { "stage", "relationship_to_time", "relationship_to_love", "relationship_to_ambition", "relationship_to_body", "relationship_to_mortality" },
  "the_body": { "body_image", "physical_health", "relationship_to_body", "physical_presence", "body_history", "sensory_signature" },
  "class_and_money": { "class_of_origin", "current_class", "class_mobility_cost", "money_wound", "spending_pattern", "what_money_means" },
  "religion_and_meaning": { "religious_background", "current_belief", "relationship_to_god", "what_they_believe_about_suffering", "personal_ritual", "meaning_making_style" },
  "race_and_culture": { "ethnic_identity", "cultural_inheritance", "relationship_to_culture", "what_culture_taught_them", "racial_experience", "code_switching" },
  "sexuality_and_desire": { "orientation", "relationship_to_desire", "formative_experience", "what_intimacy_means", "what_they_need_to_feel_desire", "the_pattern", "what_theyve_never_said" },
  "family_architecture": { "birth_order", "family_role", "parent_wounds", "sibling_dynamics", "what_family_taught_about_love", "the_family_secret" },
  "friendship_and_loyalty": { "how_they_make_friends", "how_they_keep_friends", "the_oldest_friend", "who_they_actually_call", "betrayal_history", "what_loyalty_means" },
  "ambition_and_identity": { "how_they_define_themselves", "origin_story_of_ambition", "what_they_gave_up", "relationship_to_success", "relationship_to_others_success", "what_they_would_do_differently" },
  "habits_and_rituals": { "morning", "comfort_ritual", "avoidance_tell", "food", "physical_tell", "what_they_consume", "what_their_space_looks_like" },
  "speech_and_silence": { "how_they_argue", "what_they_never_say_directly", "how_they_receive_compliments", "what_silence_means", "verbal_tells", "speech_rhythm" },
  "grief_and_loss": { "what_they_have_lost", "how_they_grieve", "the_unprocessed_loss", "relationship_to_death" },
  "politics_and_justice": { "what_they_believe_about_fairness", "the_injustice_they_cant_ignore", "where_their_hypocrisy_lives", "what_they_gave_up_on" },
  "the_unseen": { "the_embarrassing_memory", "the_irrational_fear", "what_they_lie_about", "private_opinions", "what_makes_them_laugh", "jealousy_object", "who_they_were_at_14", "the_compliment_they_remember", "the_criticism_they_cant_let_go", "what_they_do_with_ten_free_minutes" }
}`,
      messages: [{ role: 'user', content: `Generate the full deep_profile for ${cleanDossier.name || 'this character'}.` }],
    });

    const raw = extractAIText(response);
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return res.status(500).json({ error: 'Failed to parse Claude response' });
    const generated = JSON.parse(jsonMatch[0]);

    // Hard enforcement: strip sexuality_and_desire for minors regardless of what Claude returned
    if (isMinor) {
      generated.sexuality_and_desire = { note: 'Dimension deferred — character is a minor.' };
    }

    // Merge: don't overwrite existing filled fields
    const merged = { ...existing };
    for (const [dimKey, dimVal] of Object.entries(generated)) {
      if (!dimVal || typeof dimVal !== 'object') continue;
      merged[dimKey] = merged[dimKey] || {};
      for (const [fieldKey, fieldVal] of Object.entries(dimVal)) {
        if (fieldVal === null || fieldVal === undefined) continue;
        if (!merged[dimKey][fieldKey]) {
          merged[dimKey][fieldKey] = fieldVal;
        }
      }
    }

    // Preview only — do NOT write to DB here.
    // The author must explicitly call POST /deep-profile/accept to persist.
    return res.json({
      success: true,
      character_id: id,
      character_name: character.display_name,
      proposed: merged,
      saved: false,
      message: 'Preview only — call POST /characters/:id/deep-profile/accept with { "proposed": <this object> } to save.',
      dimensions_filled: Object.keys(merged).filter(k => {
        const v = merged[k];
        return v && typeof v === 'object' && Object.values(v).some(fv => fv !== null && fv !== undefined && fv !== '');
      }).length,
    });
  } catch (err) {
    console.error('[CharacterRegistry] POST /deep-profile/generate error:', err);
    return res.status(500).json({ error: err.message });
  }
});

/**
 * POST /characters/:id/deep-profile/writer-input
 * DEPRECATED: Legacy 14-dimension system. See /api/v1/character-depth for canonical 10-dimension engine.
 * Accept free text from the writer, parse it into deep_profile dimensions via Claude,
 * return proposed additions for one-click accept.
 */
router.post('/characters/:id/deep-profile/writer-input', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const { id } = req.params;
  const { text } = req.body;

  if (!text || typeof text !== 'string' || text.trim().length < 10) {
    return res.status(400).json({ error: 'Provide at least 10 characters of free text.' });
  }

  const db = getModels();
  try {
    const character = await db.RegistryCharacter.findByPk(id, {
      attributes: ['id', 'display_name', 'deep_profile', 'core_wound', 'core_desire', 'hidden_want'],
    });
    if (!character) return res.status(404).json({ error: 'Character not found' });

    const existing = character.deep_profile || {};

    const Anthropic = require('@anthropic-ai/sdk');
    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

    const response = await anthropic.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 4000,
      system: `You are parsing a writer's free-text notes about a character into the structured deep_profile format.

CHARACTER: ${character.display_name}
Core wound: ${character.core_wound || 'unknown'}
Core desire: ${character.core_desire || 'unknown'}
Hidden want: ${character.hidden_want || 'unknown'}

EXISTING deep_profile (do NOT overwrite populated fields — only propose additions for null/empty fields, or append to existing text with " — " separator):
${JSON.stringify(existing, null, 2)}

Parse the writer's text into the 14 deep_profile dimensions. Return ONLY a JSON object with the same structure as deep_profile. Include ONLY dimensions/fields that the writer's text actually informs — omit dimensions entirely if the text says nothing about them. Be specific and preserve the writer's voice. Do not invent information the writer didn't provide.`,
      messages: [{ role: 'user', content: text.trim() }],
    });

    const raw = extractAIText(response);
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return res.status(500).json({ error: 'Failed to parse Claude response' });
    }
    const proposed = JSON.parse(jsonMatch[0]);

    return res.json({
      success: true,
      character_id: id,
      character_name: character.display_name,
      proposed_additions: proposed,
      existing_profile: existing,
    });
  } catch (err) {
    console.error('[CharacterRegistry] POST /deep-profile/writer-input error:', err);
    return res.status(500).json({ error: err.message });
  }
});

/**
 * POST /characters/:id/deep-profile/accept
 * DEPRECATED: Legacy 14-dimension system. See /api/v1/character-depth for canonical 10-dimension engine.
 * Merge proposed deep_profile additions into the character's existing deep_profile.
 */
router.post('/characters/:id/deep-profile/accept', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const { id } = req.params;
  const { additions } = req.body;

  if (!additions || typeof additions !== 'object') {
    return res.status(400).json({ error: 'additions object required' });
  }

  const db = getModels();
  try {
    // F-Reg-2 fix group 1 (O-b): read, merge and write under a row lock, and
    // merge into a copy. The merge used to reuse each existing dimension
    // object, so additions to existing dimensions edited the loaded value in
    // place and the save wrote nothing; two concurrent accepts could also
    // overwrite each other.
    const merged = await db.sequelize.transaction(async (transaction) => {
      const character = await db.RegistryCharacter.findByPk(id, {
        attributes: ['id', 'deep_profile'],
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!character) return null;

      // Deep merge: for each dimension, merge sub-fields
      const next = JSON.parse(JSON.stringify(character.deep_profile || {}));
      for (const [dimKey, dimVal] of Object.entries(additions)) {
        if (!dimVal || typeof dimVal !== 'object') continue;
        next[dimKey] = next[dimKey] || {};
        for (const [fieldKey, fieldVal] of Object.entries(dimVal)) {
          if (fieldVal === null || fieldVal === undefined) continue;
          const existingVal = next[dimKey][fieldKey];
          if (!existingVal) {
            next[dimKey][fieldKey] = fieldVal;
          } else if (typeof existingVal === 'string' && typeof fieldVal === 'string') {
            // Append new info to existing
            next[dimKey][fieldKey] = `${existingVal} — ${fieldVal}`;
          }
        }
      }

      await db.sequelize.query(
        `UPDATE registry_characters SET deep_profile = CAST(:value AS jsonb), updated_at = NOW()
          WHERE id = :id AND deleted_at IS NULL`,
        { replacements: { value: JSON.stringify(next), id: character.id }, transaction }
      );
      return next;
    });
    if (!merged) return res.status(404).json({ error: 'Character not found' });

    return res.json({
      success: true,
      character_id: id,
      deep_profile: merged,
    });
  } catch (err) {
    console.error('[CharacterRegistry] POST /deep-profile/accept error:', err);
    return res.status(500).json({ error: err.message });
  }
});

/**
 * POST /characters/bulk-deep-profile
 * DEPRECATED: Legacy 14-dimension system. See /api/v1/character-depth for canonical 10-dimension engine.
 * Generate deep profiles for multiple characters sequentially.
 * NOTE: This bulk endpoint writes directly to DB for operational convenience.
 * Body: { ids: [1,2,3] }
 */
router.post('/characters/bulk-deep-profile', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ error: 'ids array required' });
  }
  if (ids.length > 50) {
    return res.status(400).json({ error: 'Maximum 50 characters per batch' });
  }

  const db = getModels();
  const Anthropic = require('@anthropic-ai/sdk');
  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const results = { succeeded: 0, failed: 0, skipped: 0, errors: [] };

  for (const id of ids) {
    try {
      const character = await db.RegistryCharacter.findByPk(id);
      if (!character) { results.skipped++; continue; }

      const existing = character.deep_profile || {};
      const filledDims = Object.keys(existing).filter(k => {
        const v = existing[k];
        return v && typeof v === 'object' && Object.values(v).some(fv => fv !== null && fv !== undefined && fv !== '');
      });
      if (filledDims.length >= 10) { results.skipped++; continue; }

      const dossier = {};
      for (const [k, v] of Object.entries({
        name: character.display_name || character.selected_name,
        role_type: character.role_type, role_label: character.role_label,
        subtitle: character.subtitle, gender: character.gender,
        ethnicity: character.ethnicity, personality: character.personality,
        description: character.description, core_wound: character.core_wound,
        core_desire: character.core_desire, core_fear: character.core_fear,
        core_belief: character.core_belief, hidden_want: character.hidden_want,
        mask_persona: character.mask_persona, truth_persona: character.truth_persona,
        character_archetype: character.character_archetype,
        signature_trait: character.signature_trait,
        emotional_baseline: character.emotional_baseline,
        aesthetic_dna: character.aesthetic_dna, career_status: character.career_status,
        voice_signature: character.voice_signature, living_context: character.living_context,
      })) { if (v !== null && v !== undefined && v !== '') dossier[k] = v; }

      const { block: factsBlock } = await require('../services/characterFile').characterFilePrompt(db, { character });
      const response = await anthropic.messages.create({
        model: 'claude-sonnet-4-6',
        max_tokens: 6000,
        system: `You are generating a 14-dimension deep character anthropology.
Character data: ${JSON.stringify(dossier, null, 2)}
${factsBlock ? `${factsBlock}\n` : ''}${filledDims.length > 0 ? `Existing (do NOT overwrite): ${JSON.stringify(existing, null, 2)}` : ''}
Return ONLY a JSON object with 14 dimensions: life_stage, the_body, class_and_money, religion_and_meaning, race_and_culture, sexuality_and_desire, family_architecture, friendship_and_loyalty, ambition_and_identity, habits_and_rituals, speech_and_silence, grief_and_loss, politics_and_justice, the_unseen. Use null for fields you cannot infer. Be specific to THIS character.`,
        messages: [{ role: 'user', content: `Generate deep_profile for ${dossier.name || 'this character'}.` }],
      });

      const raw = extractAIText(response);
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) { results.failed++; results.errors.push(`${character.display_name}: parse failed`); continue; }
      const generated = JSON.parse(jsonMatch[0]);

      // F-Reg-2 fix group 1 (O-b): merge after the AI call, onto the row's
      // current deep_profile read under a lock, and into a copy. Merging onto
      // the value read before the call reused its dimension objects, so fields
      // added to existing dimensions were never saved, and a change made
      // during the call was overwritten.
      const saved = await db.sequelize.transaction(async (transaction) => {
        const current = await db.RegistryCharacter.findByPk(id, {
          attributes: ['id', 'deep_profile'],
          transaction,
          lock: transaction.LOCK.UPDATE,
        });
        if (!current) return false;

        const merged = JSON.parse(JSON.stringify(current.deep_profile || {}));
        for (const [dimKey, dimVal] of Object.entries(generated)) {
          if (!dimVal || typeof dimVal !== 'object') continue;
          merged[dimKey] = merged[dimKey] || {};
          for (const [fieldKey, fieldVal] of Object.entries(dimVal)) {
            if (fieldVal === null || fieldVal === undefined) continue;
            if (!merged[dimKey][fieldKey]) merged[dimKey][fieldKey] = fieldVal;
          }
        }

        await db.sequelize.query(
          `UPDATE registry_characters SET deep_profile = CAST(:value AS jsonb), updated_at = NOW()
            WHERE id = :id AND deleted_at IS NULL`,
          { replacements: { value: JSON.stringify(merged), id: current.id }, transaction }
        );
        return true;
      });
      if (!saved) { results.skipped++; continue; }
      results.succeeded++;
    } catch (err) {
      results.failed++;
      results.errors.push(`ID ${id}: ${err.message}`);
    }
  }

  return res.json({ success: true, ...results });
});

/**
 * POST /characters/:id/writer-paragraph/generate
 * Generate a writer-friendly narrative paragraph from the character's deep_profile + registry data.
 */
// ADMIN only (Evoni, 2026-10-19: this whole part of the site is admin only; the profile audit).
router.post('/characters/:id/writer-paragraph/generate', requireAuth, authorize(['ADMIN']), aiRateLimiter, async (req, res) => {
  const { id } = req.params;
  const db = getModels();
  try {
    const character = await db.RegistryCharacter.findByPk(id);
    if (!character) return res.status(404).json({ error: 'Character not found' });

    const dp = character.deep_profile || {};
    // A dimension is text (generation v2) or an object of notes (the older
    // endpoints); text used to be skipped, so v2 profiles read as none.
    const hasProfile = Object.keys(dp).some(k => {
      const v = dp[k];
      if (typeof v === 'string') return v.trim().length > 0;
      return v && typeof v === 'object' && Object.values(v).some(fv => fv !== null && fv !== undefined && fv !== '');
    });

    const charData = {};
    for (const [k, v] of Object.entries({
      name: character.display_name || character.selected_name,
      role_type: character.role_type, role_label: character.role_label,
      subtitle: character.subtitle, gender: character.gender,
      ethnicity: character.ethnicity, personality: character.personality,
      description: character.description, core_wound: character.core_wound,
      core_desire: character.core_desire, core_fear: character.core_fear,
      hidden_want: character.hidden_want, mask_persona: character.mask_persona,
      truth_persona: character.truth_persona, character_archetype: character.character_archetype,
      signature_trait: character.signature_trait, emotional_baseline: character.emotional_baseline,
      aesthetic_dna: character.aesthetic_dna, voice_signature: character.voice_signature,
      // The inner life the page now generates (interior/generate).
      want_architecture: character.want_architecture, wound: character.wound, the_mask: character.the_mask,
    })) { if (v !== null && v !== undefined && v !== '') charData[k] = v; }

    const Anthropic = require('@anthropic-ai/sdk');
    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

    // Their facts (Character Consistency Engine step 5): the portrait agrees with them.
    const { block: factsBlock } = await require('../services/characterFile').characterFilePrompt(db, { character });
    // The house loop: MODELS with a second attempt, no second try after a
    // budget refusal (the profile audit, 2026-10-19).
    const MODELS = ['claude-sonnet-4-6'];
    let response;
    for (let attempt = 0; attempt < 2 && !response; attempt++) {
      for (const model of MODELS) {
        try {
          response = await anthropic.messages.create({
            model,
            max_tokens: 2000,
            system: `You are writing a rich, literary character paragraph for a writer's reference.

CHARACTER REGISTRY DATA:
${JSON.stringify(charData, null, 2)}
${factsBlock ? `\n${factsBlock}\n` : ''}
${hasProfile ? `DEEP PROFILE (14-dimension anthropology):\n${JSON.stringify(dp, null, 2)}` : 'No deep profile available — work only with registry data.'}

Write a single, flowing paragraph (200–400 words) that captures who this person IS — not a list of traits but a lived-in portrait. Write it as a writer's reference paragraph, the kind of text a novelist pins above their desk. Include specific sensory details, behavioral tells, contradictions, and emotional textures. Do NOT use bullet points, headers, or labels. Write prose.`,
            messages: [{ role: 'user', content: `Write the writer paragraph for ${charData.name || 'this character'}.` }],
          });
          break;
        } catch (modelErr) {
          console.warn(`[CharacterRegistry] writer paragraph with ${model}, attempt ${attempt + 1}, failed:`, modelErr.message);
          if (modelErr.code === 'AI_BUDGET_EXCEEDED' || attempt === 1) throw modelErr;
        }
      }
    }

    const paragraph = extractAIText(response).trim();

    return res.json({
      success: true,
      character_id: id,
      character_name: character.display_name || character.selected_name,
      paragraph,
    });
  } catch (err) {
    console.error('[CharacterRegistry] POST /writer-paragraph/generate error:', err);
    if (require('../utils/aiFailure').aiFailure(res, err)) return undefined;
    return res.status(500).json({ error: err.message });
  }
});

/**
 * POST /characters/bulk-writer-paragraph
 * Generate writer paragraphs for multiple characters sequentially.
 * Body: { ids: [1,2,3] }
 */
router.post('/characters/bulk-writer-paragraph', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ error: 'ids array required' });
  }
  if (ids.length > 50) {
    return res.status(400).json({ error: 'Maximum 50 characters per batch' });
  }

  const db = getModels();
  const Anthropic = require('@anthropic-ai/sdk');
  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const results = { succeeded: 0, failed: 0, skipped: 0, paragraphs: [] };

  for (const id of ids) {
    try {
      const character = await db.RegistryCharacter.findByPk(id);
      if (!character) { results.skipped++; continue; }

      const dp = character.deep_profile || {};
      const charData = {};
      for (const [k, v] of Object.entries({
        name: character.display_name || character.selected_name,
        role_type: character.role_type, role_label: character.role_label,
        subtitle: character.subtitle, gender: character.gender,
        ethnicity: character.ethnicity, personality: character.personality,
        description: character.description, core_wound: character.core_wound,
        core_desire: character.core_desire, hidden_want: character.hidden_want,
        mask_persona: character.mask_persona, truth_persona: character.truth_persona,
        character_archetype: character.character_archetype,
        signature_trait: character.signature_trait,
        aesthetic_dna: character.aesthetic_dna, voice_signature: character.voice_signature,
      })) { if (v !== null && v !== undefined && v !== '') charData[k] = v; }

      const hasProfile = Object.keys(dp).some(k => {
        const v = dp[k];
        return v && typeof v === 'object' && Object.values(v).some(fv => fv !== null && fv !== undefined && fv !== '');
      });

      const { block: factsBlock } = await require('../services/characterFile').characterFilePrompt(db, { character });
      const response = await anthropic.messages.create({
        model: 'claude-sonnet-4-6',
        max_tokens: 2000,
        system: `You are writing a rich, literary character paragraph for a writer's reference.
CHARACTER: ${JSON.stringify(charData, null, 2)}
${factsBlock ? `${factsBlock}\n` : ''}${hasProfile ? `DEEP PROFILE:\n${JSON.stringify(dp, null, 2)}` : ''}
Write a single flowing paragraph (200–400 words) capturing who this person IS — a writer's reference portrait with sensory details, behavioral tells, contradictions, emotional textures. Prose only, no lists or headers.`,
        messages: [{ role: 'user', content: `Write the writer paragraph for ${charData.name || 'this character'}.` }],
      });

      const paragraph = extractAIText(response).trim();
      results.paragraphs.push({ id, name: character.display_name || character.selected_name, paragraph });
      results.succeeded++;
    } catch (err) {
      results.failed++;
    }
  }

  return res.json({ success: true, ...results });
});

// POST /characters/:id/sync-social — Sync social intelligence from linked feed profile
router.post('/characters/:id/sync-social', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const models = req.app.get('models') || require('../models');
    const character = await models.RegistryCharacter.findByPk(req.params.id);
    if (!character) return res.status(404).json({ error: 'Character not found' });

    if (!character.feed_profile_id) {
      return res.status(400).json({ error: 'No linked social profile. Cross a feed profile first.' });
    }

    const profile = await models.SocialProfile.findByPk(character.feed_profile_id);
    if (!profile) return res.status(404).json({ error: 'Linked social profile not found' });

    const registrySync = require('../services/registrySyncService');
    const result = await registrySync.syncProfileToRegistry(profile, models);

    return res.json({ success: true, ...result });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// POST /characters/sync-all-social — Bulk sync all linked profiles
router.post('/characters/sync-all-social', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const models = req.app.get('models') || require('../models');
    const registrySync = require('../services/registrySyncService');
    const result = await registrySync.syncAllLinkedProfiles(models);
    return res.json({ success: true, ...result });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
