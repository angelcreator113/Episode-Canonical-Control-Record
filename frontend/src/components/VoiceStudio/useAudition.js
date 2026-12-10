/**
 * Voice Studio audition (B2): one player for the page, so starting a take
 * stops the one before. play(take) plays the take's trim (in to out) from
 * its source; stop() ends it. { playingId, play, stop, error }.
 * Level and fades are not applied in the browser (they are on export).
 *
 * Sources are served by short-lived signed URL, so a link can expire while the
 * page is open. useAudition(onFailed) takes a resolver: on a playback error it
 * asks for a fresh URL for that take, once, and replays from where it stopped.
 * onFailed(id) returns the new URL, or null when there is none.
 *
 * Two bounds, both recorded BEFORE the resolver is called so a resolver that
 * keeps handing back a dead URL cannot loop: one refresh per (take id, URL)
 * pair, and at most MAX_REFRESH refreshes for a take however its URLs differ.
 * The second bound is the one that matters for a missing or forbidden object,
 * because every read of the studio signs a NEW URL, so the pair would never
 * repeat. Past either bound the error shows and playback stops. With no
 * resolver the hook behaves as it did before: one error, no refresh.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

const pairKey = (id, url) => `${id}\u0000${url}`;
// The take has no url. Two different facts, two different sentences: the first
// is what the server reports as audio_unavailable 'BUCKET_NOT_CONFIGURED'; the
// second is for a file that is genuinely absent, or absent for no stated
// reason. Neither claims the stored object was checked -- nothing here checks it.
const BUCKET_NOT_CONFIGURED = "Audio playback is temporarily unavailable because the server's media bucket is not configured. Your recording information is still saved.";
const MISSING = "This take's audio can't be found.";
// Two: one expiry recovered mid-session, and a second if the page is left open
// long enough for the fresh link to expire too. Not unbounded.
const MAX_REFRESH = 2;

export default function useAudition(onFailed = null) {
  const audioRef = useRef(null);
  const endRef = useRef(null);
  const triedRef = useRef(new Set());
  const countRef = useRef(new Map());
  // play calls itself on a successful refresh; through a ref so it is not its
  // own dependency and the retry always uses the current closure.
  const playRef = useRef(null);
  const [playingId, setPlayingId] = useState(null);
  const [error, setError] = useState(null);

  const stop = useCallback(() => {
    const a = audioRef.current;
    if (a) {
      a.ontimeupdate = null;
      a.onended = null;
      a.onerror = null;
      try { a.pause(); } catch (err) { console.error('[useAudition] pause failed:', err); }
    }
    endRef.current = null;
    setPlayingId(null);
  }, []);

  useEffect(() => () => stop(), [stop]);

  const play = useCallback((id, url, fromMs = 0, toMs = null, unavailable = null) => {
    stop();
    setError(null);
    // No url. The server says why when it knows why: a take whose audio could
    // not be signed because this server has no media bucket configured is NOT
    // a missing file, and telling the operator her recording is gone would be
    // both wrong and alarming. Any other absent url keeps the old message --
    // including one the server gave no reason for (Evoni, 2026-12-07).
    if (!url) { setError(unavailable === 'BUCKET_NOT_CONFIGURED' ? BUCKET_NOT_CONFIGURED : MISSING); return; }
    let a = audioRef.current;
    if (!a) { a = new window.Audio(); audioRef.current = a; }
    a.src = url;
    endRef.current = toMs;
    // Reaching the end (or the out point) is proof the object is there and
    // readable, so the take's refresh budget goes back. Only a take that plays
    // THROUGH gets it back: one that dies part-way never refills, so a run of
    // failures still terminates, while a take that played an hour ago can
    // still be recovered when its link later expires.
    const playedThrough = () => { countRef.current.delete(id); stop(); };
    a.ontimeupdate = () => { if (endRef.current != null && a.currentTime * 1000 >= endRef.current) playedThrough(); };
    a.onended = playedThrough;
    a.onerror = () => {
      // Never log the URL: a signed link is a credential.
      const pair = pairKey(id, url);
      const played = a.currentTime * 1000;
      const used = countRef.current.get(id) || 0;
      if (onFailed && !triedRef.current.has(pair) && used < MAX_REFRESH) {
        triedRef.current.add(pair);
        countRef.current.set(id, used + 1);
        const at = Number.isFinite(played) && played > fromMs ? played : fromMs;
        stop();
        Promise.resolve()
          .then(() => onFailed(id))
          .then((fresh) => {
            if (fresh && fresh !== url) playRef.current(id, fresh, at, toMs);
            else setError("This take's audio couldn't be played.");
          })
          .catch((err) => {
            console.error('[useAudition] refreshing the take failed:', err?.message || err);
            setError("This take's audio couldn't be played.");
          });
        return;
      }
      console.error('[useAudition] audio failed to load for take', id);
      setError("This take's audio couldn't be played.");
      stop();
    };
    const start = () => {
      try { a.currentTime = Math.max(0, fromMs / 1000); } catch (err) { console.error('[useAudition] seek failed:', err); }
      const p = a.play();
      if (p && typeof p.catch === 'function') {
        p.catch((err) => { console.error('[useAudition] play refused:', err); setError("The browser didn't play the take. Press play again."); stop(); });
      }
    };
    if (a.readyState >= 1) start(); else a.onloadedmetadata = () => { a.onloadedmetadata = null; start(); };
    try { a.load?.(); } catch (err) { console.error('[useAudition] load failed:', err); }
    setPlayingId(id);
  }, [stop, onFailed]);
  // Kept current in an effect, not during render: writing a ref while
  // rendering is what react-hooks/refs forbids, and it is unsafe if a render
  // is thrown away. By the time any error handler can fire, the effect for the
  // render that produced this `play` has flushed, so the retry never sees a
  // stale one.
  useEffect(() => { playRef.current = play; }, [play]);

  return { playingId, play, stop, error };
}
