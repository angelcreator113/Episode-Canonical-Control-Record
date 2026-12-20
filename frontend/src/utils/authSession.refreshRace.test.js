/**
 * P3A-1 — a token refresh that is already in flight when the account changes
 * (Evoni, 2026-12-19; found in the Phase 3A browser run, release blocker).
 *
 * Observed in a real browser before this fix:
 *   - the refresh SUCCEEDS late  -> localStorage.authToken was overwritten
 *     with a token minted for the PREVIOUS account, while `user` was the new
 *     one. Every later request then went out as the wrong account.
 *   - the refresh FAILS late     -> refreshEndsSession said the session was
 *     over, so the NEW account was signed out and sent to /login.
 *
 * A refresh belongs to the session that started it. The epoch from
 * utils/authSession is that session's name — not the token, which the refresh
 * itself replaces. Nothing a refresh learns may be written, cleared, retried
 * or acted on once the epoch has moved on.
 *
 * No network: axios.post is replaced by a deferred this file releases by hand,
 * which is what "genuinely pending" means here.
 */
import { vi, describe, test, expect, beforeEach, afterEach } from 'vitest';

vi.mock('axios', async (importOriginal) => {
  const actual = await importOriginal();
  const mocked = function axiosFn(config) { return actual.default(config); };
  Object.assign(mocked, actual.default);
  mocked.post = vi.fn();
  return { default: mocked };
});

import axios from 'axios';
import {
  refreshAccessTokenOnce, refreshEndsSession, syncIdentity, identityEpoch, currentIdentity,
} from './authSession';

const ADMIN = { sub: 'sub-admin-1', email: 'owner@example.invalid', groups: ['ADMIN'] };
const VIEWER = { sub: 'sub-helper-2', email: 'helper@example.invalid', groups: ['EDITOR'] };
const DEMOTED = { sub: 'sub-admin-1', email: 'owner@example.invalid', groups: [] };

/** A session, as signing in leaves it. The values are synthetic placeholders. */
const signIn = (account, token = 'tokenA') => {
  localStorage.setItem('authToken', token);
  localStorage.setItem('refreshToken', 'refreshA');
  localStorage.setItem('user', JSON.stringify(account));
  syncIdentity();
};

/** A refresh request held open until the test releases it. */
function heldRefresh() {
  let settle;
  const gate = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  let calls = 0;
  axios.post.mockImplementation(() => { calls += 1; return gate; });
  return {
    get calls() { return calls; },
    succeed: (accessToken = 'tokenB-from-the-old-session') => settle.resolve({ status: 200, data: { data: { accessToken } } }),
    refuse: (status = 401) => settle.reject(Object.assign(new Error(`Request failed with status code ${status}`), { response: { status, data: { code: 'AUTH_REFRESH_FAILED' } } })),
  };
}

const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });

let warn; let errorLog;
beforeEach(() => {
  localStorage.clear();
  vi.mocked(axios.post).mockReset();
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
  syncIdentity();
});
afterEach(() => { warn.mockRestore(); errorLog.mockRestore(); localStorage.clear(); });

describe('a refresh that is genuinely pending when the account changes', () => {
  test('late SUCCESS does not overwrite the new session\'s token', async () => {
    signIn(ADMIN);
    const gate = heldRefresh();
    const pending = refreshAccessTokenOnce().catch((e) => e);
    await flush();
    expect(gate.calls).toBe(1);                       // the refresh really is open
    expect(localStorage.getItem('authToken')).toBe('tokenA');

    signIn(VIEWER, 'tokenV');                         // the account changes underneath it
    gate.succeed('tokenB-from-the-old-session');
    const outcome = await pending;

    expect(localStorage.getItem('authToken')).toBe('tokenV');
    expect(outcome).toBeInstanceOf(Error);
    expect(refreshEndsSession(outcome)).toBe(false);  // and it is NOT read as a dead session
  });

  test('late REJECTION does not end the new session', async () => {
    signIn(ADMIN);
    const gate = heldRefresh();
    const pending = refreshAccessTokenOnce().catch((e) => e);
    await flush();
    expect(gate.calls).toBe(1);

    signIn(VIEWER, 'tokenV');
    gate.refuse(401);
    const outcome = await pending;

    expect(refreshEndsSession(outcome)).toBe(false);  // the caller must not wipe
    expect(localStorage.getItem('authToken')).toBe('tokenV');
    expect(localStorage.getItem('user')).toBe(JSON.stringify(VIEWER));
  });

  test('a logout during a refresh is not undone by its success', async () => {
    signIn(ADMIN);
    const gate = heldRefresh();
    const pending = refreshAccessTokenOnce().catch((e) => e);
    await flush();

    localStorage.clear();                             // signed out
    syncIdentity();
    gate.succeed('tokenB-from-the-old-session');
    await pending;

    expect(localStorage.getItem('authToken')).toBeNull();
    expect(currentIdentity()).toBe('anonymous');
  });

  test('losing ADMIN during a refresh stops it writing anything', async () => {
    signIn(ADMIN);
    const gate = heldRefresh();
    const pending = refreshAccessTokenOnce().catch((e) => e);
    await flush();

    localStorage.setItem('user', JSON.stringify(DEMOTED));
    localStorage.setItem('authToken', 'tokenDemoted');
    syncIdentity();
    gate.succeed('tokenB-from-the-old-session');
    await pending;

    expect(localStorage.getItem('authToken')).toBe('tokenDemoted');
  });

  test('signing out and back in as the SAME person is still a new session', async () => {
    signIn(ADMIN);
    const gate = heldRefresh();
    const pending = refreshAccessTokenOnce().catch((e) => e);
    await flush();

    localStorage.clear(); syncIdentity();              // logout
    signIn(ADMIN, 'tokenA2');                          // login again, same account
    expect(identityEpoch()).toBeGreaterThan(0);
    gate.succeed('tokenB-from-the-old-session');
    const outcome = await pending;

    expect(localStorage.getItem('authToken')).toBe('tokenA2');
    expect(refreshEndsSession(outcome)).toBe(false);
  });
});

describe('one refresh per session, never shared across sessions', () => {
  test('two callers in the SAME session still share one refresh', async () => {
    signIn(ADMIN);
    const gate = heldRefresh();
    const a = refreshAccessTokenOnce();
    const b = refreshAccessTokenOnce();
    await flush();
    expect(gate.calls).toBe(1);
    expect(a).toBe(b);
    gate.succeed('tokenB');
    await expect(a).resolves.toBe('tokenB');
    expect(localStorage.getItem('authToken')).toBe('tokenB');
  });

  test('a NEW session does not join the old session\'s pending refresh', async () => {
    signIn(ADMIN);
    let settleOld;
    const oldGate = new Promise((resolve) => { settleOld = resolve; });
    const calls = [];
    axios.post.mockImplementation(() => {
      calls.push('call');
      return calls.length === 1 ? oldGate : Promise.resolve({ status: 200, data: { data: { accessToken: 'tokenV2' } } });
    });
    const stale = refreshAccessTokenOnce().catch((e) => e);
    await flush();
    expect(calls).toHaveLength(1);

    signIn(VIEWER, 'tokenV');
    const fresh = refreshAccessTokenOnce();
    await flush();
    expect(calls).toHaveLength(2);                     // its own call, not the old one
    expect(fresh).not.toBe(stale);
    await expect(fresh).resolves.toBe('tokenV2');
    expect(localStorage.getItem('authToken')).toBe('tokenV2');

    // And the old one finishing afterwards changes nothing.
    settleOld({ status: 200, data: { data: { accessToken: 'tokenB-from-the-old-session' } } });
    await stale;
    await flush();
    expect(localStorage.getItem('authToken')).toBe('tokenV2');
  });

  test('an old refresh settling does not clear the new session\'s in-flight refresh', async () => {
    signIn(ADMIN);
    let settleOld;
    const oldGate = new Promise((resolve) => { settleOld = resolve; });
    let settleNew;
    const newGate = new Promise((resolve) => { settleNew = resolve; });
    let n = 0;
    axios.post.mockImplementation(() => { n += 1; return n === 1 ? oldGate : newGate; });

    const stale = refreshAccessTokenOnce().catch((e) => e);
    await flush();
    signIn(VIEWER, 'tokenV');
    const fresh = refreshAccessTokenOnce();
    await flush();

    settleOld({ status: 200, data: { data: { accessToken: 'tokenB-from-the-old-session' } } });
    await stale;
    await flush();

    // Still single-flight for the new session: a third caller joins `fresh`.
    const alsoFresh = refreshAccessTokenOnce();
    expect(alsoFresh).toBe(fresh);
    expect(n).toBe(2);

    settleNew({ status: 200, data: { data: { accessToken: 'tokenV2' } } });
    await expect(fresh).resolves.toBe('tokenV2');
    expect(localStorage.getItem('authToken')).toBe('tokenV2');
  });
});

describe('the ordinary cases keep working', () => {
  test('a same-user refresh still writes the new token and resolves with it', async () => {
    signIn(ADMIN);
    axios.post.mockResolvedValue({ status: 200, data: { data: { accessToken: 'tokenB' } } });
    await expect(refreshAccessTokenOnce()).resolves.toBe('tokenB');
    expect(localStorage.getItem('authToken')).toBe('tokenB');
    expect(identityEpoch()).toBe(syncIdentity());      // not a new session
  });

  test('a refusal in the SAME session still ends it (legitimate forced logout)', async () => {
    signIn(ADMIN);
    axios.post.mockRejectedValue(Object.assign(new Error('401'), { response: { status: 401, data: {} } }));
    const outcome = await refreshAccessTokenOnce().catch((e) => e);
    expect(refreshEndsSession(outcome)).toBe(true);
  });

  test('no refresh token at all still ends the session', async () => {
    localStorage.setItem('user', JSON.stringify(ADMIN));
    localStorage.setItem('authToken', 'tokenA');
    syncIdentity();
    const outcome = await refreshAccessTokenOnce().catch((e) => e);
    expect(refreshEndsSession(outcome)).toBe(true);
  });
});
