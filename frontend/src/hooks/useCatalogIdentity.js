/**
 * useCatalogIdentity — the identity epoch, as a React value (Phase 3, Evoni
 * 2026-12-19).
 *
 * The Asset Library is ADMIN-only and private. When the signed-in account
 * changes — a sign-out, a sign-in over a live session, another tab swapping
 * accounts, the same person losing ADMIN — anything a screen is holding from
 * the catalog belongs to the previous account and must go: rows, thumbnails,
 * the picker's list, the read it has in flight.
 *
 * A screen uses this by putting the returned number in its read effect's
 * dependencies and clearing its catalog state when it changes. The number is
 * a counter from utils/authSession; it is never a token, and it only rises,
 * so a stale answer is always recognisable.
 *
 * What it does NOT touch: saved scenes, placed objects, season pictures
 * already chosen, canvas strokes, drafts. Those are the user's own work, not
 * the catalog's private rows.
 */
import { useEffect, useRef, useState } from 'react';
import { identityEpoch, subscribeIdentity, syncIdentity } from '../utils/authSession';

export default function useCatalogIdentity() {
  const [epoch, setEpoch] = useState(() => identityEpoch());

  useEffect(() => {
    // Catch a transition that happened between the first render and this
    // effect (a sign-out mid-mount), then follow every later one.
    const unsubscribe = subscribeIdentity(setEpoch);
    setEpoch(syncIdentity());
    return unsubscribe;
  }, []);

  return epoch;
}

/**
 * The same number, plus a reset that runs on each transition and NOT on the
 * first render — so a screen clears what it holds exactly when the account
 * changes, and never on mount, where there is nothing to clear.
 *
 * Returns the epoch, for the read effect's dependencies.
 */
export function useCatalogReset(reset) {
  const epoch = useCatalogIdentity();
  const seen = useRef(epoch);
  const latest = useRef(reset);
  latest.current = reset;

  useEffect(() => {
    if (seen.current === epoch) return;
    seen.current = epoch;
    try {
      latest.current?.();
    } catch (err) {
      console.error('useCatalogReset: clearing catalog state threw:', err?.message || err);
    }
  }, [epoch]);

  return epoch;
}

export { useCatalogIdentity };
