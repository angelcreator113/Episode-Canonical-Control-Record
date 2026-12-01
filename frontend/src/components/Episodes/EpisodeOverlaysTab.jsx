/**
 * Production → Overlays (P15, Evoni 2026-09-30; EVENT_EPISODE_FLOW.md §8(w)):
 * "Production gains an Overlays tab holding every on-screen piece of the
 * episode: the title overlay and full-screen framed card, the invitation,
 * and the task-list overlay, each with its preview, status (approved,
 * outdated, not made), placed beat, and actions with costs shown; the
 * show-wide overlays the episode uses are listed read-only with a link to
 * the Phone Hub. The banner shows a small title status chip that opens the
 * tab instead of the card image."
 *
 * State comes from GET /api/v1/episodes/:id/overlays (episodeOverlaysService).
 * Actions reuse each piece's own panel: EpisodeTitleCard (approve, lettering
 * styles, flourish, framed card); the invitation, shopping list and career
 * plan are made in In-world documents. The AI task-list overlay is retired
 * (Evoni, 2026-10-07). The show-wide list is
 * GET /api/v1/ui-overlays/:showId?episode_id= (the Lala's Phone tab's read).
 *
 * Evoni's Episode mock (2026-10-06): the tab opens on a preview with "Add an
 * overlay" (from a document, from Lala's Feed, a notification or stat pop),
 * then the episode's overlays, a row per piece with Edit or Add
 * (lib/episodeOverlays). The pieces' own panels follow as Details.
 *
 * Kept off beats for now (Evoni, 2026-10-07: "none of the overlays should
 * be beats for now"): nothing here shows or picks a beat, and making an
 * overlay no longer places it (episodeBeatPlacement).
 *
 * Redone as one card per overlay (Evoni's screenshot, 2026-10-07: "we
 * redesigned episode overlays but i think we need to do it again"): the
 * Title overlay, the Full-screen framed card, the Invitation, the Shopping
 * list and the Career plan, each a wide card with its preview on the left
 * and its status, what it is and its actions on the right; "+ New overlay"
 * holds the ways to add one; the show-wide overlays follow as chips.
 *
 * The stats panel (Task #3164; Evoni, 2026-10-14) follows Lala's look: the
 * show's panel with her numbers for this episode, "before → after", and its
 * PNG to download. The audience sees it, not Lala.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ImageOff, Plus } from 'lucide-react';
import { getEpisodeOverlaysApi, STATUS_LABELS } from './EpisodeTitleChip';
import EpisodeTitleCard, { formatEstimate } from './EpisodeTitleCard';
import EpisodeLibraryOverlays from './EpisodeLibraryOverlays';
import EpisodeOverlayReadiness from './EpisodeOverlayReadiness';
import EpisodeStatsPanel from '../StatsPanel/EpisodeStatsPanel';
import EventDocuments from '../EventPackage/EventDocuments';
import {
  overlayRows, artworkInventory, DOCUMENT_KEYS,
  documentPieces, documentsAttention, lookAttention, pieceAttention, sectionSignature,
} from '../../lib/episodeOverlays';
import { READINESS, USAGE } from '../../lib/overlayReadiness';
import PieceImage from '../Wardrobe/PieceImage';
import './EpisodeOverlaysTab.css';


const errorText = (err) => err?.response?.data?.error || err?.message || 'Something went wrong';

function StatusPill({ status, testid }) {
  return (
    <span className={`eot-status eot-status-${status}`} data-testid={testid}>
      {STATUS_LABELS[status] || status}
    </span>
  );
}

// What each of the episode's own pieces is, in a line (Evoni's screenshot).
const PIECE_LINES = {
  title_overlay: 'The episode title set in real lettering, over the opening.',
  framed_card: 'The opening title card, full screen in the black-and-gold frame.',
};

function PieceCard({ piece, children }) {
  const paid = piece.cost?.paid;
  return (
    <article className="eot-piece" data-testid={`eot-piece-${piece.key}`}>
      <div className="eot-preview">
        {piece.image_url ? (
          <img
            src={piece.image_url}
            alt={`${piece.label} preview`}
            className={piece.status === 'outdated' ? 'eot-preview-outdated' : ''}
          />
        ) : (
          <span className="eot-preview-empty"><ImageOff size={18} aria-hidden="true" /> No preview</span>
        )}
      </div>
      <div className="eot-piece-body">
        <div className="eot-piece-head">
          <h3 className="eot-piece-title">{piece.label}</h3>
          <StatusPill status={piece.status} testid={`eot-status-${piece.key}`} />
        </div>
        {PIECE_LINES[piece.key] && <p className="eot-piece-line">{PIECE_LINES[piece.key]}</p>}
        {piece.status === 'outdated' && piece.made_for && (
          <p className="eot-note">Made for “{piece.made_for}”.</p>
        )}
        {piece.cost?.free && <p className="eot-note">{piece.cost.free}</p>}
        {paid && (
          <p className="eot-cost" data-testid={`eot-cost-${piece.key}`}>
            {paid.action} — est. {formatEstimate(paid.estimate)}
          </p>
        )}
        {children}
      </div>
    </article>
  );
}

const DOC_STATE = { approved: ['is-approved', 'Approved'], outdated: ['is-draft', 'Outdated'], not_made: ['is-none', 'Not made'] };

/**
 * The invitation as one of the episode's in-world documents (Evoni's mock,
 * 2026-10-07): its image, its state, and the Event Package where it is
 * made. Shown first among the event's documents.
 */
function InvitationDocCard({ piece, showId }) {
  const [stateClass, stateLabel] = DOC_STATE[piece.status] || DOC_STATE.not_made;
  const paid = piece.cost?.paid;
  return (
    <article className="evd-card eot-doc-invite" data-testid="eot-doc-invitation">
      <h3 className="evd-title">Invitation</h3>
      <p className="evd-from">From the event: date, venue, host, dress code, pay</p>
      {/* E1: the same bounded tile as the other documents (is-thumb). The
          invitation's image had a width cap but no height cap, so a portrait
          invitation ran well past the tile. */}
      <div className="evd-stage is-thumb">
        {piece.image_url ? (
          <span className="eot-invite-frame">
            <img src={piece.image_url} alt="Invitation preview" className={piece.status === 'outdated' ? 'eot-preview-outdated' : ''} />
          </span>
        ) : (
          <span className="eot-preview-empty"><ImageOff size={18} aria-hidden="true" /> Not made yet</span>
        )}
      </div>
      <div className="evd-actions">
        <span className={`evd-state ${stateClass}`} data-testid="eot-status-invitation">{stateLabel}</span>
        {piece.image_url && (
          <a className="evd-link" href={piece.image_url} target="_blank" rel="noreferrer">View full size</a>
        )}
        {piece.event && (
          <Link className="evd-link" to={`/shows/${piece.event.show_id || showId}/events/${piece.event.id}`} data-testid="eot-invitation-link">
            {piece.status === 'not_made' ? 'Make it' : 'Change it'} in the Event Package{piece.event.name ? ` (${piece.event.name})` : ''}
          </Link>
        )}
      </div>
      {paid && <p className="eot-cost" data-testid="eot-cost-invitation">{paid.action} — est. {formatEstimate(paid.estimate)}</p>}
    </article>
  );
}

/**
 * One informational section, collapsed when it is complete (Plan A, Evoni
 * 2026-11-30, approved behaviours 2 to 5 and 9).
 *
 * Deliberately not a new component family: this is the same header button,
 * chevron and count the readiness board's Show library already uses, so a
 * phone page reads the same way down its whole length. Nothing inside is
 * removed, replaced or re-implemented -- the section's existing children are
 * rendered exactly as before once it is open.
 *
 * Three rules, in order of authority:
 *   1. `attention` opens it, and keeps it open. Required work that is
 *      missing, and anything out of date, is not something to be hidden
 *      behind a click (behaviour 3).
 *   2. the producer's own click wins over the default for as long as the
 *      thing being asked for does not change (behaviour 5). `signature`
 *      carries that: when it moves, the manual choice is dropped and the
 *      rules apply afresh.
 *   3. otherwise it is closed, because a completed informational section is
 *      a summary, not a task (behaviour 2).
 *
 * `openToken` is the page's jump landing on this section: a jump must show
 * what it jumped to, so it opens the section whatever the rules above say,
 * and counts as the producer's own choice from then on.
 */
function CollapsibleSection({ id, testid, title, count, attention, signature, openToken = 0, children }) {
  const [manual, setManual] = useState(null);
  const lastSignature = useRef(signature);
  const lastToken = useRef(openToken);
  if (lastSignature.current !== signature) {
    lastSignature.current = signature;
    // What is being asked for has changed, so the producer's earlier answer
    // was about a different question (behaviour 5).
    if (manual !== null) setManual(null);
  }
  if (lastToken.current !== openToken) {
    lastToken.current = openToken;
    if (manual !== true) setManual(true);
  }
  const open = manual === null ? Boolean(attention) : manual;
  const listId = `${id}-body`;
  return (
    <div id={id} className={`eot-fold${open ? ' is-open' : ''}${attention ? ' has-work' : ''}`} data-testid={testid}
      data-open={open ? 'yes' : 'no'} data-attention={attention ? 'yes' : 'no'}>
      {/* The heading the section used to carry as plain text, now the control
          that opens it: a collapsed section still has to be findable by
          heading, so the h3 stays and the button sits inside it. */}
      <h3 className="eot-fold-h">
        <button type="button" className="eot-fold-head" onClick={() => setManual(!open)}
          aria-expanded={open} aria-controls={listId} data-testid={`${testid}-toggle`}>
          <span className="eot-fold-title">{title}</span>
          {count && <span className="eot-fold-count" data-testid={`${testid}-count`}>{count}</span>}
          {attention && <span className="eot-fold-flag" data-testid={`${testid}-flag`}>needs work</span>}
          <ChevronDown size={14} aria-hidden="true" className="eot-fold-chev" />
        </button>
      </h3>
      {/* Hidden rather than unmounted: the children keep their own state, and
          nothing inside is torn down by a collapse. */}
      <div className="eot-fold-body" id={listId} hidden={!open}>{children}</div>
    </div>
  );
}

const scrollToId = (id) => {
  const el = typeof document !== 'undefined' && document.getElementById(id);
  if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

/**
 * E4: one next task, and where to do it (Evoni, 2026-11-29).
 *
 * The task itself is chosen by E3's own nextActionableRow, over E3's own
 * rows; this only words it and routes it. Every destination here is one the
 * page already had: the Script tab, the Video Editor, the two places the
 * "+ New overlay" menu already points at, and this page's own sections
 * through scrollToId.
 *
 * It renders nothing at all unless there is a task, so the page never invents
 * work -- and because the selector refuses unknowns, it never names a cue
 * whose artwork or placement has not actually been read.
 */
function NextTask({ next, partial, phoneHubPath }) {
  if (!next) return null;
  const { action, beat, name, kind, key, needs_generated_panel: needsPanel } = next;

  // Where this kind of thing is actually made or placed. Only routes that
  // resolve: `scripts` and `edit` are real tab keys (utils/episodeTabs), and
  // the two world paths are the ones NewOverlayMenu already uses.
  let where = null;
  // A stats panel whose boxes have not been checked is confirmed in the
  // panel's own section, not on the Script tab (Evoni, 2026-12-01). Tested
  // first because the generic NEEDS_REVIEW route below would send the
  // producer somewhere there is nothing to do. This combination cannot occur
  // on main today -- nothing sets NEEDS_REVIEW on a generated-panel row --
  // so this adds a route rather than changing one.
  if (needsPanel && action === READINESS.NEEDS_REVIEW) {
    where = (
      <button type="button" className="eot-next-go is-jump" onClick={() => scrollToId('eot-stats-panel')}>
        Confirm the number positions below
      </button>
    );
  } else if (action === USAGE.NOT_PLACED) {
    where = <Link className="eot-next-go" to="?tab=edit">Place it in the Video Editor</Link>;
  } else if (action === READINESS.NEEDS_REVIEW) {
    where = <Link className="eot-next-go" to="?tab=scripts">Fix the cue on the Script tab</Link>;
  } else if (kind === 'overlay' && DOCUMENT_KEYS.includes(key)) {
    where = (
      <button type="button" className="eot-next-go is-jump" onClick={() => scrollToId('eot-docs')}>
        Go to the documents below
      </button>
    );
  } else if (kind === 'overlay') {
    where = (
      <button type="button" className="eot-next-go is-jump" onClick={() => scrollToId('eot-pieces')}>
        Go to the title artwork below
      </button>
    );
  } else if (kind === 'phone' || kind === 'icon' || kind === 'device') {
    where = <Link className="eot-next-go" to={phoneHubPath}>Make it in the Phone Hub</Link>;
  }

  // Fail closed: a task with nowhere to go is not worth showing, because the
  // producer cannot act on it (Evoni, 2026-11-29). No reachable input lands
  // here today -- a cue becomes a task only when it is PLACEABLE, and
  // placementKind returns a kind only for an overlay or a phone screen, both
  // covered above. So this guards a kind the edit might gain later rather
  // than a case that exists now, and no test exercises it.
  if (!where) return null;

  return (
    <p className="eot-next" data-testid="eot-next-task">
      <span className="eot-next-label">Next:</span>{' '}
      <span className="eot-next-what" data-testid="eot-next-what">
        {needsPanel && action === READINESS.NEEDS_REVIEW
          ? 'confirm the number positions on' : NEXT_WORDS[action]} <strong>{name}</strong> (beat {beat})
      </span>
      {' '}— {where}
      {partial && (
        <span className="eot-next-partial" data-testid="eot-next-partial">
          {' '}Some reads did not finish, so there may be more.
        </span>
      )}
    </p>
  );
}

/** What each action asks the producer to do, in the board's own words. */
const NEXT_WORDS = {
  [READINESS.MISSING]: 'make the artwork for',
  [READINESS.OUTDATED]: 'remake the artwork for',
  [READINESS.NEEDS_REVIEW]: 'confirm which thing is meant by',
  [USAGE.NOT_PLACED]: 'put on the timeline',
};

/** "+ New overlay": the ways to add one (Evoni's mock, 2026-10-06), in a menu. */
function NewOverlayMenu({ feedPath, phoneHubPath, onShowLibrary }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  const go = (id) => { setOpen(false); scrollToId(id); };
  return (
    <div className="eot-new" ref={ref}>
      <button type="button" className="eot-new-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu" data-testid="eot-new">
        <Plus size={14} aria-hidden="true" /> New overlay
      </button>
      {open && (
        <div className="eot-new-menu" role="menu" data-testid="eot-new-menu">
          <button type="button" role="menuitem" className="eot-add-option is-document" onClick={() => go('eot-docs')}>
            <strong>From a document</strong> <span>the invitation, the shopping list, the career plan</span>
          </button>
          {/* #3985: one anchor, one element. The Show library section in the
              readiness board owns id="eot-library"; onShowLibrary opens it
              before the scroll, because a jump to a collapsed section would
              land on a closed header and show the producer nothing. */}
          <button type="button" role="menuitem" className="eot-add-option is-library"
            onClick={() => { onShowLibrary?.(); go('eot-library'); }}>
            <strong>From the show library</strong> <span>the show&apos;s title, lower thirds, buttons</span>
          </button>
          {feedPath && (
            <Link role="menuitem" className="eot-add-option is-feed" to={feedPath}>
              <strong>From Lala&apos;s posts</strong> <span>a post, comment or friend request</span>
            </Link>
          )}
          <Link role="menuitem" className="eot-add-option is-pop" to={phoneHubPath}>
            <strong>Notification or stat pop</strong> <span>made in Lala&apos;s Phone</span>
          </Link>
        </div>
      )}
    </div>
  );
}

export default function EpisodeOverlaysTab({ episode, showId, onChanged }) {
  const episodeId = episode?.id;
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  // The title overlay and the framed card each read the title's state; a
  // change in one remounts both, so neither shows a stale approval.
  const [titleVersion, setTitleVersion] = useState(0);

  const load = useCallback(() => {
    if (!episodeId) return;
    getEpisodeOverlaysApi(episodeId)
      .then((d) => { setData(d); setError(null); })
      .catch((err) => {
        console.error('[EpisodeOverlaysTab] load failed:', err);
        setError(errorText(err));
      });
  }, [episodeId]);

  useEffect(() => { load(); }, [load, episode?.title]);

  // An action on a card changes the summary and the banner chip.
  const changed = useCallback(() => { load(); setTitleVersion((v) => v + 1); onChanged?.(); }, [load, onChanged]);

  // E4: what the readiness board below has worked out, so the head can say it
  // without the producer scrolling. The board owns the calculation and tells
  // us null while it is still reading, when the episode changes and when it
  // unmounts, so this can never hold another episode's numbers.
  const [readiness, setReadiness] = useState(null);
  const onReadinessSummary = useCallback((next) => setReadiness(next), []);

  // #3985: the "From the show library" jump, counted. The Show library is
  // the readiness board's own collapsible section, so the page cannot open
  // it directly; raising this tells the board to open it and scroll to it.
  const [libraryJump, setLibraryJump] = useState(0);
  const showLibrary = useCallback(() => setLibraryJump((n) => n + 1), []);

  if (!episodeId) return null;
  const pieces = data?.pieces || [];
  const byKey = Object.fromEntries(pieces.map((p) => [p.key, p]));
  const invitation = byKey.invitation;
  const event = data?.event || invitation?.event || null;
  const phoneHubPath = showId ? `/shows/${showId}/world?tab=overlays-tab` : '/phone-hub';
  const feedPath = showId ? `/shows/${showId}/world?tab=feed` : null;
  // Two measures, deliberately kept apart (Evoni, 2026-11-29).
  //
  //   inventory  the artwork this episode can actually have, and how much of
  //              it is made. An optional piece nobody made and a piece the
  //              episode cannot have are both left out, because neither is a
  //              gap any action could close -- such an episode used to read
  //              "1 still needed" for ever (lib/episodeOverlays
  //              artworkInventory, from each piece's `requirement`).
  //   cues       what the script actually asks for in approved beats, and
  //              whether each is ready and placed (E3's readinessTotals).
  //
  // They are not the same question, so they are never added together and
  // never collapsed into one verdict. Both carry the name of what they count,
  // because "all made" on its own used to read as "this episode is ready"
  // while an approved beat's cue sat unplaced and the render drew nothing.
  // The inventory counts artwork only: the phone, the PIP and the stats panel
  // belong to their own systems and are not pieces.
  const inventory = artworkInventory(pieces);
  // Plan A: what each informational section is being asked for, and what
  // the producer's manual choice is an answer to (lib/episodeOverlays).
  const docPieces = documentPieces(pieces);
  const docsWork = documentsAttention(pieces);
  const lookWork = lookAttention(data?.wardrobe);
  const foldSignature = sectionSignature(pieces, data?.wardrobe);
  const docsMade = docPieces.filter((pc) => !pieceAttention(pc)).length;
  const lookCount = (data?.wardrobe || []).length;

  return (
    <div className="eot-tab" data-testid="episode-overlays-tab">
      {error && <p className="eot-error" role="alert">{error}</p>}
      {!data && !error && <p className="eot-loading">Loading overlays…</p>}

      {data && (
        <section className="eot-cards" aria-labelledby="eot-cards-title" data-testid="eot-bybeat">
          <div className="eot-cards-head">
            <h2 id="eot-cards-title" className="eot-kicker">This episode&apos;s overlays</h2>
            <span
              className="eot-bybeat-needed"
              data-testid="eot-still-needed"
              title="The artwork this episode can have. It does not count what the script asks for, or the phone, PIP and stats panel, which belong to their own systems."
            >
              Artwork: {inventory.made} of {inventory.total} made
            </span>
            {readiness && readiness.cues > 0 && (
              <span className="eot-cue-total" data-testid="eot-cue-total">
                Script cues: {readiness.approved_ready} of {readiness.approved_total} ready in approved beats
                {readiness.not_placed > 0 ? `, ${readiness.not_placed} not placed` : ''}
                {readiness.not_yet_available > 0 ? `, ${readiness.not_yet_available} not yet available` : ''}
                {/* #3972: an unknown is not a Gate 2b limit, so it is counted
                    and worded apart from one. */}
                {readiness.capability_unknown > 0 ? `, ${readiness.capability_unknown} not yet checked` : ''}
                {readiness.unverifiable > 0 ? `, ${readiness.unverifiable} unable to verify` : ''}
                {/* Placement that has not been read is not placement that is
                    absent. Without this the head read "1 of 1 ready in
                    approved beats" while the Editor's own read was still
                    outstanding or had failed, which is the head overstating
                    readiness -- the very thing this section exists to stop
                    (found in the E4 visual review, 2026-11-29). */}
                {readiness.usage_unverified > 0 ? `, placement unknown for ${readiness.usage_unverified}` : ''}
              </span>
            )}
            {!readiness && (
              <span className="eot-cue-total is-quiet" data-testid="eot-cue-checking">
                Script cues: checking…
              </span>
            )}
            <span className="eot-grow" />
            <NewOverlayMenu feedPath={feedPath} phoneHubPath={phoneHubPath} onShowLibrary={showLibrary} />
          </div>

          <NextTask
            next={readiness?.next || null}
            partial={Boolean(readiness?.partial)}
            phoneHubPath={phoneHubPath}
          />

          {/* E4: what the script asks for comes directly below the head, so
              the producer reads the demand before the artefacts. Moved, not
              copied -- this is E3's one board. */}
          <EpisodeOverlayReadiness
            episode={episode}
            showId={data.show_id || showId}
            onSummary={onReadinessSummary}
            openLibraryToken={libraryJump}
          />

          <div id="eot-pieces" className="eot-card-list">
            {byKey.title_overlay && (
              <PieceCard piece={byKey.title_overlay}>
                <EpisodeTitleCard key={`overlay-${titleVersion}`} part="overlay" episode={episode} showCardImage={false} onChange={changed} />
              </PieceCard>
            )}
            {byKey.framed_card && (
              <PieceCard piece={byKey.framed_card}>
                <EpisodeTitleCard key={`card-${titleVersion}`} part="card" episode={episode} showCardImage={false} onChange={changed} />
              </PieceCard>
            )}
          </div>

          {/* Plan A: the documents, folded when there is nothing to do with
              them. id="eot-docs" stays on the outer element, so the tab's
              own two jumps -- the New menu's "From a document" and the next
              task's "Go to the documents below" -- still land here, and the
              fold opens itself whenever one of them is what the next task is
              about (docsWork). */}
          <CollapsibleSection
            id="eot-docs"
            testid="eot-docs"
            title="In-world documents"
            count={docPieces.length ? `${docsMade} of ${docPieces.length} ready` : null}
            attention={docsWork}
            signature={foldSignature}
          >
          <div className="eot-docs" data-testid="eot-docs-list">
            {event ? (
              <EventDocuments
                showId={event.show_id || showId}
                eventId={event.id}
                event={{ id: event.id, name: event.name }}
                intro={false}
                layout="wide"
                // The shopping list is approved in the Event Package only (Evoni, 2026-10-11).
                readOnly={['shopping_list']}
                manageHref={`/shows/${event.show_id || showId}/events/${event.id}#epp-sec-documents`}
                lead={invitation ? <InvitationDocCard piece={invitation} showId={showId} /> : null}
              />
            ) : (
              <p className="eot-note" data-testid="eot-docs-none">No event started this episode, so it has no invitation, shopping list or career plan.</p>
            )}
          </div>
          </CollapsibleSection>

          {/* The look's approved wardrobe pieces, each an overlay (Evoni,
              2026-10-09; Task #2791): the Script tab puts them on screen. */}
          <CollapsibleSection
            id="eot-look-fold"
            testid="eot-look"
            title="Lala&apos;s look"
            count={lookCount ? `${lookCount} piece${lookCount === 1 ? '' : 's'}` : null}
            attention={lookWork}
            signature={foldSignature}
          >
          <div className="eot-look" data-testid="eot-look-list">
            {(data.wardrobe || []).length ? (
              <ul className="eot-look-list">
                {data.wardrobe.map((w) => (
                  <li key={w.key} className="eot-look-piece" data-testid={`eot-look-${w.key}`}>
                    {/* On its Producer Mode backdrop (Task #3151). */}
                    <span className="eot-look-img"><PieceImage item={w} src={w.image_url || null} radius={6} alt={w.label} /></span>
                    <span className="eot-look-name">{w.label}</span>
                    {w.category && <span className="eot-look-cat">{w.category}</span>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="eot-note" data-testid="eot-look-none">No wardrobe pieces approved for this episode yet. Lock the look on the <Link to="?tab=wardrobe">Wardrobe tab</Link>; each piece then shows here as an overlay.</p>
            )}
            <p className="eot-look-hint">Put a piece on screen from the Script tab: a beat&apos;s Phone / overlay button.</p>
          </div>
          </CollapsibleSection>

          {/* The audience's stats panel (Task #3164): Lala's numbers before → after, as a PNG. */}
          <EpisodeStatsPanel showId={data.show_id || showId} episode={episode} />
        </section>
      )}

      {data && (
        <EpisodeLibraryOverlays showId={data.show_id || showId} />
      )}
    </div>
  );
}
