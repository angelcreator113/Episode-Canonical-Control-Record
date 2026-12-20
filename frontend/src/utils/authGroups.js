/**
 * authGroups — Cognito group checks for the signed-in user.
 *
 * The stored user (login response, cognitoPasswordAuthService) carries
 * `groups` from the token's cognito:groups claim and never a `role`, so page
 * checks must test groups. Case-insensitive, plain toLowerCase(), matching
 * authorize() in src/middleware/auth.js. Pool groups: admin, editor, viewer.
 */

// What a page shows when the server kept a scene, set or footage write for
// an admin (pass it to adminOnlyMessage below), and the notice on a page a
// signed-in person may open but not edit. Display only.
export const SCENE_ADMIN_ONLY_MESSAGE = 'Only an admin can change scenes, sets or footage.';
export const VIEW_ONLY_NOTICE = 'View-only — Admin editing required';
export function sceneAdminOnlyMessage(err) {
  return adminOnlyMessage(err, SCENE_ADMIN_ONLY_MESSAGE);
}

export const userInGroup = (user, group) => {
  if (!user || !Array.isArray(user.groups) || typeof group !== 'string') return false;
  const wanted = group.toLowerCase();
  return user.groups.some((g) => typeof g === 'string' && g.toLowerCase() === wanted);
};

export const isAdmin = (user) => userInGroup(user, 'admin');

// A write the server kept for an admin answers 403 with this code: from
// authorize(['ADMIN']) with its own wording ("User must be in one of these
// groups: ADMIN"), or from a handler that refuses one field with a sentence
// of its own. adminOnlyMessage(err) is what to show a person: the handler's
// sentence when it sent one, else the page's sentence; null when the error
// is anything else, so callers keep their own message. Display only: the
// server is the guard.
export const ADMIN_ONLY_CODE = 'AUTH_GROUP_REQUIRED';
export const PLAN_ADMIN_ONLY_MESSAGE = 'Only an admin can change the production plan.';
const MIDDLEWARE_WORDING = /^User must be in one of these groups/i;

export const adminOnlyMessage = (err, sentence = PLAN_ADMIN_ONLY_MESSAGE) => {
  const res = err?.response;
  if (!res || res.status !== 403 || res.data?.code !== ADMIN_ONLY_CODE) return null;
  const own = res.data.message;
  return typeof own === 'string' && own.trim() && !MIDDLEWARE_WORDING.test(own) ? own : sentence;
};

// ── Reading a catalog the server keeps for an admin (Evoni, 2026-12-19) ────
//
// The eight asset catalog reads are ADMIN-only while scoped creator and
// collaborator permissions do not exist yet, so GET /api/v1/assets answers 403
// AUTH_GROUP_REQUIRED to a viewer or an editor and 401 to anyone signed out.
// Before this, every consumer turned any failure into an empty array, so a
// refusal looked exactly like an empty library -- and in the production
// checklist, like work that had not been done.
//
// readFailure() names which of the seven things happened, in ONE place, from
// the same codes adminOnlyMessage already reads. It is not another permission
// system: the server is the guard, this only says why. The sentences are fixed
// so that no raw server or database message ever reaches a person -- issue
// 3891 answers 500 with `column EpisodeAsset.usage_type does not exist`, and
// the missing asset_labels table with `relation "asset_labels" does not
// exist`; neither is for anyone to read.
export const CATALOG_ADMIN_ONLY_MESSAGE = 'Your files are for admins at the moment. Ask Evoni to add your account to the admin group.';
export const COULD_NOT_VERIFY = 'Could not verify.';

export const CATALOG_FAILURE_SENTENCES = {
  restricted: CATALOG_ADMIN_ONLY_MESSAGE,
  session: 'Your sign-in has ended. Sign in again to see your files.',
  server: 'Your files could not be read just now. Try again in a moment.',
  network: 'No connection, so your files could not be read. Check the connection and try again.',
  // Phase 3 (Evoni, 2026-12-19): the answer arrived after the signed-in
  // account changed, so it was dropped unread. The screen re-reads under the
  // new account on its own, so this says what is happening, not that
  // something failed.
  switched: 'The signed-in account changed. Checking again.',
  unknown: 'Your files could not be read just now. Try again in a moment.',
};

/**
 * Which kind of failure a catalog read came back with, or null for no error:
 *   restricted  403 -- signed in, but not in the admin group
 *   session     401 -- not signed in, or the sign-in has ended
 *   server      5xx -- the server failed (its own words are never shown)
 *   network     no response at all
 *   switched    the account changed while the read was in flight
 *   unknown     any other answer
 */
export function readFailureKind(err) {
  if (!err) return null;
  // Dropped because the account changed mid-flight (services/api.js). Checked
  // before the response, because such an error carries none.
  if (err.identityChanged || err.code === 'IDENTITY_CHANGED') return 'switched';
  const res = err.response;
  if (!res) return 'network';
  const status = Number(res.status);
  if (status === 403) return 'restricted';
  if (status === 401) return 'session';
  if (status >= 500) return 'server';
  return 'unknown';
}

/**
 * A catalog read's failure as a page can show it: { kind, message,
 * restricted }, or null when there was no error. `sentence` replaces the
 * admins-only wording for a page that says it its own way. For a 403 the
 * server's own sentence is preferred when it sent one (adminOnlyMessage);
 * for everything else the sentence is this file's, never the server's.
 */
export function readFailure(err, { sentence } = {}) {
  const kind = readFailureKind(err);
  if (!kind) return null;
  const own = sentence || CATALOG_ADMIN_ONLY_MESSAGE;
  const message = kind === 'restricted'
    ? (adminOnlyMessage(err, own) || own)
    : CATALOG_FAILURE_SENTENCES[kind];
  return { kind, message, restricted: kind === 'restricted' };
}
