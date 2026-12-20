| **PRIME STUDIOS** **F-AUTH-1 — THE ASSET CATALOG READS ARE AN ADMIN'S, TEMPORARILY (AMENDMENT)** *Corrects the classification of eight `GET` routes of `src/routes/assets.js`, recorded as Tier 4 PUBLIC at F-AUTH-1 Step 3 CP12 and carried in `F-AUTH-1_Fix_Plan_v2.37.md` §5.21 as that section's `assets.js` instance. They answered anyone, signed in or not; six of the eight returned stored storage references in their successful responses. By Evoni's ruling of 2026-12-20 they need a sign-in in the admin group, temporarily, pending scoped Creator and Collaborator permissions. Also records the private, no-store headers on all ten protected `GET` routes, the service-worker protection, the cross-account session isolation, the eleven consumer permission notices, the truthful production progress, and the revised anonymous-read test contract.* |
| --- |

**Document version**

v1.0. This is an additive amendment, written as a new file because the register is append-only. **Mints nothing.**
- The FD tail, XK tail and PE tail are unchanged (re-derived at §8).
- No earlier register file is edited, and no banner is added to one.

**Basis:** `origin/main` at `d118dff7c160096b565671ce6617731589cb17bb`, derived live 2026-12-20. That commit is the squash merge of PR #4046; its tree is `0b1f657b32cb19bef29098a0cc6b29f73bbf0a4a` and its sole parent is `67edea4b5d59faf63b57460801126369e67e5c24`.

**Author:** Claude, with Evoni (JustAWomanInHerPrime), Prime Studios.

**Status:** amendment, on Evoni's ruling in the session of 2026-12-20, quoted verbatim at §A2.

**On sequencing, which departs from the nearest precedents and does so by instruction.** `F-AUTH-1_MetadataReads_AdminOnly_Amendment_2026-11-22.md` and `F-AUTH-1_RolesJs_XK-3_HoldLifted_Amendment_2026-10-29.md` each rode in the same PR as the code they described. This one does not: Evoni ruled that the formal measured amendment be filed **immediately after the code PR merges, using the actual merged revision as its Basis** (§A2), so that every `file:line` citation is measurable against a revision that exists on `main`. PR #4046 merged at 2026-12-20T12:19:18Z and its independent main validation passed (§4.1, §6) before this document was written. The code is therefore already on `main` at the Basis; **this filing records it and does not authorize it**.

**Standings used:** RULED (her words in §A2, quoted and not paraphrased); MEASURED (every repository, GitHub API and CI read in §A1, §A3, §A4, §A6, §B1, §B2, §4.1, §5, §6, §8 and §9, each with its command or its artifact); ATTESTED (the local session measurements in §4.2); INFERRED (marked where used). No standing is upgraded.

**Three states, kept apart throughout.** This document distinguishes (1) the **historical baseline** at `67edea4b5d59faf63b57460801126369e67e5c24`, which every baseline claim cites explicitly; (2) the **implemented and validated state** at the Basis `d118dff7c160096b565671ce6617731589cb17bb`, which every implemented claim cites; and (3) **actual production behaviour, which is UNVERIFIED by this work**. No deployed site was called, no production database was read, and no running revision was established. Production remains frozen (§7).

---

# PART A — CP12 §5.21: temporary ADMIN-only asset catalog access

## §A1. What is amended

### §A1.1 The classification as it stood (MEASURED)

`F-AUTH-1_Fix_Plan_v2.37.md` line 2211 records `assets.js` as a §5.21 instance and names its shape:

> **#11: assets.js Tier 1+2+4 shape (3-TIER ARCHITECTURAL FIRST)** — 10 bare GETs Tier 4 + 13 Tier 1 writes + 2 Tier 2 admin (L933+L965 preserve) + 1 POST /search Tier 1 + 1 upload L771 Tier 1

The same file, line 1712, defines the tier it placed them in:

> Tier 4 — plain optionalAuth (LOCKED PUBLIC where req.user not consumed). Published-only data routes that don't personalize per-user.

`F-AUTH-1_Limb1_CP12_Itemization_2026-09-04.md` itemizes them. Its "Row 7 — Tier 4 PUBLIC (bare) — 28" table carries ten `assets.js` rows, numbered 14 to 23, at the line numbers the file had on 2026-09-04: `GET /` (76), `/eligible` (245), `/by-folder` (349), `/approved/:type` (459), `/pending` (497), `/labels` (521), `/:id` (739), `/:id/usage` (1160), `/:id/download/:type` (1184), `/config/check` (1323). The same document carries a note on three of them:

> **Note on rows 20/739 and 21/1160 and 22/1184 in `assets.js`:** these three carry `validateUUIDParam('id')` but no `requireAuth` or `optionalAuth` — classified Tier 4 PUBLIC on the same basis as the others (no auth middleware present), `validateUUIDParam` being a parameter-shape check, not an authentication gate. Recorded as observed; not judged.

`F-AUTH-1_Limb1_CP12_Confirmation_2026-09-02.md` line 194 confirms the file's two Tier 2 writes (`PUT /:id/approve`, `PUT /:id/reject`, both `requireAuth, authorize(['ADMIN'])`). **This amendment does not touch them.**

### §A1.2 The baseline, measured at the historical revision

```
$ git show 67edea4b5d59faf63b57460801126369e67e5c24:src/routes/assets.js | grep -n "^router\.get"
118:router.get('/', optionalAuth, async (req, res) => {
297:router.get('/eligible', optionalAuth, async (req, res) => {
401:router.get('/by-folder', optionalAuth, async (req, res) => {
511:router.get('/approved/:type', optionalAuth, async (req, res) => {
549:router.get('/pending', optionalAuth, async (req, res) => {
573:router.get('/labels', optionalAuth, async (req, res) => {
796:router.get('/:id', optionalAuth, validateUUIDParam('id'),
1226:router.get('/:id/usage', optionalAuth, validateUUIDParam('id'),
1270:router.get('/:id/download/:type', requireAuth, authorize(['ADMIN']), validateUUIDParam('id'),
1427:router.get('/config/check', requireAuth, authorize(['ADMIN']), async (req, res) => {
```

**Eight of the ten carried `optionalAuth` at the baseline. Two already required ADMIN, and this amendment changes neither of their guards:**

- **`GET /:id/download/:type`** had been moved to `requireAuth, authorize(['ADMIN'])` by Evoni's emergency asset-presigner ruling of 2026-12-18, shipped in PR #4044 and merged at `e086a7fb86ae2e76997886da51d0c66c544644e4`. **That ruling has no filed register record at this Basis** (`grep -rl '2026-12-18' docs/audit/` returns nothing); it is recorded only in the code and in PR #4044. Filing it is not in this amendment's scope and is named at §7 as owed.
- **`GET /config/check`** had been moved to `requireAuth, authorize(['ADMIN'])` by SEC-2, PR #3634, commit `cc2d35071` ("SEC-2: asset roles and the configuration check are admin only"), under Evoni's admin-only ruling of 2026-10-29. That ruling is in the register at `F-AUTH-1_RolesJs_XK-3_HoldLifted_Amendment_2026-10-29.md` §1, whose text names `tests/unit/routes/sec2-roles-config-check-admin.test.js`; that file's line 47 pins `['get', '/api/v1/assets/config/check']`.

The baseline's `// PUBLIC:` marker, at line 113 of the same revision:

```
// PUBLIC: asset catalog reads are Tier 4 (no req.user consumption); 10 bare GETs below per CP12 §5.21 12th instance (3-TIER architectural first)
```

**Two stale statements in that comment, and what the record says about each.**

**The ordinal (MEASURED).** The comment says "12th instance". `F-AUTH-1_Fix_Plan_v2.37.md` says `assets.js` is **#11**, in both of its own statements: the §5.21 amendment block at line 2211, and the independent CP12 architectural-firsts list at line 4340, which also puts `thumbnails.js` at 12th and `metadata.js` at 13th. `F-AUTH-1_Fix_Plan_v2.46.md` line 30 corroborates the total: "§5.21 records 13 mixed-tier instances across CP1–CP12".

**Where the 12th ordinal came from (MEASURED as a quotation; the causal account below is INFERRED).** `F-AUTH-1_Fix_Plan_v2.37.md` line 2207 records: "**v2.36 forecast post-CP12: 14 instances. CP12 actual: 13 instances.** Correction: stories.js was forecast as 11th §5.21 instance (Tier 1+4 traditional shape) but CP12 WP7 frontend-verification gate Outcome (b) resolved stories.js to PURE Tier 1 … stories.js is NOT §5.21." **The v2.36 forecast is established here only through that quotation inside v2.37. `F-AUTH-1_Fix_Plan_v2.36.md` is not filed in the register and was not inspected** — `ls docs/audit | grep -E '^F-AUTH-1_Fix_Plan_v2\.3'` returns v2.37, v2.38 and v2.39 only. Under the forecast enumeration `stories.js` held 11th, which places `assets.js` at 12th; removing `stories.js` from the mixed-tier set shifts every later instance down one and places `assets.js` at 11th.

**The timing (MEASURED).** The comment entered `src/routes/assets.js` at `ddebf9d37c3e63ff6312e67031f550f69d13f53c` (PR #658, 2026-05-09 08:38:24 −0400) and v2.37 was filed at `c051168c6f759f11e0076432ff2c1e140a1a7953` (PR #660, 2026-05-09 10:26:01 −0400); `git merge-base --is-ancestor ddebf9d37 c051168c6` is true, so the comment predates the revision that recorded the corrected enumeration. **INFERRED from those two facts:** the comment carried the forecast ordinal and was never updated when the enumeration changed. No record states that directly.

**Same authorization surface (MEASURED).** The comment's own descriptor, "(3-TIER architectural first)", is v2.37's architectural-firsts **item 1, `assets.js`**; item 2 is `thumbnails.js` as the "Second 3-TIER file". The comment sits directly above the ten `assets.js` GETs, and the per-file shape (Tier 1+2+4, ten bare GETs) and the cumulative count of 13 are identical across both references. **Only the ordinal differs. Nothing about the tier, the route set or the scope does, and no authorization statement in this amendment depends on either number** — every one of them names routes by path.

**The other stale statement (MEASURED).** The comment also says "10 bare GETs", while by 2026-12-18 two of the ten were no longer bare: `GET /:id/download/:type` and `GET /config/check` already carried `requireAuth, authorize(['ADMIN'])` at the baseline, as the listing above shows. Both statements were stale at the baseline.

The amended comment at the Basis (§A3.1) carries the source's own "12th instance" wording forward unchanged. **Correcting the comment is a code change and is not made here.**

### §A1.3 Why the classification was wrong

- The eight reads were placed in Tier 4 because they do not read `req.user`. That is a statement about the handlers, not about the data — the same error corrected for the scripts reads (`F-AUTH-1_ScriptsReads_AdminOnly_Amendment_2026-11-21.md`), the metadata reads (`F-AUTH-1_MetadataReads_AdminOnly_Amendment_2026-11-22.md`) and the episode reads (`F-AUTH-1_EpisodeReads_SafeFields_Amendment_2026-11-22.md`).
- The tier's own definition is "published-only data". Nothing in these handlers filters by a published state.
- **`optionalAuth` admitted the request. It did not guarantee HTTP 200** — a handler could still fail, and two of them did (§A6). The baseline claim this amendment makes is about who was *admitted*, not about what any caller actually received.
- Evoni's admin-only ruling of 2026-10-29 ("Prime Studios is an admin-only production environment", `F-AUTH-1_RolesJs_XK-3_HoldLifted_Amendment_2026-10-29.md` §1) is later than the classification and contradicts it.
- No ruling that this catalog is public was found in the register.

### §A1.4 Storage references in the baseline's successful responses (MEASURED)

**Six of the eight returned stored storage references; two did not.** Measured at `67edea4b5d59faf63b57460801126369e67e5c24`, by the attribute lists in the route file and the shapes the service returns. The field *names* are given; no value, key, bucket, URL or asset identifier is reproduced anywhere in this document.

| read | storage references in a successful response | how |
|---|---|---|
| `GET /` | **yes** | explicit `attributes:` list naming `s3_url_raw`, `s3_url_processed` |
| `GET /eligible` | **yes** | same, explicit `attributes:` list |
| `GET /by-folder` | **yes** | same, explicit `attributes:` list |
| `GET /approved/:type` | **yes** | `AssetService.getApprovedAssets` → `_formatAssetForFrontend` |
| `GET /pending` | **yes** | `AssetService.getPendingAssets` → `_formatAssetForFrontend` |
| `GET /:id` | **yes** | `AssetService.getAsset` returns the whole row plus a derived `s3_url` and `thumbnail` |
| `GET /labels` | **no** | `AssetService.getAllLabels` returns `asset_labels` rows |
| `GET /:id/usage` | **no** | `AssetService.getAssetUsage` returns usage records plus the episode's `id`, `episode_number`, `title` |

`AssetService._formatAssetForFrontend` (same revision) names six storage fields in every row it formats: `s3_url`, `s3_url_raw`, `s3_url_processed`, `s3_key_raw`, `s3_key_processed`, and a `thumbnail` derived from the stored metadata or from the raw URL.

**This is the correction to the two earlier conflicting readings in the session record.** An earlier field map in that session put storage references on all eight; it was wrong. `/labels` and `/:id/usage` are the two that do not carry them.

## §A2. The decision (RULED)

Evoni, in the session of 2026-12-20. Quoted verbatim from the body of PR #4046 as GitHub stored it, retrieved at this Basis; neither paraphrased, expanded nor reinterpreted:

> **CP12 §5.21 — Temporary Authorization Ruling**
>
> I approve temporary ADMIN-only access to the eight identified asset catalog GET routes.
>
> This ruling supersedes the previous anonymous-access authorization for those eight routes only.
>
> The purpose is to prevent unauthorized access to the private asset catalog and its storage references while properly scoped Creator and Collaborator permissions remain unavailable.
>
> I also approve:
>
> * Private, no-store cache headers on the ten protected GET routes.
> * Service-worker protection against caching and replaying protected asset responses.
> * Cross-account session isolation and rejection of previous-account responses.
> * Explicit permission notices instead of misleading empty libraries.
> * Production progress that distinguishes incomplete work from work that cannot be verified.
> * The previously approved section-row navigation behavior.
>
> This ruling does not authorize:
>
> * Permanent ADMIN-only access as the platform's final permission architecture.
> * Removal of existing non-admin editing capabilities unrelated to catalog access.
> * Changes to public website content, the public show catalog, The Pulse, or unrelated routes.
> * Duplicate authorization, storage, asset-management or production-progress systems.
> * Closure of unresolved storage-reference exposure or database defects.
> * Production deployment.
>
> Future scoped Creator and Collaborator access must extend the existing authorization architecture and receive separate design and implementation approval.
>
> The formal measured audit amendment must be filed immediately after the code PR merges, using the actual merged revision as its Basis.
>
> Production remains frozen pending separate explicit deployment approval.

**The authorization is temporary and bounded.** It covers the eight identified catalog `GET` routes. It is a holding position, not the platform's final permission architecture, and it stands only until properly scoped Creator and Collaborator permissions exist — which must extend the existing authorization architecture and need their own design and implementation approval.

## §A3. What the change does (MEASURED at the Basis)

### §A3.1 Authorization, on the eight (MEASURED)

```
$ git show d118dff7c160096b565671ce6617731589cb17bb:src/routes/assets.js | grep -n "^router\.get"
148:router.get('/', noStore, requireAuth, authorize(['ADMIN']), async (req, res) => {
330:router.get('/eligible', noStore, requireAuth, authorize(['ADMIN']), async (req, res) => {
434:router.get('/by-folder', noStore, requireAuth, authorize(['ADMIN']), async (req, res) => {
544:router.get('/approved/:type', noStore, requireAuth, authorize(['ADMIN']), async (req, res) => {
582:router.get('/pending', noStore, requireAuth, authorize(['ADMIN']), async (req, res) => {
606:router.get('/labels', noStore, requireAuth, authorize(['ADMIN']), async (req, res) => {
829:router.get('/:id', noStore, requireAuth, authorize(['ADMIN']), validateUUIDParam('id'),
1259:router.get('/:id/usage', noStore, requireAuth, authorize(['ADMIN']), validateUUIDParam('id'),
1303:router.get('/:id/download/:type', noStore, requireAuth, authorize(['ADMIN']), validateUUIDParam('id'),
1460:router.get('/config/check', noStore, requireAuth, authorize(['ADMIN']), async (req, res) => {

$ git show d118dff7c160096b565671ce6617731589cb17bb:src/routes/assets.js | grep -c 'optionalAuth'
0
```

- **The existing middleware, reused.** `requireAuth` then `authorize(['ADMIN'])`, from `src/middleware/auth.js` — the same pair every other admin route in this app already uses. **No new role, group, flag, membership check or authorization framework is introduced.** `authorize` compares group names case-insensitively (`group.toLowerCase()`), matching the frontend's `userInGroup`.
- **Position.** Each guard is ahead of that route's own validation (`validateUUIDParam`) and ahead of anything being read, so a refusal happens before any query or signing call.
- **The guard is on eight routes by this change.** `GET /:id/download/:type` and `GET /config/check` keep the guards they already had; they appear in the list above because `noStore` was added in front of them (§A3.2).
- **What an admin reads is unchanged.** No controller, service or response field was edited. `src/services/AssetService.js` is byte-identical at all four revisions in the chain — `e086a7fb8` (the PR #4044 merge), `67edea4b5`, the feature commit `d82eda0dd` and the Basis — blob `55da2211ea4a20022c656609afe1fb1e86121a08`.
- **The writes are unchanged.** The merge touched exactly one backend file:

```
$ git diff --numstat 67edea4b5d59faf63b57460801126369e67e5c24..d118dff7c160096b565671ce6617731589cb17bb -- src/
46	13	src/routes/assets.js
```

- **The stale marker is replaced.** The comment at the Basis (lines 131–143) records the amendment, names the ruling and its date, says what the reads disclosed, and states in-band that the position is temporary and introduces no new authorization system.

### §A3.2 Private, no-store headers, on all ten (MEASURED)

```
$ git show d118dff7c160096b565671ce6617731589cb17bb:src/routes/assets.js | sed -n '53,57p'
const CATALOG_CACHE_CONTROL = 'private, no-store';
const noStore = (req, res, next) => {
  res.set('Cache-Control', CATALOG_CACHE_CONTROL);
  next();
};
```

`noStore` is the **first** middleware on each of the ten `GET` routes above, ahead of `requireAuth` and `authorize`, **so the header is on the refusal exactly as it is on the answer** — a cacheable 401 or 403 is as much of a leak as a cacheable 200. `private` keeps shared caches out; `no-store` forbids writing it down at all. The spelling matches the episode reads already in `src/routes/episodes.js`.

### §A3.3 Service-worker protection (MEASURED)

`frontend/public/sw.js`, 165 lines at the baseline and 260 at the Basis. `CACHE_NAME` is unchanged (`lalaverse-v5`): **no blanket cache reset is performed.**

- `PROTECTED_API_PREFIX = '/api/v1/assets'`; `isProtectedPath` matches that path exactly or anything beneath it, after normalising a trailing slash, and `isProtectedUrl` applies it to a cached request's URL.
- **The protected branch is checked before the navigation branch**, by construction: in the `fetch` listener the `isProtectedPath(url.pathname)` test is at line 113 and `request.mode === 'navigate'` at line 121. A protected path typed into the address bar no longer lands in the navigation branch and is no longer written under `CACHE_NAME`. Query strings and route casing accepted by Express reach the same handler and are covered by the same prefix test.
- Protected requests are served `fetch(request, { cache: 'no-store' })` — network only, bypassing the browser's own cache. Nothing is put in a cache and nothing is read from one.
- When the network is unreachable the protected branch answers `protectedOfflineResponse()`, a JSON body with `code: 'OFFLINE_PROTECTED'`. **The application shell is never substituted for an unavailable protected API response.**
- `purgeProtectedResponses()` deletes only the cached entries whose URL is protected. It runs during `activate` (awaited inside the activation's `waitUntil`) and on an `IDENTITY_CHANGED` or `PURGE_PROTECTED` message. Activation's other cleanup keeps `CACHE_NAME` and `STORY_CACHE`, so the build's files, the offline stories and unrelated namespaces survive.
- **A cache version bump alone would not have sufficed** and the change does not rely on one: a bump evicts what was stored but does not stop the next protected response from being stored again, does not remove entries from a namespace that is kept, and does nothing about a tab already controlled by the previous worker.

### §A3.4 Cross-account session isolation and late responses (MEASURED)

The existing authentication system is reused; no second one is introduced. `frontend/src/utils/authSession.js` keeps an **identity epoch** — a counter, never a token, that only rises. `frontend/src/hooks/useCatalogIdentity.js` exposes it as a React value, with a companion that resets a screen's catalog state on each transition and not on first render.

- Every refresh and every waiting request is bound to the session that started it. Session ownership is checked before refreshed credentials are written, before credentials are cleared, before a redirect to login, before a request is retried and before an in-flight refresh is cleared. **A previous session's refresh cannot overwrite, terminate or join the current one, whether it succeeds or fails.**
- Ordinary same-user token refresh is not treated as an account switch. Authentication tokens are never used as cache keys.
- Covered transitions: logout, login, account replacement without logout, cross-tab account change, loss of ADMIN, late API responses, outstanding requests and retries. The legacy token is cleared on logout and on forced sign-out.
- An answer that arrives after the account changed is dropped unread, and the screen re-reads under the new account; its sentence says so rather than reporting a failure (`CATALOG_FAILURE_SENTENCES.switched`, "The signed-in account changed. Checking again.").
- **What is not touched:** saved scenes, placed objects, season pictures already chosen, canvas strokes and drafts. Those are the user's own work, not the catalog's private rows.

### §A3.5 The eleven consumers (MEASURED)

Every one of the eleven uses the shared layer — `frontend/src/utils/authGroups.js` and `frontend/src/components/Assets/AssetAccessNotice.jsx` — and no consumer carries a permission system of its own:

| # | consumer |
|---|---|
| 1 | `frontend/src/pages/AssetLibrary.jsx` |
| 2 | `frontend/src/components/SceneStudio/panels/tabs/LibraryTab.jsx` |
| 3 | `frontend/src/components/SceneStudio/panels/tabs/DecorTab.jsx` |
| 4 | `frontend/src/components/SceneStudio/panels/tabs/GenerateTab.jsx` |
| 5 | `frontend/src/components/SceneStudio/EraseBrushCanvas.jsx` |
| 6 | `frontend/src/components/Assets/AssetLinkModal.jsx` |
| 7 | `frontend/src/components/Show/SeasonPicturePicker.jsx` |
| 8 | `frontend/src/components/episode/TimelinePlacementsSection.jsx` |
| 9 | `frontend/src/components/Episodes/ProductionCoveragePanel.jsx` |
| 10 | `frontend/src/components/Episodes/EpisodeProductionChecklist.jsx` |
| 11 | `frontend/src/components/Show/ShowOverview.jsx` |

`authGroups.js` classifies a failed catalog read into one of six kinds and gives each its own sentence: `restricted` (403, signed in but not in the admin group), `session` (401), `server` (5xx — the server's own words are never shown), `network` (no response at all), `switched` (the account changed mid-flight) and `unknown`. **A permission refusal never reports an empty library, missing assets or incomplete production work.** Raw database errors and internal server messages are never shown to a user.

**Scene Studio is not view-only for non-admins, and this document does not describe it that way.** What is restricted is **catalog browsing and selection**: the Library, Decor and Generate tabs' asset lists, the Erase Brush's library picker, and the asset and season pickers show an inline notice instead of a list. Verified existing editing capabilities elsewhere in Scene Studio remain available, and existing scenes, placed objects, previews, canvas strokes, saved scene selections and season pictures already chosen are preserved.

### §A3.6 Truthful production progress (MEASURED)

The checklist's existing counters are reused (`checklistProgress`, `checklistReadability`, `checklistSummary`, `primaryAction` in `frontend/src/lib/`); no checklist calculation is duplicated and no additional API request is introduced. A check that could not be read is counted as **unverifiable**, never as work left to do, and never as done.

- The episode overview, the next-step card, the Production tab badge and the Show Overview production card agree with the checklist.
- `ShowOverview.jsx` states the count as verified complete and names what could not be verified; its bar is labelled as verified progress and its `aria-label` names the unverified count.
- **Completion is never claimed while unverified checks remain**, and Results is not offered while verification is outstanding.
- Saved production progress is not modified, and the denominator is unchanged.

### §A3.7 The approved section-row navigation behaviour (MEASURED)

Preserved as approved. A section row sends the user to its own first open item where the readability record has one, and otherwise to that episode's checklist tab (`ShowOverview.jsx`, the `fix` helper returns `target?.href` and otherwise a template string ending `?tab=checklist` for that episode). **The readability record decides only which open item a section may send you to, never a count.**

### §A3.8 Document presentation protections (MEASURED, preserved)

The hiding rule is unchanged: `exceptDocumentPresentations`, `hideDocumentPresentations`, `protectDocumentPresentations`, `presentationHidden`, `refuseDocumentPresentationType`, `isAdmin` and `NOT_DOCUMENT_PRESENTATION_SQL` are as they were. **The acceptance criterion, stated correctly:** an ADMIN's explicit, authorized presentation request answers **200 with the presentation row**; an ordinary list still leaves it out. For a non-admin the rule no longer decides the answer — the guard does, ahead of it — so the rule itself is now covered directly at the middleware as well as through the guard.

### §A3.9 PR #4044 preserved, route level and service level (MEASURED)

```
$ for r in e086a7fb86ae2e76997886da51d0c66c544644e4 67edea4b5d59faf63b57460801126369e67e5c24 d82eda0ddceeffb082c3287e690802f05868af1a d118dff7c160096b565671ce6617731589cb17bb; do git rev-parse $r:src/services/AssetService.js; done
55da2211ea4a20022c656609afe1fb1e86121a08
55da2211ea4a20022c656609afe1fb1e86121a08
55da2211ea4a20022c656609afe1fb1e86121a08
55da2211ea4a20022c656609afe1fb1e86121a08
```

All fifteen of the presigner's symbols are present at the Basis: `generateDownloadUrl`, `resolveVariantReference`, `originalReference`, `bucketFromStoredUrl`, `keyFromStoredUrl`, `classifyDownloadError`, `downloadRefusal`, `DOWNLOAD_VARIANTS`, `VARIANT_COLUMNS`, `DOWNLOAD_REFUSALS`, `REFUSAL_MESSAGES`, `REFUSAL_STATUS`, `DOWNLOAD_ERROR_CLASSES`, `NO_ORIGINAL`, `ORIGINAL_UNESTABLISHED`. At the route, `GET /:id/download/:type` still carries `presentationHidden`, still takes its actor from `req.user` and never from a body, query or header field, still branches on `error.downloadRefusal`, and still logs without a storage key, stored URL, signed link, file name or exception text.

## §A4. Authentication refusals, classified (MEASURED)

Six distinct conditions, kept apart. From `src/middleware/auth.js` at the Basis:

| condition | status | code | from |
|---|---|---|---|
| no credential presented | 401 | `AUTH_REQUIRED` | `requireAuth`, and `authorize` when `req.user` is absent |
| malformed credential | 401 | `AUTH_INVALID_FORMAT` | `requireAuth` |
| invalid or expired credential | 401 | `AUTH_INVALID_TOKEN` | `authenticateToken` |
| signed in, no groups | 403 | `AUTH_GROUP_REQUIRED` | `authorize(['ADMIN'])` |
| signed in, insufficient groups | 403 | `AUTH_GROUP_REQUIRED` | `authorize(['ADMIN'])` |
| authentication service unavailable | 503 | `AUTH_SERVICE_UNAVAILABLE` | `requireAuth`'s Cognito infrastructure path |

Both ADMIN claim formats are admitted. The divergence between `optionalAuth`'s and `requireAuth`'s claim handling is **issue #3899**, open and not addressed here.

## §A5. Authorization success is not functional success

Proving that a guard admits an ADMIN is not proving that the handler then works. This amendment asserts the first and refuses to assert the second where it does not hold. **Neither `GET /assets/labels` nor `GET /assets/:id/usage` is proven functional for an ADMIN** (§A6). An expected failure is not evidence of a working endpoint, and no test in this change counts a 500 as success.

## §A6. The two database defects (MEASURED on the unchanged baseline; preserved, not fixed)

Both were proven at `67edea4b5d59faf63b57460801126369e67e5c24` with equivalent ADMIN fixtures, before this work. Neither is caused by it. Neither is fixed by it.

1. **Issue 3891.** `src/models/EpisodeAsset.js` declares `usage_type`, `scene_number`, `display_order`, `metadata`. The only migration that builds the table, `src/migrations/20260217000001-fix-wardrobe-schema-gaps.js:89-103`, creates `folder`, `sort_order`, `tags`, `added_at`, `added_by`. `GET /:id/usage` answers **500** (`42703`, undefined column).
2. **The missing `asset_labels` table.** Declared by `src/models/AssetLabel.js` and used in five places in `AssetService`, created by **no** migration. `GET /assets/labels` answers **500** (`42P01`, undefined table).

For each, authorization **is** proven — anonymous 401, grouped non-admin 403, ADMIN reaches the handler. The successful-response expectation is carried as an expected failure (four `it.failing` cases with their assertions intact) plus three asserted 500s. **No assertion was weakened to make anything pass.**

## §A7. Storage-reference exposure remains open

Six of the eight reads still return storage references in their successful ADMIN responses (§A1.4). **ADMIN-only narrows who can obtain them; it does not remove them.** Replacing them with scoped, signed, short-lived references is unresolved and remains owed (§7). This amendment closes nothing about that exposure.

---

# PART B — the revised anonymous-read test contract

## §B1. What the contract was, and what it is now (MEASURED)

**Baseline contract.** `tests/unit/routes/cp12-assets-tier.test.js` at `67edea4b5d59faf63b57460801126369e67e5c24` pinned the Tier 4 classification as a **count**: the file imported `{ requireAuth, authorize, optionalAuth }` and the test asserted `optionalAuthCount` was exactly 9 (one import plus eight route declarations), with a comment recording that `/config/check` had been ADMIN-only since SEC-2 (2026-10-29) and that `GET /:id/download/:type` had given up its `optionalAuth` under the 2026-12-18 presigner ruling.

**Revised contract at the Basis.** The count is replaced by a per-route inventory, so that a ninth catalog read added later cannot inherit a passing count:

- `the optional guard is gone from this file entirely` — `expect(SRC.match(/\boptionalAuth\b/g)).toBeNull()`.
- `test.each(CATALOG_READS)` over the eight paths — `/`, `/eligible`, `/by-folder`, `/approved/:type`, `/pending`, `/labels`, `/:id`, `/:id/usage` — each asserting that the route names `requireAuth` then `authorize(['ADMIN'])`, on its own line.
- A separate sweep that catches a catalog read added with no guard at all.
- The import assertion becomes `{ requireAuth, authorize }`.
- **The 2026-12-18 presigner block is unchanged**, by instruction and in fact.

The amendment is recorded in-band at the head of that file, dated and attributed, so a later reader sees why the assertions moved.

## §B2. The behavioural contract (MEASURED)

Three static inventories and five behavioural suites. Eight backend test files in all, three of them new:

| file | status | what it pins |
|---|---|---|
| `tests/unit/routes/cp12-assets-tier.test.js` | amended (+67/−17) | the route declarations, per route |
| `tests/unit/routes/assetCatalogReadsAdminOnly.test.js` | **new** (+519) | the guards and refusals through the real router and auth middleware |
| `tests/unit/routes/assetCatalogCacheHeaders.test.js` | **new** (+170) | `private, no-store` on success and on refusal, all ten routes |
| `tests/integration/assetCatalogReadsAdminOnly.integration.test.js` | **new** (+416) | the reads against a real PostgreSQL, synthetic fixtures, signing mocked |
| `tests/unit/routes/assetDownloadPresigner-admin-only.test.js` | amended (+17/−6) | the presigner's static inventory, with the new `noStore` in front |
| `tests/unit/routes/documentPresentationMutationInventory.test.js` | amended (+17/−3) | the hiding rule at the middleware |
| `tests/integration/documentPresentationAssetApi.integration.test.js` | amended (+36/−8) | the hiding rule's answers, now made as an admin |
| `tests/integration/eventDocumentPresentationState.integration.test.js` | amended (+8/−2) | the same, for event presentations |

Coverage, for each of the eight reads: anonymous; malformed credential; invalid or expired credential; signed in with no groups; viewer and editor accounts; ADMIN under both claim formats. The distinct 401 codes and the 403 `AUTH_GROUP_REQUIRED` are preserved and asserted. **Zero protected retrieval and zero signing on refusal** are asserted across all the relevant queries, not only `findByPk`. ADMIN presentation detail, usage, explicit type access and the ordinary-list exclusions are preserved.

**The excluded legacy suite is unchanged, and is a different file.** `tests/integration/assets.integration.test.js` remains in `jest.config.js`'s `testPathIgnorePatterns` and did not run in CI. It is distinct from the three active suites above. Correcting its contract remains owed (§7); the Jest configuration was deliberately left alone.

---

# §4. Validation evidence

**Local and remote evidence are recorded separately, and are not merged.**

## §4.1 Remote CI on the merged Basis (MEASURED)

Workflow run **50624222366**, `Validate`, `event=push`, attempt 1, head `d118dff7c160096b565671ce6617731589cb17bb`, conclusion `success`. Six checks, all `success`: Cost Exposure Audit, Route Validation, ESLint, A2 constraints (PostgreSQL 17), Frontend Tests, Tests. (`PR Validation Block Check` is `pull_request`-only and does not run on a push.)

```
Test Suites: 1 skipped, 1321 passed, 1321 of 1322 total
Tests:       52 skipped, 19011 passed, 19063 total
```

```
 Test Files  1087 passed (1087)
      Tests  9117 passed (9117)
```

- **Zero failures.** The job log carries no `FAIL` line.
- **All eight affected backend suites PASS by name** on the merged Basis: `assetDownloadPresigner-admin-only`, `assetCatalogReadsAdminOnly.test`, `assetCatalogCacheHeaders`, `documentPresentationMutationInventory`, `cp12-assets-tier`, `assetCatalogReadsAdminOnly.integration`, `documentPresentationAssetApi.integration`, `eventDocumentPresentationState.integration`.
- **The three database-backed asset integration suites passed on PostgreSQL 15**, against the job's real service container; the separate migrations database was provisioned first (`[provision] episode_metadata_test_migrations ready: 242 tables`).
- **PostgreSQL 17:** the `A2 constraints` job asserts its own major (`[A2 constraints] PostgreSQL 17.12 (Debian 17.12-1.pgdg13+1)`) and reports `Test Suites: 4 passed, 4 total` / `Tests: 42 passed, 42 total`.
- Warnings, all pre-existing: Route Validation `Warnings: 14`, silent-catch `Baseline: 141 entries (202 hits). Stale entries: 32. No new silent error handlers found.`, schema agreement `131 entries, 0 new, 5 no longer occur` and `85 entries, 0 new, 0 no longer occur`, `410 migration files, 1338 ops replayed`; one ESLint warning, `src/middleware/auth.js:167 Unexpected console statement no-console`, in a file this change does not touch; the cost audit's `No uncontrolled cost patterns found.` with its three standing HIGH API DENSITY notes.
- **52 skips across 35 files, all media- or environment-gated.** None is in any of this change's 54 paths. One suite was collected and fully skipped: `tests/integration/voiceStudioMedia.integration.test.js`.

**CORRECTION, recorded here, to the earlier PR-run report (MEASURED).** That report attributed per-suite test counts to CI. It should not have. This job runs Jest **non-verbose** — the log carries 1321 `PASS` lines and **no per-test lines at all**. What remote CI establishes for the eight suites is that each **passed as a suite**, plus the aggregate `19011 passed / 0 failed`. The per-suite counts (124, 82, 79, 55, 52, 44, 22, 13 — **471** in total, of which **147** are the three integration suites) are **local measurements** and are recorded as such at §4.2.

## §4.2 Local evidence (ATTESTED, measured in session)

- The three active integration suites ran against a **fresh disposable local PostgreSQL 16.15 cluster** on a loopback-only port with temporary credentials, synthetic fixtures and signing mocked: **147 tests**. **This is isolated database testing, not live database access.** No existing database, deployed environment, external service or production system was reached.
- The eight affected suites together: **471 tests**, 0 failed.
- A separate fresh-install verification replayed **410 migrations** on a disposable cluster.
- Isolated browser verification used the installed Playwright and Chromium with disposable profiles, synthetic accounts, loopback-only fixtures and external traffic blocked before launch, with the real service worker in control: 97 browser checks on the refresh-race re-verification, 43 and later 73 on the Show Overview card, all passing. These are browser observations against mocked APIs, not observations of any deployed site.

# §5. Network guard (MEASURED, artifact 17367702385)

From the independent main run's own artifact, 223,253 bytes, downloaded read-only; no rerun was performed.

- **Mode: `report`.** `schema: 2`, `status: complete`, `finalized: true`, `issues: []`.
- **Instrumentation: 1322 of 1322 test files**; `executedFiles: 1322`.
- **Canaries: verified.** `ok: true`, `issues: []`, **15 canaries**, observed matching expected exactly for **20 blocked events of 20**.
- **Two external attempts, both deliberate self-test traffic**: one socket to `198.51.100.7` from `tests/unit/guards/migrationDatabaseGuard.test.js:212` and one to `198.51.100.9` from `tests/integration/migrationProjectIsolation.integration.test.js:81`. Both are RFC 5737 TEST-NET-2, non-routable, used by the repository's own guard self-tests. **Zero ordinary external application attempts were observed.** Neither file is among this change's 54 paths.
- **Report-only findings:** `loopback-unregistered` 2368 observations across 635 files over 8 local targets; `unix-unregistered` 0; `post-lookup-nonloopback` 0; `localhost-resolution-mismatch` 0; `noncanonical-ip-name` 0.
- `lostEvents` 0, `missingHooks` 0, `missingHeartbeats` 0, `missingFileEnds` 0, `tampers` 0, `registryErrors` 0, `reinstalled` 0, `proxyReached` 0, `removedAtStart: []`.
- **548 files each reported one after-file-end attempt.** That count is recorded as measured and **nothing is inferred from it**: it is not established to be harmless, it is not established to be caused by this change, and it is not established to be a regression. Deciding which would need evidence this amendment does not have (§7).

**This monitoring is report-only. It records; it does not block.** Outright rejection is proven separately, by the canary suite, and nothing in this document should be read as saying the guard enforced a block.

# §6. The merge (MEASURED)

PR **#4046**, squash-merged 2026-12-20T12:19:18Z. One commit, **54 files, +6086 / −181**. Tree `0b1f657b32cb19bef29098a0cc6b29f73bbf0a4a`, sole parent `67edea4b5d59faf63b57460801126369e67e5c24`. The feature branch `claude/admin-only-asset-catalog-reads` is preserved at `d82eda0ddceeffb082c3287e690802f05868af1a`. The squash commit's subject ends `[skip-automerge]`; its message carries no session URL, no session identifier and no URL of any kind, and one `Co-Authored-By:` line.

**Zero deployments exist for the merged Basis.** No repository workflow deploys on a push to `main`; exactly one workflow run exists for this SHA, the `Validate` run of §4.1. Four external check suites (`vercel`, `aws-amplify-us-east-2`, `aws-amplify-us-east-1`, `claude`) stand `queued` with zero check runs, the same placeholder state seen on this chain's three preceding commits. **That is observed absence of activity, not verified configuration:** branch protection on `main`, repository Actions variables, organisation-level rulesets and the installed GitHub Apps' configuration were not inspectable from the filing session (HTTP 403 or no API surface), and this document does not claim that external apps or organisation automation cannot act.

# §7. What this amendment does not cover

**Not closed, not fixed, not adjudicated here.** Each is named so that a later reader does not mistake this filing for its resolution. No duplicate issue or tracking system is created; existing references are used where they exist.

**Carried forward as owed:**

- **Issue 3891** — `episode_assets` schema mismatch; `GET /:id/usage` answers 500.
- **The missing `asset_labels` table** — no migration creates it; `GET /assets/labels` answers 500.
- **Remaining storage-reference exposure** — six of the eight reads still return storage references to an ADMIN (§A1.4, §A7).
- **Bounded pagination** — approved in design as a separate phase (default and maximum 500, offset from zero, `hasMore` by `limit + 1`, no total count, stable ordering, 400 on invalid or excessive limits). **Not implemented at this Basis.**
- **Scoped Creator and Collaborator permissions** — the work this ADMIN-only position is a holding measure for. Must extend the existing authorization architecture; needs its own design and implementation approval.
- **Three production-progress inconsistencies**, investigated and deliberately not changed: the per-section checklist counts (`EpisodeProductionChecklist.jsx:909,1049`), the production step bar (`productionSteps.js:89,113`), and `ShowEpisodesBoard.jsx:384`'s own `aria-label`.
- **The unused `checklistLeft` export** (`episodeShell.js:11`) — a dead export, left alone by instruction.
- **The legacy ignored integration-suite contract** — `tests/integration/assets.integration.test.js`, still in `testPathIgnorePatterns` (§B2).
- **Production deployment prerequisites** — nothing in this change has been deployed anywhere (§9).
- **The 2026-12-18 asset-presigner ruling has no filed register record** (§A1.2). Filing it is a separate task.
- **Issue #3899** — the `optionalAuth` / `requireAuth` claim-format divergence (§A4).
- **The stale §5.21 ordinal, and the stale "10 bare GETs" count, in `src/routes/assets.js`'s own comment** — "12th instance", the superseded v2.36 forecast number, where the filed record says 11th (§A1.2). Explained, not corrected: fixing the comment is a code change and needs its own approval.

**Separate maintenance observations, not implementation tasks under this authorization:**

- FFmpeg and FFprobe are unavailable in CI (`ffmpeg: false`, `ffprobe: false` in the guard report's environment block).
- Media- and environment-gated test coverage: 52 skips across 35 files on the merged Basis (§4.1).
- After-file-end network attempts: 548 files, one each (§5), measured and not interpreted.
- The GitHub Actions runner's Node.js 20 deprecation notice, repository-wide and not caused by this change.
- External deployment integration configurations are unverified (§6).

**Explicitly outside the ruling, and untouched:** public website content, the public show catalog, **The Pulse**, and unrelated routes. The merge changed exactly one backend file (§A3.1); `src/routes/publicLooks.js`, `src/routes/publicPolls.js`, `src/routes/publicRecaps.js`, `src/routes/publicSite.js` and `src/routes/socialProfileRoutes.js` are byte-identical at the baseline and at the Basis, and every `pulse*.js` and `feed*Routes.js` file is unchanged by construction. **No existing non-admin editing capability unrelated to catalog access was removed.**

# §8. Tails, re-derived

```
$ grep -rhoE 'FD-[0-9]+' docs/audit/ | sed 's/FD-//' | sort -n | uniq -c | tail -3
    171 68
    289 69
    211 70

$ grep -rhoE 'XK-[0-9]+' docs/audit/ | sed 's/XK-//' | sort -n | uniq -c | tail -3
    329 2
    372 3
    273 4

$ grep -ohE 'PE #[0-9]+' docs/audit/Session_PE_Roster.md | sed 's/PE #//' | sort -n | uniq -c | tail -3
      5 66
      2 67
      2 68
```

FD tail **FD-70**, XK tail **XK-4**, PE tail **PE #68**. **This amendment mints none of them and moves no tail.**

# §9. Production standing

**Production remains frozen by Evoni's current explicit instruction**, given in the session of 2026-12-20 and repeated in every authorization of this work.

That instruction is **not** the register's own standing, and the two are kept apart. The newest Fix Plan revision, `F-Deploy-1_Fix_Plan_v1.56.md` (filed 2026-09-27), states in its footer: "Production's freeze is lifted (`F-Deploy-1_Fix_Plan_v1.53.md` §1)". **That is the historical statement.** It records Evoni's ruling of 2026-09-20 lifting the hazard document's freeze rules, and it is cited here as history, not as the current position. No newer Fix Plan revision exists and none is invented by this document. What an agent session may do in production is set by `CLAUDE.md` and `F-Tools-5_AgentProductionAccess_Ruling_2026-10-31.md` as amended, not by the freeze standing.

**Nothing about production has been verified by this work.** Not its running revision, not its live behaviour, not the operating account's permissions, and not whether historical storage references remain reachable there. **The successful merge and the successful independent main validation are not deployment authorization.**

**`[skip-automerge]` remains a required repository convention and is not an enforced safeguard (MEASURED).** No workflow, script or hook in the repository reads it at this Basis; the only occurrence outside commit subjects is a human checklist line in `.github/ISSUE_TEMPLATE/claude-task.yml`. The automation that once honoured it retired with `auto-merge-to-dev.yml` in PR #3774. A reader must not treat the marker as a mechanical guard.

---

**Type:** amendment.
**Rules:** eight `GET` routes of `src/routes/assets.js` — `/`, `/eligible`, `/by-folder`, `/approved/:type`, `/pending`, `/labels`, `/:id`, `/:id/usage` — are an ADMIN's, temporarily, on Evoni's ruling in §A2; and the revised anonymous-read test contract of Part B stands in place of the Tier 4 count. **Mints:** nothing (no FD, XK or PE number). **Discharges:** nothing.
**Host/AWS/DB/Cognito contact (this session):** none. No AWS, SSM, SSH, PM2, production database or live HTTP contact of any kind. Database work was against disposable local PostgreSQL clusters only.
**Production standing:** frozen by Evoni's explicit current instruction (§9). The register's own newest statement is the historical one: "Production's freeze is lifted (`F-Deploy-1_Fix_Plan_v1.53.md` §1)", carried in `F-Deploy-1_Fix_Plan_v1.56.md`'s footer. What an agent session may do in production is set by `CLAUDE.md` and `F-Tools-5_AgentProductionAccess_Ruling_2026-10-31.md`.
