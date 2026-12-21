/**
 * Synthetic offline media smoke test for the shared FFmpeg resolution.
 *
 * Skipped unless a real ffmpeg and ffprobe are present at the resolved paths,
 * which is why it does not run in CI (the CI image has neither). Nothing here
 * touches S3, a provider, production footage or the network: the only input is
 * a one-second colour-bar clip ffmpeg generates for itself.
 *
 * Bounds: one 160x120 clip, one second, lavfi source, 20 s per command, all
 * output under a per-run mkdtemp directory removed in afterAll.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const { resolveFfmpegPath, resolveFfprobePath } = require('../../../src/services/ffmpegPaths');

const FFMPEG = resolveFfmpegPath();
const FFPROBE = resolveFfprobePath();
const haveTools = fs.existsSync(FFMPEG) && fs.existsSync(FFPROBE);
const maybe = haveTools ? describe : describe.skip;

maybe('FFmpeg resolution — synthetic media smoke test', () => {
  jest.setTimeout(120000);

  let work;
  let clip;

  beforeAll(() => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'ffmpeg-paths-smoke-'));
    clip = path.join(work, 'bars.mp4');
    execFileSync(FFMPEG, [
      '-nostdin', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10:duration=1',
      '-pix_fmt', 'yuv420p', clip,
    ], { timeout: 20000, stdio: ['ignore', 'ignore', 'pipe'] });
  });

  afterAll(() => {
    if (work) fs.rmSync(work, { recursive: true, force: true });
  });

  test('the resolved ffmpeg produced a readable clip', () => {
    expect(fs.existsSync(clip)).toBe(true);
    expect(fs.statSync(clip).size).toBeGreaterThan(0);
    expect(fs.statSync(clip).size).toBeLessThan(2 * 1024 * 1024);
  });

  test('the resolved ffprobe reads it back with the expected geometry', () => {
    const out = execFileSync(FFPROBE, [
      '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', clip,
    ], { timeout: 20000, encoding: 'utf8', maxBuffer: 1024 * 1024 });
    const info = JSON.parse(out);
    const video = info.streams.find((s) => s.codec_type === 'video');
    expect(video.width).toBe(160);
    expect(video.height).toBe(120);
    expect(Number(info.format.duration)).toBeGreaterThan(0.5);
    expect(Number(info.format.duration)).toBeLessThan(2);
  });

  test('VideoProcessingService extracts real metadata through the shared path', async () => {
    const svc = require('../../../src/services/VideoProcessingService');
    const meta = await svc.extractMetadata(clip);
    expect(meta.duration).toBeGreaterThan(0.5);
    expect(meta.video).not.toBeNull();
    expect(meta.video.width).toBe(160);
    expect(meta.video.height).toBe(120);
  });

  test('VideoProcessingService generates a real thumbnail through the shared path', async () => {
    const svc = require('../../../src/services/VideoProcessingService');
    const buf = await svc.generateThumbnail(clip, { timestamp: 0, width: 64 });
    expect(Buffer.isBuffer(buf)).toBe(true);
    expect(buf.length).toBeGreaterThan(0);
    expect(buf.slice(0, 2).toString('hex')).toBe('ffd8'); // JPEG start of image
  });
});

if (!haveTools) {
  test('media smoke test skipped: no ffmpeg/ffprobe at the resolved paths', () => {
    expect(haveTools).toBe(false);
  });
}
