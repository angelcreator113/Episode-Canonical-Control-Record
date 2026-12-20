/**
 * AssetAccessNotice — the inline note a panel shows in place of a list of
 * files it was not allowed to read (Evoni, 2026-12-19).
 *
 * The eight asset catalog reads are ADMIN-only for now, so a viewer or an
 * editor gets 403 and anyone signed out gets 401. Every consumer used to turn
 * that into an empty array, which reads as "there is nothing here" — the wrong
 * thing to tell someone, and in the production checklist the wrong thing to
 * tell them about their own work.
 *
 * This is display only: the server is the guard (authorize(['ADMIN'])), and
 * AdminOnly already covers a whole page. This covers one panel inside a page
 * whose other tools still work, so nobody is locked out of Scene Studio
 * because the file list is closed to them. The wording comes from
 * utils/authGroups, the one place that decides it; nothing here reads the
 * user or the token.
 *
 * Props: failure — what readFailure(err) returned, or null to render nothing;
 *        testId — the data-testid, so a panel's own test can find its notice;
 *        compact — one line, for a dropdown or a toolbar;
 *        children — anything extra to put under the sentence (a link, a retry).
 */
import React from 'react';

export default function AssetAccessNotice({ failure, testId = 'asset-access-notice', compact = false, children = null }) {
  if (!failure) return null;
  const { kind, message } = failure;
  // A refusal and an ended sign-in are things a person must act on; a server
  // or network failure is a state of the page.
  const urgent = kind === 'restricted' || kind === 'session';
  return (
    <div
      className={`asset-access-notice${compact ? ' is-compact' : ''} is-${kind}`}
      data-testid={testId}
      data-kind={kind}
      role={urgent ? 'alert' : 'status'}
      style={{
        margin: compact ? '0.25rem 0' : '0.75rem 0',
        padding: compact ? '0.35rem 0.6rem' : '0.75rem 0.9rem',
        border: '1px solid var(--lala-gold, #B8962E)',
        borderRadius: 6,
        background: 'var(--lala-parchment-2, #FAF7F0)',
        color: 'var(--lala-ink, #2C2C2C)',
        fontFamily: "'DM Mono', monospace",
        fontSize: compact ? 12 : 13,
        lineHeight: 1.45,
      }}
    >
      <p style={{ margin: 0 }}>{message}</p>
      {children}
    </div>
  );
}
