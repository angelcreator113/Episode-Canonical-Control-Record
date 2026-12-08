# Proposal (DRAFT, not approved for implementation) — show `takes.error` in the Editor's default Assets view

**Prepared:** 2026-12-08, under Evoni, "Prime Studios — Voice UI Audit Decision" ("Prepare a
minimal proposal for showing `takes.error` in the default Assets view instead of silently
displaying `Audio (0)`. Do not implement or deploy without separate approval.").

**Status:** proposal only. Nothing in this file is implemented. No frontend file is modified by
this draft, no gate is enabled, no deployment is proposed. `AUTHORIZED_TO_RUN` stays `$false` and
Phase 1C remains NO-GO.

**Measured against:** `1d67774d4`, `frontend/src/components/EpisodeEditor/AssetBrowser.jsx`.

---

## 1. The defect, stated exactly

`takes` is one of the browser's reads (`frontend/src/pages/EpisodeEditor.jsx`, the `useRead` block;
`frontend/src/lib/episodeEditApi.js:119-125` → `GET /api/v1/voice-studio/{episodeId}/playable`). It
can come back as `{ loading, error, data }` with `error` set — the read failed and **what approved
takes exist is unknown**.

The Editor's **Audio** tab says so, at `AssetBrowser.jsx:239`:

```jsx
{takes.error && <p className="tle-empty tle-error" role="alert">Takes could not be loaded: {takes.error}</p>}
```

The **Assets** tab — `tab === 'assets'`, which is the tab the Editor opens on
(`AssetBrowser.jsx:121`, `useState('assets')`) — does not. It renders `rawClips.error`
(`:190`) and nothing for `takes.error`. What it renders instead is derived from an empty list:

- `:183-187` the chip row prints `Audio ({counts.audio})`, and `counts.audio = takeList.length`
  (`:146`), where `takeList` comes from `takes.data?.takes || []` (`:134`). A failed read gives
  `[]`, so the chip reads **`Audio (0)`**.
- `:191-193` when nothing is shown, the message is "**No media here yet.** Upload footage in the
  episode's Files tab…".

So on a failed takes read the default view of the Editor states twice, in its own voice, that
there are zero approved takes and nothing to place, when the truth is that it could not find out.
That is the same class of defect Evoni ruled on for the Graphics tab on 2026-11-30 — a failed read
must read as unverified, never as a confirmed empty list — which is already carried by the existing
loading / error / empty slots at `:257` and `:263` and proved by
`frontend/src/components/EpisodeEditor/AssetBrowserGraphicsUnverified.test.jsx`.

**Not a hypothetical, and not the cause of the E1 failure.** In the attended window of 2026-12-08
the API *succeeded*: one approved playable take, zero held. This is a separate, untested path. It
is proposed on the strength of the code alone, and the proposal is to make the view honest, not to
explain that window.

## 2. The minimal correction

Two lines in one file, in the `tab === 'assets'` branch only, both reusing slots and class names
that already exist in this component. No new component, no new read, no new state, no change to
`counts`, to `takeList`, to placement, to `Placeable`, to the Audio tab, to any API, and nothing
in `src/`.

```diff
--- a/frontend/src/components/EpisodeEditor/AssetBrowser.jsx
+++ b/frontend/src/components/EpisodeEditor/AssetBrowser.jsx
@@ (inside `{tab === 'assets' && (` , after the rawClips.error line at :190)
             {rawClips.error && <p className="tle-empty tle-error" role="alert">Raw clips could not be loaded: {rawClips.error}</p>}
-            {!loading && !shownAssets.length && !shownTakes.length && (
+            {/* A failed takes read is unverified, not empty: the chip row can only
+                print Audio (0), so the count is not evidence and must not stand
+                alone (Evoni, Graphics ruling 2026-11-30; Voice UI audit 2026-12-08). */}
+            {takes.error && <p className="tle-empty tle-error" role="alert">The approved takes could not be checked, so Audio (0) may be wrong and this list may be incomplete: {takes.error}</p>}
+            {!loading && !takes.error && !shownAssets.length && !shownTakes.length && (
               <p className="tle-empty">No media here yet. Upload footage in the episode's <Link to={`/episodes/${episodeId}?tab=files`}>Files</Link> tab and link scene sets on its Overview.</p>
             )}
```

Why the second half matters as much as the first: adding the error line alone would leave
"No media here yet" printed beneath it, so the view would both admit it does not know and assert
that there is nothing. `!takes.error` withdraws the confirmed-empty claim exactly when the claim
is unsupported, and leaves it untouched on every successful read. (`rawClips.error` already has
this same gap at `:191`; widening it is **not** part of this proposal and would need its own
decision.)

## 3. What it does not change

- `counts.audio` still reads `0` on a failed read. Making the chip itself print "?" or "—" would
  change the chip contract shared by all four filters; the sentence beside it is cheaper and says
  more. Stated here so the limit is on the record rather than discovered later.
- Nothing becomes placeable that was not placeable before: a take that was never read is not in
  `takeList`, so no tile and no `Placeable` exists for it either way.
- The Audio tab is untouched; it already says this (`:239`).

## 4. Evidence this would need, if approved

One new test file beside the precedent, `AssetBrowserTakesUnverified.test.jsx`, mirroring
`AssetBrowserGraphicsUnverified.test.jsx` in form, proving on the **Assets** tab that:

1. `takes.error` set → the "could not be checked" sentence is present with `role="alert"`;
2. `takes.error` set → "No media here yet" is **absent** (the confirmed-empty claim is withdrawn);
3. a successful empty read (`{ available: true, takes: [] }`, no error) → the sentence is absent
   and "No media here yet" is present, unchanged from today;
4. a successful read with one take → the tile "Beat 1 · line 1" / "Approved take" renders and the
   sentence is absent;
5. nothing unverified is placeable (no `+` and no draggable tile appears for an unread take);
6. each of 1-4 again with `editable` false, so the wording does not depend on ADMIN.

Plus, per `.claude/skills/validate`: `cd frontend && npx vite build`, and
`npx vitest run src/components/EpisodeEditor/AssetBrowserTakesUnverified.test.jsx` together with
the existing `AssetBrowserGraphicsUnverified.test.jsx`, with raw output pasted.

Each of 1-3 should also be mutation-checked: with the `!takes.error` guard removed, test 2 must
fail; with the error line removed, test 1 must fail. A test that passes either way proves nothing.

## 5. Decision asked of Evoni

Approve, amend or decline **§2 as written**. It is a frontend display change inside the Episode
Editor, reversible by reverting one commit, with no migration, no gate, no API and no deployment
implied by the approval itself.
