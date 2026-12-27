/**
 * Video Renderer Worker
 * Processes export jobs from the Bull queue and renders videos using FFmpeg.
 *
 * Pipeline:
 *   1. Download assets (backgrounds, characters, audio)
 *   2. Render scene frames (canvas compositing with keyframe transforms)
 *   3. Generate video with FFmpeg (concat + encode)
 *   4. Upload to S3
 *   5. Return video URL
 */

const { videoQueue, isQueueEnabled } = require('../queues/videoQueue');
const ffmpeg = require('fluent-ffmpeg');
const { createCanvas, loadImage } = require('canvas');
const fs = require('fs').promises;
const path = require('path');
const axios = require('axios');
const { s3 } = require('../config/aws');
const { emitExportProgress, emitExportComplete, emitExportFailed } = require('../sockets');
const { readExportJob } = require('../utils/exportJobData');
const { randomUUID } = require('crypto');
const {
  BINDING_OBJECT_SUFFIX,
  REFUSALS,
  selectExportBucket,
  classifyBindingRequirement,
  authorizeExportObject,
} = require('../services/exportStorageAuthorization');

const TEMP_DIR = path.resolve(process.env.EXPORT_TEMP_DIR || './exports-temp');

// ============================================================================
// D8-11B -- LOG INFORMATION BOUNDARY
// ============================================================================
//
// Worker logs previously carried the approved bucket, the exact object key, the
// returned object URL, local workspace paths and arbitrary provider error text.
// Anyone reading the process log therefore read the episode, the logical export
// instance and the upload identifier -- the three segments that together name an
// authorized object. That is a SERVER-SIDE information exposure, not a cosmetic
// one, and it is closed here by the convention src/routes/export.js already
// uses: fixed, operation-specific messages, with no interpolation except values
// drawn from a closed set or counted by this worker itself.
//
// The Bull job identifier is NOT retained. src/sockets/index.js validates it
// with normalizeExportJobId, but that helper is not exported, so retaining the
// identifier here would mean either widening the change to another module or
// writing a second copy of the same validation. Neither is in scope, and an
// unvalidated identifier must never be interpolated, so the identifier is
// dropped from log output entirely. Correlation between a log line and a job
// remains available from Bull itself.

// Codes this worker assigns itself. Values equal their keys, as in the shared
// authorizer's REFUSALS, so a code can be recognized by exact self-match.
const WORKER_REFUSALS = Object.freeze({
  WORKSPACE_COLLISION: 'WORKSPACE_COLLISION',
  WORKSPACE_UNAVAILABLE: 'WORKSPACE_UNAVAILABLE',
  REFERENCE_UNRETRIEVABLE: 'REFERENCE_UNRETRIEVABLE',
});

const DIAGNOSTIC_CODE_FALLBACK = 'UNRECOGNIZED';

/**
 * The only value this worker interpolates into a failure log.
 *
 * A code is emitted only when it is one this worker assigns or one the shared
 * authorizer defines; everything else -- a provider code, an errno, a malformed
 * value, an object, a missing value -- becomes the fixed fallback. The self-match
 * test also refuses inherited property names, because a prototype member never
 * equals its own key as a string. No second refusal registry is introduced: the
 * authorizer's REFUSALS is reused through the import this worker already had.
 */
/**
 * Reads the diagnostic code off a thrown value without letting that read throw.
 *
 * D8-11B moved a property read of the error to the FIRST statement of the
 * processing catch block, ahead of workspace cleanup. A throwing `code` getter
 * would therefore abort the catch before cleanup ran, before the failure
 * notification was sent, and before the original error was rethrown -- the
 * getter's error would surface in its place. Guarding inside
 * safeDiagnosticCode is not enough, because the argument is evaluated before
 * that function is entered, so the access itself is wrapped here.
 *
 * D8-11I then removed the failure-notification argument entirely, so the later
 * unguarded reads this function did not cover no longer exist: `error.code` is
 * read here and nowhere else in the catch, and `error.message` is not read at
 * all. That closes the hazard at this call site only. A getter is still EXECUTED
 * by the read below, so arbitrary side effects are not prevented, and nothing
 * here constrains what Bull persists for an exotic thrown value.
 */
function readDiagnosticCode(error) {
  if (!error) return DIAGNOSTIC_CODE_FALLBACK;
  let raw;
  try {
    raw = error.code;
  } catch {
    return DIAGNOSTIC_CODE_FALLBACK;
  }
  return safeDiagnosticCode(raw);
}

function safeDiagnosticCode(value) {
  if (typeof value !== 'string') return DIAGNOSTIC_CODE_FALLBACK;
  if (WORKER_REFUSALS[value] === value) return value;
  if (REFUSALS[value] === value) return value;
  return DIAGNOSTIC_CODE_FALLBACK;
}

// D8-13B -- the value this worker rejects with, in place of the original thrown
// value. Bull reads `.message` (bull/lib/job.js:288) and `.stack`
// (bull/lib/job.js:590) off whatever the processor rejects with, writes both to
// the job hash on EVERY attempt, and publishes the message; a raw provider
// message, a provider stack, a local path, a storage reference or a signed URL
// reaching this boundary is therefore persisted and broadcast. Nothing of the
// original is carried: no cause, no nested reference, no spread, no
// serialization, no coercion. The only variable part is the classification the
// guarded reader already validated.
//
// The stack is ASSIGNED rather than left as V8 wrote it, because a stack
// captured here would name this file and its frames -- the application's own
// absolute paths in place of the provider's. Assignment protects the exposed
// representation only: it does not establish that V8 captured nothing, and the
// capture still happens when the Error is constructed.
const EXPORT_FAILURE_MESSAGE = 'The export encountered a processing error.';
const PROTECTED_FAILURE_STACK = `Error: ${EXPORT_FAILURE_MESSAGE}`;

function protectedExportFailure(diagnosticCode) {
  const failure = new Error(`${EXPORT_FAILURE_MESSAGE} (${diagnosticCode})`);
  failure.code = diagnosticCode;
  failure.stack = PROTECTED_FAILURE_STACK;
  return failure;
}

// D8-9A -- the export bucket is NO LONGER resolved at module load, and the
// implicit development-bucket fallback is gone from this export path. It is
// resolved per job by the same shared selector the retrieval side uses, so the
// producer and the authorizer cannot disagree about which bucket is approved.
// A misconfigured environment now fails THIS JOB before any work, instead of
// silently writing somewhere the retrieval side will refuse.

// Reference stage width matching the CSS max-width of the stage frame in the frontend.
// All element pixel sizes in scene data are relative to this reference canvas width.
// The renderer scales them proportionally to the actual export resolution.
const STAGE_REFERENCE_WIDTH = 960;

// Quality presets → CRF values (lower = better quality, bigger file)
const QUALITY_CRF = {
  low: 28,
  medium: 23,
  high: 18,
  ultra: 14,
};

// ============================================================================
// MAIN JOB PROCESSOR
// ============================================================================

// Importing this module must not register a processor when the queue is
// switched off, and must not end the process: whether a disabled worker should
// exit is the entry point's decision, not an imported module's.
if (!isQueueEnabled()) {
  console.warn('[videoRenderer] processor NOT registered: VIDEO_QUEUE_ENABLED is false');
} else {
videoQueue.process(
  'export-video',
  parseInt(process.env.EXPORT_MAX_CONCURRENT_JOBS, 10) || 2,
  async (job) => {
    const { episodeId, episode: _episode, scenes, userId: _userId } = job.data;
    // The route queues a platform key, a resolution and `timelineData`.
    const { platform, timeline } = readExportJob(job.data);

    console.log('🎬 [Export] Processing started.');

    // D8-9C -- the temporary workspace is named by a SERVER-GENERATED execution
    // identifier, one per processor invocation. It was previously named by
    // `job.id` alone, so two executions of the same job -- an ordinary retry, a
    // stalled-lock duplicate, or a reused Bull counter -- shared one directory,
    // overwrote each other's frames and output, and either one's cleanup deleted
    // the other's workspace. The execution identifier is distinct from the Bull
    // job id, from the logical export instance and from the per-upload id, and
    // using it also removes the last caller-derived path segment.
    //
    // FLAT, directly beneath the existing temporary root: every consumer builds
    // its own paths from this directory (assets/, frames/, output.mp4 and the
    // concat file via path.dirname(outputPath)), so nothing else changes. A
    // nested job/execution layout would leave an empty job parent accumulating,
    // and removing that parent would be the shared cleanup this corrects.
    const executionId = randomUUID();
    let workspace = null;
    // Ownership is established by EXCLUSIVE creation, not by the identifier: a
    // UUID is not proof that this invocation created the directory.
    let workspaceOwned = false;

    try {
      // Helper: report progress to both Bull and Socket.io
      const emitProgress = (percent, message) => {
        job.progress(percent);
        emitExportProgress(job.id, { percent, stage: message, message });
      };

      // ---- Step 0: storage preconditions ----
      // Checked BEFORE any progress is claimed, any temp directory is made and
      // any asset is fetched, so an unusable configuration or an unusable
      // binding costs nothing. It does NOT stop the worker process: one export
      // job fails and the others are untouched.
      const configured = selectExportBucket(process.env);
      if (!configured.ok) {
        const error = new Error('Export storage is not configured for this worker');
        error.code = configured.code;
        throw error;
      }

      const binding = classifyBindingRequirement({ data: job.data });
      if (!binding.ok) {
        const error = new Error('Export job carries an unusable storage binding');
        error.code = binding.code;
        throw error;
      }

      emitProgress(5, 'Initializing export...');

      // ---- Step 0b: take exclusive ownership of a workspace ----
      // The shared root is created if absent; it is NOT owned by this execution
      // and is never removed by it. The execution directory is created
      // non-recursively, so an existing directory raises EEXIST instead of being
      // silently adopted. On collision this invocation refuses: it does not
      // reuse the directory and there is no retry loop.
      workspace = path.join(TEMP_DIR, executionId);
      await fs.mkdir(TEMP_DIR, { recursive: true });
      try {
        await fs.mkdir(workspace);
      } catch (mkdirErr) {
        const error = new Error('Export workspace could not be created for this execution');
        error.code = mkdirErr && mkdirErr.code === 'EEXIST' ? 'WORKSPACE_COLLISION' : 'WORKSPACE_UNAVAILABLE';
        throw error;
      }
      workspaceOwned = true;

      // ---- Step 1: Download assets ----
      emitProgress(10, 'Downloading assets...');
      const downloadedAssets = await downloadAssets(scenes, workspace);

      // ---- Step 2: Render scene frames ----
      emitProgress(30, 'Preparing scene frames...');
      const sceneFrames = await renderSceneFrames(
        scenes,
        downloadedAssets,
        platform,
        timeline,
        workspace,
      );

      // ---- Step 3: Render video with FFmpeg ----
      emitProgress(50, 'Generating video...');
      const outputPath = path.join(workspace, 'output.mp4');
      await renderVideo(sceneFrames, timeline, platform, outputPath, (pct) => {
        emitProgress(50 + Math.round(pct * 0.35), `Rendering video... ${Math.round(pct)}%`);
      });

      // ---- Step 4: Upload to S3 ----
      emitProgress(90, 'Uploading video...');
      // One fresh identifier per upload INVOCATION -- not per attempt, not from
      // the clock, not from the Bull counter. A stalled job re-run under the
      // same id and the same attempt number still writes a distinct object, so
      // no attempt can overwrite an earlier one.
      const objectKey =
        binding.requirement === 'v1'
          ? `exports/${episodeId}/${binding.instanceId}/${randomUUID()}${BINDING_OBJECT_SUFFIX}`
          : `exports/${episodeId}/${Date.now()}.mp4`;
      const videoUrl = await uploadToS3(outputPath, configured.bucket, objectKey);

      // ---- Post-upload reference validation ----
      // A successful SDK upload is NOT evidence that the reference it returns can
      // be retrieved. The prospective completion record is screened through the
      // SAME shared authorization decision retrieval uses, so a record retrieval
      // would refuse never becomes a successful completion. No second URL
      // validator, no second upload, no storage read, no object lookup, no
      // presign and no queue lookup: one in-memory decision over values already
      // in hand.
      //
      // Shapes this catches: a missing or malformed Location; a bucket or
      // episode namespace disagreeing with the upload; a returned URL whose
      // decoded key differs from the key actually sent; and a path-style
      // Location, which the installed SDK returns for a dotted bucket name --
      // now also refused at selection (see selectExportBucket).
      const prospective = {
        success: true,
        videoUrl,
        episodeId,
        platform: platform.platform,
      };
      if (binding.requirement === 'v1') {
        prospective.objectKey = objectKey;
        prospective.exportInstanceId = binding.instanceId;
      }
      // A legacy, requirement-free job keeps its existing returnvalue contract:
      // its actual key is checked in memory below and NO binding evidence is
      // added to the record.
      const reference = authorizeExportObject(
        { data: job.data, returnvalue: prospective },
        process.env,
      );
      if (!reference.ok || reference.key !== objectKey || reference.bucket !== configured.bucket) {
        // The uploaded object is NOT deleted here: automatic deletion on a
        // validation failure is out of scope and could remove a legitimate
        // object. It may remain orphaned; orphan cleanup is a separate deferred
        // workstream.
        const error = new Error('Export upload produced an unusable storage reference');
        error.code = reference.ok ? 'REFERENCE_UNRETRIEVABLE' : reference.code;
        throw error;
      }

      // ---- Step 5: Cleanup ----
      emitProgress(95, 'Cleaning up...');
      // Only this execution's own workspace. Never the temporary root, never a
      // shared job parent, never another execution's directory.
      if (workspaceOwned) {
        await fs.rm(workspace, { recursive: true, force: true });
        workspaceOwned = false;
      }

      emitProgress(100, 'Export complete!');

      // The record RETURNED is the very record validated above, not a second
      // construction of it, so what the retrieval decision screened and what Bull
      // stores cannot drift apart. For a version 1 job it carries the actual key
      // written and the instance; for a requirement-free job it carries neither,
      // because completion-only binding evidence is what the shared authorizer
      // refuses by design -- that would break exactly the legacy records this
      // phase keeps working.
      const result = prospective;

      // The emitter builds its payload field by field from the normalized job id
      // and discards anything else it is handed, so the object this call used to
      // construct -- a full object URL naming bucket, episode, instance and
      // upload, plus a duration -- reached no consumer. The duration reduction
      // existed only for it; renderVideo computes its own total independently.
      emitExportComplete(job.id);

      return result;
    } catch (error) {
      // D8-13B -- read ONCE per handled failure and reused by the diagnostic log
      // and by the protected rejection below, so the original `code` getter is
      // still read exactly once, which is the contract D8-11I/K established.
      const diagnosticCode = readDiagnosticCode(error);
      console.error(`❌ [Export] Processing failed (${diagnosticCode}).`);

      // Cleanup on error
      // Guarded by ownership, so an early precondition refusal -- and a
      // creation collision, where another execution owns the directory --
      // removes nothing. A cleanup failure is swallowed so it cannot replace the
      // original processing error, which is rethrown below unchanged.
      if (workspaceOwned) {
        await fs.rm(workspace, { recursive: true, force: true }).catch(() => {});
        workspaceOwned = false;
      }

      // Same discard on the failure side, and removing the object removes the
      // only UNGUARDED reads of the thrown value in this block: error.message, a
      // second error.code access, and the attempts arithmetic that fed a
      // retriesLeft nobody read. Bull derives retries from its own attemptsMade
      // against opts.attempts, not from these reads.
      //
      // This intentionally CHANGES previously broken paths. A throwing message
      // getter, a code getter that throws on every read, and a null or undefined
      // thrown value each used to abort the catch here -- no notification was
      // sent and the accessor's error surfaced in place of the original. They now
      // reach the emitter and propagate the original value. What Bull then
      // persists for those cases is not established by this change.
      emitExportFailed(job.id);

      // D8-13B -- the ONE intentionally changed contract of this round. The
      // original value is no longer rejected with, so nothing it carries can be
      // persisted by Bull, published to the failed channel, handed to the
      // queue's local 'failed' listener or shown by queue monitoring. The
      // original is not read again here: `error` is referenced nowhere below
      // the diagnostic capture above.
      throw protectedExportFailure(diagnosticCode);
    }
  },
);
}

// ============================================================================
// ASSET DOWNLOADER
// ============================================================================

/**
 * Download all assets (backgrounds, characters) from URLs to local filesystem
 */
async function downloadAssets(scenes, workspaceDir) {
  const assetsDir = path.join(workspaceDir, 'assets');
  await fs.mkdir(assetsDir, { recursive: true });

  const downloaded = {
    backgrounds: {},
    characters: {},
    uiElements: {},
    audio: {},
  };

  for (const scene of scenes) {
    // Download background
    if (scene.background_url) {
      try {
        const filename = `bg-${scene.id}.${getFileExtension(scene.background_url)}`;
        const filepath = path.join(assetsDir, filename);
        await downloadFile(scene.background_url, filepath);
        downloaded.backgrounds[scene.id] = filepath;
      } catch (err) {
        console.warn('⚠️  [Export] A scene background could not be retrieved; continuing without it.');
      }
    }

    // Download character images
    if (scene.characters) {
      for (const char of scene.characters) {
        if (char.imageUrl && !downloaded.characters[char.id]) {
          try {
            const filename = `char-${char.id}.${getFileExtension(char.imageUrl)}`;
            const filepath = path.join(assetsDir, filename);
            await downloadFile(char.imageUrl, filepath);
            downloaded.characters[char.id] = filepath;
          } catch (err) {
            console.warn('⚠️  [Export] A character asset could not be retrieved; continuing without it.');
          }
        }
      }
    }

    // Download UI element images
    if (scene.ui_elements) {
      for (const element of scene.ui_elements) {
        const elId = element.id || `ui-${scene.ui_elements.indexOf(element)}`;
        if (element.imageUrl && !downloaded.uiElements[elId]) {
          try {
            const filename = `ui-${elId}.${getFileExtension(element.imageUrl)}`;
            const filepath = path.join(assetsDir, filename);
            await downloadFile(element.imageUrl, filepath);
            downloaded.uiElements[elId] = filepath;
          } catch (err) {
            console.warn('⚠️  [Export] A UI element asset could not be retrieved; continuing without it.');
          }
        }
      }
    }
  }

  const bgCount = Object.keys(downloaded.backgrounds).length;
  const charCount = Object.keys(downloaded.characters).length;
  const uiCount = Object.keys(downloaded.uiElements).length;
  console.log(`   📦 Downloaded ${bgCount} backgrounds, ${charCount} characters, ${uiCount} UI elements`);

  return downloaded;
}

/**
 * Download a file from URL to local path
 */
async function downloadFile(url, filepath) {
  // Handle S3 signed URLs, absolute URLs, and relative paths
  const response = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 30000,
  });
  await fs.writeFile(filepath, response.data);
}

/**
 * Get file extension from URL
 */
function getFileExtension(url) {
  const match = url.match(/\.([^./?#]+)(?:[?#]|$)/);
  return match ? match[1] : 'png';
}

// ============================================================================
// SCENE FRAME RENDERER (Canvas compositing)
// ============================================================================

/**
 * Draw an image with CSS object-fit: cover behaviour (fill + crop, centred).
 * Draws on ctx at (dx, dy) filling (dw, dh), cropping source as needed.
 */
function drawImageCover(ctx, img, dx, dy, dw, dh) {
  const srcAR = img.width / img.height;
  const dstAR = dw / dh;
  let sx, sy, sw, sh;
  if (srcAR > dstAR) {
    // Source is wider → crop sides
    sh = img.height;
    sw = img.height * dstAR;
    sx = (img.width - sw) / 2;
    sy = 0;
  } else {
    // Source is taller → crop top/bottom
    sw = img.width;
    sh = img.width / dstAR;
    sx = 0;
    sy = (img.height - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

/**
 * Draw an image with CSS object-fit: contain behaviour (fit inside, centred).
 * Draws on ctx centred at (cx, cy) fitting within (maxW, maxH), preserving aspect ratio.
 */
function drawImageContain(ctx, img, cx, cy, maxW, maxH) {
  const srcAR = img.width / img.height;
  const boxAR = maxW / maxH;
  let drawW, drawH;
  if (srcAR > boxAR) {
    // Image is wider than box → width-limited
    drawW = maxW;
    drawH = maxW / srcAR;
  } else {
    // Image is taller than box → height-limited
    drawH = maxH;
    drawW = maxH * srcAR;
  }
  ctx.drawImage(img, cx - drawW / 2, cy - drawH / 2, drawW, drawH);
}

/**
 * Render each scene as a PNG frame with characters and UI elements composited
 */
async function renderSceneFrames(scenes, downloadedAssets, platform, timeline, workspaceDir) {
  const framesDir = path.join(workspaceDir, 'frames');
  await fs.mkdir(framesDir, { recursive: true });

  const sceneFrames = [];
  const width = platform.width || 1920;
  const height = platform.height || 1080;

  for (let i = 0; i < scenes.length; i++) {
    const scene = scenes[i];
    const outputPath = path.join(framesDir, `scene-${String(i).padStart(4, '0')}.png`);

    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');

    // 1. Draw background (object-fit: cover — fill and crop, no stretching)
    if (scene.background_url && downloadedAssets.backgrounds[scene.id]) {
      try {
        const bgImage = await loadImage(downloadedAssets.backgrounds[scene.id]);
        drawImageCover(ctx, bgImage, 0, 0, width, height);
      } catch {
        drawDefaultBackground(ctx, width, height);
      }
    } else {
      drawDefaultBackground(ctx, width, height);
    }

    // 2. Draw characters — scale from stage-pixel sizes to export resolution
    const refHeight = Math.round(STAGE_REFERENCE_WIDTH * height / width);

    if (scene.characters) {
      for (const char of scene.characters) {
        if (char.imageUrl && downloadedAssets.characters[char.id]) {
          try {
            const charImage = await loadImage(downloadedAssets.characters[char.id]);

            const x = parsePosition(char.position?.x, width);
            const y = parsePosition(char.position?.y, height);

            // Scale character size from stage pixels to export pixels
            const charStageW = parseInt(char.width) || 100;
            const charStageH = parseInt(char.height) || 150;
            const drawW = (charStageW / STAGE_REFERENCE_WIDTH) * width;
            const drawH = (charStageH / refHeight) * height;

            // Apply keyframe transforms if present
            const transform = getKeyframeTransform(scene.id, char.id, 0, timeline);

            ctx.save();
            ctx.translate(x, y);
            if (transform.rotation) ctx.rotate((transform.rotation * Math.PI) / 180);
            if (transform.scale) ctx.scale(transform.scale, transform.scale);
            ctx.globalAlpha = transform.opacity ?? 1.0;

            // Draw centered at scaled size (contain — preserve aspect ratio)
            drawImageContain(ctx, charImage, 0, 0, drawW, drawH);

            ctx.restore();
          } catch (err) {
            console.warn('⚠️  [Export] A character could not be drawn; continuing without it.');
          }
        }
      }
    }

    // 3. Draw UI elements (labels, buttons, overlays, images)
    if (scene.ui_elements) {
      for (const element of scene.ui_elements) {
        const elId = element.id || `ui-${scene.ui_elements.indexOf(element)}`;

        // UI elements with images
        if (element.imageUrl && downloadedAssets.uiElements?.[elId]) {
          try {
            const uiImage = await loadImage(downloadedAssets.uiElements[elId]);
            const ux = parsePosition(element.position?.x, width);
            const uy = parsePosition(element.position?.y, height);

            const uiStageW = parseInt(element.width) || 120;
            const uiStageH = parseInt(element.height) || 120;
            const uiDrawW = (uiStageW / STAGE_REFERENCE_WIDTH) * width;
            const uiDrawH = (uiStageH / refHeight) * height;

            drawImageContain(ctx, uiImage, ux, uy, uiDrawW, uiDrawH);
          } catch (err) {
            console.warn('⚠️  [Export] A UI element image could not be drawn; continuing without it.');
          }
        } else {
          // Text / box UI elements
          drawUIElement(ctx, element, width, height, refHeight);
        }
      }
    }

    // Save frame as PNG
    const buffer = canvas.toBuffer('image/png');
    await fs.writeFile(outputPath, buffer);

    sceneFrames.push({
      path: outputPath,
      duration: parseFloat(scene.duration_seconds) || 5.0,
      sceneId: scene.id,
    });
  }

  console.log(`   🖼️  Rendered ${sceneFrames.length} scene frames`);
  return sceneFrames;
}

/**
 * Draw default dark background when no image is available
 */
function drawDefaultBackground(ctx, width, height) {
  // Dark gradient background
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, '#1a1a2e');
  gradient.addColorStop(1, '#16213e');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
}

/**
 * Draw a UI element (text label with optional background box)
 */
function drawUIElement(ctx, element, canvasWidth, canvasHeight, refHeight) {
  const x = parsePosition(element.position?.x, canvasWidth);
  const y = parsePosition(element.position?.y, canvasHeight);

  ctx.save();

  // Background box — scale from stage pixels to export resolution
  if (element.backgroundColor) {
    ctx.fillStyle = element.backgroundColor;
    const stageW = parseInt(element.width, 10) || 300;
    const stageH = parseInt(element.height, 10) || 50;
    const w = (stageW / STAGE_REFERENCE_WIDTH) * canvasWidth;
    const h = (stageH / refHeight) * canvasHeight;
    const r = parseInt(element.borderRadius, 10) || 8;
    roundRect(ctx, x - w / 2, y - h / 2, w, h, r);
    ctx.fill();
  }

  // Text label — scale font size proportionally
  if (element.label) {
    ctx.fillStyle = element.color || '#ffffff';
    const stageFontSize = parseInt(element.fontSize) || 24;
    const fontSize = Math.round((stageFontSize / STAGE_REFERENCE_WIDTH) * canvasWidth);
    ctx.font = `${fontSize}px Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(element.label, x, y);
  }

  ctx.restore();
}

/**
 * Parse position value (percentage string or pixel number) → pixels
 */
function parsePosition(position, dimension) {
  if (!position) return 0;
  if (typeof position === 'string' && position.endsWith('%')) {
    return Math.round((parseFloat(position) / 100) * dimension);
  }
  return parseInt(position, 10) || 0;
}

/**
 * Get keyframe transform for an element at a specific time
 * TODO: Full keyframe interpolation (lerp between keyframes)
 */
function getKeyframeTransform(sceneId, elementId, time, timeline) {
  if (!timeline?.keyframes || timeline.keyframes.length === 0) {
    return { x: 0, y: 0, scale: 1.0, rotation: 0, opacity: 1.0 };
  }

  // Find keyframes for this element
  const elementKeyframes = timeline.keyframes.filter(
    (kf) => kf.sceneId === sceneId && kf.elementId === elementId,
  );

  if (elementKeyframes.length === 0) {
    return { x: 0, y: 0, scale: 1.0, rotation: 0, opacity: 1.0 };
  }

  // Sort by time
  elementKeyframes.sort((a, b) => a.time - b.time);

  // Find surrounding keyframes for interpolation
  let prev = elementKeyframes[0];
  let next = elementKeyframes[elementKeyframes.length - 1];

  for (let i = 0; i < elementKeyframes.length - 1; i++) {
    if (elementKeyframes[i].time <= time && elementKeyframes[i + 1].time >= time) {
      prev = elementKeyframes[i];
      next = elementKeyframes[i + 1];
      break;
    }
  }

  // Interpolate (linear lerp)
  const range = next.time - prev.time;
  const t = range > 0 ? (time - prev.time) / range : 0;

  return {
    x: lerp(prev.x || 0, next.x || 0, t),
    y: lerp(prev.y || 0, next.y || 0, t),
    scale: lerp(prev.scale ?? 1, next.scale ?? 1, t),
    rotation: lerp(prev.rotation || 0, next.rotation || 0, t),
    opacity: lerp(prev.opacity ?? 1, next.opacity ?? 1, t),
  };
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Draw rounded rectangle path
 */
function roundRect(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

// ============================================================================
// FFMPEG VIDEO RENDERER
// ============================================================================

/**
 * Render scene frames into a video using FFmpeg concat demuxer
 */
async function renderVideo(sceneFrames, timeline, platform, outputPath, onProgress) {
  // Write FFmpeg concat file
  const concatLines = [];
  for (const frame of sceneFrames) {
    // Escape single quotes in path for FFmpeg
    const safePath = frame.path.replace(/\\/g, '/').replace(/'/g, "'\\''");
    concatLines.push(`file '${safePath}'`);
    concatLines.push(`duration ${frame.duration}`);
  }
  // Repeat last frame (FFmpeg concat demuxer needs this to apply the last duration)
  if (sceneFrames.length > 0) {
    const last = sceneFrames[sceneFrames.length - 1];
    concatLines.push(`file '${last.path.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`);
  }

  const concatPath = path.join(path.dirname(outputPath), 'concat.txt');
  await fs.writeFile(concatPath, concatLines.join('\n'));

  const quality = process.env.EXPORT_VIDEO_QUALITY || 'high';
  const crf = QUALITY_CRF[quality] ?? 18;
  const width = platform.width || 1920;
  const height = platform.height || 1080;

  return new Promise((resolve, reject) => {
    const command = ffmpeg()
      .input(concatPath)
      .inputOptions(['-f', 'concat', '-safe', '0'])
      .outputOptions([
        '-c:v', 'libx264',
        '-preset', 'medium',
        `-crf`, String(crf),
        '-pix_fmt', 'yuv420p',
        `-s`, `${width}x${height}`,
        '-r', '30',
        '-movflags', '+faststart', // Stream-friendly MP4
      ]);

    // TODO: Add audio mixing when timeline.audioClips is populated

    // Calculate total duration for progress
    const totalDuration = sceneFrames.reduce((sum, f) => sum + f.duration, 0);

    command.on('progress', (progress) => {
      if (progress.percent) {
        onProgress(Math.min(progress.percent, 100));
      } else if (progress.timemark && totalDuration > 0) {
        // Parse timemark HH:MM:SS.ms
        const parts = progress.timemark.split(':');
        const seconds =
          parseFloat(parts[0]) * 3600 + parseFloat(parts[1]) * 60 + parseFloat(parts[2]);
        onProgress(Math.min((seconds / totalDuration) * 100, 100));
      }
    });

    command.on('end', () => {
      console.log('   ✅ [Export] FFmpeg render complete.');
      resolve();
    });

    command.on('error', (err) => {
      console.error('   ❌ [Export] FFmpeg failed.');
      reject(err);
    });

    command.save(outputPath);
  });
}

// ============================================================================
// S3 UPLOADER
// ============================================================================

/**
 * Upload rendered video to S3 and return the public URL
 */
async function uploadToS3(filePath, bucket, key) {
  const fileContent = await fs.readFile(filePath);
  const stats = await fs.stat(filePath);

  console.log(`   📤 [Export] Uploading ${(stats.size / (1024 * 1024)).toFixed(1)}MB to the configured export bucket.`);

  const result = await s3
    .upload({
      Bucket: bucket,
      Key: key,
      Body: fileContent,
      ContentType: 'video/mp4',
      StorageClass: 'INTELLIGENT_TIERING',
    })
    .promise();

  console.log('   ✅ [Export] Upload complete.');
  return result.Location;
}

// ============================================================================
// STARTUP
// ============================================================================

console.log('🎬 Video renderer worker started');
console.log('   Temp dir: resolved from configuration.');
console.log('   S3 bucket: resolved per job from the configured export bucket');
console.log(`   Quality preset recognized: ${Object.prototype.hasOwnProperty.call(QUALITY_CRF, process.env.EXPORT_VIDEO_QUALITY || 'high')}`);
console.log(`   Max concurrent: ${parseInt(process.env.EXPORT_MAX_CONCURRENT_JOBS, 10) || 2}`);

module.exports = { videoQueue };
