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
 * goes through the same tie call the rest of the page uses. One take per
 * request, never a bulk write (Evoni's review of PR #4017, finding 2).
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
 * Who this line's speaker is (Voice Identity Phase 1; Evoni, 2026-12-05,
 * revised after her review of PR #4017).
 *
 * The character is read, never decided here: `line.identity` is the server's
 * live match for the script's speaker, and every tied take carries its own
 * `speaker_identity`. Both come from the server on every read.
 *
 * ONE ROW PER TIED TAKE (finding 1). A take whose character is recorded and
 * a take whose is not sit side by side, each with its own state and its own
 * actions. No take's state hides another's, and nothing is suppressed
 * because some other take on the line has been recorded.
 *
 * ONE TAKE PER WRITE (finding 2). Each row confirms its own take, in one
 * request. There is no loop and no bulk action, so there is no way for a
 * later failure to leave an earlier take changed behind an unrefreshed page.
 * Every attempt that was not a mismatch warning ends in a reload, so what
 * is shown afterwards is what the server has — including after a stale
 * conflict (the take was re-tied, or its identity recorded, elsewhere).
 *
 * A character whose key is not the script's label can be chosen on purpose,
 * but the server refuses the first attempt with the mismatch spelled out,
 * and the confirmation sends the server's own acknowledgement back
 * unchanged: the character, ITS KEY and the speaker label, all as reviewed.
 * If any of the three has changed since, the warning is given again
 * (finding: acknowledgement staying bound to what was reviewed).
 */
function TakeIdentity({ episodeId, line, take, scriptRevision, canEdit, match, chooseFrom, canChoose, onChanged, onMessage }) {
  const [pick, setPick] = useState('');
  const [ack, setAck] = useState(null);
  const [busy, setBusy] = useState(false);
  const identity = take.speaker_identity || null;
  const label = take.label || 'take';

  const write = async (characterId, acknowledgement) => {
    setBusy(true);
    let warned = false;
    try {
      await voiceStudioApi.tie(episodeId, take.id, {
        scriptRevision, beatNumber: line.beat_number, lineIndex: line.line_index,
        registryCharacterId: characterId, mismatchAck: acknowledgement || null,
      });
      setAck(null);
      setPick('');
    } catch (err) {
      const body = err?.response?.data || {};
      if (body.code === 'IDENTITY_KEY_MISMATCH' && body.acknowledge) {
        // Not an error to report: the server is asking for the mismatch to be
        // confirmed, and it names exactly what the confirmation is for. It is
        // kept as sent, never rebuilt here.
        warned = true;
        setAck({ ...body.acknowledge, display_name: body.display_name, registry_title: body.registry_title });
      } else {
        console.error('[VoiceStudio] the speaker was not recorded:', err);
        onMessage(explainError(err, 'The speaker was not recorded. Nothing was changed.'));
      }
    } finally {
      setBusy(false);
    }
    // Nothing was written for a mismatch warning, so the page stays as it is
    // and keeps the warning. Everything else — written or refused — reloads,
    // so a conflict can never leave the page showing something the server
    // does not have.
    if (!warned) await onChanged();
  };

  // Already recorded: say who, and keep saying when it no longer holds.
  if (identity && identity.status !== 'unset') {
    return (
      <span className={`vs-ident-who vs-ident-who--${identity.status}`} data-testid={`vs-ident-take-${line.key}-${take.id}`}>
        {identity.status === 'resolved' ? <UserCheck size={13} aria-hidden="true" /> : <AlertTriangle size={13} aria-hidden="true" />}
        {' '}
        <span className="vs-faint">{label}:</span>
        {' '}
        {identity.display_name || 'recorded character'}
        {identity.status !== 'resolved' && <> — {identity.reason_text}</>}
        {identity.status === 'resolved_key_mismatch' && <> The script says “{line.speaker_key}”.</>}
        {identity.status === 'resolved' && !identity.voice_configured && <span className="vs-faint"> · no speech voice set</span>}
      </span>
    );
  }

  if (!canEdit) {
    return (
      <span className="vs-ident-who vs-ident-who--unset" data-testid={`vs-ident-take-${line.key}-${take.id}`}>
        <UserX size={13} aria-hidden="true" />
        {' '}
        <span className="vs-faint">{label}:</span> no character recorded
      </span>
    );
  }

  return (
    <span className="vs-ident-take" data-testid={`vs-ident-take-${line.key}-${take.id}`}>
      <span className="vs-ident-who vs-ident-who--unset">
        <UserX size={13} aria-hidden="true" />
        {' '}
        <span className="vs-faint">{label}:</span> no character recorded
      </span>

      {ack && (
        <span className="vs-warn" role="alert" data-testid={`vs-ident-ack-${line.key}-${take.id}`}>
          The script says “{ack.speaker_key || line.speaker_key}”, but {ack.display_name}’s key is “{ack.character_key}”
          {ack.registry_title ? ` (${ack.registry_title})` : ''}. Record this character for {label} anyway?
          <button type="button" className="vs-btn vs-btn--quiet" disabled={busy}
            onClick={() => write(ack.registry_character_id, ack)} data-testid={`vs-ident-ack-yes-${line.key}-${take.id}`}>
            Record anyway
          </button>
          <button type="button" className="vs-link" disabled={busy} onClick={() => setAck(null)} data-testid={`vs-ident-ack-no-${line.key}-${take.id}`}>
            Cancel
          </button>
        </span>
      )}

      {!ack && match?.status === 'resolved' && (
        <button type="button" className="vs-btn vs-btn--quiet" disabled={busy}
          onClick={() => write(match.resolved.registry_character_id, null)} data-testid={`vs-ident-confirm-${line.key}-${take.id}`}>
          Confirm {match.resolved.display_name}
        </button>
      )}

      {!ack && match?.status !== 'resolved' && canChoose && (
        <>
          <label className="vs-filter">
            <span className="vs-faint">{match?.status === 'ambiguous' ? 'Which character' : 'Choose a character'}</span>
            <select value={pick} onChange={(e) => setPick(e.target.value)} disabled={busy} data-testid={`vs-ident-pick-${line.key}-${take.id}`}>
              <option value="">Not chosen</option>
              {chooseFrom.map((c) => (
                <option key={c.registry_character_id} value={c.registry_character_id}>{charLabel(c)}</option>
              ))}
            </select>
          </label>
          <button type="button" className="vs-btn vs-btn--quiet" disabled={busy || !pick}
            onClick={() => write(pick, null)} data-testid={`vs-ident-use-${line.key}-${take.id}`}>
            Use this character
          </button>
        </>
      )}
    </span>
  );
}

/**
 * The line's identity block: what the script's speaker resolves to, then one
 * row per tied take. Nothing is worked out here; see TakeIdentity.
 */
function SpeakerIdentity({ episodeId, line, scriptRevision, canEdit, showCharacters, showCharactersAvailable = true, onChanged, onMessage }) {
  const match = line.identity;
  const tied = (line.takes || []).filter((t) => t.association_id != null);
  const options = match?.status === 'ambiguous' ? (match.options || []) : [];
  const chooseFrom = options.length ? options : (showCharacters || []);
  // A choice is offered only where there is a show to choose within and the
  // show's characters were actually read. A list that is empty because the
  // read failed is not a list of none (finding 3).
  const canChoose = canEdit
    && match?.status !== 'no_show_scope'
    && match?.status !== 'lookup_failed'
    && (options.length > 0 || showCharactersAvailable)
    && chooseFrom.length > 0;

  return (
    <div className="vs-ident" data-testid={`vs-ident-${line.key}`}>
      <span className={`vs-ident-who vs-ident-who--${match?.status || 'unset'}`} data-testid={`vs-ident-state-${line.key}`}>
        {match?.status === 'resolved' ? <UserCheck size={13} aria-hidden="true" /> : <UserX size={13} aria-hidden="true" />}
        {' '}
        {match?.status === 'resolved'
          ? <>{match.resolved.display_name}{!match.resolved.voice_configured && <span className="vs-faint"> · no speech voice set</span>}</>
          : (match?.reason_text || 'No character is recorded for this speaker yet.')}
      </span>

      {tied.map((take) => (
        <TakeIdentity key={take.id} episodeId={episodeId} line={line} take={take} scriptRevision={scriptRevision}
          canEdit={canEdit} match={match} chooseFrom={chooseFrom} canChoose={canChoose}
          onChanged={onChanged} onMessage={onMessage} />
      ))}

      {canEdit && !tied.length && match?.status === 'resolved' && (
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
                    showCharacters={arranged.showCharacters} showCharactersAvailable={arranged.showCharactersAvailable !== false}
                    onChanged={onChanged} onMessage={onMessage} />
                  <div className="vs-row">
                    {approved ? (
                      <span className="vs-lib-approved">
                        <button type="button" className="vs-icon" aria-label={playing ? 'Stop' : 'Play the approved take'}
                          onClick={() => (playing ? audition.stop() : audition.play(approved.id, approved.audio_url, approved.in_ms, approved.out_ms, approved.audio_unavailable))}>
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
