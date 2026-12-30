// ─────────────────────────────────────────────────────────────────────────────
// socialProfileRoutes.js — The Feed: Social Media Creator Profile Generator
//
// Routes:
// POST /generate          — 3-field spark → full AI-generated profile (409 if the handle is taken)
// POST /autofill-draft    — AI-drafted spark for the creator form (no DB write)
// GET  /                  — list all profiles (filterable)
// GET  /:id               — single profile
// POST /:id/finalize      — lock profile
// POST /:id/cross         — promote to world character
// POST /:id/add-moment    — append encounter moment
// GET  /:id/scene-context — formatted context for story engine injection
// GET  /:id/posting-schedule         — their posting schedule (or null) and a suggestion (services/postingSchedule)
// PUT  /:id/posting-schedule         — save { days, windows, per_week, tz_offset } (ADMIN); null clears it
// POST /:id/posting-schedule/suggest — a schedule from who they are; saves nothing (ADMIN)
// ─────────────────────────────────────────────────────────────────────────────

const express   = require('express');
const { PULSE, isPulseLayer, platformLabel, pulsePromptRules } = require('../utils/pulsePlatform');
const router    = express.Router();
const Anthropic = require('@anthropic-ai/sdk');

// F-AUTH-1 Step 3 CP8: mixed Tier 1+4 within single file (per v2.32 §5.21,
// 4th cumulative instance after worldStudio.js @ CP3 + universe.js @ CP6 +
// franchiseBrainRoutes.js @ CP7). 3 GETs are public catalog reads (no req.user
// consumption); 36 handlers are Tier 1. Custom middlewares preserved per
// §5.55: guardJustAWomanRecord (8 handlers — record-content gate);
// generateRateLimits (POST /generate — IP-rate-limit alongside aiRateLimiter).
const { optionalAuth, requireAuth } = require('../middleware/auth');
// ADMIN for the posting schedule writes (Evoni, 2026-10-18).
const { authorize } = require('../middleware/auth');
// The character steps (cross, bulk cross, approve, reject crossing, a character's
// follow of a profile) are ADMIN only (Evoni, 2026-10-19: "this whole part of the
// site is admin only"). So are the Pulse people tools that make, change or
// remove a profile (generate, autofill, finalize, regenerate, delete, add-moment,
// the bulk steps, follow-engine/run, profile relationships, templates, accepted
// suggestions); the reads and crossing-preview, which writes nothing and calls
// no AI, stay requireAuth (Evoni, 2026-10-19, the profile follow-up).
const { aiRateLimiter } = require('../middleware/aiRateLimiter');
// These two reads answer the same URL differently for an ADMIN and for everyone
// else, so neither answer may be written down (D8-2Q/D8-2R, Evoni, 2026-12-24).
const { noStoreProtectedReads, PROTECTED_CACHE_CONTROL } = require('../middleware/noStoreProtected');

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// ── ENUM validation + column-length fitting (Tasks #1844, #1851) ────────────
// Shared with every other social_profiles write path; see src/utils/fitToModel.js.
const {
  VALID_TRAJECTORIES,
  VALID_ARCHETYPES,
  VALID_FOLLOWER_TIERS,
  sanitizeEnum,
  fitRecordToModel,
  warnTruncated,
  logValueTooLong,
} = require('../utils/fitToModel');
const { DREAM_CITY_CULTURE, DREAM_CITY_KEYS, feedCity } = require('../utils/feedCities');
const { cityCultures } = require('../services/dreamCityText');
const { profileWorldBlock } = require('../services/cultureCanon');
const { DEFAULT_TIER_AFFINITY, withSixTiers } = require('../utils/followerTiers');
const { generatedProfileFields } = require('../utils/generatedProfileFields');
const { assignHomeLocation } = require('../services/feedHomeLocation');

// ── Feed caps ─────────────────────────────────────────────────────────────────
const FEED_CAPS = { real_world: 443, lalaverse: 200 };

async function checkFeedCap(db, layer) {
  const cap = FEED_CAPS[layer] || 443;
  const count = await db.SocialProfile.count({
    where: { feed_layer: layer, lalaverse_cap_exempt: false },
  });
  return { count, cap, remaining: cap - count, atCap: count >= cap };
}

// ── JustAWoman record guard ──────────────────────────────────────────────────
// The single place that decides whether a profile is the locked record.
function isLockedProfile(profile) {
  return !!profile?.is_justawoman_record;
}

function guardJustAWomanRecord(req, res, next) {
  const db = req.app.locals.db || require('../models');
  db.SocialProfile.findByPk(req.params.id).then(profile => {
    if (isLockedProfile(profile)) {
      return res.status(403).json({
        error: 'This record is locked',
        message: "JustAWoman's LalaVerse profile is hand-authored and permanently locked.",
      });
    }
    next();
  }).catch(next);
}

/**
 * A crossed creator's author notes. parasocial_function and what_it_costs_her
 * say what the profile does to JustAWoman, not what the character wants or
 * carries, so they are not the character's core_desire / core_wound (Evoni,
 * 2026-10-16; the inner-life generator reads core_* as canon). On her
 * real-world feed they become author notes; on The Pulse there are none.
 * Both stay on the feed profile either way.
 */
function crossedWriterNotes(profile) {
  if (profile.feed_layer !== 'real_world') return null;
  return [profile.parasocial_function && `What they are to JustAWoman: ${profile.parasocial_function}`,
    profile.what_it_costs_her && `What it costs her: ${profile.what_it_costs_her}`].filter(Boolean).join('\n') || null;
}

// ── LalaVerse city culture ───────────────────────────────────────────────────
// The five DREAM cities (utils/feedCities). A profile that still has an old
// city is read as its DREAM city (feedCity), so the old texts are gone. A
// prompt reads each city's words from the saved DREAM city list
// (services/dreamCityText cityCultures); these built-in texts are the
// default for a caller that passes none.
const CITY_CULTURE = DREAM_CITY_CULTURE;

// ── Generation prompt ─────────────────────────────────────────────────────────
// Examples in the prompt, by world: The Pulse has no Instagram, OnlyFans or
// Houston (utils/pulsePlatform), so a LalaVerse profile is shown LalaVerse
// examples (Evoni, 2026-10-16). A layer-less profile is JustAWoman's feed.
const PROMPT_EXAMPLES = {
  real_world: {
    geo: "'Houston, TX' or 'South London' or 'Atlanta metro'",
    cluster: "'Atlanta mommy influencer circuit' or 'LA beauty creator scene' or 'DMV lifestyle'",
    revenue: "'Brand deals (Fashion Nova, lip gloss brands)', 'OnlyFans ($25/month tier)', 'Amazon storefront', 'YouTube AdSense (~$2k/month)'",
    brand: 'Fashion Nova',
    locations: '"e.g. Atlanta", "Houston", "Lagos"',
    cadence: "'3-4 TikToks/day, stories every 2 hours, goes live Thursdays at 10pm'",
  },
  lalaverse: {
    geo: "'Dazzle District' or 'Echo Park' or 'Maverick Harbor' (a LalaVerse city)",
    cluster: "'the Radiance Row soft-luxury circle' or 'Echo Park night creators'",
    revenue: "'Brand deals (a Dazzle District boutique)', 'PlayRoom subscription ($25/month tier)', 'Pulse storefront', 'paid Pulse lives'",
    brand: 'a Dazzle District boutique',
    locations: '"e.g. Dazzle District", "Echo Park", "Ascent Tower"',
    cadence: "'3-4 Pulse videos/day, Pulse stories every 2 hours, goes live Thursdays at 10pm'",
  },
};

function buildGenerationPrompt(handle, requestedPlatform, vibe_sentence, characterContext, advancedContext, layer = null) {
  // The protagonist of this feed: the caller's character, else Lala on The
  // Pulse and JustAWoman on her real-world feed (utils/protagonistContexts).
  const world = (layer || characterContext?.feed_layer) === 'lalaverse' || requestedPlatform === PULSE ? 'lalaverse' : 'real_world';
  // A LalaVerse creator is on The Pulse whatever platform was asked for
  // (Evoni, 2026-10-17: "lalaverse social media is The Pulse").
  const platform = world === 'lalaverse' ? PULSE : requestedPlatform;
  const ctx = require('../utils/protagonistContexts').protagonistFor(world, characterContext);
  const ex = PROMPT_EXAMPLES[world];

  const adv = advancedContext || {};
  const advancedHints = [];
  if (adv.location_hint) advancedHints.push(`Location hint: ${adv.location_hint}`);
  if (adv.follower_hint) advancedHints.push(`Follower range hint: ${adv.follower_hint}`);
  if (adv.relationship_hint) advancedHints.push(`Known relationships: ${adv.relationship_hint}`);
  if (adv.drama_hint) advancedHints.push(`Drama/controversy context: ${adv.drama_hint}`);
  if (adv.aesthetic_hint) advancedHints.push(`Aesthetic/vibe detail: ${adv.aesthetic_hint}`);
  if (adv.revenue_hint) advancedHints.push(`Monetization context: ${adv.revenue_hint}`);
  const advBlock = advancedHints.length > 0
    ? `\n\nADDITIONAL CONTEXT (use to inform the profile):\n${advancedHints.join('\n')}`
    : '';

  return `You are generating a complete, data-rich social media creator profile for a literary fiction franchise.

This creator exists in the online world that ${ctx.name} — the protagonist — moves through daily.
${ctx.description}
Their wound: ${ctx.wound}
Their goal: ${ctx.goal}. Their audience: ${ctx.audience || 'their followers'}.
${ctx.detail || ''}

THE CREATOR SPARK:
Handle: ${handle}
Platform: ${platformLabel(platform)}
Vibe: ${vibe_sentence}${advBlock}
${world === 'lalaverse' ? pulsePromptRules('lalaverse') : ''}
Generate a COMPLETE, psychologically specific social profile with realistic metrics.
This is ADULT LITERARY FICTION. Write real content — explicit if the character warrants it. Do not sanitize.
The persona vs. real signal gap is where the character lives. Find it.

IMPORTANT:
- Generate REALISTIC follower counts for the platform and creator type. Not everyone is mega-famous.
- Generate REALISTIC engagement and posting metrics. Be specific with numbers.
- Generate a real geographic base — be specific (city, not just country).
- Known associates: reference specific types of other creators they'd orbit with (use realistic-sounding handles).
- Revenue streams: be specific about how this creator actually makes money.
- Build the network: who do they collab with, who do they beef with, who are they dating or co-parenting with.

Respond ONLY in valid JSON:
{
  "display_name": "How their name appears on the platform",
  "creator_name": "Their real full name — the actual person behind the handle. e.g. 'Jessica Chen', 'Andre Wells'. Every creator has a real name.",

  "follower_tier": "emerging|nano|micro|mid|macro|mega (under 1k, 1k–10k, 10k–50k, 50k–250k, 250k–1M, 1M+)",
  "follower_count_approx": "e.g. 2.3k or 47k or 1.2M — realistic for this creator type on this platform",
  "influencer_tier_detail": "Nuanced tier analysis — where they sit relative to their niche, trajectory within their tier, why they're at this level. 2-3 sentences.",

  "post_frequency": "Specific posting cadence — e.g. ${ex.cadence}",
  "engagement_rate": "Realistic engagement rate as percentage — e.g. '4.2% (high for macro tier)' or '12% (typical micro creator with tight community)'",
  "platform_metrics": {
    "avg_views": "e.g. 45k per video",
    "avg_likes": "e.g. 3.2k",
    "avg_comments": "e.g. 180",
    "stories_per_day": "e.g. 8-12",
    "lives_per_week": "e.g. 2 (usually unplanned, usually emotional)",
    "best_performing_format": "e.g. 'get ready with me videos where she cries at the end'",
    "worst_performing_format": "e.g. 'paid partnership posts — audience can tell instantly'"
  },

  "content_category": "primary content category",
  "archetype": "polished_curator|messy_transparent|soft_life|explicitly_paid|overnight_rise|cautionary|the_peer|the_watcher|chaos_creator|community_builder",

  "geographic_base": "Specific city${world === 'lalaverse' ? ' of the LalaVerse' : ' and state/region'} — e.g. ${ex.geo}",
  "geographic_cluster": "The creator scene they're part of — e.g. ${ex.cluster}",
  "age_range": "Estimated age range — e.g. 'mid-20s' or 'early 30s' or '28'",
  "relationship_status": "Current relationship status — be specific and messy if relevant. e.g. 'single mom, co-parenting with baby daddy who has a new girl' or 'married but the husband is never in content' or 'situationship with another creator she won't name'",

  "content_persona": "2-3 sentences: what they show the world. The curated version.",
  "real_signal": "2-3 sentences: what is actually leaking through. The crack in the performance.",
  "posting_voice": "How they write captions. Sentence length. Punctuation habits. Emoji use. Give 1 example caption in their actual voice.",
  "comment_energy": "What their comment section feels like. Who shows up. What people project onto them.",

  "aesthetic_dna": {
    "visual_style": "e.g. 'warm-toned, soft-focus, always golden hour'",
    "color_palette": "e.g. 'neutrals and nudes, occasional pop of burgundy'",
    "editing_style": "e.g. 'heavy filters, face-tuned but not obviously, cinematic transitions'",
    "vibe_tags": ["e.g. clean girl", "soft luxury", "unbothered"]
  },

  "revenue_streams": ["List each revenue source — e.g. ${ex.revenue}"],
  "brand_partnerships": [
    { "brand": "e.g. ${ex.brand}", "type": "paid post", "visible": true },
    { "brand": "e.g. unnamed hair company", "type": "gifted/barter", "visible": false }
  ],

  "audience_demographics": {
    "primary_age": "e.g. 18-34",
    "gender_split": "e.g. 78% women, 18% men, 4% other",
    "psychographic": "Who actually watches — e.g. 'women who want her life but can't admit it' or 'men who think they have a chance'",
    "top_audience_locations": [${ex.locations}]
  },

  "known_associates": [
    {
      "handle": "@realistic_handle — make up a handle that sounds real for this platform/scene",
      "platform": "${platform === PULSE ? 'pulse' : 'same or different platform'}",
      "relationship_type": "collab|rival|couple|ex|baby_daddy|baby_mama|bestie|mentor|copycat|shade|situationship|family|management|feud|secret_link",
      "drama_level": 0-10,
      "description": "Brief — what the connection is and why it matters"
    }
  ],
  "collab_style": "How they collaborate with others. Who they seek out, who they avoid, what collabs look like. 2-3 sentences.",
  "controversy_history": [
    {
      "event": "What happened — be specific",
      "date_approx": "e.g. 'Summer 2025' or 'last October'",
      "severity": "minor|moderate|major|career_threatening",
      "resolved": true or false,
      "narrative_potential": "How this drama could matter to the protagonist's story"
    }
  ],

  "adult_content_present": true or false,
  "adult_content_type": "If present: what kind, how explicit. null if absent.",
  "adult_content_framing": "If present: how they frame it — empowerment, desperation, business, art, accident. null if absent.",

  "parasocial_function": "What this creator does to ${ctx.name} specifically. What does watching this person activate in them?",
  "emotional_activation": "One phrase: the specific emotional cocktail watching them produces.",
  "watch_reason": "Why ${ctx.name} cannot stop watching even when it costs them something.",
  "what_it_costs_her": "What watching this creator takes from ${ctx.name}.",

  "current_trajectory": "rising|plateauing|unraveling|pivoting|silent|viral_moment",
  "trajectory_detail": "What is specifically happening right now. Be specific — a recent post, a pattern, a shift.",

  "moment_log": [
    {
      "moment_type": "live|post|comment|dm|collab|controversy|disappearance",
      "description": "The specific moment. What happened. What was said or shown.",
      "platform_format": "${platform === PULSE ? 'pulse post|pulse story|pulse video|pulse live' : 'tiktok live|instagram reel|youtube video|etc'}",
      "protagonist_reaction": "How ${ctx.name} responded internally.",
      "lala_seed": true or false,
      "lala_seed_reason": "If true: why this moment contains narrative seed potential."
    },
    {
      "moment_type": "Generate at least 2-3 moments for a richer timeline",
      "description": "Another key moment — different type than the first",
      "platform_format": "different format",
      "protagonist_reaction": "Different emotional register",
      "lala_seed": false,
      "lala_seed_reason": null
    }
  ],

  "sample_captions": [
    "Caption 1 — in their exact voice, platform-appropriate",
    "Caption 2 — a different mood, same voice",
    "Caption 3 — their most revealing caption",
    "Caption 4 — a sponsored post in their voice (shows how they sell)",
    "Caption 5 — a cryptic/emotional post that made people speculate"
  ],
  "sample_comments": [
    "Fan comment — what people say to them",
    "Critic or complicated follower",
    "Comment that reveals projection",
    "Comment from someone who clearly knows them personally"
  ],
  "pinned_post": "Their most visible content. The thing someone sees first. Write it as the actual post text.",

  "lala_relevance_score": 0-10,
  "lala_relevance_reason": "Why this creator matters to the protagonist's arc.",
  "book_relevance": ["How they feed into the story arc", "Potential future role"],

  "world_exists": true or false,
  "crossing_trigger": "What story event would cause this creator to cross into ${ctx.name}'s ${world === 'lalaverse' ? 'life off the feed' : 'real world'}.",
  "crossing_mechanism": "How they would actually enter — DM, comment section, mutual connection, physical location, brand event."
}`;
}

// ── Rate limiter for AI generation endpoints ────────────────────────────────
const generateRateLimits = new Map();
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute
const RATE_LIMIT_MAX = 10; // max 10 generations per minute per IP

function checkRateLimit(req, res) {
  const key = req.ip || req.connection?.remoteAddress || 'unknown';
  const now = Date.now();
  const entry = generateRateLimits.get(key);
  if (entry && now - entry.start < RATE_LIMIT_WINDOW_MS) {
    if (entry.count >= RATE_LIMIT_MAX) {
      res.status(429).json({ error: 'Rate limit exceeded. Max 10 generations per minute.' });
      return false;
    }
    entry.count++;
  } else {
    generateRateLimits.set(key, { start: now, count: 1 });
  }
  // Cleanup old entries periodically
  if (generateRateLimits.size > 1000) {
    for (const [k, v] of generateRateLimits) { if (now - v.start > RATE_LIMIT_WINDOW_MS) generateRateLimits.delete(k); }
  }
  return true;
}

// ── Handle uniqueness (Tasks #1886, #1893) ───────────────────────────────────
// A handle held by any profile — live OR soft-deleted, any case, with or
// without the leading @ — is taken. The check lives in one shared module so
// every create/rename path (this file, bulk generate, /confirm-feed, the feed
// scheduler, feed auto-generation) applies the same rule.
const { findHandleHolder, handleTakenBody, normaliseHandle, escapeLike } = require('../utils/socialProfileHandle');
const { loadBrainContext, recordRuleUse } = require('../services/brainRules');
const {
  loadSocietyArchetypes, matchSocietyArchetype, assignSocietyArchetype, societyArchetypeCounts,
  societyArchetypeLine, societyArchetypeMenu,
} = require('../services/societyArchetypes');
const { linkedCharacter, withRegistryLinks } = require('../utils/registryLink');

// PUT/PATCH /:id rename guard (Task #1893). When the body carries a handle,
// refuse it with 400 unless it is a non-empty string, and with 409 when another
// profile (live or soft-deleted) holds it. The profile's own id is excluded,
// so re-saving the same handle, or changing only its case or its @, succeeds.
// Returns true when it has sent the response.
async function refuseTakenRename(db, profile, body, res) {
  if (body.handle === undefined) return false;
  if (typeof body.handle !== 'string' || !body.handle.trim()) {
    res.status(400).json({ error: 'handle must be a non-empty string' });
    return true;
  }
  const holder = await findHandleHolder(db, body.handle, { excludeId: profile.id });
  if (!holder) return false;
  res.status(409).json(handleTakenBody(body.handle, holder));
  return true;
}

// ── POST /generate ───────────────────────────────────────────────────────────
// Three inputs + optional advanced context → full profile generated
// Supports feed_layer: 'real_world' (default) or 'lalaverse'
router.post('/generate', requireAuth, authorize(['ADMIN']), aiRateLimiter, async (req, res) => {
  if (!checkRateLimit(req, res)) return;
  const {
    handle, vibe_sentence, series_id,
    character_context, character_key: _character_key, advanced_context,
    feed_layer, city, lala_relationship, career_pressure,
  } = req.body;

  const layer = feed_layer || 'real_world';
  // A LalaVerse creator's social is The Pulse, whatever the form sent.
  const platform = isPulseLayer(layer) ? PULSE : req.body.platform;
  if (!handle || !platform || !vibe_sentence) {
    return res.status(400).json({ error: 'handle, platform, and vibe_sentence are required' });
  }
  if (typeof handle !== 'string') {
    return res.status(400).json({ error: 'handle must be a string' });
  }

  if (layer === 'lalaverse' && !city) {
    return res.status(400).json({ error: 'city is required for LalaVerse Pulse profiles' });
  }
  // A DREAM city; an old name is read as the July unification mapped it
  // (utils/feedCities). Anything else would fail the column's ENUM.
  const lalaCity = layer === 'lalaverse' ? feedCity(city) : null;
  if (layer === 'lalaverse' && !lalaCity) {
    return res.status(400).json({ error: `city must be one of the DREAM cities: ${DREAM_CITY_KEYS.join(', ')}` });
  }

  const db = req.app.locals.db || require('../models');
  let attempted = null;

  try {
    // Task #1886: refuse a taken handle (live or soft-deleted) BEFORE the
    // Sonnet call — no generation cost, no duplicate row.
    const holder = await findHandleHolder(db, handle);
    if (holder) {
      return res.status(409).json(handleTakenBody(handle, holder));
    }

    // Layer-aware cap check — soft warning, never hard block.
    // The number has meaning without preventing deliberate overrides.
    const capCheck = await checkFeedCap(db, layer);
    res.set('X-Creator-Cap-Count', `${capCheck.count}/${capCheck.cap}`);
    if (capCheck.atCap) {
      res.set('X-Creator-Cap-Warning', 'true');
      res.set('X-Creator-Cap-Exceeded', 'true');
    } else if (capCheck.remaining <= 23) {
      res.set('X-Creator-Cap-Warning', 'approaching');
    }

    // Build prompt — inject LalaVerse city culture context when applicable
    let prompt = buildGenerationPrompt(handle, platform, vibe_sentence, character_context, advanced_context, layer);
    if (layer === 'lalaverse' && lalaCity) {
      prompt += `\n\nLALAVERSE CONTEXT:
This creator lives in ${lalaCity.replace(/_/g, ' ')} — ${(await cityCultures(db))[lalaCity] || ''}
Generate a profile that feels native to that city's creator culture.${await profileWorldBlock(db, lalaCity)}
Lala's relationship to this creator: ${lala_relationship || 'mutual_unaware'}.
Career position relative to Lala: ${career_pressure || 'level'}.
Do not reference JustAWoman or the real world in any generated content.
Lala does not know she was built. The world she lives in feels complete and self-contained.`;
    }
    // A LalaVerse creator gets the Society archetype that fits this spark
    // best, from Evoni's list (fix-list item 26).
    const societyList = layer === 'lalaverse' ? await loadSocietyArchetypes(db) : [];
    // With the Feed's counts, so a new creator keeps the Feed's range (idea 6).
    prompt += societyArchetypeMenu(societyList, societyList.length ? await societyArchetypeCounts(db) : null);
    // A LalaVerse creator follows the Show Bible (2026-10-06); a real-world
    // (JustAWoman's Feed) one does not.
    const brain = layer === 'lalaverse'
      ? await loadBrainContext(db, { showId: req.body.show_id || null, label: 'SocialProfiles' })
      : { block: null, ids: [] };
    if (brain.block) prompt += `\n${brain.block}`;

    const response = await client.messages.create({
      model:      'claude-sonnet-4-6',
      max_tokens: 6000,
      messages:   [{ role: 'user', content: prompt }],
    });
    await recordRuleUse(db.sequelize, brain.ids, 'SocialProfiles');

    const rawText = response?.content?.[0]?.text;
    if (!rawText) {
      return res.status(500).json({ error: 'AI returned empty response. Try again.' });
    }

    let generated;
    try {
      generated = JSON.parse(rawText.replace(/```json|```/g, '').trim());
    } catch {
      return res.status(500).json({ error: 'Profile generation failed to parse. Try again.' });
    }

    // The AI's Society archetype when it is on the list, else the least used.
    const society = layer === 'lalaverse'
      ? (matchSocietyArchetype(societyList, generated.society_archetype) || await assignSocietyArchetype(db, societyList))
      : null;

    // Save as draft — every string fitted to its column (Task #1844)
    const { fitted: createRecord, truncated } = fitRecordToModel(db.SocialProfile, {
      series_id:       series_id || null,
      handle:          handle.startsWith('@') ? handle : `@${handle}`,
      platform,
      vibe_sentence,
      status:          'generated',
      generation_model: 'claude-sonnet-4-6',
      full_profile:    generated,
      // Flatten key fields for querying (utils/generatedProfileFields;
      // bulk import saves the same)
      ...generatedProfileFields(generated),
      society_archetype:     society ? society.name : null,
      // LalaVerse layer fields
      feed_layer:            layer,
      city:                  layer === 'lalaverse' ? lalaCity : null,
      lala_relationship:     layer === 'lalaverse' ? (lala_relationship || 'mutual_unaware') : null,
      career_pressure:       layer === 'lalaverse' ? (career_pressure || 'level') : null,
    });
    warnTruncated('generate', truncated);
    attempted = createRecord;
    const profile = await db.SocialProfile.create(createRecord);

    // Auto-assign ALL characters as followers based on intelligent follow engine
    const followResults = await autoAssignAllFollowers(db, profile.id, {
      ...generated,
      platform,
      archetype: generated.archetype,
      content_category: generated.content_category,
    });

    // Auto-link relationships — match known_associates against existing profiles
    if (db.SocialProfileRelationship && generated.known_associates?.length) {
      await autoLinkRelationships(db, profile, generated.known_associates);
    }

    // Auto-assign home location from city (DREAM map integration;
    // services/feedHomeLocation, which bulk import calls too)
    if (layer === 'lalaverse' && lalaCity) {
      try {
        await assignHomeLocation(db, profile, lalaCity);
      } catch (locErr) {
        console.warn('[socialProfiles] auto-location assignment:', locErr?.message);
      }
    }

    // Reload profile with followers included
    const fullProfile = await db.SocialProfile.findByPk(profile.id, {
      include: db.SocialProfileFollower ? [{ model: db.SocialProfileFollower, as: 'followers' }] : [],
    });

    return res.json({ profile: fullProfile || profile, follow_results: followResults });
  } catch (err) {
    console.error('Social profile generation error:', err);
    logValueTooLong('generate', err, db.SocialProfile, attempted);
    return res.status(500).json({ error: err.message });
  }
});

// ── POST /autofill-draft ─────────────────────────────────────────────────────
// Task #1828: drafts the six Create New Creator / Manual Spark form fields
// (handle, platform, vibe, city, Lala's relationship, career pressure). No DB
// write — nothing is saved until the form itself is submitted to /generate.
// The client sends the form's own option lists in `allowed`; any model value
// outside them is dropped (returned as ''), never passed through.
const AUTOFILL_HANDLE_RE = /^@[A-Za-z0-9._]{2,30}$/;
const AUTOFILL_VIBE_MAX = 300;

function autofillAllowedList(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v) => typeof v === 'string' && v.trim() && v.length <= 64)
    .map((v) => v.trim())
    .slice(0, 50);
}

function autofillPick(value, allowedList) {
  if (typeof value !== 'string') return '';
  const v = value.trim();
  return allowedList.includes(v) ? v : '';
}

function autofillHandle(value) {
  if (typeof value !== 'string') return '';
  const h = value.trim().replace(/\s+/g, '');
  const withAt = h.startsWith('@') ? h : `@${h}`;
  return AUTOFILL_HANDLE_RE.test(withAt) ? withAt : '';
}

function autofillVibe(value) {
  if (typeof value !== 'string') return '';
  const v = value.trim().replace(/\s+/g, ' ');
  return v && v.length <= AUTOFILL_VIBE_MAX ? v : '';
}

function buildAutofillPrompt({ layer, platformHint, platforms, cities, relationships, careerPressures, takenHandles = [], existingHandles = [], cityCulture = CITY_CULTURE }) {
  const lines = [
    'You are drafting the starting spark for ONE new social media creator in a literary fiction franchise.',
    layer === 'lalaverse'
      ? `This creator lives in the LalaVerse, the online world of the character Lala. Keep everything native to that world.${pulsePromptRules(layer)}`
      : 'This creator is a real-world social media creator the protagonist watches online.',
    '',
    'Pick every categorical value from the lists given. Use the exact value string. Do not invent new values.',
    `platform — one of: ${platforms.join(', ')}${platformHint ? ` (prefer ${platformHint})` : ''}`,
  ];
  if (layer === 'lalaverse') {
    lines.push(`city — one of: ${cities.map((c) => (cityCulture[c] ? `${c} (${cityCulture[c]})` : c)).join('; ')}`);
    lines.push(`relationship (Lala's relationship to this creator) — one of: ${relationships.join(', ')}`);
    lines.push(`careerPressure (career position relative to Lala) — one of: ${careerPressures.join(', ')}`);
  }
  lines.push(
    '',
    'handle: a realistic, specific platform handle starting with @ (letters, numbers, dots, underscores; 3-31 chars).',
    'vibe: ONE sentence, under 200 characters — who this creator is and what is interesting about them.',
  );
  // Task #1886: on a retry, name the handles already found taken and show a
  // capped sample of existing handles, so the model drafts a different creator
  // instead of converging on the same one.
  if (takenHandles.length) {
    lines.push('', `These handles are already taken — do NOT use them, or anything close to them: ${takenHandles.join(', ')}`);
  }
  if (existingHandles.length) {
    lines.push(`Creators that already exist (draft someone clearly different, with a handle unlike these): ${existingHandles.join(', ')}`);
  }
  lines.push(
    '',
    'Return ONLY this JSON, no other text:',
    layer === 'lalaverse'
      ? '{"handle": "...", "platform": "...", "vibe": "...", "city": "...", "relationship": "...", "careerPressure": "..."}'
      : '{"handle": "...", "platform": "...", "vibe": "..."}',
  );
  return lines.join('\n');
}

// Retries after a taken handle (Task #1886). Each is a paid Haiku call.
const AUTOFILL_MAX_RETRIES = 2;
// Existing handles shown to the model on a retry — capped, most recent first.
const AUTOFILL_EXISTING_SAMPLE = 25;

async function sampleExistingHandles(db, layer) {
  const rows = await db.SocialProfile.findAll({
    where: { feed_layer: layer },
    attributes: ['handle'],
    order: [['created_at', 'DESC']],
    limit: AUTOFILL_EXISTING_SAMPLE,
    paranoid: false,
  });
  return (rows || []).map((r) => r.handle).filter((h) => typeof h === 'string' && h);
}

// Model + retry copied from src/routes/worldEvents/suggest.js (the event-name
// suggester's MODELS loop): Haiku 4.5, up to 2 attempts per model with a
// 2s backoff on 529/503, next model on repeated overload or 404. Called
// through the SDK client so aiCostTracker logs and budget-gates it.
// Returns the response, or null when every model was overloaded/missing.
async function callAutofillModel(prompt) {
  const MODELS = ['claude-haiku-4-5-20251001'];
  for (const model of MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await client.messages.create({
          model,
          max_tokens: 300,
          messages: [{ role: 'user', content: prompt }],
        });
      } catch (apiErr) {
        const status = apiErr?.status || apiErr?.error?.status;
        console.error(`[autofill-draft] ${model} attempt ${attempt + 1} failed:`, status || apiErr?.message);
        if ((status === 529 || status === 503) && attempt < 1) {
          await new Promise((r) => setTimeout(r, 2000));
          continue;
        }
        if (status === 529 || status === 503 || status === 404) break;
        throw apiErr;
      }
    }
  }
  return null;
}

// Parses one model reply into a draft whose values are limited to the allowed
// lists. Returns { draft } or { error }.
function parseAutofillReply(response, { platforms, cities, relationships, careerPressures }) {
  const text = response.content?.[0]?.text || '';
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return { error: 'Autofill returned no draft. Try again.' };
  let parsed;
  try {
    parsed = JSON.parse(match[0]);
  } catch (parseErr) {
    console.error('[autofill-draft] JSON parse failed:', parseErr.message);
    return { error: 'Autofill returned an unreadable draft. Try again.' };
  }
  if (!parsed || typeof parsed !== 'object') parsed = {};
  return {
    draft: {
      handle:         autofillHandle(parsed.handle),
      // The LalaVerse's one app is The Pulse, whatever the model drafted.
      platform:       platforms.length === 1 && platforms[0] === PULSE ? PULSE : autofillPick(parsed.platform, platforms),
      vibe:           autofillVibe(parsed.vibe),
      city:           autofillPick(parsed.city, cities),
      relationship:   autofillPick(parsed.relationship, relationships),
      careerPressure: autofillPick(parsed.careerPressure, careerPressures),
    },
  };
}

router.post('/autofill-draft', requireAuth, authorize(['ADMIN']), aiRateLimiter, async (req, res) => {
  const body = req.body || {};
  const layer = body.layer === 'lalaverse' ? 'lalaverse' : 'real_world';
  const allowed = body.allowed && typeof body.allowed === 'object' ? body.allowed : {};
  const db = req.app.locals.db || require('../models');

  try {
    // Platform values are bounded by the model's own ENUM (and by the form's
    // list when sent), so a drafted platform can always be saved by /generate.
    const enumPlatforms = db.SocialProfile?.rawAttributes?.platform?.values || [];
    const formPlatforms = autofillAllowedList(allowed.platforms);
    // The LalaVerse has one app, The Pulse; JustAWoman's feed has real apps only.
    const platforms = isPulseLayer(layer) ? [PULSE] : (formPlatforms.length
      ? formPlatforms.filter((p) => enumPlatforms.length === 0 || enumPlatforms.includes(p))
      : enumPlatforms.slice()).filter((p) => p !== PULSE);
    const cities = layer === 'lalaverse' ? autofillAllowedList(allowed.cities) : [];
    const relationships = layer === 'lalaverse' ? autofillAllowedList(allowed.relationships) : [];
    const careerPressures = layer === 'lalaverse' ? autofillAllowedList(allowed.careerPressures) : [];
    const platformHint = platforms.includes(body.platform) ? body.platform : null;

    // Task #1886: a drafted handle that is taken (live or soft-deleted) is
    // re-asked at most AUTOFILL_MAX_RETRIES times, naming the taken handles and
    // a capped sample of existing ones. handleTaken is returned only when every
    // attempt came back taken. Bound: at most 1 + AUTOFILL_MAX_RETRIES paid
    // Haiku calls per click, each one through the SDK client (aiCostTracker).
    const takenHandles = [];
    let existingHandles = null;
    let draft = null;
    const cityCulture = layer === 'lalaverse' ? await cityCultures(db) : CITY_CULTURE;
    for (let round = 0; round <= AUTOFILL_MAX_RETRIES; round++) {
      if (round > 0 && existingHandles === null) {
        existingHandles = await sampleExistingHandles(db, layer);
      }
      const prompt = buildAutofillPrompt({
        layer, platformHint, platforms, cities, relationships, careerPressures,
        takenHandles, existingHandles: existingHandles || [], cityCulture,
      });

      const response = await callAutofillModel(prompt);
      if (!response) {
        if (draft) break; // a retry failed: return the last (taken, flagged) draft
        return res.status(503).json({ error: 'The AI service is temporarily overloaded. Please try again.' });
      }

      const result = parseAutofillReply(response, { platforms, cities, relationships, careerPressures });
      if (result.error) {
        if (draft) break;
        return res.status(502).json({ error: result.error });
      }
      draft = result.draft;

      if (!draft.handle) break;
      const holder = await findHandleHolder(db, draft.handle);
      if (!holder) break;
      takenHandles.push(draft.handle);
      draft.handleTaken = true;
    }

    return res.json(draft);
  } catch (err) {
    console.error('[autofill-draft] error:', err);
    return res.status(500).json({ error: err.message || 'Autofill failed' });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// ── INTELLIGENT AUTO-FOLLOW ENGINE ───────────────────────────────────────────
// ══════════════════════════════════════════════════════════════════════════════
//
// FOLLOW PSYCHOLOGY — Why people follow on social media:
//   1. Identity & Relatability — "someone like me"
//   2. Aspiration — "who I want to become"
//   3. Entertainment — drama, humor, spectacle
//   4. Information — learning, authority, expertise
//   5. Social Proof — everyone else follows them
//   6. Personal Connection — they know them or feel they do
//   7. Parasocial Bond — emotional investment in their life
//
// Each character has a psychological follow profile that determines what kinds
// of creators they'd naturally gravitate toward, weighted by their wound, goal,
// and narrative function.
// ══════════════════════════════════════════════════════════════════════════════

const CHARACTER_FOLLOW_PROFILES = {
  // ── JustAWoman: Black woman, mother, wife, fashion/beauty/lifestyle creator ──
  // Wound: "She does everything right and the right room has not found her yet."
  // Watching creators alone at night. Men show up with their wallets.
  justawoman: {
    name: 'JustAWoman',
    // Content categories she's drawn to (weight 0-1)
    category_affinity: {
      'fashion':        0.95, 'beauty':       0.95, 'lifestyle':     0.90,
      'motherhood':     0.85, 'family':       0.80, 'faith':         0.70,
      'fitness':        0.75, 'relationships': 0.85, 'luxury':       0.80,
      'entrepreneurship': 0.70, 'cooking':    0.65, 'home':          0.70,
      'mental health':  0.60, 'travel':       0.70, 'music':         0.55,
      'comedy':         0.65, 'gossip':       0.75, 'drama':         0.80,
      'adult content':  0.45, 'sex work':     0.40, 'onlyfans':      0.40,
      'finance':        0.50, 'tech':         0.30, 'gaming':        0.15,
      'crypto':         0.10, 'sports':       0.35, 'politics':      0.40,
    },
    // Archetypes that draw her in (weight 0-1)
    archetype_affinity: {
      polished_curator:    0.90,  // She mirrors and envies this
      messy_transparent:   0.85,  // Can't look away — the cracks she won't show
      soft_life:           0.80,  // The life she wants but can't fully access
      explicitly_paid:     0.50,  // Something in her responds to this
      overnight_rise:      0.70,  // Jealousy mixed with fascination
      cautionary:          0.75,  // Watches to confirm her own choices were right
      the_peer:            0.65,  // Comfortable, low-stakes following
      the_watcher:         0.30,  // Too passive to engage her
      chaos_creator:       0.60,  // Guilty pleasure
      community_builder:   0.70,  // She respects this, wants to be this
    },
    // Follow motivation biases (which motivations drive her)
    motivation_weights: {
      identity:     0.25,  // She follows people who reflect her life
      aspiration:   0.30,  // The room she hasn't found yet — she's looking for it
      entertainment: 0.15, // Late-night scrolling
      information:  0.10,  // Learning beauty/business
      parasocial:   0.20,  // Emotional investment in strangers' lives
    },
    // Base follow probability adjustments
    drama_bonus:       0.10,  // Drama draws her in more than she'd admit
    adult_penalty:    -0.15,  // Conflicted — watches but wouldn't follow openly
    same_platform_bonus: { instagram: 0.10, tiktok: 0.05, youtube: 0.05 },
    follower_tier_affinity: { emerging: 0.70, nano: 0.70, micro: 0.70, mid: 0.85, macro: 0.90, mega: 0.75 },
    base_follow_threshold: 0.35,  // Minimum score to auto-follow
  },

  // ── Lala: a sentient fashion game and AI character JustAWoman created;
  // she does not know it (docs/CANON.md). Digitally native, pattern-reader.
  // The algorithm sees her before she sees herself. Creating = consuming.
  lala: {
    name: 'Lala',
    category_affinity: {
      'fashion':        0.85, 'beauty':       0.90, 'lifestyle':     0.80,
      'motherhood':     0.20, 'family':       0.30, 'faith':         0.15,
      'fitness':        0.70, 'relationships': 0.80, 'luxury':       0.75,
      'entrepreneurship': 0.65, 'cooking':    0.25, 'home':          0.20,
      'mental health':  0.55, 'travel':       0.60, 'music':         0.80,
      'comedy':         0.85, 'gossip':       0.90, 'drama':         0.95,
      'adult content':  0.55, 'sex work':     0.50, 'onlyfans':      0.55,
      'finance':        0.40, 'tech':         0.50, 'gaming':        0.45,
      'crypto':         0.30, 'sports':       0.30, 'politics':      0.35,
    },
    archetype_affinity: {
      polished_curator:    0.65,  // She sees through this — respects the craft
      messy_transparent:   0.90,  // Fascinated — this is the algorithm's favorite
      soft_life:           0.70,  // Wants it but won't admit it
      explicitly_paid:     0.75,  // She studies the business model
      overnight_rise:      0.95,  // This is what she wants AND fears
      cautionary:          0.85,  // Studies the fall to avoid it
      the_peer:            0.50,  // Boring — swipes past
      the_watcher:         0.60,  // Eerie mirror of herself
      chaos_creator:       0.90,  // Maximum engagement — she can't resist
      community_builder:   0.55,  // Respects but doesn't engage much
    },
    motivation_weights: {
      identity:     0.15,  // She's still figuring out who she is
      aspiration:   0.25,  // Studying what she wants to become
      entertainment: 0.30, // High — she consumes content voraciously
      information:  0.10,  // Learning the game
      parasocial:   0.20,  // Emotional investment she won't name
    },
    drama_bonus:       0.15,  // Drama is her #1 engagement driver
    adult_penalty:    -0.05,  // More unfazed than JustAWoman
    // The Pulse is Lala's one app: her strongest bonus, as TikTok's was.
    same_platform_bonus: { pulse: 0.15, tiktok: 0.15, instagram: 0.08, youtube: 0.05 },
    follower_tier_affinity: { emerging: 0.80, nano: 0.80, micro: 0.80, mid: 0.75, macro: 0.70, mega: 0.60 },
    base_follow_threshold: 0.30,  // Lower threshold — she follows more freely
  },
};

/**
 * Compute follow probability for a character against a generated profile.
 * Accepts hardcoded profiles (CHARACTER_FOLLOW_PROFILES) or dynamic DB profiles.
 * Returns { probability, motivation, influence_type, influence_level, follow_context, emotional_reaction }
 */
function computeFollowScore(characterKey, profileData, dynamicProfile) {
  const charProfile = dynamicProfile || CHARACTER_FOLLOW_PROFILES[characterKey];
  if (!charProfile) return null;

  const d = profileData; // shorthand for the generated/saved profile data
  let score = 0;
  let dominantMotivation = 'entertainment';
  let motivationScores = {};

  // ── 1. Content Category Match ──────────────────────────────────────────
  const category = (d.content_category || '').toLowerCase();
  let categoryScore = 0;
  for (const [cat, weight] of Object.entries(charProfile.category_affinity)) {
    if (category.includes(cat)) {
      categoryScore = Math.max(categoryScore, weight);
    }
  }
  // Partial match — try splitting the category
  if (categoryScore === 0 && category) {
    const words = category.split(/[\s/,&]+/);
    for (const word of words) {
      for (const [cat, weight] of Object.entries(charProfile.category_affinity)) {
        if (cat.includes(word) || word.includes(cat)) {
          categoryScore = Math.max(categoryScore, weight * 0.7);
        }
      }
    }
  }
  if (categoryScore === 0) categoryScore = 0.40; // Unknown category — neutral
  score += categoryScore * 0.30; // 30% weight

  // ── 2. Archetype Match ─────────────────────────────────────────────────
  const archetype = d.archetype || '';
  const archetypeScore = charProfile.archetype_affinity[archetype] || 0.45;
  score += archetypeScore * 0.25; // 25% weight

  // ── 3. Drama Factor ────────────────────────────────────────────────────
  // Controversy, drama in known_associates, messy trajectory
  let dramaFactor = 0;
  const controversies = d.controversy_history || [];
  if (controversies.length > 0) dramaFactor += 0.15;
  if (controversies.some(c => c.severity === 'major' || c.severity === 'career_threatening')) dramaFactor += 0.15;

  const associates = d.known_associates || [];
  const avgDrama = associates.length > 0
    ? associates.reduce((sum, a) => sum + (a.drama_level || 0), 0) / associates.length
    : 0;
  if (avgDrama > 5) dramaFactor += 0.10;

  const trajectory = (d.current_trajectory || '').toLowerCase();
  if (['unraveling', 'viral_moment'].includes(trajectory)) dramaFactor += 0.10;
  if (trajectory === 'rising') dramaFactor += 0.05;

  dramaFactor = Math.min(0.40, dramaFactor);
  score += (dramaFactor + charProfile.drama_bonus) * 0.15; // 15% weight

  // ── 4. Follower Tier (social proof) ────────────────────────────────────
  const tier = (d.follower_tier || 'mid').toLowerCase();
  // A stored map without Emerging or Nano reads them as its Micro value (Task #3106).
  const tierScore = withSixTiers(charProfile.follower_tier_affinity)[tier] || 0.60;
  score += tierScore * 0.10; // 10% weight

  // ── 5. Platform Alignment ──────────────────────────────────────────────
  const platform = (d.platform || '').toLowerCase();
  const platformBonus = charProfile.same_platform_bonus[platform] || 0;
  score += platformBonus; // Direct bonus

  // ── 6. Adult Content Adjustment ────────────────────────────────────────
  if (d.adult_content_present) {
    score += charProfile.adult_penalty;
  }

  // ── 7. Lala Relevance Score Boost ──────────────────────────────────────
  const lalaScore = d.lala_relevance_score || 0;
  if (lalaScore >= 7) score += 0.08;
  else if (lalaScore >= 4) score += 0.04;

  // ── 8. Geographic/Cultural Cluster Bonus ───────────────────────────────
  const cluster = (d.geographic_cluster || '').toLowerCase();
  const geo = (d.geographic_base || '').toLowerCase();
  // Both characters orbit a Black American creator ecosystem
  if (cluster.includes('atlanta') || cluster.includes('houston') || cluster.includes('dmv') ||
      geo.includes('atlanta') || geo.includes('houston') || geo.includes('new york') ||
      cluster.includes('black') || cluster.includes('urban')) {
    score += 0.06;
  }

  // Clamp score
  score = Math.max(0, Math.min(1, score));

  // ── Determine dominant motivation ──────────────────────────────────────
  // Score each motivation based on what this specific profile offers
  motivationScores = {
    identity:     categoryScore * charProfile.motivation_weights.identity * (archetypeScore > 0.7 ? 1.3 : 1),
    aspiration:   (tierScore > 0.7 ? 1.2 : 1) * charProfile.motivation_weights.aspiration * (archetype === 'soft_life' || archetype === 'polished_curator' ? 1.3 : 1),
    entertainment: charProfile.motivation_weights.entertainment * (1 + dramaFactor) * (archetype === 'chaos_creator' || archetype === 'messy_transparent' ? 1.3 : 1),
    information:  charProfile.motivation_weights.information * (archetype === 'community_builder' || category.includes('education') || category.includes('business') ? 1.5 : 0.7),
    parasocial:   charProfile.motivation_weights.parasocial * (archetypeScore > 0.75 ? 1.2 : 1) * (lalaScore > 5 ? 1.3 : 1),
  };

  let maxMotivation = 0;
  for (const [mot, val] of Object.entries(motivationScores)) {
    if (val > maxMotivation) {
      maxMotivation = val;
      dominantMotivation = mot;
    }
  }

  // ── Map motivation to influence_type ───────────────────────────────────
  const MOTIVATION_TO_INFLUENCE = {
    identity:      'mirror',
    aspiration:    'aspiration',
    entertainment: 'escape',
    information:   'authority',
    parasocial:    'obsession',
  };
  const influenceType = MOTIVATION_TO_INFLUENCE[dominantMotivation] || 'aspiration';

  // ── Compute influence level (1-10) ─────────────────────────────────────
  const influenceLevel = Math.max(1, Math.min(10, Math.round(score * 10)));

  // ── Generate follow context ────────────────────────────────────────────
  const MOTIVATION_CONTEXTS = {
    identity:      `Follows because this creator reflects ${charProfile.name}'s own life — the same struggles, the same stage, the same unspoken questions.`,
    aspiration:    `Follows because this creator represents something ${charProfile.name} wants — the life, the confidence, the room she hasn't found yet.`,
    entertainment: `Follows for the spectacle. The drama, the mess, the content that pulls ${charProfile.name} in before she can think about why.`,
    information:   `Follows to learn. This creator teaches something ${charProfile.name} needs — a skill, a mindset, a way of moving through the world.`,
    parasocial:    `Follows because ${charProfile.name} feels like she knows this person. The daily updates, the vulnerabilities — it's become personal even though it isn't.`,
  };

  // ── Generate emotional reaction ────────────────────────────────────────
  const emojis = { identity: 'seen', aspiration: 'yearning', entertainment: 'captivated', information: 'respect', parasocial: 'invested' };
  const emotionalBase = emojis[dominantMotivation] || 'curious';
  let emotionalReaction = `Primary response: ${emotionalBase}.`;

  if (d.adult_content_present && score > 0.3) {
    emotionalReaction += characterKey === 'justawoman'
      ? ` Watches alone at night. Does not tell her husband.`
      : ` Studies the performance without flinching. Notes what gets the most engagement.`;
  }
  if (archetypeScore > 0.80) {
    emotionalReaction += characterKey === 'justawoman'
      ? ` This creator activates something deep — envy wrapped in admiration.`
      : ` This creator is exactly what the algorithm would build if it could dream.`;
  }

  return {
    probability: score,
    motivation: dominantMotivation,
    influence_type: influenceType,
    influence_level: influenceLevel,
    follow_context: MOTIVATION_CONTEXTS[dominantMotivation],
    emotional_reaction: emotionalReaction,
  };
}

/**
 * Auto-assign followers for ALL characters against a newly generated profile.
 * Each character independently evaluates whether they'd follow.
 */
async function autoAssignAllFollowers(db, profileId, profileData) {
  if (!db.SocialProfileFollower) return [];
  const results = [];

  // ── 1. Evaluate hardcoded protagonist profiles (justawoman, lala) ────
  for (const [charKey, charProfile] of Object.entries(CHARACTER_FOLLOW_PROFILES)) {
    try {
      const evaluation = computeFollowScore(charKey, profileData);
      if (!evaluation) continue;

      if (evaluation.probability >= charProfile.base_follow_threshold) {
        const [_follower, created] = await db.SocialProfileFollower.findOrCreate({
          where: { social_profile_id: profileId, character_key: charKey },
          defaults: {
            character_name: charProfile.name,
            follow_context: evaluation.follow_context,
            emotional_reaction: evaluation.emotional_reaction,
            influence_type: evaluation.influence_type,
            influence_level: evaluation.influence_level,
            follow_motivation: evaluation.motivation,
            follow_probability: Math.round(evaluation.probability * 100) / 100,
            auto_generated: true,
            discovered_in: 'Auto-follow engine — profile generation',
          },
        });
        results.push({
          character_key: charKey,
          character_name: charProfile.name,
          followed: true,
          created,
          probability: evaluation.probability,
          motivation: evaluation.motivation,
          influence_type: evaluation.influence_type,
          influence_level: evaluation.influence_level,
        });
      } else {
        results.push({
          character_key: charKey,
          character_name: charProfile.name,
          followed: false,
          probability: evaluation.probability,
          motivation: evaluation.motivation,
          reason: `Score ${(evaluation.probability * 100).toFixed(0)}% below threshold ${(charProfile.base_follow_threshold * 100).toFixed(0)}%`,
        });
      }
    } catch (e) {
      console.warn(`Auto-follow failed for ${charKey}:`, e.message);
    }
  }

  // ── 2. Evaluate dynamic DB follow profiles (all other characters) ────
  if (db.CharacterFollowProfile) {
    try {
      const dbProfiles = await db.CharacterFollowProfile.findAll();
      for (const dbp of dbProfiles) {
        // Skip if already evaluated via hardcoded profiles
        if (CHARACTER_FOLLOW_PROFILES[dbp.character_key]) continue;

        try {
          // Convert DB profile to the format computeFollowScore expects
          const charProfile = {
            name: dbp.character_name,
            category_affinity: dbp.category_affinity || {},
            archetype_affinity: dbp.archetype_affinity || {},
            motivation_weights: dbp.motivation_weights || {},
            drama_bonus: dbp.drama_bonus ?? 0.05,
            adult_penalty: dbp.adult_penalty ?? -0.10,
            same_platform_bonus: dbp.same_platform_bonus || {},
            follower_tier_affinity: dbp.follower_tier_affinity || { ...DEFAULT_TIER_AFFINITY },
            base_follow_threshold: dbp.base_follow_threshold ?? 0.35,
          };

          const evaluation = computeFollowScore(dbp.character_key, profileData, charProfile);
          if (!evaluation) continue;

          if (evaluation.probability >= charProfile.base_follow_threshold) {
            const [_follower, created] = await db.SocialProfileFollower.findOrCreate({
              where: { social_profile_id: profileId, character_key: dbp.character_key },
              defaults: {
                character_name: dbp.character_name,
                follow_context: evaluation.follow_context,
                emotional_reaction: evaluation.emotional_reaction,
                influence_type: evaluation.influence_type,
                influence_level: evaluation.influence_level,
                follow_motivation: evaluation.motivation,
                follow_probability: Math.round(evaluation.probability * 100) / 100,
                auto_generated: true,
                discovered_in: 'Auto-follow engine — dynamic character profile',
              },
            });
            results.push({
              character_key: dbp.character_key,
              character_name: dbp.character_name,
              followed: true,
              created,
              probability: evaluation.probability,
              motivation: evaluation.motivation,
              influence_type: evaluation.influence_type,
              influence_level: evaluation.influence_level,
              source: 'dynamic',
            });
          }
        } catch (e) {
          console.warn(`Auto-follow failed for dynamic ${dbp.character_key}:`, e.message);
        }
      }
    } catch (e) {
      console.warn('Failed to load dynamic follow profiles:', e.message);
    }
  }

  return results;
}

// Keep legacy function for backward compatibility (bulk routes import it)
async function autoAssignFollower(db, profileId, characterContext, characterKey) {
  if (!db.SocialProfileFollower || !characterKey) return;
  try {
    await db.SocialProfileFollower.findOrCreate({
      where: { social_profile_id: profileId, character_key: characterKey },
      defaults: {
        character_name: characterContext?.name || characterKey,
        follow_context: 'Auto-assigned on profile generation',
        influence_type: 'aspiration',
        influence_level: 5,
        auto_generated: true,
      },
    });
  } catch (e) {
    console.warn('Auto-assign follower failed:', e.message);
  }
}

// ── Auto-link relationships — match known_associates against existing profiles ─
// The kinds social_profile_relationships takes (utils/relationshipKinds; Task #3115 added orbit and former_friends).
const VALID_REL_TYPES = new Set(require('../utils/relationshipKinds').RELATIONSHIP_KINDS);

async function autoLinkRelationships(db, profile, knownAssociates) {
  if (!db.SocialProfileRelationship) return 0;
  const { Op } = require('sequelize');
  let linked = 0;

  for (const assoc of knownAssociates) {
    try {
      if (!assoc.handle) continue;
      const withAt = normaliseHandle(assoc.handle);

      // Find the existing profile with this handle, matched as the handle
      // check matches (utils/socialProfileHandle): case-insensitive, with or
      // without its leading @ (bulk import saves it without), and an _ in a
      // handle is not a LIKE wildcard.
      const target = await db.SocialProfile.findOne({
        where: {
          [Op.or]: [withAt, withAt.slice(1)].filter(Boolean).map((f) => ({ handle: { [Op.iLike]: escapeLike(f) } })),
          id: { [Op.ne]: profile.id },
        },
      });

      if (!target) continue; // No match — the associate doesn't exist yet

      const relType = VALID_REL_TYPES.has(assoc.relationship_type) ? assoc.relationship_type : 'collab';

      const [, created] = await db.SocialProfileRelationship.findOrCreate({
        where: {
          source_profile_id: profile.id,
          target_profile_id: target.id,
          relationship_type: relType,
        },
        defaults: {
          drama_level: Math.min(10, Math.max(0, parseInt(assoc.drama_level) || 0)),
          description: assoc.description || null,
          auto_generated: true,
          direction: 'mutual',
          public_visibility: 'public',
        },
      });
      if (created) linked++;
    } catch (e) {
      console.warn('Auto-link relationship failed:', e.message);
    }
  }
  return linked;
}

// ── GET / ────────────────────────────────────────────────────────────────────
// PUBLIC: the profile list. Anyone who is not an ADMIN gets the public columns only
// (services/publicSocialProfile; character privacy, Evoni, 2026-11-15): the row also holds
// the private reality, secret connections and other production material.
router.get('/', noStoreProtectedReads, optionalAuth, async (req, res) => {
  const db = req.app.locals.db || require('../models');
  if (!require('../services/publicSocialProfile').readsAsAdmin(req)) {
    try {
      return res.json(await require('../services/publicSocialProfile').publicProfileList(db, req.query));
    } catch (err) {
      console.error('[socialProfiles] public list error:', err);
      return res.status(500).json({ error: 'The profiles could not be read.' });
    }
  }
  const { Op } = require('sequelize');
  const { series_id, archetype, status, platform, page, limit, search, sort, feed_layer, content_category, relevance_min, relevance_max, adult_content, celebrity_tier, follow_motivation } = req.query;
  try {
    const where = {};
    if (series_id)  where.series_id  = series_id;
    if (archetype) {
      const vals = archetype.split(',').map(v => v.trim()).filter(Boolean);
      where.archetype = vals.length === 1 ? vals[0] : { [Op.in]: vals };
    }
    if (status)     where.status     = status;
    if (platform) {
      const vals = platform.split(',').map(v => v.trim()).filter(Boolean);
      where.platform = vals.length === 1 ? vals[0] : { [Op.in]: vals };
    }
    if (content_category) {
      const vals = content_category.split(',').map(v => v.trim()).filter(Boolean);
      where.content_category = vals.length === 1 ? vals[0] : { [Op.in]: vals };
    }
    if (relevance_min !== undefined && relevance_min !== '') {
      where.lala_relevance_score = { ...(where.lala_relevance_score || {}), [Op.gte]: parseFloat(relevance_min) };
    }
    if (relevance_max !== undefined && relevance_max !== '') {
      where.lala_relevance_score = { ...(where.lala_relevance_score || {}), [Op.lte]: parseFloat(relevance_max) };
    }
    if (adult_content !== undefined && adult_content !== '') {
      where.adult_content_present = adult_content === 'true';
    }
    if (celebrity_tier) {
      where.celebrity_tier = celebrity_tier;
    }
    if (follow_motivation) {
      where.follow_motivation = follow_motivation;
    }
    // Track crossover IDs for lalaverse feeds (real_world profiles Lala follows)
    let crossoverIds = [];
    if (feed_layer) {
      if (feed_layer === 'lalaverse' && db.SocialProfileFollower) {
        const lalaFollowedIds = await db.SocialProfileFollower.findAll({
          attributes: ['social_profile_id'],
          where: { character_key: 'lala' },
          raw: true,
        }).then(rows => rows.map(r => r.social_profile_id));

        crossoverIds = lalaFollowedIds.length > 0
          ? await db.SocialProfile.findAll({
              attributes: ['id'],
              where: { id: { [Op.in]: lalaFollowedIds }, feed_layer: 'real_world' },
              raw: true,
            }).then(rows => rows.map(r => r.id))
          : [];
      }
    }

    // Build layer + search conditions using Op.and to avoid Op.or conflicts
    const conditions = [];

    // Layer condition (lalaverse includes crossover profiles)
    if (feed_layer) {
      if (crossoverIds.length > 0) {
        conditions.push({
          [Op.or]: [
            { feed_layer: 'lalaverse' },
            { id: { [Op.in]: crossoverIds } },
          ],
        });
      } else {
        where.feed_layer = feed_layer;
      }
    }

    // Search condition (escape LIKE wildcards to prevent pattern manipulation)
    if (search) {
      const escapedSearch = search.replace(/[%_\\]/g, '\\$&');
      conditions.push({
        [Op.or]: [
          { handle: { [Op.iLike]: `%${escapedSearch}%` } },
          { display_name: { [Op.iLike]: `%${escapedSearch}%` } },
        ],
      });
    }

    // Merge conditions into where using Op.and
    if (conditions.length > 0) {
      where[Op.and] = conditions;
    }

    // Sorting
    let order;
    switch (sort) {
      case 'newest':  order = [['created_at', 'DESC']]; break;
      case 'oldest':  order = [['created_at', 'ASC']]; break;
      case 'handle':  order = [['handle', 'ASC']]; break;
      case 'score':   order = [['lala_relevance_score', 'DESC'], ['created_at', 'DESC']]; break;
      default:        order = [['lala_relevance_score', 'DESC'], ['created_at', 'DESC']];
    }

    // Pagination
    const pageNum  = Math.max(1, parseInt(page) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(limit) || 24));
    const offset   = (pageNum - 1) * pageSize;

    // Exclude heavy JSON fields from list query for performance (full data via GET /:id)
    const listAttributes = { exclude: ['full_profile', 'sample_captions', 'sample_comments', 'moment_log', 'book_relevance'] };

    const { count, rows } = await db.SocialProfile.findAndCountAll({
      where,
      order,
      limit: pageSize,
      offset,
      attributes: listAttributes,
      include: db.SocialProfileFollower ? [{
        model: db.SocialProfileFollower,
        as: 'followers',
        attributes: ['character_key', 'character_name', 'influence_type', 'influence_level'],
      }] : [],
    });

    // Count totals by status (unfiltered by status, but respecting layer) for header stats
    // Use only the native layer for cap/stats (crossover profiles don't count against lalaverse cap)
    const baseWhere = {};
    if (series_id)  baseWhere.series_id  = series_id;
    if (feed_layer) baseWhere.feed_layer = feed_layer;
    const statusCounts = await db.SocialProfile.findAll({
      where: baseWhere,
      attributes: [
        'status',
        [db.sequelize.fn('COUNT', db.sequelize.col('id')), 'count'],
      ],
      group: ['status'],
      raw: true,
    });
    const counts = {};
    for (const row of statusCounts) {
      counts[row.status] = parseInt(row.count, 10);
    }

    // Count total crossover profiles (real_world profiles Lala follows), not just current page
    const crossoverCount = crossoverIds.length;

    // Count crossover profiles by status so tab badges match the grid
    const crossoverCounts = {};
    if (crossoverIds.length > 0) {
      const crossoverStatusRows = await db.SocialProfile.findAll({
        where: { id: { [Op.in]: crossoverIds } },
        attributes: [
          'status',
          [db.sequelize.fn('COUNT', db.sequelize.col('id')), 'count'],
        ],
        group: ['status'],
        raw: true,
      });
      for (const row of crossoverStatusRows) {
        crossoverCounts[row.status] = parseInt(row.count, 10);
      }
    }

    const nativeTotal = Object.values(counts).reduce((a, b) => a + b, 0);

    return res.json({
      // Each with registry_character_id, read from its registry entry (C3).
      profiles: await withRegistryLinks(db, rows),
      pagination: {
        page: pageNum,
        limit: pageSize,
        total: count,
        totalPages: Math.ceil(count / pageSize),
      },
      statusCounts: {
        // Native-only counts (for cap display)
        total: nativeTotal,
        generated: counts.generated || 0,
        finalized: counts.finalized || 0,
        crossed: counts.crossed || 0,
        archived: counts.archived || 0,
      },
      // Combined counts including crossovers (for tab badges)
      displayCounts: {
        total: nativeTotal + crossoverCount,
        generated: (counts.generated || 0) + (crossoverCounts.generated || 0),
        finalized: (counts.finalized || 0) + (crossoverCounts.finalized || 0),
        crossed: (counts.crossed || 0) + (crossoverCounts.crossed || 0),
        archived: (counts.archived || 0) + (crossoverCounts.archived || 0),
      },
      crossoverCount,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── Bulk guard helpers ───────────────────────────────────────────────────────
// Bulk handlers act on ids chosen in the Feed (including "select all pages"),
// so each one filters out the locked JustAWoman record server-side.
async function splitLockedIds(db, ids) {
  const { Op } = require('sequelize');
  const profiles = await db.SocialProfile.findAll({
    where: { id: { [Op.in]: ids } },
    attributes: ['id', 'handle', 'status', 'is_justawoman_record'],
  });
  const locked = profiles.filter(isLockedProfile);
  const lockedIds = new Set(locked.map(p => String(p.id)));
  return {
    profiles,
    allowedIds: ids.filter(id => !lockedIds.has(String(id))),
    locked: locked.map(p => ({ id: p.id, handle: p.handle, reason: 'locked' })),
  };
}

// ── POST /bulk/finalize ──────────────────────────────────────────────────────
// Finalize multiple profiles at once
router.post('/bulk/finalize', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  const { ids } = req.body;
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ error: 'ids array required' });
  }
  if (ids.length > 100) {
    return res.status(400).json({ error: 'Maximum 100 profiles per bulk finalize' });
  }
  try {
    const { Op } = require('sequelize');
    const { allowedIds, locked } = await splitLockedIds(db, ids);
    if (allowedIds.length === 0) {
      return res.json({ finalized: 0, skipped: ids.length, total: ids.length, locked });
    }
    const [changed] = await db.SocialProfile.update(
      { status: 'finalized' },
      { where: { id: { [Op.in]: allowedIds }, status: 'generated' } }
    );
    const skipped = ids.length - changed;
    return res.json({ finalized: changed, skipped, total: ids.length, locked });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── POST /bulk/cross ─────────────────────────────────────────────────────────
// Cross (promote) multiple finalized profiles at once
router.post('/bulk/cross', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  const { ids } = req.body;
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ error: 'ids array required' });
  }
  if (ids.length > 100) {
    return res.status(400).json({ error: 'Maximum 100 profiles per bulk cross' });
  }
  try {
    const { Op } = require('sequelize');
    const { allowedIds, locked } = await splitLockedIds(db, ids);
    if (allowedIds.length === 0) {
      return res.json({ crossed: 0, skipped: ids.length, total: ids.length, locked });
    }
    const [changed] = await db.SocialProfile.update(
      { status: 'crossed', world_exists: true, crossed_at: new Date() },
      { where: { id: { [Op.in]: allowedIds }, status: 'finalized' } }
    );
    const skipped = ids.length - changed;
    // Those now crossed came from the feed: each follows Lala, one way
    // (services/pulseFollows; Evoni, 2026-10-19).
    const nowCrossed = await db.SocialProfile.findAll({ where: { id: { [Op.in]: allowedIds }, status: 'crossed' }, attributes: ['id'], raw: true });
    const followedLala = await require('../services/pulseFollows').followLalaFromFeed(db, nowCrossed.map((r) => r.id), { by: req.user?.email || null });
    return res.json({ crossed: changed, skipped, total: ids.length, locked, followed_lala: followedLala });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── POST /bulk/archive ───────────────────────────────────────────────────────
// Archive multiple profiles at once
router.post('/bulk/archive', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  const { ids } = req.body;
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ error: 'ids array required' });
  }
  if (ids.length > 100) {
    return res.status(400).json({ error: 'Maximum 100 profiles per bulk archive' });
  }
  try {
    const { Op } = require('sequelize');
    const { allowedIds, locked } = await splitLockedIds(db, ids);
    if (allowedIds.length === 0) {
      return res.json({ archived: 0, skipped: ids.length, total: ids.length, locked });
    }
    const [changed] = await db.SocialProfile.update(
      { status: 'archived' },
      { where: { id: { [Op.in]: allowedIds }, status: { [Op.ne]: 'archived' } } }
    );
    const skipped = ids.length - changed;
    return res.json({ archived: changed, skipped, total: ids.length, locked });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── POST /bulk/delete ────────────────────────────────────────────────────────
// Delete multiple profiles at once
router.post('/bulk/delete', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  const { ids } = req.body;
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ error: 'ids array required' });
  }
  if (ids.length > 100) {
    return res.status(400).json({ error: 'Maximum 100 profiles per bulk delete' });
  }
  try {
    const { Op } = require('sequelize');
    const { profiles, allowedIds, locked } = await splitLockedIds(db, ids);
    const skipped = [...locked];

    // Crossed profiles are story characters; deleting one strips its registry link.
    const byId = new Map(profiles.map(p => [String(p.id), p]));
    const crossedIds = new Set(
      allowedIds.filter(id => byId.get(String(id))?.status === 'crossed').map(String)
    );
    allowedIds.filter(id => crossedIds.has(String(id))).forEach(id => {
      const p = byId.get(String(id));
      skipped.push({ id: p.id, handle: p.handle, reason: 'crossed' });
    });

    // Delete only sets deleted_at (no cascade fires), but an entangled profile hidden from the Feed would
    // leave story rows pointing at it, so a profile with any is kept.
    const candidates = allowedIds.filter(id => byId.has(String(id)) && !crossedIds.has(String(id)));
    const entangledIds = new Set();
    if (candidates.length) {
      for (const model of [db.CharacterEntanglement, db.EntanglementEvent, db.EntanglementUnfollow]) {
        const rows = await model.findAll({
          where: { profile_id: { [Op.in]: candidates } },
          attributes: ['profile_id'],
        });
        rows.forEach(r => entangledIds.add(String(r.profile_id)));
      }
    }
    candidates.filter(id => entangledIds.has(String(id))).forEach(id => {
      const p = byId.get(String(id));
      skipped.push({ id: p.id, handle: p.handle, reason: 'entangled' });
    });

    const deleteIds = candidates.filter(id => !entangledIds.has(String(id)));
    if (deleteIds.length) {
      await db.SocialProfile.destroy({ where: { id: { [Op.in]: deleteIds } } });
    }
    return res.json({ deleted: deleteIds, skipped });
  } catch (err) {
    console.error('POST /bulk/delete failed:', err);
    return res.status(500).json({ error: err.message });
  }
});

// ── GET /export ──────────────────────────────────────────────────────────
// Export profiles as JSON or CSV (must be before /:id to avoid route conflict)
router.get('/export', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  const { format, feed_layer, status } = req.query;
  try {
    const where = {};
    if (feed_layer) where.feed_layer = feed_layer;
    if (status) where.status = status;

    const profiles = await db.SocialProfile.findAll({ where, order: [['created_at', 'DESC']] });

    if (format === 'csv') {
      const headers = ['handle', 'platform', 'display_name', 'archetype', 'follower_tier', 'follower_count_approx', 'content_category', 'geographic_base', 'age_range', 'current_trajectory', 'lala_relevance_score', 'status', 'feed_layer'];
      const csvRows = [headers.join(',')];
      for (const p of profiles) {
        csvRows.push(headers.map(h => {
          const val = p[h] ?? '';
          return `"${String(val).replace(/"/g, '""')}"`;
        }).join(','));
      }
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="feed-profiles.csv"');
      return res.send(csvRows.join('\n'));
    }

    return res.json({ profiles, count: profiles.length });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// NOTE: GET /:id moved to end of file — must come after all named single-segment
// routes (GET /network, GET /templates, etc.) to avoid shadowing them.

// ── GET /:id/followers ───────────────────────────────────────────────────────
// ADMIN: production material (character privacy, Evoni, 2026-11-15); not every signed-in account's to read.
router.get('/:id/followers', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  if (!db.SocialProfileFollower) return res.json({ followers: [] });
  try {
    const followers = await db.SocialProfileFollower.findAll({
      where: { social_profile_id: req.params.id },
      order: [['influence_level', 'DESC']],
    });
    return res.json({ followers });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── POST /:id/followers ──────────────────────────────────────────────────────
// Add or update a character following this profile
router.post('/:id/followers', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  const { character_key, character_name, follow_context, emotional_reaction, influence_type, influence_level } = req.body;
  if (!character_key || !character_name) {
    return res.status(400).json({ error: 'character_key and character_name required' });
  }
  try {
    const profile = await db.SocialProfile.findByPk(req.params.id);
    if (!profile) return res.status(404).json({ error: 'Profile not found' });

    if (!db.SocialProfileFollower) return res.status(501).json({ error: 'SocialProfileFollower model not available' });
    const [follower, created] = await db.SocialProfileFollower.findOrCreate({
      where: { social_profile_id: profile.id, character_key },
      defaults: { character_name, follow_context, emotional_reaction, influence_type, influence_level: influence_level || 5 },
    });
    if (!created) {
      await follower.update({ character_name, follow_context, emotional_reaction, influence_type, influence_level: influence_level || follower.influence_level });
    }
    return res.json({ follower, created });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── DELETE /:id/followers/:characterKey ───────────────────────────────────────
// Remove a character from following this profile
router.delete('/:id/followers/:characterKey', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  if (!db.SocialProfileFollower) return res.status(501).json({ error: 'SocialProfileFollower model not available' });
  try {
    const count = await db.SocialProfileFollower.destroy({
      where: { social_profile_id: req.params.id, character_key: req.params.characterKey },
    });
    return res.json({ removed: count > 0 });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── POST /:id/finalize ──────────────────────────────────────────────────────
router.post('/:id/finalize', requireAuth, authorize(['ADMIN']), guardJustAWomanRecord, async (req, res) => {
  const db = req.app.locals.db || require('../models');
  try {
    const profile = await db.SocialProfile.findByPk(req.params.id);
    if (!profile) return res.status(404).json({ error: 'Not found' });
    await profile.update({ status: 'finalized' });
    return res.json({ profile });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── POST /:id/cross ─────────────────────────────────────────────────────────
// Promotes a social profile into a world character — auto-creates RegistryCharacter

/**
 * The crossing itself, in one transaction (Task #3209): the profile's
 * character is made, linked or restored, and the profile marked crossed,
 * together, or neither happens. Resolves { refused: { status, body } } when
 * nothing changed, else { profile, registryCharacter, alreadyCrossed,
 * restored }.
 */
async function crossProfile(db, profileId, { crossing_note, registry_id, show_id }) {
  const { Op } = require('sequelize');
  return db.sequelize.transaction(async (transaction) => {
    // Locked, so two Crosses of one profile run one after the other.
    const profile = await db.SocialProfile.findByPk(profileId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!profile) return { refused: { status: 404, body: { error: 'Not found' } } };
    // A profile crossed before Cross made characters (finding 6b) has no
    // character: Cross makes it now. Only a crossed profile with a live
    // character is done. One whose character was archived reads "No character
    // yet" (the link skips archived characters) and is crossed again.
    const alreadyCrossed = profile.status === 'crossed';
    let registryCharacter = await linkedCharacter(db, profile.id);
    if (alreadyCrossed && registryCharacter) {
      return { refused: { status: 409, body: { error: 'Already crossed into world.' } } };
    }

    // An archived character linked to this profile comes back. Archiving is a
    // soft delete that keeps everything written about them, so it is restored,
    // as the Cast page's Restore does (POST /cast/characters/:id/restore),
    // rather than replaced by a new one.
    let restored = false;
    if (!registryCharacter && db.RegistryCharacter) {
      const archived = await db.RegistryCharacter.findOne({
        where: { feed_profile_id: profile.id, deleted_at: { [Op.ne]: null } },
        paranoid: false,
        order: [['updated_at', 'DESC']],
        transaction,
      });
      if (archived) {
        await archived.restore({ transaction });
        registryCharacter = archived;
        restored = true;
      }
    }

    // Auto-create registry character from social profile, in the registry
    // named, else the show's newest registry, else the newest registry. The
    // guard used to require registry_id, which the page never sends, so no
    // Cross ever made a character (wiring map §6 finding 6b, fix-list item 7,
    // docs/reads/2026-10-06-lalaverse-wiring-map.md). The link is the
    // registry entry's feed_profile_id (ruling C3; utils/registryLink): a
    // profile already linked keeps its character.
    let registryNote = null;
    if (!registryCharacter) {
      const newest = { order: [['created_at', 'DESC']], transaction };
      // show_id is a UUID column; anything else is ignored, not a 500.
      const showId = typeof show_id === 'string' && /^[0-9a-f-]{36}$/i.test(show_id) ? show_id : null;
      const targetRegistry = !db.CharacterRegistry ? null
        : registry_id
        || (showId && (await db.CharacterRegistry.findOne({ where: { show_id: showId }, ...newest }))?.id)
        || (await db.CharacterRegistry.findOne(newest))?.id
        || null;

      if (!targetRegistry || !db.RegistryCharacter) {
        registryNote = 'No character registry to add this profile to yet.';
      } else {
        const charKey = profile.handle.replace(/^@/, '').toLowerCase().replace(/[^a-z0-9_]/g, '_');
        // (registry_id, character_key) is unique, archived rows included: a
        // character already under this key, live or archived, is the same
        // person unless another profile holds it.
        const existing = await db.RegistryCharacter.findOne({
          where: { registry_id: targetRegistry, character_key: charKey }, paranoid: false, transaction,
        });
        if (existing && existing.feed_profile_id && String(existing.feed_profile_id) !== String(profile.id)) {
          registryNote = `The registry already has a character "${charKey}" linked to another profile; none was created.`;
        } else if (existing) {
          if (existing.isSoftDeleted()) {
            await existing.restore({ transaction });
            restored = true;
          }
          registryCharacter = await existing.update({ feed_profile_id: profile.id }, { transaction });
        } else registryCharacter = await db.RegistryCharacter.create({
          registry_id: targetRegistry,
          character_key: charKey,
          feed_profile_id: profile.id,
          display_name: profile.display_name || profile.handle,
          // Their real name (the feed profile's creator_name) comes with them;
          // display_name stays the name they go by on the feed.
          selected_name: profile.creator_name || null,
          world: profile.feed_layer === 'lalaverse' ? 'lalaverse' : 'book-1',
          social_presence: true,
          icon: '📱',
          role_type: 'pressure',
          status: 'accepted',
          writer_notes: crossedWriterNotes(profile),
          description: `${isPulseLayer(profile.feed_layer) ? 'Creator on The Pulse' : `Social media creator (${platformLabel(profile.platform)})`}. ${profile.content_persona || ''}`.trim(),
          personality: profile.real_signal || null,
          // Made from the feed (registry_characters has no metadata column, so
          // the old metadata.source was dropped; Evoni, 2026-10-19).
          created_from: 'feed_cross',
        }, { transaction });
      }
    }

    // No character, no crossing: the profile stays as it was and the reason
    // goes back, so Cross can be tried again once it is resolved.
    if (!registryCharacter) {
      return {
        refused: {
          status: 422,
          body: { error: registryNote, registry_note: registryNote, crossed: false, profile, code: 'NO_CHARACTER_CREATED' },
        },
      };
    }

    await profile.update({
      status: 'crossed',
      world_exists: true,
      crossed_at: new Date(),
      crossing_trigger: crossing_note || profile.crossing_trigger,
    }, { transaction });

    return { profile, registryCharacter, alreadyCrossed, restored };
  });
}

router.post('/:id/cross', requireAuth, authorize(['ADMIN']), guardJustAWomanRecord, async (req, res) => {
  const db = req.app.locals.db || require('../models');
  const { crossing_note } = req.body;
  try {
    const crossed = await crossProfile(db, req.params.id, req.body);
    if (crossed.refused) return res.status(crossed.refused.status).json(crossed.refused.body);
    const { profile, registryCharacter, alreadyCrossed, restored } = crossed;

    // Someone who came from the feed follows Lala, one way (services/pulseFollows;
    // Evoni, 2026-10-19). Never fails the crossing.
    const followedLala = await require('../services/pulseFollows').followLalaFromFeed(db, [profile.id], { by: req.user?.email || null });

    // Log the crossing as a world timeline event (once: a profile crossed
    // before, now only given its character, already has one).
    if (!alreadyCrossed) try {
      await db.WorldTimelineEvent.create({
        event_name: `${profile.display_name || profile.handle} crosses into the story world`,
        event_description: `Creator ${profile.handle} (${platformLabel(profile.platform)}) enters the story via: ${profile.crossing_mechanism || 'direct encounter'}. Trigger: ${crossing_note || profile.crossing_trigger || 'story need'}`,
        event_type: 'character',
        impact_level: profile.lala_relevance_score >= 7 ? 'major' : 'moderate',
        characters_involved: [registryCharacter.id],
      });
    } catch { /* WorldTimelineEvent table may not exist yet */ }

    // Sync social intelligence into registry character
    let syncResult = null;
    try {
      const registrySync = require('../services/registrySyncService');
      const refreshed = await db.SocialProfile.findByPk(profile.id);
      syncResult = await registrySync.syncProfileToRegistry(refreshed, db);
      console.log(`[Cross] Registry sync: ${syncResult.synced ? 'OK' : syncResult.reason}`);
    } catch (syncErr) {
      console.warn('[Cross] Registry sync failed (non-blocking):', syncErr.message);
    }

    return res.json({
      profile,
      registry_character: registryCharacter,
      registry_note: null,
      restored,
      crossed: true,
      followed_lala: followedLala,
      social_leverage: syncResult?.socialLeverage || null,
    });
  } catch (err) {
    console.error('[Cross] POST /:id/cross failed:', err);
    return res.status(500).json({ error: err.message });
  }
});

/**
 * "Also known as" as saved (Evoni, 2026-10-23): a list of names, or one
 * string with commas between them; each trimmed, at most 60 characters,
 * each once (case aside), at most 12. Anything else is no names.
 */
function cleanAliases(value) {
  const list = Array.isArray(value) ? value : (typeof value === 'string' ? value.split(',') : []);
  const out = [];
  for (const v of list) {
    const name = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 60).trim() : '';
    if (name && !out.some((o) => o.toLowerCase() === name.toLowerCase())) out.push(name);
  }
  return out.slice(0, 12);
}

// ── PUT /:id ─────────────────────────────────────────────────────────────────
// Update editable fields on a profile
// ADMIN only (Evoni, 2026-10-19: this whole part of the site is admin only; the profile audit).
router.put('/:id', requireAuth, authorize(['ADMIN']), guardJustAWomanRecord, async (req, res) => {
  const db = req.app.locals.db || require('../models');
  try {
    const profile = await db.SocialProfile.findByPk(req.params.id);
    if (!profile) return res.status(404).json({ error: 'Not found' });
    if (await refuseTakenRename(db, profile, req.body, res)) return;

    const allowed = [
      'handle', 'platform', 'vibe_sentence', 'display_name', 'creator_name',
      'content_persona', 'real_signal', 'posting_voice', 'comment_energy',
      'parasocial_function', 'emotional_activation', 'watch_reason',
      'what_it_costs_her', 'current_trajectory', 'trajectory_detail',
      'pinned_post', 'lala_relevance_score', 'lala_relevance_reason',
      'adult_content_present', 'adult_content_type', 'adult_content_framing',
      'crossing_trigger', 'crossing_mechanism', 'archetype',
      'follower_count_approx', 'sample_captions', 'sample_comments',
      'book_relevance', 'status', 'current_state',
      'platform_presences', 'public_persona', 'private_reality',
      'front_platform', 'real_platform', 'celebrity_tier',
      'primary_income_source', 'income_breakdown', 'monthly_earnings_range',
      'clout_score', 'drama_magnet', 'secret_connections', 'rebrand_history',
      'follow_motivation', 'follow_emotion', 'follow_trigger', 'event_excitement',
      'lifestyle_claim', 'lifestyle_reality', 'lifestyle_gap',
      'beauty_factor', 'beauty_description', 'aesthetic_power',
    ];
    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }
    if (req.body.aliases !== undefined) updates.aliases = cleanAliases(req.body.aliases);

    await profile.update(updates);

    // Live sync to the registry character, when one is linked (the sync
    // reads the registry entry's link itself; ruling C3).
    try {
      const registrySync = require('../services/registrySyncService');
      await registrySync.syncProfileToRegistry(await db.SocialProfile.findByPk(profile.id), db);
    } catch { /* non-blocking */ }

    return res.json({ profile });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// PATCH /:id — partial update (same logic as PUT, supports frontend PATCH calls)
// ADMIN only (Evoni, 2026-10-19: this whole part of the site is admin only; the profile audit).
router.patch('/:id', requireAuth, authorize(['ADMIN']), guardJustAWomanRecord, async (req, res) => {
  const db = req.app.locals.db || require('../models');
  try {
    const profile = await db.SocialProfile.findByPk(req.params.id);
    if (!profile) return res.status(404).json({ error: 'Not found' });
    if (await refuseTakenRename(db, profile, req.body, res)) return;

    const allowed = [
      'handle', 'platform', 'vibe_sentence', 'display_name', 'creator_name',
      'content_persona', 'real_signal', 'posting_voice', 'comment_energy',
      'parasocial_function', 'emotional_activation', 'watch_reason',
      'what_it_costs_her', 'current_trajectory', 'trajectory_detail',
      'pinned_post', 'lala_relevance_score', 'lala_relevance_reason',
      'adult_content_present', 'adult_content_type', 'adult_content_framing',
      'crossing_trigger', 'crossing_mechanism', 'archetype',
      'follower_count_approx', 'sample_captions', 'sample_comments',
      'book_relevance', 'status', 'current_state',
      'platform_presences', 'public_persona', 'private_reality',
      'front_platform', 'real_platform', 'celebrity_tier',
      'primary_income_source', 'income_breakdown', 'monthly_earnings_range',
      'clout_score', 'drama_magnet', 'secret_connections', 'rebrand_history',
      'follow_motivation', 'follow_emotion', 'follow_trigger', 'event_excitement',
      'lifestyle_claim', 'lifestyle_reality', 'lifestyle_gap',
      'beauty_factor', 'beauty_description', 'aesthetic_power',
    ];
    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }
    if (req.body.aliases !== undefined) updates.aliases = cleanAliases(req.body.aliases);

    await profile.update(updates);

    // Live sync to the registry, when linked (the sync reads the link; C3)
    try {
      const registrySync = require('../services/registrySyncService');
      await registrySync.syncProfileToRegistry(await db.SocialProfile.findByPk(profile.id), db);
    } catch { /* non-blocking */ }

    return res.json({ profile });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── POST /:id/regenerate ──────────────────────────────────────────────────
// Re-generate a profile using the same handle/platform/vibe (or overrides)
router.post('/:id/regenerate', requireAuth, authorize(['ADMIN']), aiRateLimiter, guardJustAWomanRecord, async (req, res) => {
  if (!checkRateLimit(req, res)) return;
  const db = req.app.locals.db || require('../models');
  let attempted = null;
  try {
    const profile = await db.SocialProfile.findByPk(req.params.id);
    if (!profile) return res.status(404).json({ error: 'Not found' });

    const handle = req.body.handle || profile.handle;
    // A LalaVerse profile is on The Pulse, whatever the request says.
    const platform = isPulseLayer(profile.feed_layer) ? PULSE : (req.body.platform || profile.platform);
    const vibe_sentence = req.body.vibe_sentence || profile.vibe_sentence;
    const character_context = req.body.character_context || null;
    const advanced_context = req.body.advanced_context || null;

    const layer = profile.feed_layer || 'real_world';
    let prompt = buildGenerationPrompt(handle, platform, vibe_sentence, character_context, advanced_context, layer);
    // An old city reads as its DREAM city (utils/feedCities).
    const lalaCity = layer === 'lalaverse' ? feedCity(profile.city) : null;
    if (lalaCity) {
      prompt += `\n\nLALAVERSE CONTEXT:
This creator lives in ${lalaCity.replace(/_/g, ' ')} — ${(await cityCultures(db))[lalaCity] || ''}
Generate a profile that feels native to that city's creator culture.${await profileWorldBlock(db, lalaCity)}
Lala's relationship to this creator: ${profile.lala_relationship || 'mutual_unaware'}.
Career position relative to Lala: ${profile.career_pressure || 'level'}.`;
    }
    // The Society archetype (fix-list item 26): a profile keeps the one it
    // has; a LalaVerse profile made before gets the one that fits it best.
    const societyList = layer === 'lalaverse' ? await loadSocietyArchetypes(db) : [];
    const keptSociety = layer === 'lalaverse' && profile.society_archetype
      ? (matchSocietyArchetype(societyList, profile.society_archetype) || { name: profile.society_archetype })
      : null;
    prompt += keptSociety
      ? societyArchetypeLine(keptSociety)
      : societyArchetypeMenu(societyList, societyList.length ? await societyArchetypeCounts(db) : null);
    const brain = layer === 'lalaverse'
      ? await loadBrainContext(db, { showId: profile.show_id || null, label: 'SocialProfiles' })
      : { block: null, ids: [] };
    if (brain.block) prompt += `\n${brain.block}`;
    // Their character file (services/characterFile): the facts the regenerated
    // profile states (a decided follower count is kept), and the registry
    // character's type, inner life, people and events it grows from.
    const { isDecided, agreeingFollowers } = require('../services/characterFacts');
    const { facts, block: factsBlock } = await require('../services/characterFile').characterFilePrompt(db, { feedProfile: profile });
    if (factsBlock) {
      prompt += `\n\n${factsBlock}${isDecided(facts, 'followers') ? `\nfollower_count_approx is "${facts.followers.label}".` : ''}`;
    }

    const response = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 6000,
      messages: [{ role: 'user', content: prompt }],
    });
    await recordRuleUse(db.sequelize, brain.ids, 'SocialProfiles');

    const rawText = response?.content?.[0]?.text;
    if (!rawText) {
      return res.status(500).json({ error: 'AI returned empty response. Try again.' });
    }

    let generated;
    try {
      generated = JSON.parse(rawText.replace(/```json|```/g, '').trim());
    } catch {
      return res.status(500).json({ error: 'Regeneration failed to parse. Try again.' });
    }

    // A decided follower count is the facts', whatever the answer says.
    if (isDecided(facts, 'followers')) {
      generated.follower_count_approx = facts.followers.label;
      generated.follower_tier = require('../services/pulseAudience').tierFor(facts.followers.count).key;
    } else if ((facts?.undecided || []).includes('followers')) {
      // Not decided yet: the answer's count is not taken as canon; what was there stays.
      generated.follower_count_approx = profile.follower_count_approx;
      generated.follower_tier = profile.follower_tier;
    } else {
      // No fact: the answer's count and tier at least agree with each other (step 5c).
      agreeingFollowers(generated, sanitizeEnum(generated.follower_tier, VALID_FOLLOWER_TIERS, 'mid'));
    }

    // Sanitize ENUM fields to prevent DB insert failures from AI variations
    const safeFollowerTier = sanitizeEnum(generated.follower_tier, VALID_FOLLOWER_TIERS, 'mid');
    const safeArchetype = sanitizeEnum(generated.archetype, VALID_ARCHETYPES, 'polished_curator');
    const safeTrajectory = sanitizeEnum(generated.current_trajectory, VALID_TRAJECTORIES, 'rising');
    const society = keptSociety || (layer === 'lalaverse'
      ? (matchSocietyArchetype(societyList, generated.society_archetype) || await assignSocietyArchetype(db, societyList))
      : null);

    // Every string fitted to its column before the write (Task #1844)
    const { fitted: updateRecord, truncated } = fitRecordToModel(db.SocialProfile, {
      vibe_sentence,
      full_profile: generated,
      generation_model: 'claude-sonnet-4-6',
      display_name: generated.display_name,
      follower_tier: safeFollowerTier,
      follower_count_approx: generated.follower_count_approx,
      content_category: generated.content_category,
      archetype: safeArchetype,
      society_archetype: society ? society.name : (profile.society_archetype || null),
      content_persona: generated.content_persona,
      real_signal: generated.real_signal,
      posting_voice: generated.posting_voice,
      comment_energy: generated.comment_energy,
      adult_content_present: generated.adult_content_present || false,
      adult_content_type: generated.adult_content_type,
      adult_content_framing: generated.adult_content_framing,
      parasocial_function: generated.parasocial_function,
      emotional_activation: generated.emotional_activation,
      watch_reason: generated.watch_reason,
      what_it_costs_her: generated.what_it_costs_her,
      current_trajectory: safeTrajectory,
      trajectory_detail: generated.trajectory_detail,
      moment_log: generated.moment_log || [],
      sample_captions: generated.sample_captions || [],
      sample_comments: generated.sample_comments || [],
      pinned_post: generated.pinned_post,
      lala_relevance_score: generated.lala_relevance_score || 0,
      lala_relevance_reason: generated.lala_relevance_reason,
      book_relevance: generated.book_relevance || [],
      crossing_trigger: generated.crossing_trigger,
      crossing_mechanism: generated.crossing_mechanism,
      post_frequency: generated.post_frequency,
      engagement_rate: generated.engagement_rate,
      platform_metrics: generated.platform_metrics || {},
      geographic_base: generated.geographic_base,
      geographic_cluster: generated.geographic_cluster,
      age_range: generated.age_range,
      relationship_status: generated.relationship_status,
      known_associates: generated.known_associates || [],
      revenue_streams: generated.revenue_streams || [],
      brand_partnerships: generated.brand_partnerships || [],
      audience_demographics: generated.audience_demographics || {},
      aesthetic_dna: generated.aesthetic_dna || {},
      controversy_history: generated.controversy_history || [],
      collab_style: generated.collab_style,
      influencer_tier_detail: generated.influencer_tier_detail,
    });
    warnTruncated('regenerate', truncated);
    attempted = updateRecord;
    await profile.update(updateRecord);

    const fullProfile = await db.SocialProfile.findByPk(profile.id, {
      include: db.SocialProfileFollower ? [{ model: db.SocialProfileFollower, as: 'followers' }] : [],
    });

    return res.json({ profile: fullProfile || profile, regenerated: true });
  } catch (err) {
    console.error('Social profile regeneration error:', err);
    logValueTooLong('regenerate', err, db.SocialProfile, attempted);
    return res.status(500).json({ error: err.message });
  }
});

// ── POST /:id/crossing-preview ───────────────────────────────────────────
// Preview what the crossing would create without actually creating it
router.post('/:id/crossing-preview', requireAuth, async (req, res) => {
  const db = req.app.locals.db || require('../models');
  try {
    const profile = await db.SocialProfile.findByPk(req.params.id);
    if (!profile) return res.status(404).json({ error: 'Not found' });
    if (profile.status === 'crossed') return res.status(409).json({ error: 'Already crossed.' });

    const charKey = profile.handle.replace(/^@/, '').toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const preview = {
      character_key: charKey,
      display_name: profile.display_name || profile.handle,
      icon: '\uD83D\uDCF1',
      role_type: 'pressure',
      status: 'accepted',
      writer_notes: crossedWriterNotes(profile),
      description: `${isPulseLayer(profile.feed_layer) ? 'Creator on The Pulse' : `Social media creator (${platformLabel(profile.platform)})`}. ${profile.content_persona || ''}`.trim(),
      personality: profile.real_signal || null,
      metadata: {
        source: 'social_profile_crossing',
        social_profile_id: profile.id,
        platform: profile.platform,
        archetype: profile.archetype,
        follower_tier: profile.follower_tier,
      },
      timeline_event: {
        event_name: `${profile.display_name || profile.handle} crosses into the story world`,
        event_description: `Creator ${profile.handle} (${platformLabel(profile.platform)}) enters the story via: ${profile.crossing_mechanism || 'direct encounter'}. Trigger: ${profile.crossing_trigger || 'story need'}`,
        impact_level: profile.lala_relevance_score >= 7 ? 'major' : 'moderate',
      },
    };

    return res.json({ preview, profile_id: profile.id });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── DELETE /:id ──────────────────────────────────────────────────────────────
// Soft-delete a profile: SocialProfile is paranoid, so destroy() sets deleted_at. Restorable by clearing it.
router.delete('/:id', requireAuth, authorize(['ADMIN']), guardJustAWomanRecord, async (req, res) => {
  const db = req.app.locals.db || require('../models');
  try {
    const profile = await db.SocialProfile.findByPk(req.params.id);
    if (!profile) return res.status(404).json({ error: 'Not found' });
    await profile.destroy();
    return res.json({ deleted: true, id: req.params.id });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── POST /:id/add-moment ─────────────────────────────────────────────────────
// Add a new encounter moment to the moment log
router.post('/:id/add-moment', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  try {
    const profile = await db.SocialProfile.findByPk(req.params.id);
    if (!profile) return res.status(404).json({ error: 'Not found' });
    if (!req.body.moment || typeof req.body.moment !== 'object') {
      return res.status(400).json({ error: 'moment object is required' });
    }
    const moments = [...(profile.moment_log || []), req.body.moment];
    await profile.update({ moment_log: moments });
    return res.json({ profile });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── GET /:id/scene-context ───────────────────────────────────────────────────
// Returns formatted profile for story engine injection.
// IMPORTANT: Only voice-safe fields are included. Author-knowledge fields
// (from full_profile JSONB: blind_spot, actual_narrative, foreclosed_*,
// justawoman_mirror, mirror_proposed_by_amber) are withheld here.
// Those fields are available only to the evaluation agent via storyEvaluationRoutes.
// See DEV-030: author-knowledge injection split.
router.get('/:id/scene-context', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  try {
    const p = await db.SocialProfile.findByPk(req.params.id);
    if (!p) return res.status(404).json({ error: 'Not found' });

    // Voice-safe formatted context (no author-knowledge fields)
    const context = `
SOCIAL PROFILE: ${p.handle} (${platformLabel(p.platform)})
Display name: ${p.display_name} · ${p.follower_count_approx} followers · ${p.content_category}
Archetype: ${p.archetype}

CONTENT PERSONA: ${p.content_persona}
REAL SIGNAL: ${p.real_signal}
POSTING VOICE: ${p.posting_voice}
${p.adult_content_present ? `\nADULT CONTENT: ${p.adult_content_type}\nFRAMING: ${p.adult_content_framing}` : ''}

PARASOCIAL FUNCTION (what this creator does to the protagonist):
${p.parasocial_function}
Emotional activation: ${p.emotional_activation}
Why she watches: ${p.watch_reason}
What it costs her: ${p.what_it_costs_her}

CURRENT TRAJECTORY: ${p.current_trajectory} — ${p.trajectory_detail}

PINNED POST: ${p.pinned_post}

SAMPLE CAPTIONS:
${(p.sample_captions || []).map((c, i) => `${i + 1}. ${c}`).join('\n')}
    `.trim();

    // Return voice-safe profile subset — strip author-knowledge and raw JSONB
    const voiceProfile = {
      id: p.id,
      handle: p.handle,
      platform: p.platform,
      display_name: p.display_name,
      follower_tier: p.follower_tier,
      follower_count_approx: p.follower_count_approx,
      content_category: p.content_category,
      archetype: p.archetype,
      content_persona: p.content_persona,
      real_signal: p.real_signal,
      posting_voice: p.posting_voice,
      comment_energy: p.comment_energy,
      adult_content_present: p.adult_content_present,
      adult_content_type: p.adult_content_type,
      adult_content_framing: p.adult_content_framing,
      parasocial_function: p.parasocial_function,
      emotional_activation: p.emotional_activation,
      watch_reason: p.watch_reason,
      what_it_costs_her: p.what_it_costs_her,
      current_trajectory: p.current_trajectory,
      trajectory_detail: p.trajectory_detail,
      sample_captions: p.sample_captions,
      pinned_post: p.pinned_post,
      current_state: p.current_state,
      geographic_base: p.geographic_base,
      aesthetic_dna: p.aesthetic_dna,
      collab_style: p.collab_style,
    };

    return res.json({ context, profile: voiceProfile });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// ── FOLLOW ENGINE ROUTES ─────────────────────────────────────────────────────
// ══════════════════════════════════════════════════════════════════════════════

// ── GET /follow-engine/evaluate/:id — evaluate follow probability for a profile ─
router.get('/follow-engine/evaluate/:id', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  try {
    const profile = await db.SocialProfile.findByPk(parseInt(req.params.id));
    if (!profile) return res.status(404).json({ error: 'Profile not found' });

    const profileData = {
      ...profile.dataValues,
      ...(profile.full_profile || {}),
    };

    const evaluations = {};
    for (const charKey of Object.keys(CHARACTER_FOLLOW_PROFILES)) {
      evaluations[charKey] = computeFollowScore(charKey, profileData);
    }
    // Also evaluate dynamic DB profiles
    if (db.CharacterFollowProfile) {
      try {
        const dbProfiles = await db.CharacterFollowProfile.findAll();
        for (const dbp of dbProfiles) {
          if (CHARACTER_FOLLOW_PROFILES[dbp.character_key]) continue;
          const dynProfile = {
            category_affinity: dbp.category_affinity || {},
            archetype_affinity: dbp.archetype_affinity || {},
            motivation_weights: dbp.motivation_weights || {},
            drama_bonus: dbp.drama_bonus || 0,
            adult_penalty: dbp.adult_penalty || 0,
            same_platform_bonus: dbp.same_platform_bonus || {},
            follower_tier_affinity: dbp.follower_tier_affinity || {},
            base_follow_threshold: dbp.base_follow_threshold ?? 0.45,
          };
          evaluations[dbp.character_key] = computeFollowScore(dbp.character_key, profileData, dynProfile);
        }
      } catch (e) { /* CharacterFollowProfile table may not exist yet */ }
    }

    return res.json({ profile_id: profile.id, handle: profile.handle, evaluations });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── POST /follow-engine/run — re-evaluate and auto-follow for ALL existing profiles ─
router.post('/follow-engine/run', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  if (!db.SocialProfileFollower) return res.status(404).json({ error: 'Follower model not available' });

  try {
    const { dry_run } = req.body; // If true, evaluate but don't create follows
    const profiles = await db.SocialProfile.findAll({
      attributes: ['id', 'handle', 'platform', 'archetype', 'content_category', 'follower_tier',
        'content_persona', 'lala_relevance_score', 'adult_content_present', 'current_trajectory',
        'geographic_base', 'geographic_cluster', 'controversy_history', 'known_associates', 'full_profile'],
    });

    const results = { total_profiles: profiles.length, follows_created: 0, follows_skipped: 0, details: [] };

    for (const profile of profiles) {
      const profileData = {
        ...profile.dataValues,
        ...(profile.full_profile || {}),
      };

      if (dry_run) {
        // Evaluate hardcoded + dynamic profiles
        const evals = {};
        for (const charKey of Object.keys(CHARACTER_FOLLOW_PROFILES)) {
          evals[charKey] = computeFollowScore(charKey, profileData);
        }
        // Also evaluate dynamic DB profiles
        if (db.CharacterFollowProfile) {
          try {
            const dbProfiles = await db.CharacterFollowProfile.findAll();
            for (const dbp of dbProfiles) {
              if (CHARACTER_FOLLOW_PROFILES[dbp.character_key]) continue;
              const dynProfile = {
                category_affinity: dbp.category_affinity || {},
                archetype_affinity: dbp.archetype_affinity || {},
                motivation_weights: dbp.motivation_weights || {},
                drama_bonus: dbp.drama_bonus || 0,
                adult_penalty: dbp.adult_penalty || 0,
                same_platform_bonus: dbp.same_platform_bonus || {},
                follower_tier_affinity: dbp.follower_tier_affinity || {},
                base_follow_threshold: dbp.base_follow_threshold ?? 0.45,
              };
              evals[dbp.character_key] = computeFollowScore(dbp.character_key, profileData, dynProfile);
            }
          } catch (e) { /* CharacterFollowProfile table may not exist yet */ }
        }
        results.details.push({ profile_id: profile.id, handle: profile.handle, evaluations: evals });
      } else {
        const followResults = await autoAssignAllFollowers(db, profile.id, profileData);
        const created = followResults.filter(r => r.followed && r.created).length;
        const skipped = followResults.filter(r => !r.followed).length;
        results.follows_created += created;
        results.follows_skipped += skipped;
        results.details.push({ profile_id: profile.id, handle: profile.handle, results: followResults });
      }
    }

    return res.json(results);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── GET /follow-engine/stats — follow analytics summary ─────────────────────
router.get('/follow-engine/stats', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  if (!db.SocialProfileFollower) return res.json({ stats: {} });
  const { fn, col } = require('sequelize');

  try {
    // Total follows per character
    const charFollows = await db.SocialProfileFollower.findAll({
      attributes: ['character_key', [fn('COUNT', '*'), 'count']],
      group: ['character_key'],
      raw: true,
    });

    // Follows by motivation
    const motivationBreakdown = await db.SocialProfileFollower.findAll({
      attributes: ['character_key', 'follow_motivation', [fn('COUNT', '*'), 'count']],
      where: { follow_motivation: { [require('sequelize').Op.ne]: null } },
      group: ['character_key', 'follow_motivation'],
      raw: true,
    });

    // Follows by influence type
    const influenceBreakdown = await db.SocialProfileFollower.findAll({
      attributes: ['character_key', 'influence_type', [fn('COUNT', '*'), 'count']],
      where: { influence_type: { [require('sequelize').Op.ne]: null } },
      group: ['character_key', 'influence_type'],
      raw: true,
    });

    // Avg influence level per character
    const avgInfluence = await db.SocialProfileFollower.findAll({
      attributes: ['character_key', [fn('AVG', col('influence_level')), 'avg_influence']],
      group: ['character_key'],
      raw: true,
    });

    // Total profiles vs followed profiles
    const totalProfiles = await db.SocialProfile.count();
    const followedProfiles = await db.SocialProfileFollower.count({
      distinct: true,
      col: 'social_profile_id',
    });

    // Merge hardcoded + dynamic profiles for the response
    const characterProfilesMap = Object.fromEntries(
      Object.entries(CHARACTER_FOLLOW_PROFILES).map(([k, v]) => [k, {
        name: v.name,
        threshold: v.base_follow_threshold,
        source: 'hardcoded',
        top_categories: Object.entries(v.category_affinity)
          .sort((a, b) => b[1] - a[1]).slice(0, 5).map(([cat, w]) => ({ category: cat, weight: w })),
        top_archetypes: Object.entries(v.archetype_affinity)
          .sort((a, b) => b[1] - a[1]).slice(0, 5).map(([arch, w]) => ({ archetype: arch, weight: w })),
      }])
    );

    // Add dynamic profiles from DB
    if (db.CharacterFollowProfile) {
      try {
        const dbProfiles = await db.CharacterFollowProfile.findAll();
        for (const dbp of dbProfiles) {
          if (characterProfilesMap[dbp.character_key]) continue; // skip hardcoded dupes
          characterProfilesMap[dbp.character_key] = {
            name: dbp.character_name,
            threshold: dbp.base_follow_threshold,
            source: 'dynamic',
            consumption_style: dbp.consumption_style,
            has_social_presence: dbp.has_social_presence,
            top_categories: Object.entries(dbp.category_affinity || {})
              .sort((a, b) => b[1] - a[1]).slice(0, 5).map(([cat, w]) => ({ category: cat, weight: w })),
            top_archetypes: Object.entries(dbp.archetype_affinity || {})
              .sort((a, b) => b[1] - a[1]).slice(0, 5).map(([arch, w]) => ({ archetype: arch, weight: w })),
          };
        }
      } catch (e) { /* CharacterFollowProfile table may not exist yet */ }
    }

    return res.json({
      total_profiles: totalProfiles,
      followed_profiles: followedProfiles,
      unfollowed_profiles: totalProfiles - followedProfiles,
      character_follows: charFollows,
      motivation_breakdown: motivationBreakdown,
      influence_breakdown: influenceBreakdown,
      avg_influence: avgInfluence,
      character_profiles: characterProfilesMap,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// ── RELATIONSHIP / NETWORK ROUTES ────────────────────────────────────────────
// ══════════════════════════════════════════════════════════════════════════════

// ── GET /network — full creator relationship graph ──────────────────────────
router.get('/network', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  if (!db.SocialProfileRelationship) return res.json({ nodes: [], edges: [] });

  try {
    const { cluster, type } = req.query;

    // Build relationship filter
    const relWhere = {};
    if (type) relWhere.relationship_type = type;

    const relationships = await db.SocialProfileRelationship.findAll({
      where: relWhere,
      include: [
        { model: db.SocialProfile, as: 'sourceProfile', attributes: ['id','handle','platform','display_name','follower_tier','follower_count_approx','archetype','geographic_cluster','content_category'] },
        { model: db.SocialProfile, as: 'targetProfile', attributes: ['id','handle','platform','display_name','follower_tier','follower_count_approx','archetype','geographic_cluster','content_category'] },
      ],
      order: [['drama_level', 'DESC']],
    });

    // Build node map
    const nodeMap = new Map();
    const edges = [];
    for (const rel of relationships) {
      const src = rel.sourceProfile;
      const tgt = rel.targetProfile;
      if (!src || !tgt) continue;

      // Optional geographic cluster filter
      if (cluster && src.geographic_cluster !== cluster && tgt.geographic_cluster !== cluster) continue;

      if (!nodeMap.has(src.id)) nodeMap.set(src.id, {
        id: src.id, handle: src.handle, platform: src.platform,
        display_name: src.display_name, follower_tier: src.follower_tier,
        follower_count: src.follower_count_approx, archetype: src.archetype,
        cluster: src.geographic_cluster, category: src.content_category,
      });
      if (!nodeMap.has(tgt.id)) nodeMap.set(tgt.id, {
        id: tgt.id, handle: tgt.handle, platform: tgt.platform,
        display_name: tgt.display_name, follower_tier: tgt.follower_tier,
        follower_count: tgt.follower_count_approx, archetype: tgt.archetype,
        cluster: tgt.geographic_cluster, category: tgt.content_category,
      });

      edges.push({
        source: src.id, target: tgt.id,
        type: rel.relationship_type, direction: rel.direction,
        drama_level: rel.drama_level, visibility: rel.public_visibility,
        description: rel.description,
      });
    }

    return res.json({ nodes: Array.from(nodeMap.values()), edges });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── GET /network/clusters — geographic cluster summary ──────────────────────
router.get('/network/clusters', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  try {
    const profiles = await db.SocialProfile.findAll({
      where: { geographic_cluster: { [require('sequelize').Op.ne]: null } },
      attributes: ['geographic_cluster', [require('sequelize').fn('COUNT', '*'), 'count']],
      group: ['geographic_cluster'],
      order: [[require('sequelize').fn('COUNT', '*'), 'DESC']],
      raw: true,
    });
    return res.json({ clusters: profiles });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── GET /network/drama — highest drama relationships ────────────────────────
router.get('/network/drama', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  if (!db.SocialProfileRelationship) return res.json({ relationships: [] });

  try {
    const limit = Math.min(parseInt(req.query.limit) || 20, 100);
    const relationships = await db.SocialProfileRelationship.findAll({
      where: { drama_level: { [require('sequelize').Op.gte]: 5 } },
      include: [
        { model: db.SocialProfile, as: 'sourceProfile', attributes: ['id','handle','platform','display_name','archetype'] },
        { model: db.SocialProfile, as: 'targetProfile', attributes: ['id','handle','platform','display_name','archetype'] },
      ],
      order: [['drama_level', 'DESC']],
      limit,
    });
    return res.json({ relationships });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── GET /:id/relationships — relationships for a specific profile ───────────
router.get('/:id/relationships', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  if (!db.SocialProfileRelationship) return res.json({ relationships: [] });
  const { Op } = require('sequelize');

  try {
    const profileId = parseInt(req.params.id);
    const relationships = await db.SocialProfileRelationship.findAll({
      where: {
        [Op.or]: [
          { source_profile_id: profileId },
          { target_profile_id: profileId },
        ],
      },
      include: [
        { model: db.SocialProfile, as: 'sourceProfile', attributes: ['id','handle','platform','display_name','follower_tier','archetype'] },
        { model: db.SocialProfile, as: 'targetProfile', attributes: ['id','handle','platform','display_name','follower_tier','archetype'] },
      ],
      order: [['drama_level', 'DESC']],
    });
    return res.json({ relationships });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── POST /:id/relationships — manually add a relationship ───────────────────
router.post('/:id/relationships', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  if (!db.SocialProfileRelationship) return res.status(404).json({ error: 'Relationship model not available' });

  try {
    const { target_profile_id, relationship_type, drama_level, description, direction, public_visibility, timeline_notes, narrative_function } = req.body;

    if (!target_profile_id || !relationship_type) {
      return res.status(400).json({ error: 'target_profile_id and relationship_type are required' });
    }
    if (!VALID_REL_TYPES.has(relationship_type)) {
      return res.status(400).json({ error: `Invalid relationship_type. Valid: ${Array.from(VALID_REL_TYPES).join(', ')}` });
    }

    const sourceId = parseInt(req.params.id);
    const targetId = parseInt(target_profile_id);

    // Verify both profiles exist
    const [source, target] = await Promise.all([
      db.SocialProfile.findByPk(sourceId),
      db.SocialProfile.findByPk(targetId),
    ]);
    if (!source || !target) return res.status(404).json({ error: 'One or both profiles not found' });

    const rel = await db.SocialProfileRelationship.create({
      source_profile_id: sourceId,
      target_profile_id: targetId,
      relationship_type,
      drama_level: Math.min(10, Math.max(0, parseInt(drama_level) || 0)),
      description: description || null,
      direction: direction || 'mutual',
      public_visibility: public_visibility || 'public',
      timeline_notes: timeline_notes || null,
      narrative_function: narrative_function || null,
      auto_generated: false,
    });

    return res.json({ relationship: rel });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── DELETE /relationships/:relId — remove a relationship ────────────────────
router.delete('/relationships/:relId', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  if (!db.SocialProfileRelationship) return res.status(404).json({ error: 'Relationship model not available' });

  try {
    const rel = await db.SocialProfileRelationship.findByPk(parseInt(req.params.relId));
    if (!rel) return res.status(404).json({ error: 'Relationship not found' });
    await rel.destroy();
    return res.json({ deleted: true });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// FEATURE 4: Profile Diversity / Composition Analytics
// ══════════════════════════════════════════════════════════════════════════════

// ── GET /analytics/composition ──────────────────────────────────────────────
// Returns aggregated breakdown of feed composition for diversity dashboard
router.get('/analytics/composition', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  const { Op } = require('sequelize');
  const { feed_layer } = req.query;

  try {
    const where = {};
    if (feed_layer) where.feed_layer = feed_layer;

    // Archetype distribution
    const archetypeRows = await db.SocialProfile.findAll({
      where,
      attributes: ['archetype', [db.sequelize.fn('COUNT', db.sequelize.col('id')), 'count']],
      group: ['archetype'], raw: true,
    });

    // Platform distribution
    const platformRows = await db.SocialProfile.findAll({
      where,
      attributes: ['platform', [db.sequelize.fn('COUNT', db.sequelize.col('id')), 'count']],
      group: ['platform'], raw: true,
    });

    // Follower tier distribution
    const tierRows = await db.SocialProfile.findAll({
      where,
      attributes: ['follower_tier', [db.sequelize.fn('COUNT', db.sequelize.col('id')), 'count']],
      group: ['follower_tier'], raw: true,
    });

    // Status distribution
    const statusRows = await db.SocialProfile.findAll({
      where,
      attributes: ['status', [db.sequelize.fn('COUNT', db.sequelize.col('id')), 'count']],
      group: ['status'], raw: true,
    });

    // Trajectory distribution
    const trajectoryRows = await db.SocialProfile.findAll({
      where,
      attributes: ['current_trajectory', [db.sequelize.fn('COUNT', db.sequelize.col('id')), 'count']],
      group: ['current_trajectory'], raw: true,
    });

    // Content category distribution (top 15)
    const categoryRows = await db.SocialProfile.findAll({
      where: { ...where, content_category: { [Op.ne]: null } },
      attributes: ['content_category', [db.sequelize.fn('COUNT', db.sequelize.col('id')), 'count']],
      group: ['content_category'], order: [[db.sequelize.fn('COUNT', db.sequelize.col('id')), 'DESC']],
      limit: 15, raw: true,
    });

    // Relevance score distribution (buckets: 0-2, 3-4, 5-6, 7-8, 9-10)
    const allScores = await db.SocialProfile.findAll({
      where,
      attributes: ['lala_relevance_score'], raw: true,
    });
    const scoreBuckets = { '0-2': 0, '3-4': 0, '5-6': 0, '7-8': 0, '9-10': 0 };
    for (const row of allScores) {
      const s = row.lala_relevance_score || 0;
      if (s <= 2) scoreBuckets['0-2']++;
      else if (s <= 4) scoreBuckets['3-4']++;
      else if (s <= 6) scoreBuckets['5-6']++;
      else if (s <= 8) scoreBuckets['7-8']++;
      else scoreBuckets['9-10']++;
    }

    // Adult content ratio
    const adultCount = await db.SocialProfile.count({ where: { ...where, adult_content_present: true } });
    const totalCount = allScores.length;

    // City distribution (lalaverse)
    let cityRows = [];
    if (!feed_layer || feed_layer === 'lalaverse') {
      cityRows = await db.SocialProfile.findAll({
        where: { ...where, city: { [Op.ne]: null } },
        attributes: ['city', [db.sequelize.fn('COUNT', db.sequelize.col('id')), 'count']],
        group: ['city'], raw: true,
      });
    }

    // Geographic cluster distribution (top 10)
    const geoRows = await db.SocialProfile.findAll({
      where: { ...where, geographic_cluster: { [Op.ne]: null } },
      attributes: ['geographic_cluster', [db.sequelize.fn('COUNT', db.sequelize.col('id')), 'count']],
      group: ['geographic_cluster'], order: [[db.sequelize.fn('COUNT', db.sequelize.col('id')), 'DESC']],
      limit: 10, raw: true,
    });

    // The Society tab's archetypes, by name (fix-list item 26). Profiles
    // made before the Feed used them have none; they are counted apart.
    const societyRows = await db.SocialProfile.findAll({
      where,
      attributes: ['society_archetype', [db.sequelize.fn('COUNT', db.sequelize.col('id')), 'count']],
      group: ['society_archetype'], raw: true,
    });

    const toMap = rows => rows.reduce((m, r) => { m[r[Object.keys(r)[0]]] = parseInt(r.count, 10); return m; }, {});

    return res.json({
      total: totalCount,
      archetypes: toMap(archetypeRows),
      platforms: toMap(platformRows),
      follower_tiers: toMap(tierRows),
      statuses: toMap(statusRows),
      trajectories: toMap(trajectoryRows),
      categories: categoryRows.map(r => ({ category: r.content_category, count: parseInt(r.count, 10) })),
      relevance_buckets: scoreBuckets,
      adult_content: { adult: adultCount, clean: totalCount - adultCount, ratio: totalCount > 0 ? (adultCount / totalCount * 100).toFixed(1) + '%' : '0%' },
      cities: toMap(cityRows),
      geographic_clusters: geoRows.map(r => ({ cluster: r.geographic_cluster, count: parseInt(r.count, 10) })),
      society_archetypes: toMap(societyRows.filter(r => r.society_archetype)),
      society_archetype_unset: societyRows.filter(r => !r.society_archetype).reduce((n, r) => n + parseInt(r.count, 10), 0),
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// FEATURE 6: Crossing Approval Workflow
// ══════════════════════════════════════════════════════════════════════════════

// ── POST /:id/approve ──────────────────────────────────────────────────────
// Approve a finalized profile for crossing (adds approval gate before cross)
router.post('/:id/approve', requireAuth, authorize(['ADMIN']), guardJustAWomanRecord, async (req, res) => {
  const db = req.app.locals.db || require('../models');
  const { approval_notes } = req.body;

  try {
    const profile = await db.SocialProfile.findByPk(req.params.id);
    if (!profile) return res.status(404).json({ error: 'Not found' });
    if (profile.status !== 'finalized') {
      return res.status(400).json({ error: 'Only finalized profiles can be approved for crossing' });
    }

    // Store approval in full_profile metadata (avoids migration)
    const updatedProfile = { ...(profile.full_profile || {}) };
    updatedProfile._approval = {
      approved: true,
      approved_at: new Date().toISOString(),
      approval_notes: approval_notes || null,
    };

    await profile.update({ full_profile: updatedProfile });
    return res.json({ profile: await profile.reload(), approved: true });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── POST /:id/reject-crossing ──────────────────────────────────────────────
// Reject a profile from crossing (clears approval, adds notes)
router.post('/:id/reject-crossing', requireAuth, authorize(['ADMIN']), guardJustAWomanRecord, async (req, res) => {
  const db = req.app.locals.db || require('../models');
  const { rejection_reason } = req.body;

  try {
    const profile = await db.SocialProfile.findByPk(req.params.id);
    if (!profile) return res.status(404).json({ error: 'Not found' });

    const updatedProfile = { ...(profile.full_profile || {}) };
    updatedProfile._approval = {
      approved: false,
      rejected_at: new Date().toISOString(),
      rejection_reason: rejection_reason || null,
    };

    await profile.update({ full_profile: updatedProfile });
    return res.json({ profile: await profile.reload(), rejected: true });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// FEATURE 8: Moment Timeline Across Profiles
// ══════════════════════════════════════════════════════════════════════════════

// ── GET /moments/timeline ──────────────────────────────────────────────────
// Aggregates moment_log entries across all profiles into a unified timeline
router.get('/moments/timeline', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  const { feed_layer, limit: queryLimit, moment_type, lala_seeds_only } = req.query;

  try {
    const where = {};
    if (feed_layer) where.feed_layer = feed_layer;

    const profiles = await db.SocialProfile.findAll({
      where,
      attributes: ['id', 'handle', 'display_name', 'platform', 'archetype', 'lala_relevance_score', 'moment_log', 'feed_layer'],
      raw: true,
    });

    // Flatten all moments with profile attribution
    let moments = [];
    for (const p of profiles) {
      const log = p.moment_log || [];
      for (const m of log) {
        if (moment_type && m.moment_type !== moment_type) continue;
        if (lala_seeds_only === 'true' && !m.lala_seed) continue;
        moments.push({
          ...m,
          profile_id: p.id,
          handle: p.handle,
          display_name: p.display_name,
          platform: p.platform,
          archetype: p.archetype,
          relevance_score: p.lala_relevance_score,
          feed_layer: p.feed_layer,
        });
      }
    }

    // Sort by moment type priority (controversy > live > post > comment > dm > collab > disappearance)
    const typePriority = { controversy: 0, live: 1, post: 2, collab: 3, comment: 4, dm: 5, disappearance: 6 };
    moments.sort((a, b) => (typePriority[a.moment_type] ?? 9) - (typePriority[b.moment_type] ?? 9));

    const maxItems = Math.min(parseInt(queryLimit) || 50, 200);
    moments = moments.slice(0, maxItems);

    // Moment type counts
    const typeCounts = {};
    for (const m of moments) {
      typeCounts[m.moment_type] = (typeCounts[m.moment_type] || 0) + 1;
    }

    return res.json({
      moments,
      total: moments.length,
      type_counts: typeCounts,
      profiles_with_moments: new Set(moments.map(m => m.profile_id)).size,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// FEATURE 9: Profile Templates
// ══════════════════════════════════════════════════════════════════════════════

// ── GET /templates ──────────────────────────────────────────────────────────
// Templates stored in DB when SocialProfileTemplate model is available, otherwise in-memory fallback
const _profileTemplates = []; // fallback

router.get('/templates', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  if (db.SocialProfileTemplate) {
    try {
      const templates = await db.SocialProfileTemplate.findAll({ order: [['created_at', 'DESC']] });
      return res.json({ templates });
    } catch { /* fall through to in-memory */ }
  }
  return res.json({ templates: _profileTemplates });
});

// ── POST /templates ─────────────────────────────────────────────────────────
// Save a profile as a reusable template
router.post('/templates', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  const { profile_id, name, description } = req.body;

  if (!name) return res.status(400).json({ error: 'Template name is required' });

  try {
    let templateData = req.body.template_data || {};

    // If profile_id provided, extract template from existing profile
    if (profile_id) {
      const profile = await db.SocialProfile.findByPk(profile_id);
      if (!profile) return res.status(404).json({ error: 'Profile not found' });

      templateData = {
        platform: profile.platform,
        archetype: profile.archetype,
        follower_tier: profile.follower_tier,
        content_category: profile.content_category,
        feed_layer: profile.feed_layer,
        city: profile.city,
        lala_relationship: profile.lala_relationship,
        career_pressure: profile.career_pressure,
        adult_content_present: profile.adult_content_present,
        vibe_template: profile.vibe_sentence,
        parasocial_function: profile.parasocial_function,
        aesthetic_dna: profile.aesthetic_dna || (profile.full_profile || {}).aesthetic_dna,
      };
    }

    // Persist to DB if model available, otherwise in-memory
    if (db.SocialProfileTemplate) {
      try {
        const template = await db.SocialProfileTemplate.create({
          name,
          description: description || '',
          template_data: templateData,
          usage_count: 0,
        });
        return res.json({ template });
      } catch { /* fall through to in-memory */ }
    }
    const template = {
      id: Date.now(),
      name,
      description: description || '',
      template_data: templateData,
      created_at: new Date().toISOString(),
      usage_count: 0,
    };

    _profileTemplates.push(template);
    return res.json({ template });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── POST /templates/:templateId/apply ───────────────────────────────────────
// Generate a new profile using a template's settings as starting context
router.post('/templates/:templateId/apply', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  const templateId = req.params.templateId;
  let template;
  if (db.SocialProfileTemplate) {
    try { template = await db.SocialProfileTemplate.findByPk(templateId); } catch (err) { console.warn('[social-profile] template lookup error:', err?.message); }
  }
  if (!template) template = _profileTemplates.find(t => t.id === parseInt(templateId));
  if (!template) return res.status(404).json({ error: 'Template not found' });

  if (template.increment) await template.increment('usage_count').catch(e => console.warn('[social-profile] usage_count increment error:', e?.message));
  else template.usage_count++;
  const td = template.template_data;

  return res.json({
    template_applied: true,
    template_name: template.name,
    prefill: {
      platform: isPulseLayer(td.feed_layer) ? PULSE : (td.platform || 'instagram'),
      feed_layer: td.feed_layer || 'real_world',
      city: td.city || '',
      lala_relationship: td.lala_relationship || 'mutual_unaware',
      career_pressure: td.career_pressure || 'level',
      advanced_context: {
        aesthetic_hint: td.aesthetic_dna?.vibe_tags?.join(', ') || '',
      },
    },
  });
});

// ── DELETE /templates/:templateId ───────────────────────────────────────────
router.delete('/templates/:templateId', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  const templateId = req.params.templateId;

  if (db.SocialProfileTemplate) {
    try {
      const deleted = await db.SocialProfileTemplate.destroy({ where: { id: templateId } });
      if (deleted) return res.json({ deleted: true });
    } catch { /* fall through */ }
  }

  const idx = _profileTemplates.findIndex(t => t.id === parseInt(templateId));
  if (idx === -1) return res.status(404).json({ error: 'Template not found' });
  _profileTemplates.splice(idx, 1);
  return res.json({ deleted: true });
});

// ══════════════════════════════════════════════════════════════════════════════
// FEATURE 10: Relationship Discovery Suggestions
// ══════════════════════════════════════════════════════════════════════════════

// ── GET /relationships/suggestions ──────────────────────────────────────────
// Suggest potential relationships between profiles based on shared attributes
router.get('/relationships/suggestions', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  const { Op } = require('sequelize');
  const { feed_layer, limit: queryLimit } = req.query;

  if (!db.SocialProfileRelationship) {
    return res.status(404).json({ error: 'Relationship model not available' });
  }

  try {
    const where = { status: { [Op.in]: ['generated', 'finalized', 'crossed'] } };
    if (feed_layer) where.feed_layer = feed_layer;

    const profiles = await db.SocialProfile.findAll({
      where,
      attributes: ['id', 'handle', 'display_name', 'platform', 'archetype', 'content_category',
        'geographic_cluster', 'follower_tier', 'known_associates', 'lala_relevance_score', 'feed_layer'],
      raw: true,
    });

    // Get existing relationships to avoid duplicates
    const existingRels = await db.SocialProfileRelationship.findAll({
      attributes: ['source_profile_id', 'target_profile_id'], raw: true,
    });
    const relSet = new Set(existingRels.map(r => `${r.source_profile_id}-${r.target_profile_id}`));
    const hasRel = (a, b) => relSet.has(`${a}-${b}`) || relSet.has(`${b}-${a}`);

    const suggestions = [];

    for (let i = 0; i < profiles.length; i++) {
      for (let j = i + 1; j < profiles.length; j++) {
        const a = profiles[i], b = profiles[j];
        if (hasRel(a.id, b.id)) continue;

        let score = 0;
        const reasons = [];

        // Same platform
        if (a.platform === b.platform) { score += 2; reasons.push('same platform'); }
        // Same archetype
        if (a.archetype && a.archetype === b.archetype) { score += 3; reasons.push('same archetype'); }
        // Same content category
        if (a.content_category && a.content_category === b.content_category) { score += 3; reasons.push('same content niche'); }
        // Same geographic cluster
        if (a.geographic_cluster && a.geographic_cluster === b.geographic_cluster) { score += 2; reasons.push('same scene'); }
        // Complementary archetypes (natural tensions)
        const tensions = [['polished_curator','messy_transparent'],['soft_life','explicitly_paid'],['overnight_rise','cautionary'],['the_peer','the_watcher']];
        for (const [x,y] of tensions) {
          if ((a.archetype===x&&b.archetype===y)||(a.archetype===y&&b.archetype===x)) { score += 4; reasons.push('natural tension'); break; }
        }
        // Similar tier (natural rivalry)
        if (a.follower_tier && a.follower_tier === b.follower_tier && a.content_category === b.content_category) { score += 2; reasons.push('tier rivalry'); }
        // Known associates mention
        const aAssociates = a.known_associates || [];
        const bAssociates = b.known_associates || [];
        const normalizeHandle = h => (h || '').replace(/^@/, '').toLowerCase();
        if (aAssociates.some(aa => aa.handle && normalizeHandle(b.handle) === normalizeHandle(aa.handle))) { score += 5; reasons.push('mentioned in associates'); }
        if (bAssociates.some(ba => ba.handle && normalizeHandle(a.handle) === normalizeHandle(ba.handle))) { score += 5; reasons.push('mentioned in associates'); }

        if (score >= 4) {
          // Suggest relationship type based on reasons
          let suggestedType = 'collab';
          if (reasons.includes('natural tension')) suggestedType = 'rival';
          else if (reasons.includes('mentioned in associates')) suggestedType = 'collab';
          else if (reasons.includes('tier rivalry')) suggestedType = 'rival';
          else if (reasons.includes('same content niche') && reasons.includes('same platform')) suggestedType = 'copycat';

          suggestions.push({
            profile_a: { id: a.id, handle: a.handle, display_name: a.display_name, platform: a.platform, archetype: a.archetype },
            profile_b: { id: b.id, handle: b.handle, display_name: b.display_name, platform: b.platform, archetype: b.archetype },
            score,
            reasons,
            suggested_type: suggestedType,
          });
        }
      }
    }

    suggestions.sort((a, b) => b.score - a.score);
    const maxItems = Math.min(parseInt(queryLimit) || 20, 50);

    return res.json({
      suggestions: suggestions.slice(0, maxItems),
      total_analyzed: profiles.length,
      total_suggestions: suggestions.length,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── POST /relationships/suggestions/accept ──────────────────────────────────
// Accept a relationship suggestion and create the relationship
router.post('/relationships/suggestions/accept', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const db = req.app.locals.db || require('../models');
  const { source_id, target_id, relationship_type, description } = req.body;

  if (!db.SocialProfileRelationship) {
    return res.status(404).json({ error: 'Relationship model not available' });
  }
  if (!source_id || !target_id) return res.status(400).json({ error: 'source_id and target_id required' });

  try {
    const [rel, created] = await db.SocialProfileRelationship.findOrCreate({
      where: { source_profile_id: source_id, target_profile_id: target_id },
      defaults: {
        relationship_type: VALID_REL_TYPES.has(relationship_type) ? relationship_type : 'collab',
        description: description || 'Discovered via automated suggestion',
        auto_generated: true,
        direction: 'mutual',
        public_visibility: 'public',
        drama_level: 0,
      },
    });

    return res.json({ relationship: rel, created });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ── GET /:id ─────────────────────────────────────────────────────────────────
// IMPORTANT: This catch-all must be the LAST GET route registered.
// Named routes like GET /network, GET /templates must come before this.
// GET /api/v1/social-profiles/lala?show_id=[&friends=all] — Lala's profile column on the
// Feed page (Task #2747): her profile, portrait, home city, career level and
// friends, each from its one owner (services/lalaFeedProfile). Before /:id.
// GET /api/v1/social-profiles/lala/sidebar?show_id= — the Feed page's right
// column (Task #2750): the events Lala is going to (tied to her unpublished
// episodes) and the people on their guest lists she may know
// (services/feedSidebar). ?at= reads it as of a story moment ("present",
// an order, or ep:<n>:<phase>; services/storyClock.js; Task #2937).
router.get('/lala/sidebar', requireAuth, async (req, res) => {
  const { show_id: showId } = req.query;
  if (typeof showId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(showId)) {
    return res.status(400).json({ error: 'show_id must be a UUID' });
  }
  try {
    const db = req.app.locals.db || require('../models');
    const { lalaProfileId } = require('../services/lalaFeedProfile');
    const { getFeedSidebar } = require('../services/feedSidebar');
    let at;
    try { at = await require('../services/readerMoment').momentFor(req, db, showId, req.query.at); } catch (err) {
      if (err.status === 400) return res.status(400).json({ error: err.message });
      throw err;
    }
    return res.json({ data: await getFeedSidebar(db, showId, { lalaProfileId: await lalaProfileId(db.sequelize), at }) });
  } catch (err) {
    console.error('[SocialProfiles] Feed sidebar error:', err);
    return res.status(500).json({ error: err.message });
  }
});

// GET /api/v1/social-profiles/lala/close-friends?show_id=[&exclude=1,2] — the
// people closest to Lala on The Pulse, closest first, each with its
// closeness at the show's present (services/lalaCloseFriends). Start
// Episode's "Who's new" step suggests them as featured guests (Task #3202).
// Reads only. Before /:id.
router.get('/lala/close-friends', requireAuth, authorize(['ADMIN']), async (req, res) => {
  const { show_id: showId } = req.query;
  if (typeof showId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(showId)) {
    return res.status(400).json({ error: 'show_id must be a UUID' });
  }
  try {
    const db = req.app.locals.db || require('../models');
    const exclude = String(req.query.exclude || '').split(',').map((s) => s.trim()).filter((s) => /^\d+$/.test(s));
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 12, 1), 50);
    const { lalaCloseFriends } = require('../services/lalaCloseFriends');
    return res.json({ data: await lalaCloseFriends(db, showId, { limit, exclude }) });
  } catch (err) {
    console.error('[SocialProfiles] Lala close friends error:', err);
    return res.status(500).json({ error: err.message });
  }
});

router.get('/lala', requireAuth, async (req, res) => {
  const { show_id: showId } = req.query;
  if (typeof showId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(showId)) {
    return res.status(400).json({ error: 'show_id must be a UUID' });
  }
  try {
    const db = req.app.locals.db || require('../models');
    const { getLalaFeedProfile } = require('../services/lalaFeedProfile');
    // ?friends=all: every friend, for the Friends tab (Task #2761). ?at= leaves
    // out friends Lala has not met by that story moment (Task #2939).
    let at;
    try { at = await require('../services/readerMoment').momentFor(req, db, showId, req.query.at); } catch (err) {
      if (err.status === 400) return res.status(400).json({ error: err.message });
      throw err;
    }
    return res.json({ data: await getLalaFeedProfile(db, showId, { allFriends: req.query.friends === 'all', at }) });
  } catch (err) {
    console.error('[SocialProfiles] Lala profile error:', err);
    return res.status(500).json({ error: err.message });
  }
});

// ── Posting schedule (Evoni, 2026-10-18; services/postingSchedule) ──────────
async function scheduleProfile(id) {
  const { SocialProfile, PulseVoice } = require('../models');
  const profile = await SocialProfile.findByPk(id);
  if (!profile) return { profile: null, voice: null };
  const voice = PulseVoice ? await PulseVoice.findOne({ where: { social_profile_id: profile.id }, attributes: ['habits_json'] }) : null;
  return { profile, voice };
}
const scheduleOf = (v) => {
  if (!v) return null;
  try { return typeof v === 'string' ? JSON.parse(v) : v; } catch (err) {
    console.error('[socialProfiles] a stored posting schedule is not JSON:', err.message);
    return null;
  }
};

router.get('/:id/posting-schedule', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { profile, voice } = await scheduleProfile(req.params.id);
    if (!profile) return res.status(404).json({ error: 'Profile not found' });
    const { suggestSchedule } = require('../services/postingSchedule');
    return res.json({ success: true, schedule: scheduleOf(profile.posting_schedule), suggestion: suggestSchedule(profile, voice) });
  } catch (err) {
    console.error('[socialProfiles] GET posting-schedule error:', err);
    return res.status(500).json({ error: err.message });
  }
});

router.post('/:id/posting-schedule/suggest', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { profile, voice } = await scheduleProfile(req.params.id);
    if (!profile) return res.status(404).json({ error: 'Profile not found' });
    return res.json({ success: true, ...require('../services/postingSchedule').suggestSchedule(profile, voice) });
  } catch (err) {
    console.error('[socialProfiles] POST posting-schedule/suggest error:', err);
    return res.status(500).json({ error: err.message });
  }
});

router.put('/:id/posting-schedule', requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { profile } = await scheduleProfile(req.params.id);
    if (!profile) return res.status(404).json({ error: 'Profile not found' });
    const { normalize, ScheduleError } = require('../services/postingSchedule');
    let schedule = null;
    if (req.body?.schedule !== null) {
      try {
        schedule = normalize(req.body?.schedule || req.body, { source: 'set' });
      } catch (err) {
        if (err instanceof ScheduleError) return res.status(400).json({ error: err.message });
        throw err;
      }
    }
    await profile.update({ posting_schedule: schedule });
    return res.json({ success: true, schedule });
  } catch (err) {
    console.error('[socialProfiles] PUT posting-schedule error:', err);
    return res.status(500).json({ error: err.message });
  }
});

// Lala's reactions to one Pulse person (the Reactions button on a profile;
// FeedEnhancements LalaReactions). It used to send a free-form prompt to
// /memories/ai, which does not exist (show side check, 2026-10-20, F1); the
// prompt is now built here from the profile, never taken from the browser.
const REACTION_MODELS = ['claude-sonnet-4-6'];

function lalaReactionsPrompt(p) {
  return `You are writing internal monologue for Lala, a luxury fashion content creator in the LalaVerse.

She just saw content from ${p.display_name || p.handle} (${platformLabel(p.platform)}).
Follow motivation: ${p.follow_motivation || 'general interest'}
Follow emotion: ${p.follow_emotion || 'neutral'}
Follow trigger: ${p.follow_trigger || 'their content'}
Beauty factor: ${p.beauty_factor ?? 5}/10
Lifestyle claim: ${p.lifestyle_claim || 'unknown'}
Lifestyle reality: ${p.lifestyle_reality || 'unknown'}

Generate 4 reaction scenarios as JSON:
[
  { "trigger": "specific content moment", "internal_monologue": "what Lala thinks (2-3 sentences, raw and honest)", "what_she_posts": "her public response (caption or comment)", "emotional_cost": "what this interaction takes from her" },
  ...4 total
]

Make reactions feel real — jealousy, aspiration, self-comparison, motivation. Not generic.`;
}

router.post('/:id/lala-reactions', requireAuth, authorize(['ADMIN']), aiRateLimiter, async (req, res) => {
  const db = req.app.locals.db || require('../models');
  try {
    if (!/^\d+$/.test(String(req.params.id))) return res.status(400).json({ error: 'id must be a profile id' });
    const profile = await db.SocialProfile.findByPk(req.params.id);
    if (!profile) return res.status(404).json({ error: 'Not found' });
    if (isLockedProfile(profile)) return res.status(403).json({ error: "JustAWoman's record is not a Pulse person." });
    let message;
    for (const model of REACTION_MODELS) {
      for (let attempt = 1; attempt <= 2 && !message; attempt += 1) {
        try {
          message = await client.messages.create({ model, max_tokens: 1500, messages: [{ role: 'user', content: lalaReactionsPrompt(profile) }] });
        } catch (callErr) {
          console.warn(`[socialProfiles] lala-reactions with ${model}, try ${attempt}, failed:`, callErr.message);
          if (callErr?.code === 'AI_BUDGET_EXCEEDED' || (attempt === 2 && model === REACTION_MODELS[REACTION_MODELS.length - 1])) throw callErr;
        }
      }
      if (message) break;
    }
    const text = message?.content?.[0]?.text || '';
    let reactions = null;
    try {
      const match = text.match(/\[[\s\S]*\]/);
      reactions = match ? JSON.parse(match[0]) : null;
    } catch (parseErr) {
      console.error('[socialProfiles] lala-reactions came back unreadable:', parseErr.message);
    }
    if (!Array.isArray(reactions)) return res.status(502).json({ error: 'The reactions came back in a form that could not be read. Try again.' });
    return res.json({ reactions: reactions.slice(0, 4) });
  } catch (err) {
    if (require('../utils/aiFailure').aiFailure(res, err)) return undefined;
    console.error('[socialProfiles] lala-reactions error:', err);
    return res.status(500).json({ error: err.message });
  }
});

// A profile id is a number. Anything else (/underground, /feed: routers mounted
// after this one on the same path) passes on instead of 500ing here (show side
// check, 2026-10-20, F7).
router.get('/:id', (req, res, next) => {
  // Preserve non-numeric fall-through and existing authentication behavior.
  // Numeric profile responses require no-store before optionalAuth can answer.
  if (/^\d+$/.test(String(req.params.id))) {
    res.set('Cache-Control', PROTECTED_CACHE_CONTROL);
  }
  return next();
}, optionalAuth, async (req, res, next) => {
  if (!/^\d+$/.test(String(req.params.id))) return next();
  const db = req.app.locals.db || require('../models');
  // PUBLIC: one profile. Not an ADMIN: its public columns only, no followers, no registry link
  // (services/publicSocialProfile). A profile id is a running number, so every id can be asked for.
  if (!require('../services/publicSocialProfile').readsAsAdmin(req)) {
    try {
      const shown = await require('../services/publicSocialProfile').publicProfileById(db, req.params.id);
      if (!shown) return res.status(404).json({ error: 'Not found' });
      return res.json({ profile: shown });
    } catch (err) {
      console.error('[socialProfiles] public GET /:id error:', err);
      return res.status(500).json({ error: 'The profile could not be read.' });
    }
  }
  try {
    const profile = await db.SocialProfile.findByPk(req.params.id, {
      include: db.SocialProfileFollower ? [{
        model: db.SocialProfileFollower,
        as: 'followers',
      }] : [],
    });
    if (!profile) return res.status(404).json({ error: 'Not found' });
    // registry_character_id, read from the registry entry (ruling C3).
    const [linked] = await withRegistryLinks(db, [profile]);
    return res.json({ profile: linked });
  } catch (err) {
    console.error('[socialProfiles] GET /:id error:', err);
    return res.status(500).json({ error: err.message });
  }
});
module.exports = router;
module.exports.buildGenerationPrompt = buildGenerationPrompt;
module.exports.autoAssignFollower = autoAssignFollower;
module.exports.autoAssignAllFollowers = autoAssignAllFollowers;
module.exports.computeFollowScore = computeFollowScore;
module.exports.autoLinkRelationships = autoLinkRelationships;
module.exports.CHARACTER_FOLLOW_PROFILES = CHARACTER_FOLLOW_PROFILES;
module.exports.cleanAliases = cleanAliases;
