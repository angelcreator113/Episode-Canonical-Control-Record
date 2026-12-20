/**
 * Phase 3 — identity transitions (Evoni, 2026-12-19).
 *
 * The Asset Library is private and ADMIN-only, so a transition from one
 * account to another has to be noticed: what the previous account read must
 * not be shown to, or reachable by, the next one.
 *
 * What is NOT a transition matters just as much: an ordinary token refresh
 * replaces authToken several times a day, and reading each one as a new
 * account would throw away every picker's list for nothing.
 *
 * The module keeps the epoch in module state, so each case re-imports it.
 */
import { describe, test, expect, beforeEach, vi, afterEach } from 'vitest';

const ADMIN = { sub: 'sub-admin-1', email: 'owner@example.invalid', groups: ['ADMIN'] };
const SAME_ADMIN_AGAIN = { sub: 'sub-admin-1', email: 'owner@example.invalid', groups: ['admin'] };
const ADMIN_DEMOTED = { sub: 'sub-admin-1', email: 'owner@example.invalid', groups: [] };
const OTHER = { sub: 'sub-helper-2', email: 'helper@example.invalid', groups: ['EDITOR'] };

const signIn = (account, token = 'header.payload.signature') => {
  localStorage.setItem('authToken', token);
  localStorage.setItem('refreshToken', 'refresh-token-value');
  localStorage.setItem('user', JSON.stringify(account));
};

const load = () => import('./authSession.js');

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
  vi.restoreAllMocks();
});
afterEach(() => { localStorage.clear(); });

describe('what the identity is made of', () => {
  test('it is the account, not the token', async () => {
    signIn(ADMIN, 'token-one');
    const { readIdentity } = await load();
    const first = readIdentity();
    localStorage.setItem('authToken', 'token-two-completely-different');
    expect(readIdentity()).toBe(first);
    expect(first).not.toContain('token-one');
    expect(first).not.toContain('token-two-completely-different');
  });

  test('it names the subject and the groups, in a stable order and case', async () => {
    signIn(ADMIN);
    const { readIdentity } = await load();
    expect(readIdentity()).toBe('sub-admin-1#admin');
    localStorage.setItem('user', JSON.stringify({ sub: 'sub-admin-1', groups: ['editor', 'ADMIN'] }));
    expect(readIdentity()).toBe('sub-admin-1#admin,editor');
  });

  test('no account and no token is anonymous', async () => {
    const { readIdentity } = await load();
    expect(readIdentity()).toBe('anonymous');
  });

  test('a token with no stored account is one identity, stable across refreshes', async () => {
    localStorage.setItem('authToken', 'token-one');
    const { readIdentity } = await load();
    expect(readIdentity()).toBe('session:unnamed');
    localStorage.setItem('authToken', 'token-two');
    expect(readIdentity()).toBe('session:unnamed');
  });

  test('unreadable storage is treated as no account, not as a crash', async () => {
    localStorage.setItem('user', '{not json');
    const { readIdentity } = await load();
    expect(readIdentity()).toBe('anonymous');
  });
});

describe('what counts as a transition', () => {
  test('an ordinary token refresh does not', async () => {
    signIn(ADMIN, 'token-one');
    const { syncIdentity, identityEpoch, subscribeIdentity } = await load();
    const seen = vi.fn();
    subscribeIdentity(seen);
    localStorage.setItem('authToken', 'token-two');       // what refreshAccessToken does
    expect(syncIdentity()).toBe(identityEpoch());
    expect(identityEpoch()).toBe(0);
    expect(seen).not.toHaveBeenCalled();
  });

  test('the same account written again, in another letter case, does not', async () => {
    signIn(ADMIN);
    const { syncIdentity, identityEpoch } = await load();
    localStorage.setItem('user', JSON.stringify(SAME_ADMIN_AGAIN));
    syncIdentity();
    expect(identityEpoch()).toBe(0);
  });

  test('a different account does', async () => {
    signIn(ADMIN);
    const { syncIdentity, identityEpoch, subscribeIdentity, currentIdentity } = await load();
    const seen = vi.fn();
    subscribeIdentity(seen);
    signIn(OTHER);                                        // signed in over a live session
    expect(syncIdentity()).toBe(1);
    expect(identityEpoch()).toBe(1);
    expect(currentIdentity()).toBe('sub-helper-2#editor');
    expect(seen).toHaveBeenCalledWith(1);
  });

  test('the same person losing ADMIN does', async () => {
    signIn(ADMIN);
    const { syncIdentity, identityEpoch } = await load();
    localStorage.setItem('user', JSON.stringify(ADMIN_DEMOTED));
    syncIdentity();
    expect(identityEpoch()).toBe(1);
  });

  test('signing out does', async () => {
    signIn(ADMIN);
    const { syncIdentity, identityEpoch, currentIdentity } = await load();
    localStorage.clear();
    syncIdentity();
    expect(identityEpoch()).toBe(1);
    expect(currentIdentity()).toBe('anonymous');
  });

  test('the epoch only rises, so an old stamp is always recognisable', async () => {
    signIn(ADMIN);
    const { syncIdentity, isCurrentEpoch } = await load();
    const asked = 0;
    signIn(OTHER); syncIdentity();
    signIn(ADMIN); syncIdentity();                        // back to the first account
    expect(isCurrentEpoch(asked)).toBe(false);            // not "the same account again"
    expect(isCurrentEpoch(2)).toBe(true);
  });

  test('a watcher that throws does not stop the others', async () => {
    signIn(ADMIN);
    const { syncIdentity, subscribeIdentity } = await load();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const second = vi.fn();
    subscribeIdentity(() => { throw new Error('a picker blew up'); });
    subscribeIdentity(second);
    signIn(OTHER);
    syncIdentity();
    expect(second).toHaveBeenCalledWith(1);
  });

  test('unsubscribing stops the notices', async () => {
    signIn(ADMIN);
    const { syncIdentity, subscribeIdentity } = await load();
    const seen = vi.fn();
    subscribeIdentity(seen)();
    signIn(OTHER);
    syncIdentity();
    expect(seen).not.toHaveBeenCalled();
  });
});

describe('another tab', () => {
  test('swapping the account is noticed — not only a sign-out', async () => {
    signIn(ADMIN);
    const { identityEpoch } = await load();
    const seen = [];
    (await load()).subscribeIdentity((e) => seen.push(e));
    signIn(OTHER);
    window.dispatchEvent(new StorageEvent('storage', { key: 'user', newValue: JSON.stringify(OTHER) }));
    expect(identityEpoch()).toBe(1);
    expect(seen).toEqual([1]);
  });

  test('a token replaced in another tab is not a swap', async () => {
    signIn(ADMIN, 'token-one');
    const { identityEpoch } = await load();
    localStorage.setItem('authToken', 'token-two');
    window.dispatchEvent(new StorageEvent('storage', { key: 'authToken', newValue: 'token-two' }));
    expect(identityEpoch()).toBe(0);
  });

  test('an unrelated key is ignored', async () => {
    signIn(ADMIN);
    const { identityEpoch } = await load();
    localStorage.setItem('sceneDraft', 'a scene in progress');
    window.dispatchEvent(new StorageEvent('storage', { key: 'sceneDraft', newValue: 'a scene in progress' }));
    expect(identityEpoch()).toBe(0);
  });
});

describe('the service worker is told', () => {
  test('the controlling worker is asked to drop its copies', async () => {
    signIn(ADMIN);
    const postMessage = vi.fn();
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true, value: { controller: { postMessage }, getRegistration: vi.fn() },
    });
    const { syncIdentity } = await load();
    signIn(OTHER);
    syncIdentity();
    expect(postMessage).toHaveBeenCalledWith({ type: 'IDENTITY_CHANGED' });
  });

  test('with no controller yet, the registration is used', async () => {
    signIn(ADMIN);
    const postMessage = vi.fn();
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { controller: null, getRegistration: vi.fn(async () => ({ active: { postMessage } })) },
    });
    const { syncIdentity } = await load();
    signIn(OTHER);
    syncIdentity();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(postMessage).toHaveBeenCalledWith({ type: 'IDENTITY_CHANGED' });
  });

  test('no service worker at all is not an error', async () => {
    signIn(ADMIN);
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: undefined });
    const { syncIdentity, identityEpoch } = await load();
    signIn(OTHER);
    expect(() => syncIdentity()).not.toThrow();
    expect(identityEpoch()).toBe(1);
  });

  test('a worker that refuses the message does not block the transition', async () => {
    signIn(ADMIN);
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { controller: { postMessage: () => { throw new Error('no'); } } },
    });
    const { syncIdentity, identityEpoch } = await load();
    signIn(OTHER);
    expect(() => syncIdentity()).not.toThrow();
    expect(identityEpoch()).toBe(1);
  });
});

describe('the forced sign-out clears the account, not just its token', () => {
  test('authToken, the legacy token, the refresh token AND the account all go', async () => {
    signIn(ADMIN);
    localStorage.setItem('token', 'the-legacy-key');
    localStorage.setItem('sceneDraft', 'a scene in progress');
    const postMessage = vi.fn();
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true, value: { controller: { postMessage } },
    });
    // clearStoredSession is what wipeSessionAndRedirect does once past its DEV
    // early return. `import.meta.env.DEV` is replaced at build time, so the
    // redirect itself is only reachable in a production bundle; that part is
    // in the Playwright plan.
    const { clearStoredSession, identityEpoch, currentIdentity } = await load();

    clearStoredSession();

    expect(localStorage.getItem('authToken')).toBeNull();
    expect(localStorage.getItem('token')).toBeNull();        // the legacy key, read in five places
    expect(localStorage.getItem('refreshToken')).toBeNull();
    expect(localStorage.getItem('user')).toBeNull();         // the account itself
    expect(localStorage.getItem('sceneDraft')).toBe('a scene in progress');   // the user's own work
    expect(identityEpoch()).toBe(1);
    expect(currentIdentity()).toBe('anonymous');
    expect(postMessage).toHaveBeenCalledWith({ type: 'IDENTITY_CHANGED' });
  });

  test('in DEV nothing is cleared, exactly as before (hot reload keeps the session)', async () => {
    signIn(ADMIN);
    const { wipeSessionAndRedirect } = await load();
    wipeSessionAndRedirect();
    expect(localStorage.getItem('authToken')).toBe('header.payload.signature');
  });
});
