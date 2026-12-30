// Scene Linking media delivery (D8 Phase 4)
//
// The component must never construct an S3 URL, never log a signed one, and
// never fall back to an unsigned one. When a short-lived link expires it has
// to offer a refresh that re-signs through the existing footage service
// without reloading links or collapsing the scenes the user has open.
// Every service is mocked, so no request leaves the test.

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import SceneLinking from './SceneLinking';

vi.mock('../services/scriptsService', () => ({ default: { getScriptMetadata: vi.fn() } }));
vi.mock('../services/footageService', () => ({ default: { getScenes: vi.fn() } }));
vi.mock('../services/sceneLinksService', () => ({ default: { getLinksByEpisode: vi.fn() } }));
vi.mock('../hooks/useDecisionLogger', () => ({ useDecisionLogger: () => ({ logSceneLink: vi.fn() }) }));

import scriptsService from '../services/scriptsService';
import footageService from '../services/footageService';
import sceneLinksService from '../services/sceneLinksService';

const SIGNED = 'https://b.s3.us-east-1.amazonaws.com/k?X-Amz-Signature=TESTONLY';
const UNSIGNED_HOST = 'episode-metadata-raw-footage-dev.s3.us-east-1.amazonaws.com';

const setup = async (footage) => {
  scriptsService.getScriptMetadata.mockResolvedValue({
    metadata: [{ scene_id: 'a1', scene_number: 1, title: 'Opening', scene_type: 'interior' }],
  });
  sceneLinksService.getLinksByEpisode.mockResolvedValue([{ script_metadata_id: 'a1', scene_id: 'f1' }]);
  footageService.getScenes.mockResolvedValue({ scenes: [{ id: 'f1', title: 'Clip one', duration_seconds: 20, ...footage }] });
  const view = render(<SceneLinking episodeId="e1" scriptId="s1" />);
  await waitFor(() => expect(footageService.getScenes).toHaveBeenCalled());
  return view;
};

describe('Scene Linking media delivery', () => {
  beforeEach(() => vi.clearAllMocks());

  test('available video is played from the server-signed URL', async () => {
    const { container } = await setup({ video_url: SIGNED, video_unavailable: null });
    await waitFor(() => expect(container.querySelector('video')).not.toBeNull());
    expect(container.querySelector('video').getAttribute('src')).toContain(SIGNED);
  });

  test('no unsigned S3 URL is ever rendered', async () => {
    const { container } = await setup({ video_url: SIGNED, video_unavailable: null });
    await waitFor(() => expect(container.querySelector('video')).not.toBeNull());
    expect(container.innerHTML).not.toContain(UNSIGNED_HOST);
  });

  test('unavailable media shows a reason and a refresh, and renders no player', async () => {
    const { container } = await setup({ video_url: null, video_unavailable: 'bucket-not-approved' });
    await waitFor(() => expect(screen.getByRole('button', { name: /Refresh media/i })).toBeTruthy());
    expect(container.querySelector('video')).toBeNull();
  });

  test('a signing failure is reported without falling back to an unsigned URL', async () => {
    const { container } = await setup({ video_url: null, video_unavailable: 'signing-failed' });
    await waitFor(() => expect(screen.getByRole('button', { name: /Media link could not be created/i })).toBeTruthy());
    expect(container.innerHTML).not.toContain(UNSIGNED_HOST);
  });

  test('missing configuration is reported to the operator', async () => {
    await setup({ video_url: null, video_unavailable: 'footage-bucket-not-configured' });
    await waitFor(() => expect(screen.getByRole('button', { name: /Media storage is not configured/i })).toBeTruthy());
  });

  test('an expired link fails over to the refresh control instead of a broken player', async () => {
    const { container } = await setup({ video_url: SIGNED, video_unavailable: null });
    await waitFor(() => expect(container.querySelector('video')).not.toBeNull());
    fireEvent.error(container.querySelector('video'));
    await waitFor(() => expect(screen.getByRole('button', { name: /Media link expired/i })).toBeTruthy());
    expect(container.querySelector('video')).toBeNull();
  });

  test('refreshing re-signs through the footage service without reloading links or scene state', async () => {
    const { container } = await setup({ video_url: SIGNED, video_unavailable: null });
    await waitFor(() => expect(container.querySelector('video')).not.toBeNull());
    fireEvent.error(container.querySelector('video'));
    const button = await screen.findByRole('button', { name: /Media link expired/i });

    footageService.getScenes.mockResolvedValue({ scenes: [{ id: 'f1', title: 'Clip one', duration_seconds: 20, video_url: SIGNED + '2', video_unavailable: null }] });
    fireEvent.click(button);

    await waitFor(() => expect(footageService.getScenes).toHaveBeenCalledTimes(2));
    expect(scriptsService.getScriptMetadata).toHaveBeenCalledTimes(1);
    expect(sceneLinksService.getLinksByEpisode).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(container.querySelector('video')).not.toBeNull());
    expect(container.querySelector('video').getAttribute('src')).toContain(SIGNED + '2');
  });

  test('switching to another footage item uses that item\u2019s own signed URL', async () => {
    const { container, rerender } = await setup({ video_url: SIGNED, video_unavailable: null });
    await waitFor(() => expect(container.querySelector('video')).not.toBeNull());
    footageService.getScenes.mockResolvedValue({ scenes: [{ id: 'f2', title: 'Clip two', duration_seconds: 20, video_url: SIGNED + '-two', video_unavailable: null }] });
    sceneLinksService.getLinksByEpisode.mockResolvedValue([{ script_metadata_id: 'a1', scene_id: 'f2' }]);
    rerender(<SceneLinking episodeId="e2" scriptId="s2" />);
    await waitFor(() => expect(container.querySelector('video')?.getAttribute('src')).toContain(SIGNED + '-two'));
  });
});
