/**
 * Phase 2 — the one place that decides what a refused catalog read says
 * (Evoni, 2026-12-19).
 *
 * readFailure is the whole shared layer: every one of the eleven consumers
 * calls it and shows what it returns. So the seven states the brief names —
 * loading, a successful empty list, a successful populated list, 401, 403,
 * 500, and no connection — are decided here, once, and this file is where
 * they are pinned. Loading and the two successful states are the absence of a
 * failure (readFailure returns null for them), which is asserted below and
 * again in each consumer's own test.
 *
 * Nothing here renders; no network, no clock, no token.
 */
import { describe, test, expect } from 'vitest';
import {
  readFailure,
  readFailureKind,
  CATALOG_ADMIN_ONLY_MESSAGE,
  CATALOG_FAILURE_SENTENCES,
  COULD_NOT_VERIFY,
  ADMIN_ONLY_CODE,
} from './authGroups';

/** An axios-shaped rejection: what api.get hands a .catch(). */
const httpError = (status, body) => ({
  message: `Request failed with status code ${status}`,
  response: { status, data: body },
});

/** What axios hands a .catch() when the request never reached a server. */
const networkError = () => Object.assign(new Error('Network Error'), { response: undefined });

describe('readFailureKind: one kind per distinguishable state', () => {
  test.each([
    ['access restricted (403)', httpError(403, { error: 'Forbidden', code: ADMIN_ONLY_CODE }), 'restricted'],
    ['session expired (401)', httpError(401, { error: 'Unauthorized', code: 'AUTH_REQUIRED' }), 'session'],
    ['server failure (500)', httpError(500, { error: 'Failed to get assets' }), 'server'],
    ['server failure (503)', httpError(503, { error: 'Service Unavailable' }), 'server'],
    ['network failure', networkError(), 'network'],
    ['anything else with a response (404)', httpError(404, { error: 'Not found' }), 'unknown'],
  ])('%s', (_name, err, kind) => {
    expect(readFailureKind(err)).toBe(kind);
  });

  test('no error at all is not a failure: loading and both successful states', () => {
    expect(readFailureKind(null)).toBeNull();
    expect(readFailureKind(undefined)).toBeNull();
    expect(readFailure(null)).toBeNull();
    expect(readFailure(undefined)).toBeNull();
  });
});

describe('readFailure: the sentence a person is shown', () => {
  test('403 is the admin-only sentence and is marked restricted', () => {
    const failure = readFailure(httpError(403, { error: 'Admin access required', code: ADMIN_ONLY_CODE }));
    expect([failure.kind, failure.restricted]).toEqual(['restricted', true]);
    expect(typeof failure.message).toBe('string');
    expect(failure.message.length).toBeGreaterThan(0);
  });

  test('a caller may give its own restricted sentence, so a picker can say what it cannot offer', () => {
    const own = 'Your files are for admins at the moment, so there is nothing to choose from here.';
    const failure = readFailure(httpError(403, { code: ADMIN_ONLY_CODE }), { sentence: own });
    expect(failure.message).toBe(own);
  });

  test('without a sentence of its own, 403 falls back to the shared admin-only wording', () => {
    const failure = readFailure(httpError(403, { code: ADMIN_ONLY_CODE }));
    expect(failure.message).toBe(CATALOG_ADMIN_ONLY_MESSAGE);
  });

  test.each([
    ['session', httpError(401, { code: 'AUTH_REQUIRED' })],
    ['server', httpError(500, { error: 'Failed to get assets' })],
    ['network', networkError()],
    ['unknown', httpError(418, { error: 'Teapot' })],
  ])('%s keeps its own sentence and is not marked restricted', (kind, err) => {
    const failure = readFailure(err, { sentence: 'a picker sentence' });
    expect([failure.kind, failure.restricted, failure.message])
      .toEqual([kind, false, CATALOG_FAILURE_SENTENCES[kind]]);
  });

  test('no raw server or database text ever reaches the sentence', () => {
    const leaky = httpError(500, {
      error: 'Failed to get labels',
      message: 'relation "asset_labels" does not exist',
      stack: 'at Query.run (/srv/app/node_modules/sequelize/lib/dialects/postgres/query.js:76:25)',
    });
    const failure = readFailure(leaky);
    for (const forbidden of ['asset_labels', 'relation', 'sequelize', 'does not exist', 'node_modules', 'Query.run']) {
      expect(failure.message.toLowerCase()).not.toContain(forbidden.toLowerCase());
    }
    expect(failure.message).toBe(CATALOG_FAILURE_SENTENCES.server);
  });

  test('a 403 carrying a leaky body is still answered with a sentence of ours', () => {
    const failure = readFailure(httpError(403, {
      error: 'column EpisodeAsset.usage_type does not exist',
      code: ADMIN_ONLY_CODE,
    }));
    expect(failure.message.toLowerCase()).not.toContain('usage_type');
  });

  test('every sentence is plain and speaks to the person, not the machine', () => {
    for (const sentence of Object.values(CATALOG_FAILURE_SENTENCES)) {
      expect(sentence.trim()).toBe(sentence);
      expect(sentence.endsWith('.')).toBe(true);
      expect(/\b(error|exception|undefined|null|500|403|401)\b/i.test(sentence)).toBe(false);
    }
  });

  // Phase 3 (Evoni, 2026-12-19): an answer dropped because the account
  // changed mid-flight. It is not a failure of the read and must never read
  // as one -- the screen asks again as the new account on its own.
  test('an answer dropped because the account changed is its own kind', () => {
    const dropped = Object.assign(new Error('The signed-in account changed while this request was in flight'), {
      code: 'IDENTITY_CHANGED', identityChanged: true,
    });
    expect(readFailureKind(dropped)).toBe('switched');
    const failure = readFailure(dropped);
    expect(failure.kind).toBe('switched');
    expect(failure.restricted).toBe(false);
    expect(failure.message).toBe('The signed-in account changed. Checking again.');
  });

  test('it is not read as no connection, which is what an error with no response would be', () => {
    const dropped = Object.assign(new Error('dropped'), { code: 'IDENTITY_CHANGED' });
    expect(dropped.response).toBeUndefined();
    expect(readFailureKind(dropped)).not.toBe('network');
  });

  test('the production-workflow wording is the exact phrase Evoni asked for', () => {
    expect(COULD_NOT_VERIFY).toBe('Could not verify.');
  });
});
