/**
 * Voice Studio's Dialogue Library (S1; Evoni, 2026-10-30): every spoken
 * line of this episode with its takes, which one is approved, and the
 * line's approval history. Read and listen only: approving, withdrawing,
 * trimming and re-confirming stay in Needs Attention under their existing
 * rules ("Open in Needs Attention" goes to the line there).
 *
 * Scope: This Episode. All Episodes is shown but not offered until the
 * library across episodes (S6) exists.
 *
 * One exception to read-only, by Evoni's ruling of 2026-12-05 (Voice
 * Identity Phase 1): each line shows which Registry Character its speaker
 * is, and an admin can record that character here. It writes one column on
 * an existing association (no take, revision or approval is touched) and
 * goes through the same tie call the rest of the page uses.
 */
import { useEffect, useMemo, useState } from 'react';
import { Play, Square, ArrowRight, UserCheck, UserX, AlertTriangle } from 'lucide-react';
import { voiceStudioApi, explainError } from '../../lib/voiceStudioApi';
import { takeRange, formatMs } from '../../lib/voiceStudioView';

const STATUS_FILTERS = [
  { key: 'all', label: 'Every status' },
  { key: 'approved', label: 'Approved' },
  { key: 'review', label: 'Needs review' },
  { key: 'outdated', label: 'Outdated' },
  { key: 'takes', label: 'Takes, none approved' },
  { key: 'none', label: 'No take' },
];

/** What happened to an approval since, in words. */
function outcome(a) {
  if (a.revoked_at) return `withdrawn${a.revoked_by ? ` by ${a.revoked_by}` : ''}`;
  if (a.invalidated_at) return `no longer valid (${String(a.invalidated_reason || 'changed').replace(/_/g, ' ')})`;
  if (a.superseded_at) return 'replaced by a later approval';
  return 'in force';
}
const when = (ts) => (ts ? new Date(ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

/** A character, for a picker: the name, with its key and registry so two of a name are told apart. */
const charLabel = (c) => `${c.display_name || c.character_key}${c.character_key ? ` · ${c.character_key}` : ''}${c.registry_title ? ` · ${c.registry_title}` : ''}`;

/**
 * Who this line's speaker is (Voice Identity Phase 1; Evoni, 2026-12-05).
 *
 * The character is read, never decided here: `line.identity` is the server's
 * live match for the speaker and `line.recorded` is what each of the line's
 * takes already has on its association. Recording one writes only the
 * association's registry_character_id, through the existing tie call, and
 * only for takes that have none; it changes no take, revision or approval.
 *
 * A character whose key is not the script's label can be chosen on purpose,
 * but the server refuses the first attempt with the mismatch spelled out,
 * and the choice is sent again carrying that character's own id as the
 * acknowledgement — so a confirmation can never land on a different choice.
 */
function SpeakerIdentity({ episodeId, line, scriptRevision, canEdit, showCharacters, onChanged, onMessage }) {
  const [pick, setPick] = useState('');
  const [ack, setAck] = useState(null);
  const [busy, setBusy] = useState(false);

  const match = line.identity;
  const recorded = (line.recorded || []).filter((r) => r.identity.status !== 'unset');
  // Only takes that are tied to this line and have no character recorded yet.
  const pending = (line.takes || []).filter((t) => t.association_id != null && t.speaker_identity?.status === 'unset');
  const options = match?.status === 'ambiguous' ? match.options : [];
  const chooseFrom = options.length ? options : (showCharacters || []);

  const write = async (characterId, ackId) => {
    setBusy(true);
    try {
      for (const take of pending) {
        // eslint-disable-next-line no-await-in-loop
        await voiceStudioApi.tie(episodeId, take.id, {
          scriptRevision, beatNumber: line.beat_number, lineIndex: line.line_index,
          registryCharacterId: characterId, mismatchAck: ackId || null,
        });
      }
      setAck(null);
      setPick('');
      await onChanged();
    } catch (err) {
      const body = err?.response?.data || {};
      if (body.code === 'IDENTITY_KEY_MISMATCH' && body.acknowledge_with) {
        // Not an error to report: the server is asking for the mismatch to be
        // confirmed, and it names which character the confirmation is for.
        setAck({
          id: body.acknowledge_with,
          character_key: body.character_key,
          display_name: body.display_name,
          registry_title: body.registry_title,
          speaker_key: body.speaker_key,
        });
      } else {
        console.error('[VoiceStudio] the speaker was not recorded:', err);
        onMessage(explainError(err, 'The speaker was not recorded. Nothing was changed.'));
      }
    } finally {
      setBusy(false);
    }
  };

  // Already recorded: say who, and keep saying when the key no longer agrees.
  if (recorded.length) {
    return (
      <div className="vs-ident" data-testid={`vs-ident-${line.key}`}>
        {recorded.map((r) => (
          <span key={r.take_id} className={`vs-ident-who vs-ident-who--${r.identity.status}`} data-testid={`vs-ident-state-${line.key}`}>
            {r.identity.status === 'resolved' ? <UserCheck size={13} aria-hidden="true" /> : <AlertTriangle size={13} aria-hidden="true" />}
            {' '}
            {r.identity.display_name || 'recorded character'}
            {r.identity.status !== 'resolved' && <> — {r.identity.reason_text}</>}
            {r.identity.status === 'resolved_key_mismatch' && <> The script says “{line.speaker_key}”.</>}
            {!r.identity.voice_configured && <span className="vs-faint"> · no speech voice set</span>}
          </span>
        ))}
      </div>
    );
  }

  const canWrite = canEdit && pending.length > 0;
  return (
    <div className="vs-ident" data-testid={`vs-ident-${line.key}`}>
      <span className={`vs-ident-who vs-ident-who--${match?.status || 'unset'}`} data-testid={`vs-ident-state-${line.key}`}>
        {match?.status === 'resolved' ? <UserCheck size={13} aria-hidden="true" /> : <UserX size={13} aria-hidden="true" />}
        {' '}
        {match?.status === 'resolved'
          ? <>{match.resolved.display_name}{!match.resolved.voice_configured && <span className="vs-faint"> · no speech voice set</span>}</>
          : (match?.reason_text || 'No character is recorded for this speaker yet.')}
      </span>

      {ack && (
        <span className="vs-warn" role="alert" data-testid={`vs-ident-ack-${line.key}`}>
          The script says “{ack.speaker_key || line.speaker_key}”, but {ack.display_name}’s key is “{ack.character_key}”
          {ack.registry_title ? ` (${ack.registry_title})` : ''}. Record this character anyway?
          <button type="button" className="vs-btn vs-btn--quiet" disabled={busy}
            onClick={() => write(ack.id, ack.id)} data-testid={`vs-ident-ack-yes-${line.key}`}>
            Record anyway
          </button>
          <button type="button" className="vs-link" disabled={busy} onClick={() => setAck(null)} data-testid={`vs-ident-ack-no-${line.key}`}>
            Cancel
          </button>
        </span>
      )}

      {!ack && canWrite && match?.status === 'resolved' && (
        <button type="button" className="vs-btn vs-btn--quiet" disabled={busy}
          onClick={() => write(match.resolved.registry_character_id, null)} data-testid={`vs-ident-confirm-${line.key}`}>
          Confirm {match.resolved.display_name}
        </button>
      )}

      {!ack && canWrite && match?.status !== 'resolved' && match?.status !== 'no_show_scope' && chooseFrom.length > 0 && (
        <>
          <label className="vs-filter">
            <span className="vs-faint">{options.length ? 'Which character' : 'Choose a character'}</span>
            <select value={pick} onChange={(e) => setPick(e.target.value)} disabled={busy} data-testid={`vs-ident-pick-${line.key}`}>
              <option value="">Not chosen</option>
              {chooseFrom.map((c) => (
                <option key={c.registry_character_id} value={c.registry_character_id}>{charLabel(c)}</option>
              ))}
            </select>
          </label>
          <button type="button" className="vs-btn vs-btn--quiet" disabled={busy || !pick}
            onClick={() => write(pick, null)} data-testid={`vs-ident-use-${line.key}`}>
            Use this character
          </button>
        </>
      )}

      {canEdit && !pending.length && match?.status === 'resolved' && (
        <span className="vs-faint">Tie a take to this line to record it.</span>
      )}
    </div>
  );
}

export default function DialogueLibrary({ episodeId, arranged, statusLabel, audition, onOpenLine, scriptRevision = null, canEdit = false, onChanged = () => {}, onMessage = () => {} }) {
  const [speaker, setSpeaker] = useState('all');
  const [status, setStatus] = useState('all');
  const [query, setQuery] = useState('');
  const [history, setHistory] = useState(null);
  const [historyError, setHistoryError] = useState(null);
  const [open, setOpen] = useState(null);

  useEffect(() => {
    let live = true;
    voiceStudioApi.history(episodeId).then((h) => { if (live) setHistory(Array.isArray(h) ? h : []); }, (err) => {
      console.error('[VoiceStudio] approval history not read:', err);
      if (live) setHistoryError(explainError(err, "The approval history couldn't be read."));
    });
    return () => { live = false; };
  }, [episodeId]);

  const historyByLine = useMemo(() => {
    const m = new Map();
    for (const a of history || []) {
      const k = `${a.beat_number}:${a.line_index}`;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(a);
    }
    return m;
  }, [history]);

  const q = query.trim().toLowerCase();
  const beats = arranged.beats.map((b) => ({
    ...b,
    shown: b.lines.filter((l) => l.spoken
      && (speaker === 'all' || l.speaker_key === speaker)
      && (status === 'all' || l.status === status)
      && (!q || String(l.words || '').toLowerCase().includes(q))),
  })).filter((b) => b.shown.length);
  const count = beats.reduce((n, b) => n + b.shown.length, 0);

  return (
    <section className="vs-library" aria-label="Dialogue Library" data-testid="vs-library">
      <div className="vs-library-tools">
        <div className="vs-scope" role="group" aria-label="Scope">
          <button type="button" className="vs-chip vs-chip--on" aria-pressed="true" data-testid="vs-scope-episode">This Episode</button>
          <button type="button" className="vs-chip" aria-pressed="false" disabled title="Coming with the library across episodes (S6)" data-testid="vs-scope-all">
            All Episodes · coming later
          </button>
        </div>
        <label className="vs-filter">
          <span>Character</span>
          <select value={speaker} onChange={(e) => setSpeaker(e.target.value)} data-testid="vs-lib-speaker">
            <option value="all">Everyone</option>
            {arranged.speakers.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
          </select>
        </label>
        <label className="vs-filter">
          <span>Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)} data-testid="vs-lib-status">
            {STATUS_FILTERS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
          </select>
        </label>
        <label className="vs-filter vs-filter--grow">
          <span>Search the words</span>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a line" data-testid="vs-lib-search" />
        </label>
      </div>
      <p className="vs-note" data-testid="vs-lib-count">{count} {count === 1 ? 'line' : 'lines'}</p>
      {historyError && <p className="vs-warn" role="alert">{historyError.message}</p>}
      {!beats.length && <p className="vs-note">No lines match.</p>}
      {beats.map((b) => (
        <div key={String(b.beat_number)} className="vs-lib-beat">
          <h3 className="vs-h3">Beat {b.beat_number}</h3>
          <ul className="vs-lib-lines">
            {b.shown.map((l) => {
              const approved = l.approval?.state === 'current' ? l.takes.find((t) => t.id === l.approval.candidate_id) : null;
              const past = historyByLine.get(l.key) || [];
              const playing = approved && audition.playingId === approved.id;
              const isOpen = open === l.key;
              return (
                <li key={l.key} className="vs-lib-line" data-testid={`vs-lib-line-${l.key}`}>
                  <div className="vs-lib-line-head">
                    <span className="vs-line-who">{l.speaker_written || l.speaker_key}</span>
                    <span className={`vs-line-status vs-line-status--${l.status}`}>{statusLabel[l.status]}</span>
                  </div>
                  <p className="vs-lib-words">{l.words}</p>
                  <SpeakerIdentity episodeId={episodeId} line={l} scriptRevision={scriptRevision} canEdit={canEdit}
                    showCharacters={arranged.showCharacters} onChanged={onChanged} onMessage={onMessage} />
                  <div className="vs-row">
                    {approved ? (
                      <span className="vs-lib-approved">
                        <button type="button" className="vs-icon" aria-label={playing ? 'Stop' : 'Play the approved take'}
                          onClick={() => (playing ? audition.stop() : audition.play(approved.id, approved.audio_url, approved.in_ms, approved.out_ms))}>
                          {playing ? <Square size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
                        </button>
                        Approved take: {approved.label || 'take'} · {formatMs(takeRange(approved).ms)}
                      </span>
                    ) : <span className="vs-faint">No approved take</span>}
                    <span className="vs-faint">{l.takes.length} {l.takes.length === 1 ? 'take' : 'takes'}</span>
                    {past.length > 0 && (
                      <button type="button" className="vs-link" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : l.key)} data-testid={`vs-lib-history-${l.key}`}>
                        History ({past.length})
                      </button>
                    )}
                    <button type="button" className="vs-btn vs-btn--quiet" onClick={() => onOpenLine(l)} data-testid={`vs-lib-open-${l.key}`}>
                      Open in Needs Attention <ArrowRight size={14} aria-hidden="true" />
                    </button>
                  </div>
                  {isOpen && (
                    <ol className="vs-lib-history">
                      {past.map((a) => (
                        <li key={a.id}>Approved by {a.approved_by || 'someone'} on {when(a.approved_at)}: {outcome(a)}</li>
                      ))}
                    </ol>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {audition.error && <p className="vs-warn" role="alert">{audition.error}</p>}
    </section>
  );
}
