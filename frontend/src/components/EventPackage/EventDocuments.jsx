/**
 * EventDocuments — the Event Package's in-world documents beside the
 * invitation (Evoni, 2026-10-06; her Episode mock's "In-world documents":
 * one system, three looks — the invitation, shown in 1. The Event, and the
 * two documents here). Lala's shopping list and the offer letter, each with
 * the invitation's steps: Draft (written from the event), Edit (her own
 * words), Redraft (a new draft; the old one is kept) and Approve.
 *
 * The shopping list is a handwritten note on lined pink paper: each line
 * the piece the look holds for it, with its coins, and the total.
 *
 * The offer letter (Evoni, 2026-10-24; it replaced the career plan: "this
 * should be more of an offer letter talking about the brand deal
 * opportunity etc. it comes after the invitation") is the brand's formal
 * offer on letterhead: greeting, the opportunity, THE TERMS (read live from
 * the deal, never edited here), what happens next, closing and signature.
 * Deal events only; the card says so otherwise. When the deal's terms change
 * after the letter was written, the card says so with Redraft. Approved, it
 * is the episode's overlay on beat 5, directly after the invitation.
 *
 * Approving one also draws it as an overlay image (Evoni, 2026-10-07); the
 * card shows it, or Make overlay when an approved one has none.
 *
 * Redraft is done at once, with "Redrafted the shopping list · Undo" for a
 * few seconds (useUndo; Evoni, 2026-10-23). Undo restores the version it
 * replaced from history, and approves it again when it was approved.
 *
 * "Look changed — redraft the list?" (Evoni, 2026-10-23): the list records
 * the look it was drafted from (look_key) and the server answers
 * look_changed; Keep saves the current look as the list's own.
 *
 * Also: re-roll one shopping line; History with Restore; a note on the
 * list; the amount check on each version; Redraft within budget when the
 * look costs more than she has; pieces from her own closet under a line.
 *
 * Data: GET/POST/PUT /world/:showId/events/:eventId/documents
 * (lib/eventDocuments, src/services/eventDocumentsService.js). The
 * invitation keeps its place in 1. The Event.
 */
import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, ExternalLink, FileText, History, Image as ImageIcon, Loader2, Pencil, Plus, RefreshCw, RotateCcw, Shirt, Trash2, Wand2, X } from 'lucide-react';
import {
  getEventDocumentsApi, draftEventDocumentApi, editEventDocumentApi, approveEventDocumentApi,
  restoreEventDocumentApi, redraftEventDocumentLineApi, keepShoppingListLookApi, editOfferLetterApi,
  docState, docOverlay, shoppingLines, documentByline, amountNote, lineOfSlot, LETTER_FIELDS,
} from '../../lib/eventDocuments';
import UndoNotice from './UndoNotice';
import AuthContext from '../../contexts/AuthContext';
import { isAdmin } from '../../utils/authGroups';
import { useUndo } from './useUndo';
import { saveErrorMessage } from '../../utils/eventSaveVersion';
import './EventDocuments.css';

const errorText = (err) => saveErrorMessage(err, 'Something went wrong');
const coins = (n) => Number(n || 0).toLocaleString();

const DOCS = [
  { type: 'shopping_list', title: 'Shopping list', from: 'From the look: the pieces to find, and what the ones still to buy cost' },
  { type: 'offer_letter', title: 'Partnership agreement', from: 'The brand\'s offer after the invitation, as its Creator Partnership Agreement: the opportunity, then the deal as numbered clauses' },
];

// A to-do list (Evoni, 2026-10-11): she crosses lines off in the show, so the
// paper never ticks or strikes a line because a piece is owned, and shows no
// balance; a piece still to buy keeps its coins, and the total adds them.
// A line's own re-roll (2026-10-24): one line re-worded, the rest kept.
function LineRedraft({ onRedraft, busy, label }) {
  if (!onRedraft) return null;
  return (
    <button type="button" className="evd-line-redraft" onClick={onRedraft} disabled={!!busy} title="New words for this line" aria-label={`New words for: ${label}`}>
      {busy ? <Loader2 size={12} className="evd-spin" aria-hidden="true" /> : <RefreshCw size={12} aria-hidden="true" />}
    </button>
  );
}

function ShoppingPaper({ doc, event, outfitPieces, closet = {}, onRedraftLine = null, lineBusy = null }) {
  const { lines, total } = shoppingLines(doc, outfitPieces);
  const items = doc?.items || [];
  return (
    <div className="evd-paper" data-testid="evd-shopping-paper">
      <span className="evd-tape" aria-hidden="true" />
      <div className="evd-paper-title">Lala&apos;s shopping list</div>
      <div className="evd-paper-by">{documentByline(event)}</div>
      <ul className="evd-paper-lines">
        {lines.map((l, i) => {
          // The first lines are the list's own items, in order; any after
          // them are look pieces no line names (shoppingLines).
          const own = i < items.length;
          const lineSlot = lineOfSlot(l.slot);
          const fromCloset = own && lineSlot && !(l.piece && l.owned) ? (closet[lineSlot] || []) : [];
          return (
            <li key={`${l.slot}-${i}`} data-testid={`evd-line-${l.slot}`}>
              <span className="evd-box" aria-hidden="true" />
              <span className="evd-line-text">
                {l.label}
                {fromCloset.length > 0 && (
                  <span className="evd-closet" data-testid={`evd-closet-${l.slot}`}>
                    In her closet: {fromCloset.map((p) => p.name).join(', ')}
                  </span>
                )}
              </span>
              {l.piece && !l.owned && l.cost > 0 && <span className="evd-line-cost">· 🪙 {coins(l.cost)}</span>}
              {own && <LineRedraft onRedraft={onRedraftLine ? () => onRedraftLine(i) : null} busy={lineBusy === i} label={l.label} />}
            </li>
          );
        })}
      </ul>
      <div className="evd-paper-total" data-testid="evd-shopping-total">
        Total 🪙 {coins(total)}
      </div>
      {/* The list's own note when it has one (no line written in for her; the Wardrobe shopping list, 2026-10-11). */}
      {typeof doc?.note === 'string' && doc.note.trim() && <div className="evd-paper-note" data-testid="evd-paper-note">{doc.note.trim()}</div>}
    </div>
  );
}

// A terms line's amount, as the letter states it.
const primeCoins = (n) => `${Number(n).toLocaleString('en-US')} Prime Coins`;

// The offer letter as the Creator Partnership Agreement (Task 3206; the
// phone spec §13, "In-world documents"): the brand's letterhead in the
// event's colours, the title, Brand and Creator boxes, the letter's words,
// the deal as numbered clauses (1 The engagement, then the terms, live from
// the deal), signature lines, and an OFFER stamp that reads EXECUTED once
// the event has started an episode (she accepted). The server sends it as
// offer_agreement (utils/partnershipAgreement); without it, the terms are
// numbered as they come and the stamp reads OFFER.
function OfferLetter({ doc, event, terms = [], agreement = null }) {
  const L = doc?.letter || {};
  const org = (agreement?.brand || event?.host_brand || event?.host || 'The host').trim();
  const byline = documentByline(event).replace(/^for [^·]*·?\s*/, '');
  const c = agreement?.colours || {};
  const clauses = agreement?.clauses || terms.map((sec, i) => ({ number: i + 1, ...sec }));
  const executed = agreement?.status === 'executed';
  const dealClauses = clauses.filter((cl) => cl.key !== 'engagement');
  const style = {
    ...(c.head ? { '--evd-agree-head': c.head } : {}),
    ...(c.rule ? { '--evd-agree-rule': c.rule } : {}),
    ...(agreement?.colour ? { '--evd-agree-stamp': agreement.colour } : {}),
  };
  return (
    <div className={`evd-offer evd-agreement${executed ? ' is-executed' : ''}`} style={style} data-testid="evd-offer-letter">
      <div className="evd-agree-stamp" data-testid="evd-agreement-stamp" aria-label={executed ? 'Executed' : 'Offer'}>
        {executed ? 'EXECUTED' : 'OFFER'}
      </div>
      <div className="evd-offer-org">{org}</div>
      <div className="evd-agree-title" data-testid="evd-agreement-title">{agreement?.title || `Creator Partnership Agreement${event?.name ? ` · ${event.name}` : ''}`}</div>
      {byline && <div className="evd-offer-by">{byline}</div>}
      <div className="evd-agree-parties">
        <div className="evd-agree-party"><span>Brand</span><strong>{org}</strong></div>
        <div className="evd-agree-party"><span>Creator</span><strong>Lala</strong></div>
      </div>
      {L.greeting && <p className="evd-offer-p">{L.greeting}</p>}
      {L.opening && <p className="evd-offer-p">{L.opening}</p>}
      {L.opportunity && <p className="evd-offer-p">{L.opportunity}</p>}
      <div className="evd-offer-terms" data-testid="evd-offer-terms">
        <div className="evd-offer-terms-title">The terms</div>
        {dealClauses.length === 0 && <p className="evd-muted">No terms set yet. Set the deal in Terms.</p>}
        <ol className="evd-agree-clauses">
          {clauses.map((sec) => (
            <li key={sec.key} className="evd-offer-section" data-testid={`evd-offer-section-${sec.key}`}>
              <div className="evd-offer-section-title"><span className="evd-agree-num">{sec.number}.</span> {sec.title}</div>
              <ul>
                {sec.lines.map((l, i) => (
                  <li key={`${sec.key}-${i}`}>
                    <span className="evd-offer-line">
                      {l.label}
                      {l.detail && <span className="evd-offer-detail">{l.detail}</span>}
                    </span>
                    {l.amount != null && <span className="evd-offer-amount">{primeCoins(l.amount)}</span>}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      </div>
      {L.next_steps && <p className="evd-offer-p">{L.next_steps}</p>}
      {L.closing && <p className="evd-offer-p">{L.closing}</p>}
      <div className="evd-agree-signatures" data-testid="evd-agreement-signatures">
        <div className="evd-agree-sigline">
          <div className="evd-offer-sign">{L.sender_name || ''}</div>
          <div className="evd-offer-sender">{[L.sender_name, L.sender_title].filter(Boolean).join(' · ') || `For ${org}`}</div>
        </div>
        <div className="evd-agree-sigline">
          <div className="evd-offer-sign" data-testid="evd-agreement-creator-sign">{executed ? 'Lala' : ''}</div>
          <div className="evd-offer-sender">Lala · Creator</div>
        </div>
      </div>
    </div>
  );
}

/**
 * The document as a bounded thumbnail (E1, Evoni, 2026-11-28), on the
 * Episode Overlays board only (layout="wide"). That board is a production
 * board, not a reading surface: a full-length document rendered there made
 * the page several thousand pixels long and moved the producer's place as
 * each document arrived (measured: the row being read jumped ~3030px).
 *
 * It draws the document's own rendered artwork, which the page already has
 * (docOverlay's url, the image eventDocumentOverlayService draws on
 * approval) — never a new rendering, and nothing is regenerated to make a
 * preview. Sized by max-width/max-height so the image keeps its own
 * proportions and its transparency: never stretched, never cropped.
 *
 * With no artwork — not drafted, not approved yet, or the drawing failed —
 * it says so in a compact placeholder with the document's name and its real
 * state (Evoni, 2026-11-28, decision 3: no unreadably scaled document).
 * The full document is read in the Event Package, and in E2's viewer.
 */
function DocThumb({ title, doc, overlay }) {
  const state = docState(doc);
  if (overlay?.url) {
    return <img className="evd-thumb-art" src={overlay.url} alt={`${title}, as drawn for the episode`} data-testid="evd-thumb-art" />;
  }
  return (
    <div className="evd-thumb-none" data-testid="evd-thumb-none">
      <FileText size={20} aria-hidden="true" />
      <span className="evd-thumb-name">{title}</span>
      <span className={`evd-state is-${state.key}`}>{state.label}</span>
      <span className="evd-thumb-note">{overlay?.label || 'No overlay drawn yet'}</span>
    </div>
  );
}

// The document's overlay: its image, whether it matches the document, and
// Make overlay (the approve call draws it again) when an approved one has none.
function OverlayRow({ type, doc, busy, onMake, lookTotal = null, termsChanged = false, readOnly = false, adminOnly = null }) {
  const o = docOverlay(doc, lookTotal, termsChanged);
  if (!o) return null;
  // Drawn again by an admin (it is the approve call); not while one is being drawn.
  const canMake = !readOnly && doc.status === 'approved' && o.key !== 'current' && o.key !== 'rendering';
  return (
    <div className={`evd-overlay is-${o.key}`} data-testid={`evd-overlay-${type}`}>
      <span className="evd-overlay-thumb">
        {o.url ? <img src={o.url} alt="" /> : <ImageIcon size={16} aria-hidden="true" />}
      </span>
      <span className="evd-overlay-text" role={o.key === 'failed' ? 'alert' : undefined} data-testid={o.key === 'failed' ? `evd-overlay-failed-${type}` : undefined}>{o.label}</span>
      {o.url && o.key === 'current' && (
        <a className="evd-link" href={o.url} target="_blank" rel="noreferrer">
          View <ExternalLink size={12} aria-hidden="true" />
        </a>
      )}
      {canMake && (
        <button type="button" className="evd-link" onClick={onMake} disabled={!!busy || !!adminOnly} title={adminOnly || undefined} data-testid={`evd-make-overlay-${type}`}>
          {busy === `${type}:overlay` ? <Loader2 size={13} className="evd-spin" aria-hidden="true" /> : <ImageIcon size={13} aria-hidden="true" />}
          {o.key === 'failed' ? ' Try again' : o.url ? ' Redraw overlay' : ' Make overlay'}
        </button>
      )}
    </div>
  );
}

function Editor({ type, doc, onCancel, onSave, saving }) {
  const [rows, setRows] = useState(() => (doc?.items || []).map((i) => ({ ...i })));
  const [note, setNote] = useState(doc?.note || '');
  const set = (n, patch) => setRows((r) => r.map((x, i) => (i === n ? { ...x, ...patch } : x)));
  return (
    <div className="evd-editor" data-testid={`evd-editor-${type}`}>
      {rows.map((r, n) => (
        <div key={n} className="evd-editor-row">
          <input value={r.label || ''} onChange={(e) => set(n, { label: e.target.value })} maxLength={200} aria-label={`Line ${n + 1}`} />
          <button type="button" className="evd-icon" onClick={() => setRows((x) => x.filter((_, i) => i !== n))} title="Remove line">
            <Trash2 size={13} aria-hidden="true" />
          </button>
        </div>
      ))}
      <label className="evd-editor-note">
        <span>Note (optional, written at the foot)</span>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} rows={2} aria-label="Note" />
      </label>
      <div className="evd-editor-actions">
        <button type="button" className="evd-link" onClick={() => setRows((x) => [...x, { label: '', slot: '' }])}>
          <Plus size={13} aria-hidden="true" /> Add a line
        </button>
        <span className="evd-grow" />
        <button type="button" className="evd-link" onClick={onCancel} disabled={saving}><X size={13} aria-hidden="true" /> Cancel</button>
        <button type="button" className="evd-save" onClick={() => onSave(rows, note)} disabled={saving || !rows.some((r) => (r.label || '').trim())}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}

// The offer letter's own words, field by field. The terms come from the
// deal and are changed in Terms, never here.
function LetterEditor({ doc, onCancel, onSave, saving }) {
  const [letter, setLetter] = useState(() => ({ ...(doc?.letter || {}) }));
  const set = (key, value) => setLetter((l) => ({ ...l, [key]: value }));
  return (
    <div className="evd-editor" data-testid="evd-editor-offer_letter">
      <p className="evd-editor-limit">The terms section comes from the deal; change it in Terms.</p>
      {LETTER_FIELDS.map((f) => (
        <label key={f.key} className="evd-editor-note">
          <span>{f.label}</span>
          {f.rows > 1
            ? <textarea value={letter[f.key] || ''} onChange={(e) => set(f.key, e.target.value)} maxLength={f.max} rows={f.rows} aria-label={f.label} />
            : <input value={letter[f.key] || ''} onChange={(e) => set(f.key, e.target.value)} maxLength={f.max} aria-label={f.label} />}
        </label>
      ))}
      <div className="evd-editor-actions">
        <span className="evd-grow" />
        <button type="button" className="evd-link" onClick={onCancel} disabled={saving}><X size={13} aria-hidden="true" /> Cancel</button>
        <button type="button" className="evd-save" onClick={() => onSave(letter)} disabled={saving || !((letter.opening || '').trim() || (letter.opportunity || '').trim())}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}

// What GET answers beside the documents, read again after a change.
const DERIVED_KEYS = ['look_changed', 'closet', 'look', 'balance', 'offer_eligible', 'offer_terms', 'offer_terms_changed', 'offer_agreement'];

const SOURCE_LABELS = { draft: 'drafted', edited: 'edited', restored: 'restored', line_redraft: 'one line re-worded' };
const when = (v) => {
  const t = v?.updated_at || v?.approved_at || v?.edited_at || v?.drafted_at;
  const d = t ? new Date(t) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
};

// The kept earlier versions (at most ten), newest first, each with Restore
// (2026-10-24; only their count was shown before).
function HistoryList({ type, doc, onRestore, busy }) {
  const history = doc?.history || [];
  if (!history.length) return <p className="evd-muted">No earlier versions kept yet.</p>;
  return (
    <ul className="evd-history" data-testid={`evd-history-${type}`}>
      {history.map((v) => (
        <li key={v.version}>
          <span className="evd-history-text">
            Version {v.version} · {SOURCE_LABELS[v.source] || v.source || 'drafted'}{v.status === 'approved' ? ' · approved' : ''} · {(v.items || []).length} line{(v.items || []).length === 1 ? '' : 's'}
            <span className="evd-history-when">{when(v)}</span>
            <span className="evd-history-first">{(v.items || []).slice(0, 2).map((i) => i.label).join(' · ')}</span>
          </span>
          <button type="button" className="evd-link" onClick={() => onRestore(v.version)} disabled={!!busy} data-testid={`evd-restore-${type}-${v.version}`}>
            <RotateCcw size={13} aria-hidden="true" /> Restore
          </button>
        </li>
      ))}
    </ul>
  );
}

// lead: a card shown first in the grid (the episode's Overlays tab puts the
// invitation there, Evoni's mock 2026-10-07); intro=false leaves out the
// paragraph when the page already explains the documents. layout="wide"
// lays each document out as one wide card, its paper on the left (the
// episode's Overlays tab, one card per overlay; Evoni, 2026-10-07).
// only: one document type ('shopping_list' on the episode's Wardrobe tab,
// 2026-10-11). readOnly (true, or a list of types): no Draft, Edit, Redraft
// or Approve, only the state and manageHref, where it is worked on (Evoni,
// 2026-10-11: the shopping list is approved in one place, the Event Package).
// footerExtra(type, doc): more for a document's footer (the Wardrobe tab's
// "Use in episode", 2026-10-11).
// initialDocs: the Event Package's combined GET's documents part (Task #54),
// { data } or { error }; the first read is skipped and its answer, or
// "Couldn't load the documents", is shown.
export default function EventDocuments({ showId, eventId, event, outfitPieces = [], lead = null, intro = true, layout = 'grid', only = null, readOnly = false, manageHref = null, footerExtra = null, initialDocs }) {
  const [docs, setDocs] = useState(() => (initialDocs && !initialDocs.error ? (initialDocs.data || { shopping_list: null, offer_letter: null }) : null));
  const [error, setError] = useState(initialDocs?.error ? 'Couldn\u2019t load the documents' : null);
  const [busy, setBusy] = useState(null); // `${type}:${action}`
  // Approving, and drawing an approved document's overlay again, are an
  // admin's (V2-1, 2026-11-19; the server refuses anyone else). A signed-in
  // user who is not one sees the buttons off, with why.
  const user = useContext(AuthContext)?.user;
  const adminOnly = user && !isAdmin(user) ? 'Only an admin can approve a document.' : null;
  const [editing, setEditing] = useState(null);
  const [historyOpen, setHistoryOpen] = useState(null); // type
  const [lineBusy, setLineBusy] = useState(null); // { type, index }
  // The look's piece ids: when the outfit changes (a look chosen, a piece
  // swapped), the documents are read again, since the server's copy of the
  // look (docs.look) is what the shopping list adds up and it wins over the
  // pieces passed in.
  const piecesKey = (Array.isArray(outfitPieces) ? outfitPieces : []).map((p) => p?.id ?? '').join(',');

  const load = useCallback(() => getEventDocumentsApi(showId, eventId), [showId, eventId]);
  // The read the combined GET already made, for this look (initialDocs).
  const seededFor = useRef(initialDocs !== undefined ? `${showId}|${eventId}|${piecesKey}` : null);

  useEffect(() => {
    if (!showId || !eventId) return undefined;
    if (seededFor.current === `${showId}|${eventId}|${piecesKey}`) return undefined;
    seededFor.current = null;
    let cancelled = false;
    load()
      .then((d) => { if (!cancelled) { setDocs(d); setError(null); } })
      .catch((err) => {
        console.error('[EventDocuments] load failed:', err);
        if (!cancelled) setError(errorText(err));
      });
    return () => { cancelled = true; };
  }, [load, piecesKey]);

  // The server's own reading after a change: look changed, what the plan
  // carries, closet suggestions, the look and balance. The documents
  // themselves come from the change's own answer, so a slower read never
  // puts an older version back.
  const refresh = useCallback(async () => {
    try {
      const d = await load();
      setDocs((prev) => {
        const next = { ...(prev || {}) };
        for (const key of DERIVED_KEYS) if (d && key in d) next[key] = d[key];
        return next;
      });
    } catch (err) {
      console.error('[EventDocuments] reload failed:', err);
    }
  }, [load]);

  // Resolves to the saved document, or null when the call failed (said in the error line).
  const act = useCallback(async (type, action, fn) => {
    setBusy(`${type}:${action}`);
    setError(null);
    try {
      const doc = await fn();
      setDocs((d) => ({ ...(d || {}), [type]: doc }));
      if (action === 'edit') setEditing(null);
      refresh();
      return doc;
    } catch (err) {
      console.error(`[EventDocuments] ${action} ${type} failed:`, err);
      setError(errorText(err));
      return null;
    } finally {
      setBusy(null);
    }
  }, [refresh]);

  const undo = useUndo(`docs:${eventId}`, { setDocs, refresh });

  // Redraft replaces the current version (kept in its history) at once;
  // Undo restores the version it replaced, approved again when it was.
  const redraft = async (type, doc, opts = {}) => {
    const next = await act(type, 'draft', () => draftEventDocumentApi(showId, eventId, type, opts));
    if (!next || !doc) return;
    const { version, status } = doc;
    const title = (DOCS.find((d) => d.type === type)?.title || 'document').toLowerCase();
    undo.offer({
      message: `Redrafted the ${title}`,
      meta: { type },
      undo: async (ctx) => {
        let back = await restoreEventDocumentApi(showId, eventId, type, version);
        if (status === 'approved') back = await approveEventDocumentApi(showId, eventId, type, { version: back?.version, intent: 'approve' });
        ctx.setDocs?.((d) => ({ ...(d || {}), [type]: back }));
        ctx.refresh?.();
      },
    });
  };

  const redraftLine = async (type, index, doc) => {
    setLineBusy({ type, index });
    setError(null);
    try {
      const next = await redraftEventDocumentLineApi(showId, eventId, type, index, doc?.version);
      setDocs((d) => ({ ...(d || {}), [type]: next }));
      refresh();
    } catch (err) {
      console.error(`[EventDocuments] line redraft ${type} failed:`, err);
      setError(errorText(err));
    } finally {
      setLineBusy(null);
    }
  };

  const restore = (type, fromVersion) => act(type, 'restore', () => restoreEventDocumentApi(showId, eventId, type, fromVersion));

  // The look the shopping list adds up, as the server reads it with the
  // documents (the look Finalize charges, Evoni 2026-10-09); the caller's
  // pieces only until it loads. The episode's Overlays tab passes none, so
  // its list read a total of 0.
  const listPieces = docs?.look ? docs.look.pieces : outfitPieces;
  // E1: the Episode Overlays board (the only caller passing layout="wide").
  const isWide = layout === 'wide';
  const listTotal = docs?.shopping_list && docs?.look ? shoppingLines(docs.shopping_list, docs.look.pieces).total : null;
  // What she has against what the look's pieces to buy cost.
  const balance = docs?.balance == null ? null : Number(docs.balance);
  const short = listTotal != null && balance != null && Number.isFinite(balance) && listTotal > balance ? listTotal - balance : 0;

  // Look changed since the list was drafted: the server's answer, from the
  // look the list version records (2026-10-24).
  const lookChanged = Boolean(docs?.shopping_list) && docs?.look_changed === true;
  const keepList = () => act('shopping_list', 'keep', () => keepShoppingListLookApi(showId, eventId));

  return (
    <div className={`evd${layout === 'wide' ? ' is-wide' : ''}`} data-testid="event-documents">
      {intro && <p className="evd-intro">
        One system for the event&apos;s in-world documents: the invitation and these two. Each fills itself from the event, goes through the same steps
        (Draft, Edit, Redraft, Approve). Once approved, Start Episode carries it into the episode: the
        shopping list as her wardrobe list, the offer letter (deal events only) as its overlay on beat 5,
        directly after the invitation. Approving one also draws it as an overlay for the episode.
        The invitation is in <a href="#epp-sec-invitation">1. The Event</a>.
      </p>}
      {error && <p className="evd-error" role="alert">{error}</p>}
      {!docs && !error && !isWide && <p className="evd-muted">Loading documents…</p>}
      {(docs || lead || (isWide && !error)) && (
        <div className={`evd-grid${lead ? ' has-lead' : ''}${only ? ' is-single' : ''}`} aria-busy={!docs && !error ? 'true' : undefined}>
          {lead}
          {/* E1: the board reserves each tile while the documents load, so
              the page is the same height before and after they land. The
              other callers keep their "Loading documents…" line. */}
          {!docs && !error && isWide && DOCS.filter((d) => !only || d.type === only).map(({ type, title, from }) => (
            <article key={type} className="evd-card" data-testid={`evd-${type}-loading`}>
              <h3 className="evd-title">{title}</h3>
              <p className="evd-from">{from}</p>
              <div className="evd-stage is-thumb">
                <div className="evd-thumb-none is-loading">
                  <FileText size={20} aria-hidden="true" />
                  <span className="evd-thumb-name">{title}</span>
                </div>
              </div>
              <div className="evd-actions"><span className="evd-state is-none">Loading…</span></div>
            </article>
          ))}
          {docs && DOCS.filter((d) => !only || d.type === only).map(({ type, title, from }) => {
            const doc = docs[type];
            const state = docState(doc);
            const isBusy = (a) => busy === `${type}:${a}`;
            const ro = readOnly === true || (Array.isArray(readOnly) && readOnly.includes(type));
            const canLine = doc && !ro && editing !== type && !busy && !lineBusy;
            const onLine = canLine ? (index) => redraftLine(type, index, doc) : null;
            const busyLine = lineBusy?.type === type ? lineBusy.index : null;
            const note = amountNote(doc, type);
            // The offer letter is for deal events only (Evoni, 2026-10-24).
            const notEligible = type === 'offer_letter' && docs.offer_eligible === false;
            const termsChanged = type === 'offer_letter' && Boolean(doc) && docs.offer_terms_changed === true;
            // E1: the bounded thumbnail replaces the full paper only on the
            // Episode Overlays board, and only when nothing is being edited.
            const isThumb = isWide && Boolean(doc) && editing !== type;
            return (
              // Not drafted yet: one line, its title, what it comes from and
              // Draft (Evoni's review, item 6); the paper appears once drafted.
              <article key={type} className={`evd-card${doc ? '' : ' is-blank'}`} data-testid={`evd-${type}`}>
                <h3 className="evd-title">{title}</h3>
                <p className="evd-from">{from}</p>
                {/* E1: on the Episode Overlays board a settled document is a
                    bounded thumbnail; while it is being edited the editor
                    still gets the room it has today, and every other caller
                    (the Event Package, the wardrobe gameplay panel, the
                    phone) keeps the full paper. */}
                <div className={`evd-stage${isThumb ? ' is-thumb' : ''}`}>
                  {notEligible && !doc && (
                    <p className="evd-muted" data-testid="evd-offer-not-eligible">
                      Only a deal event gets an offer letter. This event has no deal terms yet; set them in Terms.
                    </p>
                  )}
                  {doc && !ro && editing === type && type === 'shopping_list' && (
                    <Editor
                      type={type} doc={doc} saving={isBusy('edit')}
                      onCancel={() => setEditing(null)}
                      onSave={(rows, n) => act(type, 'edit', () => editEventDocumentApi(showId, eventId, type, rows, n))}
                    />
                  )}
                  {doc && !ro && editing === type && type === 'offer_letter' && (
                    <LetterEditor
                      doc={doc} saving={isBusy('edit')}
                      onCancel={() => setEditing(null)}
                      onSave={(letter) => act(type, 'edit', () => editOfferLetterApi(showId, eventId, letter))}
                    />
                  )}
                  {isThumb && (
                    <DocThumb title={title} doc={doc} overlay={docOverlay(doc, type === 'shopping_list' ? listTotal : null, termsChanged)} />
                  )}
                  {!isThumb && doc && editing !== type && type === 'shopping_list' && (
                    <ShoppingPaper doc={doc} event={event} outfitPieces={listPieces} closet={ro ? {} : (docs.closet || {})} onRedraftLine={onLine} lineBusy={busyLine} />
                  )}
                  {!isThumb && doc && editing !== type && type === 'offer_letter' && (
                    <OfferLetter doc={doc} event={event} terms={docs.offer_terms || []} agreement={docs.offer_agreement || null} />
                  )}
                </div>
                {doc && note && (
                  <p className="evd-warning" role="status" data-testid={`evd-amounts-${type}`}><AlertTriangle size={13} aria-hidden="true" /> {note}</p>
                )}
                {termsChanged && editing !== type && (
                  <div className="evd-look-changed" role="status" data-testid="evd-terms-changed">
                    <span className="evd-look-changed-text"><AlertTriangle size={13} aria-hidden="true" /> The deal&apos;s terms changed since this letter was written.</span>
                    {!ro && (
                      <span className="evd-look-changed-actions">
                        <button type="button" className="evd-link" onClick={() => redraft(type, doc)} disabled={!!busy} data-testid="evd-terms-changed-redraft">
                          {isBusy('draft') ? <Loader2 size={13} className="evd-spin" aria-hidden="true" /> : <RefreshCw size={13} aria-hidden="true" />} Redraft
                        </button>
                      </span>
                    )}
                  </div>
                )}
                {type === 'shopping_list' && doc && short > 0 && editing !== type && (
                  <div className="evd-budget" role="status" data-testid="evd-budget">
                    <span>She has 🪙 {coins(balance)}; the pieces to buy cost 🪙 {coins(listTotal)} — 🪙 {coins(short)} short.</span>
                    {!ro && (
                      <button type="button" className="evd-link" onClick={() => redraft(type, doc, { budget: true })} disabled={!!busy} data-testid="evd-budget-redraft">
                        {isBusy('draft') ? <Loader2 size={13} className="evd-spin" aria-hidden="true" /> : <RefreshCw size={13} aria-hidden="true" />} Redraft within budget
                      </button>
                    )}
                  </div>
                )}
                <div className="evd-actions">
                  <span className={`evd-state is-${state.key}`} data-testid={`evd-state-${type}`}>{state.label}</span>
                  {footerExtra && footerExtra(type, doc)}
                  {ro ? (
                    manageHref && (
                      <a className="evd-link" href={manageHref} data-testid={`evd-manage-${type}`}>
                        <ExternalLink size={13} aria-hidden="true" /> {doc ? 'Change it in the Event Package' : 'Draft it in the Event Package'}
                      </a>
                    )
                  ) : !doc ? (
                    !notEligible && <button type="button" className="evd-link" onClick={() => act(type, 'draft', () => draftEventDocumentApi(showId, eventId, type))} disabled={!!busy} data-testid={`evd-draft-${type}`}>
                      {isBusy('draft') ? <Loader2 size={13} className="evd-spin" aria-hidden="true" /> : <Wand2 size={13} aria-hidden="true" />} Draft
                    </button>
                  ) : (
                    <>
                      <button type="button" className="evd-link" onClick={() => setEditing(type)} disabled={!!busy || editing === type}>
                        <Pencil size={13} aria-hidden="true" /> Edit
                      </button>
                      <button type="button" className="evd-link" onClick={() => redraft(type, doc)} disabled={!!busy || editing === type} data-testid={`evd-redraft-${type}`}>
                        {isBusy('draft') ? <Loader2 size={13} className="evd-spin" aria-hidden="true" /> : <RefreshCw size={13} aria-hidden="true" />} Redraft
                      </button>
                      {doc.status !== 'approved' && (
                        <button type="button" className="evd-link" onClick={() => act(type, 'approve', () => approveEventDocumentApi(showId, eventId, type, { version: doc.version, intent: 'approve' }))}
                          disabled={!!busy || editing === type || !!adminOnly} title={adminOnly || undefined} data-testid={`evd-approve-${type}`}>
                          <Check size={13} aria-hidden="true" /> Approve
                        </button>
                      )}
                    </>
                  )}
                </div>
                {type === 'shopping_list' && doc && !ro && lookChanged && editing !== type && (
                  <div className="evd-look-changed" role="status" data-testid="evd-look-changed">
                    <span className="evd-look-changed-text"><Shirt size={13} aria-hidden="true" /> Look changed — redraft the list?</span>
                    <span className="evd-look-changed-actions">
                      <button type="button" className="evd-link" onClick={() => redraft(type, doc)} disabled={!!busy} data-testid="evd-look-changed-redraft">
                        {isBusy('draft') ? <Loader2 size={13} className="evd-spin" aria-hidden="true" /> : <RefreshCw size={13} aria-hidden="true" />} Redraft
                      </button>
                      <button type="button" className="evd-link" onClick={keepList} disabled={!!busy} data-testid="evd-look-changed-keep">
                        <Check size={13} aria-hidden="true" /> Keep
                      </button>
                    </span>
                  </div>
                )}
                {!ro && <UndoNotice undo={undo} match={(n) => n.meta?.type === type} testId={`evd-undo-${type}`} />}
                {doc && (
                  <OverlayRow
                    type={type} doc={doc} busy={busy} readOnly={ro}
                    lookTotal={type === 'shopping_list' ? listTotal : null}
                    termsChanged={termsChanged}
                    adminOnly={adminOnly}
                    onMake={() => act(type, 'overlay', () => approveEventDocumentApi(showId, eventId, type, { version: doc.version, intent: 'render' }))}
                  />
                )}
                {doc && (
                  <div className="evd-meta-row">
                    <p className="evd-meta" data-testid={`evd-meta-${type}`}>
                      Version {doc.version}{doc.source === 'edited' ? ' · edited' : doc.source && doc.source !== 'draft' ? ` · ${SOURCE_LABELS[doc.source] || doc.source}` : ''}
                      {doc.history?.length ? ` · ${doc.history.length} earlier kept` : ''}
                    </p>
                    {doc.history?.length > 0 && !ro && (
                      <button type="button" className="evd-link evd-history-toggle" onClick={() => setHistoryOpen((h) => (h === type ? null : type))} aria-expanded={historyOpen === type} data-testid={`evd-history-toggle-${type}`}>
                        <History size={12} aria-hidden="true" /> {historyOpen === type ? 'Hide history' : 'History'}
                      </button>
                    )}
                  </div>
                )}
                {doc && historyOpen === type && !ro && (
                  <HistoryList type={type} doc={doc} busy={busy} onRestore={(v) => restore(type, v)} />
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
