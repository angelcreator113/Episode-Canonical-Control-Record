/**
 * Phase 3 — answers that land after the account changed (Evoni, 2026-12-19).
 *
 * A catalog read is in flight when someone signs out, or signs in as someone
 * else. The answer belongs to the account that asked. apiClient stamps every
 * request with the identity epoch in force when it is sent, and refuses to
 * hand back an answer stamped with an older one — whether it is a 200 full of
 * private rows or a 401 that would otherwise wipe the new account's session.
 *
 * The stamp is a counter, never the token: a token is replaced on every
 * ordinary refresh and is a secret besides.
 *
 * The interceptors are called the way the house tests call them
 * (api.keepSession.test.js), so no network and no new dependency is involved.
 */
import { vi, describe, beforeEach, afterEach, test, expect } from 'vitest';

vi.mock('axios', async (importOriginal) => {
  const actual = await importOriginal();
  const mockedDefault = function axiosFn(config) { return actual.default(config); };
  Object.assign(mockedDefault, actual.default);
  mockedDefault.post = vi.fn();
  return { default: mockedDefault };
});

import axios from 'axios';
import apiClient from './api';
import { syncIdentity, identityEpoch } from '../utils/authSession';

const ADMIN = { sub: 'sub-admin-1', groups: ['ADMIN'] };
const OTHER = { sub: 'sub-helper-2', groups: ['EDITOR'] };

const signIn = (account) => {
  localStorage.setItem('authToken', 'header.payload.signature');
  localStorage.setItem('refreshToken', 'refresh-token-value');
  localStorage.setItem('user', JSON.stringify(account));
};

const onRequest = () => apiClient.interceptors.request.handlers.find((h) => h && typeof h.fulfilled === 'function').fulfilled;
const onAnswer = () => apiClient.interceptors.response.handlers.find((h) => h && typeof h.fulfilled === 'function').fulfilled;
const onFailure = () => apiClient.interceptors.response.handlers.find((h) => h && typeof h.rejected === 'function').rejected;

/** A request as the interceptor leaves it: stamped with the identity that asked. */
const sent = (url = '/api/v1/assets', extra = {}) => onRequest()({ url, method: 'get', headers: {}, ...extra });

let originalLocation;
let warn;
let errorLog;
beforeEach(() => {
  localStorage.clear();
  originalLocation = window.location;
  delete window.location;
  window.location = { href: '' };
  vi.mocked(axios.post).mockReset();
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
  signIn(ADMIN);
  syncIdentity();                  // whatever ran before, start from this account
});
afterEach(() => {
  window.location = originalLocation;
  warn.mockRestore();
  errorLog.mockRestore();
  localStorage.clear();
});

describe('the stamp', () => {
  test('is the epoch, and no token value is put on the request', () => {
    const config = sent();
    expect(config.__identityEpoch).toBe(identityEpoch());
    expect(typeof config.__identityEpoch).toBe('number');
    expect(JSON.stringify(config.__identityEpoch)).not.toContain('header.payload.signature');
  });

  test('the Authorization header is still added, exactly as before', () => {
    expect(sent().headers.Authorization).toBe('Bearer header.payload.signature');
  });

  test('a retry is stamped afresh, with the identity in force when it is actually sent', () => {
    const first = sent();
    signIn(OTHER);
    syncIdentity();
    const retried = onRequest()({ ...first, _retried: true });
    expect(retried.__identityEpoch).toBe(identityEpoch());
    expect(retried.__identityEpoch).not.toBe(first.__identityEpoch);
  });
});

describe('a late answer from a previous account', () => {
  test('a 200 full of catalog rows never reaches the caller', async () => {
    const config = sent();
    signIn(OTHER); syncIdentity();                 // signed in as someone else, mid-read
    const answer = { status: 200, config, data: { data: [{ id: 'asset-1', name: 'a private picture' }] } };

    await expect(Promise.resolve(onAnswer()(answer)))
      .rejects.toMatchObject({ code: 'IDENTITY_CHANGED', identityChanged: true });
  });

  test('the rejection names the request and carries none of the body', async () => {
    const config = sent();
    signIn(OTHER); syncIdentity();
    const answer = { status: 200, config, data: { data: [{ s3_url_raw: 'https://private.example.invalid/x.png' }] } };

    const err = await Promise.resolve(onAnswer()(answer)).catch((e) => e);
    expect(err.config).toEqual({ url: '/api/v1/assets', method: 'get' });
    expect(err.response).toBeUndefined();
    expect(JSON.stringify(err.config)).not.toContain('private.example.invalid');
    expect(err.message).not.toContain('private.example.invalid');
  });

  test('its 401 does not wipe the session the new account just started', async () => {
    const config = sent('/api/v1/assets/pending');
    signIn(OTHER); syncIdentity();
    const failure = { response: { status: 401, data: { code: 'AUTH_REQUIRED' } }, config };

    await expect(onFailure()(failure)).rejects.toMatchObject({ code: 'IDENTITY_CHANGED' });
    expect(localStorage.getItem('authToken')).toBe('header.payload.signature');
    expect(localStorage.getItem('user')).toBe(JSON.stringify(OTHER));   // still signed in
    expect(window.location.href).toBe('');                              // no redirect
  });

  test('its AUTH_INVALID_TOKEN is not refreshed and not retried', async () => {
    const config = sent();
    signIn(OTHER); syncIdentity();
    const failure = { response: { status: 401, data: { code: 'AUTH_INVALID_TOKEN' } }, config };

    await expect(onFailure()(failure)).rejects.toMatchObject({ code: 'IDENTITY_CHANGED' });
    expect(axios.post).not.toHaveBeenCalled();     // no refresh on a dead account's behalf
  });

  test('its 403 is dropped too — the new account is not told it was refused', async () => {
    const config = sent();
    signIn(OTHER); syncIdentity();
    const failure = { response: { status: 403, data: { code: 'AUTH_GROUP_REQUIRED' } }, config };

    await expect(onFailure()(failure)).rejects.toMatchObject({ code: 'IDENTITY_CHANGED' });
  });

  test('a sign-out counts, not only a swap', async () => {
    const config = sent();
    localStorage.clear(); syncIdentity();
    const answer = { status: 200, config, data: { data: [{ id: 'asset-1' }] } };
    await expect(Promise.resolve(onAnswer()(answer))).rejects.toMatchObject({ code: 'IDENTITY_CHANGED' });
  });

  test('the same person losing ADMIN counts', async () => {
    const config = sent();
    localStorage.setItem('user', JSON.stringify({ sub: 'sub-admin-1', groups: [] }));
    syncIdentity();
    const answer = { status: 200, config, data: { data: [{ id: 'asset-1' }] } };
    await expect(Promise.resolve(onAnswer()(answer))).rejects.toMatchObject({ code: 'IDENTITY_CHANGED' });
  });
});

describe('P3A-1: a refresh that was in flight when the account changed', () => {
  // The interceptor's own part of the fix. The refresh itself is covered in
  // utils/authSession.refreshRace.test.js; here it is whether the interceptor
  // retries, wipes, or redirects on behalf of a session that has ended.
  // The faithful way to make a refresh stale: the account changes while the
  // refresh request is in the air, and then it answers. `how` is what the
  // refresh endpoint finally says.
  const refreshLands = (how) => vi.mocked(axios.post).mockImplementation(async () => {
    signIn(OTHER);
    syncIdentity();
    if (how === 'refused') {
      throw Object.assign(new Error('Request failed with status code 401'), { response: { status: 401, data: { code: 'AUTH_REFRESH_FAILED' } } });
    }
    return { status: 200, data: { data: { accessToken: 'a.fresh.token' } } };
  });

  test('a stale refresh failure does not wipe or redirect — it is reported as a changed account', async () => {
    const config = sent();
    refreshLands('refused');
    const failure = { response: { status: 401, data: { code: 'AUTH_INVALID_TOKEN' } }, config };

    await expect(onFailure()(failure)).rejects.toMatchObject({ code: 'IDENTITY_CHANGED' });
    // The session that is signed in NOW is untouched: not wiped, not sent away.
    expect(localStorage.getItem('user')).toBe(JSON.stringify(OTHER));
    expect(localStorage.getItem('authToken')).toBe('header.payload.signature');
    expect(window.location.href).toBe('');
  });

  test('a refresh that succeeds after the account changed does not retry the old request', async () => {
    const config = sent();
    refreshLands('ok');
    const failure = { response: { status: 401, data: { code: 'AUTH_INVALID_TOKEN' } }, config };

    await expect(onFailure()(failure)).rejects.toMatchObject({ code: 'IDENTITY_CHANGED' });
    expect(config._retried).toBeUndefined();          // never sent again
  });

  test('a keepSession request is not retried for a session that has ended either', async () => {
    const config = sent('/api/v1/episode-clips/ep', { keepSession: true, method: 'post' });
    refreshLands('refused');
    const failure = { response: { status: 401, data: { code: 'AUTH_INVALID_TOKEN' } }, config };

    const err = await onFailure()(failure).catch((e) => e);
    expect(err.code).toBe('IDENTITY_CHANGED');
    expect(err.sessionExpired).toBeUndefined();       // not reported as an expired sign-in
  });

  test('the next request after all that carries the CURRENT account\'s credential', () => {
    signIn(OTHER);
    syncIdentity();
    localStorage.setItem('authToken', 'the.current.account.token');
    const next = sent('/api/v1/assets');
    expect(next.headers.Authorization).toBe('Bearer the.current.account.token');
    expect(next.__identityEpoch).toBe(identityEpoch());
  });

  test('an unrelated request is treated the same way — the client is shared', async () => {
    const config = sent('/api/v1/episodes');
    refreshLands('refused');
    const failure = { response: { status: 401, data: { code: 'AUTH_INVALID_TOKEN' } }, config };
    await expect(onFailure()(failure)).rejects.toMatchObject({ code: 'IDENTITY_CHANGED' });
    expect(window.location.href).toBe('');
  });
});

describe('the ordinary cases are untouched', () => {
  test('an answer for the account still signed in comes back as it always did', () => {
    const answer = { status: 200, config: sent(), data: { data: [{ id: 'asset-1' }] } };
    expect(onAnswer()(answer)).toBe(answer);
  });

  test('a token refresh mid-read is not a switch, so the answer is kept', () => {
    const config = sent();
    localStorage.setItem('authToken', 'a.brand.new-token');   // what refreshAccessToken does
    syncIdentity();
    const answer = { status: 200, config, data: { data: [{ id: 'asset-1' }] } };
    expect(onAnswer()(answer)).toBe(answer);
  });

  test('a 403 for the current account still passes through as a refusal', async () => {
    const failure = { response: { status: 403, data: { code: 'AUTH_GROUP_REQUIRED' } }, config: sent() };
    await expect(onFailure()(failure)).rejects.toBe(failure);
  });

  test('a request with no stamp at all is left alone', () => {
    const answer = { status: 200, config: { url: '/api/v1/assets', method: 'get' }, data: { data: [] } };
    expect(onAnswer()(answer)).toBe(answer);
  });

  test('an error with no config at all is left alone', async () => {
    const failure = { response: { status: 500, data: { error: 'boom' } } };
    await expect(onFailure()(failure)).rejects.toBe(failure);
  });
});
