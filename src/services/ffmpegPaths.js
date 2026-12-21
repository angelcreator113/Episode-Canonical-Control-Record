'use strict';

/**
 * FFmpeg / FFprobe executable resolution — one policy for the whole process.
 *
 * Why this file exists
 * --------------------
 * Three services used to resolve the executables three different ways:
 *
 *   - postProcessingService: FFMPEG_PATH, else a platform-aware default
 *   - ffmpegService:         FFMPEG_PATH, else a hardcoded Windows path, on
 *                            every platform
 *   - VideoProcessingService: a repository-local bin/ffmpeg.exe that is not in
 *                            the repository and is gitignored
 *
 * The first two also both called fluent-ffmpeg's setFfmpegPath/setFfprobePath at
 * module load. Those setters write a module-level cache inside
 * fluent-ffmpeg/lib/capabilities.js that is shared by every FfmpegCommand in the
 * process, they overwrite unconditionally, and once written fluent-ffmpeg stops
 * consulting FFMPEG_PATH and stops searching PATH. Two writers with different
 * values therefore made the effective executable depend on module load order:
 * whichever module loaded last won for every consumer in that process.
 *
 * This module is the single writer. Services ask it for a path, or ask it to
 * configure fluent-ffmpeg; nothing else calls the setters. Because the applied
 * values are a pure function of (env, platform), repeated calls from different
 * modules cannot conflict, whatever order they load in.
 *
 * What is deliberately preserved
 * ------------------------------
 *   - FFMPEG_PATH / FFPROBE_PATH remain the operator override, used verbatim.
 *     An empty value means "unset", which is how every existing call site reads
 *     it (`process.env.FFMPEG_PATH || 'ffmpeg'`).
 *   - An explicitly configured executable is never silently swapped for a
 *     fallback. If an operator points FFMPEG_PATH at something that does not
 *     work, the failure is theirs to see, exactly as it is today at the
 *     spawn-by-name call sites.
 *   - The Windows default is the one both services already used.
 *   - The Linux default is postProcessingService's existing /usr/bin/ffmpeg, so
 *     its effective value on the only platform it works on is unchanged.
 *   - Resolution is pure: no filesystem probing, no child process, and no
 *     module import of any kind, so nothing here can touch the disk at load.
 *
 * What is NOT in scope here
 * -------------------------
 * The services that spawn ffmpeg/ffprobe directly by bare name
 * (rawClipMedia, rawClipMultipart, episodeEditService, voiceStudioService) are
 * left alone: a bare name resolves through PATH and works on the production box.
 * They are listed here so the next reader knows they exist, not so they change.
 */

// The repository's established backend platforms are Linux (CI runs every job
// on ubuntu-latest; production is Ubuntu on EC2) and Windows (the owner's
// development laptop, which is why server.js:273 and workers/start.js:99 are the
// only other process.platform branches in src/). package.json declares no `os`
// field and no src/ file mentions darwin, so macOS and the other POSIX
// platforms are NOT an established backend target. The Linux default is the
// absolute path postProcessingService has always used; anywhere outside the
// established contract the bare name is used, resolved through PATH, which is
// what the four direct-spawn sites do. /usr/bin is not claimed to be valid on
// every POSIX platform, because on macOS it is not.
const WINDOWS_FFMPEG = 'C:\\ffmpeg\\bin\\ffmpeg.exe';
const WINDOWS_FFPROBE = 'C:\\ffmpeg\\bin\\ffprobe.exe';
const LINUX_FFMPEG = '/usr/bin/ffmpeg';
const LINUX_FFPROBE = '/usr/bin/ffprobe';
const BARE_FFMPEG = 'ffmpeg';
const BARE_FFPROBE = 'ffprobe';

/**
 * The default for a platform, when no override is set.
 *
 * @param {string} platform Node platform string
 * @param {string} windows value for win32
 * @param {string} linux value for linux
 * @param {string} bare PATH-resolved name for anything else
 */
function defaultFor(platform, windows, linux, bare) {
  if (platform === 'win32') return windows;
  if (platform === 'linux') return linux;
  return bare;
}

/**
 * An override counts only when it is a non-empty string, which is how every
 * existing `process.env.X || default` call site already reads it.
 */
function overrideOf(env, name) {
  const value = env ? env[name] : undefined;
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * Resolve the ffmpeg executable.
 *
 * @param {Object} [env=process.env] environment to read the override from
 * @param {string} [platform=process.platform] Node platform string
 * @returns {string} an absolute path, or the operator's override verbatim
 */
function resolveFfmpegPath(env = process.env, platform = process.platform) {
  return overrideOf(env, 'FFMPEG_PATH')
    || defaultFor(platform, WINDOWS_FFMPEG, LINUX_FFMPEG, BARE_FFMPEG);
}

/**
 * Resolve the ffprobe executable, by the same policy as ffmpeg.
 *
 * @param {Object} [env=process.env] environment to read the override from
 * @param {string} [platform=process.platform] Node platform string
 * @returns {string} an absolute path, or the operator's override verbatim
 */
function resolveFfprobePath(env = process.env, platform = process.platform) {
  return overrideOf(env, 'FFPROBE_PATH')
    || defaultFor(platform, WINDOWS_FFPROBE, LINUX_FFPROBE, BARE_FFPROBE);
}

/**
 * Apply this policy to fluent-ffmpeg. The ONLY place in the application that
 * calls setFfmpegPath/setFfprobePath.
 *
 * One writer is not one initialization. Both ffmpegService and
 * postProcessingService call this at module load, so a process that loads both
 * initializes twice and writes four setter calls. That is safe because the
 * values are a pure function of (env, platform): every call writes what the
 * previous one wrote, so the initializations converge rather than conflict, and
 * Node's module cache caps them at one per module per process.
 *
 * The condition matters. If the environment changed between two loads, the
 * later one would win — it re-reads process.env rather than remembering the
 * earlier answer. Nothing in src/ assigns to process.env, and dotenv.config()
 * does not override an existing value, so the application cannot create that
 * situation; a test that sets FFMPEG_PATH and then loads one of these modules
 * can, deliberately. No once-flag is used, because suppressing a later write
 * would hide a real conflict rather than prevent one.
 *
 * It does not and must not read fluent-ffmpeg's cache back — that cache is
 * private to the library.
 *
 * @param {Object} ffmpeg the fluent-ffmpeg module object
 * @param {Object} [env=process.env]
 * @param {string} [platform=process.platform]
 * @returns {{ffmpegPath: string, ffprobePath: string}} what was applied
 */
function configureFluentFfmpeg(ffmpeg, env = process.env, platform = process.platform) {
  const ffmpegPath = resolveFfmpegPath(env, platform);
  const ffprobePath = resolveFfprobePath(env, platform);
  ffmpeg.setFfmpegPath(ffmpegPath);
  ffmpeg.setFfprobePath(ffprobePath);
  return { ffmpegPath, ffprobePath };
}

module.exports = {
  resolveFfmpegPath,
  resolveFfprobePath,
  configureFluentFfmpeg,
  WINDOWS_FFMPEG,
  WINDOWS_FFPROBE,
  LINUX_FFMPEG,
  LINUX_FFPROBE,
  BARE_FFMPEG,
  BARE_FFPROBE,
};
