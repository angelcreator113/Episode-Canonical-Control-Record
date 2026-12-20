# F-AUTH-1 — the asset download presigner is an admin's: ratifying amendment

| | |
|---|---|
| **Document version** | v1.0. A standalone amendment. It mints no FD, XK or PE number and says so in its footer. |
| **Basis** | `origin/main` at `1c9b0c1e265df55c8b3c20418b02ffd778e765b4`, tree `5f21cd713cd35a819ce5c3b4e711927500430c7a`, sole parent `d118dff7c160096b565671ce6617731589cb17bb`. Derived live on 2026-12-20 with `git fetch origin --prune` followed by `git log -1 origin/main`; not carried from an earlier document. |
| **Ruling date** | 2026-12-20 (Evoni). |
| **Author** | Filing session, 2026-12-20. |
| **Status** | RULED on the authorization question of §2. Everything else is MEASURED, ATTESTED or INFERRED and labelled. |

**Sequencing.** The implementation this document ratifies merged on 2026-12-19 as PR #4044. A separate and later ruling closed the asset catalog reads; that one is filed as `F-AUTH-1_AssetCatalogReads_AdminOnly_Amendment_2026-12-20.md` and is referenced here rather than restated. This amendment reconciles the presigner correction alone.

**Standings used.** MEASURED: a repository, GitHub API or CI read, with the command or artifact that produced it, checkable by anyone at the revision named. ATTESTED: a session record only, including a report written by an assistant. RULED: Evoni's decision, quoted. INFERRED: said so where it appears. No standing is upgraded anywhere below.

**Three states, kept apart throughout.** (1) The **historical pre-repair baseline**, `69f47c0c43befec043749a1d5cf6705372e22c12`, cited explicitly wherever a baseline claim is made. (2) The **implemented and validated state**, measured at the Basis. (3) **Actual production behaviour, UNVERIFIED** — no production revision, running behaviour, operating-account permission or historical storage-reference reachability has been established by this work or any work it records.

**The four revisions this document separates.** Each was verified to be a real commit object in this repository (`git cat-file -t`):

| State | Revision | Date |
|---|---|---|
| Historical pre-repair baseline | `69f47c0c43befec043749a1d5cf6705372e22c12` | 2026-12-15 |
| Historical PR #4044 implementation | `e086a7fb86ae2e76997886da51d0c66c544644e4` | 2026-12-19 |
| Subsequent PR #4046 implementation | `d118dff7c160096b565671ce6617731589cb17bb` | 2026-12-20 |
| Current filing Basis | `1c9b0c1e265df55c8b3c20418b02ffd778e765b4` | 2026-12-20 |
| Actual production behaviour | — | **UNVERIFIED** |

# §1. The weakness that was repaired (MEASURED at the historical baseline)

At `69f47c0c4`, `src/routes/assets.js:1232` read:

```
router.get('/:id/download/:type', optionalAuth, validateUUIDParam('id'),
```

`optionalAuth` admits a request without a credential. The route presigns a GetObject against the asset's stored storage reference, so an unauthenticated caller could obtain a time-limited download link to a stored production object.

The service behind it checked nothing. At `69f47c0c4`, `src/services/AssetService.js:1353` opened `async generateDownloadUrl(assetId, type = 'raw')`, and in that file at that revision:

```
$ git show 69f47c0c4:src/services/AssetService.js | grep -c "actor"        -> 0
$ git show 69f47c0c4:src/services/AssetService.js | grep -c "userInGroup"  -> 0
```

There was no actor parameter and no group check anywhere in the file, so nothing stood between a caller that reached the service and a signed link. Four further faults in that same function, all MEASURED at the baseline:

- **A default variant.** `type = 'raw'`, so a request that named no variant was served the original.
- **A fallback from the derivative to the original.** `s3Key = asset.s3_key_processed || asset.s3_key_raw`, so a `processed` request whose derivative key was absent was served the original source object.
- **An unvalidated reconstruction.** `asset.s3_url_processed.split('.com/')[1]` and `asset.s3_url_raw.split('.com/')[1]` (2 occurrences of `split('.com/')` in the file) derived a storage key from a stored URL without validating it against anything, and `asset.s3_key_raw || asset.s3_key` fell back to a column the schema does not have.
- **The storage key was logged.** The function printed the resolved key to the application log.

# §2. The decision (RULED)

Evoni, in the session of 2026-12-20, issued the following ruling. It is a **fresh ruling of 2026-12-20**, not a recovered quotation and not a reconstruction of her original authorization of 2026-12-18 (see §6). It is reproduced verbatim, neither paraphrased, expanded nor reinterpreted:

> F-AUTH-1 — Asset Download Presigner, ADMIN-Only Authorization Ruling
>
> Ruling date: December 20, 2026
>
> I approve and ratify the existing merged asset-download security implementation introduced through PR #4044 and preserved at the current verified main revision.
>
> This is a fresh authorization ruling issued on December 20, 2026. It is not a recovered quotation, reconstruction or backdated representation of my original December 18 authorization.
>
> 1. Authorization boundary
>
> Access to GET /api/v1/assets/:id/download/:type is restricted to authenticated ADMIN users under the current security policy.
>
> The route must retain the existing requireAuth and authorize(['ADMIN']) middleware protections.
>
> AssetService.generateDownloadUrl must independently authorize the server-side actor before protected asset retrieval, storage-reference resolution or signing.
>
> Missing actor context must fail closed.
>
> The actor must originate from the verified server-side request identity, never from a client-supplied body, query parameter, header or other unverified identity claim.
>
> This restriction must reuse the existing authentication and authorization architecture.
>
> It does not authorize creating a separate permission system.
>
> 2. Temporary security restriction and future permissions
>
> ADMIN-only access is the approved current security restriction.
>
> It is not a permanent ruling that legitimate Creators, Collaborators or other appropriately authorized users may never receive scoped access.
>
> Any future expansion requires a separate authorization decision, verified resource-level permissions and appropriate security validation through the existing architecture.
>
> No expansion is authorized by this ruling.
>
> 3. Download variants and storage-reference validation
>
> Raw and processed downloads remain separate authorization and storage-reference decisions.
>
> Both variants are ADMIN-only.
>
> Only the supported raw and processed variants are permitted.
>
> Storage references must satisfy the existing strict reference-validation and recognized-bucket restrictions before signing.
>
> A processed download may be signed only when the original and processed references can be established as distinct storage objects under the existing validation rules.
>
> Missing, ambiguous, unsupported, unrecognized or mismatched references must be refused according to the implemented classification.
>
> There must be no fallback from processed to raw.
>
> No unauthorized retrieval or signing may occur.
>
> This ruling does not authorize widening accepted reference formats, expanding bucket allowlists, changing storage configuration or weakening reference validation.
>
> 4. Signed URL handling
>
> Preserve the existing approved implementation’s 3,600-second signed URL expiration.
>
> This ruling does not authorize increasing the expiration period, introducing public download links or expanding signing access.
>
> A future expiration-policy change requires separate review and approval.
>
> 5. Refusals and information disclosure
>
> Preserve the implemented deterministic refusal classifications.
>
> Unauthenticated and invalid authentication requests must be refused according to the existing authentication middleware contract.
>
> Authenticated non-ADMIN users must receive the existing authorization refusal.
>
> Unsupported variants, missing assets, soft-deleted assets, invalid references, unestablishable references and mismatched references must receive their actual implemented classifications.
>
> Authentication-service failures and unexpected internal failures must retain the existing sanitized error behavior.
>
> Do not simplify or change the measured status-code mapping merely to fit this ruling.
>
> The formal amendment must document the exact implemented classifications, including any relevant 400, 401, 403, 404, 500 and 503 behavior, where supported by the code and tests.
>
> Refusal responses and logs must not expose protected storage references, storage keys, signed URLs, file names, credentials or raw exception text.
>
> 6. Document presentation protection
>
> Existing document presentation protections on the download route must remain intact.
>
> This ruling does not authorize exposing presentation-hidden assets or weakening existing presentation access restrictions.
>
> Preserve the implemented response behavior that avoids disclosing protected asset existence through presentation-specific refusals.
>
> 7. Subsequent cache protection
>
> The private, no-store response protection introduced through PR #4046 must remain intact.
>
> That protection belongs to the subsequent CP12 asset catalog authorization and its completed formal amendment.
>
> Do not attribute it to PR #4044 or duplicate the completed CP12 governance record.
>
> 8. Existing assets and production compatibility
>
> This ruling does not authorize deleting, migrating, rewriting, regenerating or otherwise modifying existing assets or their historical storage references.
>
> The compatibility of existing raw and processed storage references must be established separately before deployment.
>
> Preserve legitimate ADMIN access to existing uploaded footage, wardrobe assets, scene assets and other production materials, subject to the approved security restrictions.
>
> Do not claim that every legitimate ADMIN download is functional in production merely because the authorization implementation has passed repository validation.
>
> Any compatibility issue must be reported and evaluated before a repair is authorized.
>
> 9. Production standing
>
> Production remains frozen by my current explicit instruction.
>
> This ruling does not authorize deployment, production access, live signing, AWS operations, live database changes, Cognito changes, storage configuration changes or other production actions.
>
> Actual production behavior remains unverified.
>
> The running production revision, operating account ADMIN membership, historical storage-reference compatibility, effective storage configuration, complete deployment scope and security-conscious rollback procedure remain prerequisites for a separate deployment decision.
>
> 10. Scope and deferred obligations
>
> This ruling ratifies the existing PR #4044 security implementation and authorizes its formal governance reconciliation.
>
> It does not close the remaining storage-reference exposure or any unrelated deferred obligation.
>
> It does not authorize new implementation, broader signing access, additional systems, database migrations or unrelated security changes.
>
> All existing deferred defects and maintenance observations remain outstanding unless separately resolved and approved.

# §3. What the implementation does (MEASURED at the Basis)

## §3.1 Route authorization (MEASURED)

At the Basis, `src/routes/assets.js:1303`:

```
router.get('/:id/download/:type', noStore, requireAuth, authorize(['ADMIN']), validateUUIDParam('id'),
  presentationHidden((req, res) => (DOWNLOAD_VARIANTS.includes(req.params.type)
    ? res.status(404).json({ error: 'Asset not found' })
    : res.status(400).json({ error: 'Invalid download type', message: 'Type must be "raw" or "processed"' }))), async (req, res) => {
```

`requireAuth` then `authorize(['ADMIN'])` stand ahead of UUID validation, ahead of the presentation rule and ahead of the handler. These are the repository's existing middleware from `src/middleware/auth.js`; no second permission system was introduced. On `noStore`, which sits in front of them, see §5.2: it belongs to the later ruling, not to this one.

## §3.2 Service-level authorization, before retrieval, resolution or signing (MEASURED)

At the Basis, `src/services/AssetService.js:1595`, `generateDownloadUrl(assetId, type, options = {})` destructures `const { actor } = options` and proceeds in this order:

1. **Authorization.** `if (!actor || !userInGroup(actor, 'admin')) throw downloadRefusal(DOWNLOAD_REFUSALS.NOT_AUTHORIZED);` — a missing actor and a non-admin actor take the same branch, so absent authorization context **fails closed**. The in-file comment states the intent: "Authorization, before retrieval, variant resolution and signing. Unknown or missing authorization context fails closed."
2. **Variant**, before the asset is read: `if (!DOWNLOAD_VARIANTS.includes(type)) throw downloadRefusal(DOWNLOAD_REFUSALS.UNKNOWN_VARIANT);`
3. **The asset**: `const asset = await Asset.findByPk(assetId); if (!asset) throw downloadRefusal(DOWNLOAD_REFUSALS.ASSET_NOT_FOUND);` — `Asset` is paranoid on `deleted_at`, so a soft-deleted row is simply not found here.
4. **The storage reference for this variant**, validated: `const s3Key = resolveVariantReference(asset, type);`
5. **Signing**, only then, with `Bucket: BUCKET_NAME` and `expiresIn: 3600`.

No read of the asset row, no resolution of a storage reference and no call to the signer occurs before step 1 returns. That is the ordering the ruling's §1 requires, and it is what the file does.

## §3.3 Actor provenance (MEASURED)

`src/routes/assets.js:1320` at the Basis:

```
const downloadUrl = await AssetService.generateDownloadUrl(id, type, { actor: req.user });
```

`req.user` is set by `requireAuth` from the verified token. The handler's own comment states the rule: "The actor is req.user, which requireAuth set from the verified token. Never a body, query or header field: a caller does not name its own identity or groups." A grep of the download handler and of `generateDownloadUrl` finds no read of `req.body`, `req.query` or any header for identity or group.

## §3.4 Supported variants (MEASURED)

`src/services/AssetService.js:59` at the Basis:

```
const DOWNLOAD_VARIANTS = Object.freeze(['raw', 'processed']);
```

Two variants, frozen, and the file's own comment above it records that there is no default. Raw and processed are separate decisions in `resolveVariantReference` (§3.5); both pass through the same ADMIN gate of §3.2.

## §3.5 Strict storage-reference validation (MEASURED)

`src/services/AssetService.js:252` at the Basis:

```
function resolveVariantReference(asset, variant) {
  const wanted = variantReference(asset, variant);
  if (variant !== 'processed') return wanted.key;

  const original = originalReference(asset);
  // No original identity at all, or one that cannot be established: either way
  // the derivative cannot be shown to be a distinct object, so it is refused.
  if (original === NO_ORIGINAL || original === ORIGINAL_UNESTABLISHED) {
    throw downloadRefusal(DOWNLOAD_REFUSALS.MISMATCH);
  }
  // Both identities are established. They must differ.
  if (original.bucket === wanted.bucket && original.key === wanted.key) {
    throw downloadRefusal(DOWNLOAD_REFUSALS.MISMATCH);
  }
  return wanted.key;
}
```

A `processed` download is signed only when the original and the derivative are each established and differ in bucket or key. Absence, unestablishability and sameness are each refused. **There is no path from `processed` to the raw key**: the function returns `wanted.key` or throws. `variantReference` validates a variant's stored key and stored URL against each other and against the intended bucket, refusing with `REFERENCE_MISSING` when neither is present (`src/services/AssetService.js:174`) and with `REFERENCE_NOT_RECOGNISED` when the pair cannot be parsed. The baseline's `split('.com/')[1]` reconstruction and its `s3_key` column fallback are both absent from the file at the Basis.

Accepted reference formats, the recognized bucket and the storage configuration are unchanged by this work and are not widened anywhere in it.

## §3.6 Signed URL expiration (MEASURED)

`expiresIn: 3600` in `generateDownloadUrl`, with the in-file comment `// 1 hour`, and the route returns `expiresIn: 3600` in its success body. The presigner suite pins the response value at `tests/unit/routes/assetDownloadPresigner-admin-only.test.js:202`:

```
expect(res.body.data.expiresIn).toBe(3600);
```

That is one assertion on the response field. The signer argument itself is exercised through the mocked signer rather than pinned by a separate numeric assertion; this amendment does not claim more coverage than that.

## §3.7 Document presentation protection (MEASURED, preserved)

The route carries `presentationHidden(...)` between `validateUUIDParam` and the handler (§3.1). For a **supported** variant it answers `404 {"error":"Asset not found"}` — the same bare shape the sibling read uses for a genuinely missing asset — and for an unsupported variant it answers `400`. The handler's comment records why: "A missing asset keeps the bare shape its sibling read uses, so the presentation rule above stays indistinguishable from it." A presentation-specific refusal therefore does not disclose that a protected asset exists. The count of `presentationHidden` in the route file is 4 at `e086a7fb8` and 4 at the Basis.

## §3.8 Sanitized logging and disclosure (MEASURED)

Three log lines exist on this path at the Basis, and each carries a fixed label, the asset id, the variant and at most an allowlisted error-class name:

```
console.error(`asset-download: refused id=${req.params.id} variant=${req.params.type} code=${error.code}`)
console.error(`asset-download: unexpected id=${req.params.id} variant=${req.params.type} class=${classifyDownloadError(error)}`)
console.error(`asset-download: sign-failed id=${assetId} variant=${type} class=${classifyDownloadError(error)}`)
```

`DOWNLOAD_ERROR_CLASSES` (`src/services/AssetService.js`) freezes the eight class names a log line may carry — `Error`, `TypeError`, `RangeError`, `ReferenceError`, `SyntaxError`, `EvalError`, `URIError`, `AggregateError` — and anything outside the list is logged as `UnknownError`. The file's comment gives the reason: an SDK error carries the request it was signing, which means a bucket, a key and sometimes a signed URL, and a database error carries the statement and its parameters. `REFUSAL_MESSAGES` is likewise frozen and holds only `Forbidden`, `Invalid download type`, `Asset not found` and `That download is not available`. No storage key, stored URL, signed link, file name or raw exception text appears in any response or log on this path. **The baseline logged the resolved storage key (§1); the implementation does not.**

# §4. The refusal classification, exactly as implemented (MEASURED)

The ruling's §5 requires the actual implemented classifications, not a simplified mapping. These are the measured values at the Basis, with the source of each.

**Refusals minted by the download path** (`src/services/AssetService.js`, `DOWNLOAD_REFUSALS` at line 64, `REFUSAL_MESSAGES` at line 75, `REFUSAL_STATUS` at line 84, all `Object.freeze`):

| Condition | Code | HTTP | Public message |
|---|---|---|---|
| Actor absent, or actor not in the admin group | `DOWNLOAD_NOT_AUTHORIZED` | **403** | `Forbidden` |
| Variant not `raw` or `processed` | `DOWNLOAD_VARIANT_NOT_SUPPORTED` | **400** | `Invalid download type` |
| Asset absent, or soft-deleted (paranoid) | `ASSET_NOT_FOUND` | **404** | `Asset not found` |
| Neither stored key nor stored URL for the variant | `REFERENCE_MISSING` | **404** | `That download is not available` |
| Stored key/URL pair cannot be parsed | `REFERENCE_NOT_RECOGNISED` | **404** | `That download is not available` |
| Original absent, unestablishable, or identical to the derivative | `REFERENCE_MISMATCH` | **404** | `That download is not available` |

The three reference faults share one HTTP status and one message on purpose. The in-file comment records why: "answering 404 keeps the response from saying which of the three reference faults it was. The code says that, to an administrator, and the log says it to the box."

**One route-level nuance, MEASURED.** For `ASSET_NOT_FOUND` the handler returns the bare body `{ error: 'Asset not found' }` **without** a `code` field, while every other refusal returns `{ error: <public message>, code: <code> }`. That is deliberate — it is what keeps the presentation rule of §3.7 indistinguishable from an ordinary missing asset — and it is why the suite asserts status 404 for this case but never asserts the string `ASSET_NOT_FOUND` in a response body.

**Refusals minted by the shared authentication middleware** (`src/middleware/auth.js` at the Basis, which this route reuses rather than reimplements):

| Condition | Code | HTTP | Line of the `code` field |
|---|---|---|---|
| No credential presented | `AUTH_REQUIRED` | **401** | 480, 514, 584 |
| No bearer token on the request | `AUTH_MISSING_TOKEN` | **401** | 243 |
| Malformed credential | `AUTH_INVALID_FORMAT` | **401** | 253, 596 |
| Invalid or expired credential | `AUTH_INVALID_TOKEN` | **401** | 291, 647 |
| Authenticated, but without the required group | `AUTH_GROUP_REQUIRED` | **403** | 488, 525 |
| Authentication service unavailable | `AUTH_SERVICE_UNAVAILABLE` | **503** | 436, 632 |
| Unexpected failure inside the middleware | `AUTH_ERROR` | **500** | 298 |
| Verifier configuration missing | `AUTH_CONFIG_MISSING` | **500** | 379 |

**What this route's own tests prove, and what they do not** (`tests/unit/routes/assetDownloadPresigner-admin-only.test.js` at the Basis, MEASURED by counting assertions):

| | Asserted in this route's suite |
|---|---|
| 200 | 11 |
| 400 | 4 |
| 401 | 5 |
| 403 | 3 |
| 404 | 18 |
| 500 | 2 |
| **503** | **0** |

`AUTH_REQUIRED` (3), `AUTH_GROUP_REQUIRED` (4), `AUTH_INVALID_TOKEN` (1), `AUTH_INVALID_FORMAT` (1), `DOWNLOAD_NOT_AUTHORIZED` (2), `DOWNLOAD_VARIANT_NOT_SUPPORTED` (1), `REFERENCE_MISSING` (4), `REFERENCE_NOT_RECOGNISED` (3) and `REFERENCE_MISMATCH` (13) each appear in that file. `AUTH_SERVICE_UNAVAILABLE` appears **0 times**.

**MEASURED limitation, recorded and not resolved here.** The **503** authentication-service-unavailable behaviour is supported by the shared middleware and proven only in the middleware's own suites — `tests/unit/middleware/auth-access-verifier-infra.test.js`, `tests/unit/middleware/auth-gaps.test.js` and `tests/unit/routes/auth-refresh-cognito.test.js`. **No test exercises a 503 through this download route.** It is recorded here as inherited middleware behaviour, not as route-level proven behaviour. Nothing in the implementation was changed to fit the ruling, and the mapping above was not simplified to fit it.

**Zero retrieval and zero signing on refusal.** The presigner suite carries 41 `not.toHaveBeenCalled()` assertions, which is how each refusal path establishes that nothing was signed.

# §5. Preservation across the later change (MEASURED)

## §5.1 The service is byte-identical

```
$ git rev-parse <rev>:src/services/AssetService.js
69f47c0c43be   6fc6aa663e58fb6c9505c7d2363eb60df9a54b45
e086a7fb86ae   55da2211ea4a20022c656609afe1fb1e86121a08
d118dff7c160   55da2211ea4a20022c656609afe1fb1e86121a08
1c9b0c1e265d   55da2211ea4a20022c656609afe1fb1e86121a08
```

**`src/services/AssetService.js` is byte-identical at the PR #4044 implementation, at the later PR #4046 implementation and at the Basis.** Every service-level protection described in §3.2 to §3.6 and §3.8 is therefore the PR #4044 implementation unchanged, not a re-derivation of it.

## §5.2 The only route change is the prepended middleware

The download route's block was extracted from both revisions and compared line by line. The whole difference:

```
- router.get('/:id/download/:type', requireAuth, authorize(['ADMIN']), validateUUIDParam('id'),
+ router.get('/:id/download/:type', noStore, requireAuth, authorize(['ADMIN']), validateUUIDParam('id'),
```

Nothing else in the block differs: not the presentation rule, not the variant check, not the actor argument, not the success body, not the catch block, not a log line. Helper occurrences in the route file are unchanged between the two revisions — `DOWNLOAD_VARIANTS` 3 and 3, `classifyDownloadError` 2 and 2, `presentationHidden` 4 and 4, `downloadRefusal` 1 and 1.

**`noStore` is PR #4046's**, not PR #4044's. It is the private, no-store response protection ruled on separately and recorded in `F-AUTH-1_AssetCatalogReads_AdminOnly_Amendment_2026-12-20.md`; that record is referenced, not duplicated here. The count of `requireAuth, authorize(['ADMIN'])` in the route file rose from 9 to 17 between the two revisions, and those eight additions are PR #4046's catalog guards, likewise recorded there.

## §5.3 The tests were amended, and what actually changed in them

Four test files differ between `e086a7fb8` and the Basis. Their diffs were read, not merely counted.

`tests/unit/routes/assetDownloadPresigner-admin-only.test.js` (+17 / −6), two changed assertions:

- The guard-order pin was updated from `router\.get\('\/:id\/download\/:type', requireAuth, authorize...` to the same regex with `noStore, ` inserted. **The authorization guards and their order are still pinned exactly**; only the new middleware was admitted to the pattern.
- The test formerly named "the sibling reads this correction does not touch are left exactly as they were" pinned four sibling reads as `optionalAuth`. Under a dated in-file note recording the later ruling, it was renamed and now pins those same four reads as `noStore, requireAuth, authorize(['ADMIN'])`, and adds one assertion that was not there before: `expect(src.match(/\boptionalAuth\b/g)).toBeNull()` — no read in the file can fall back to the optional guard.

Test-block count is 55 before and after; skips 0 before and after; `it.failing` 0 before and after; `expect()` occurrences 193 before and 194 after. **The single added assertion is the `optionalAuth`-absence check named above.** An assertion count is not by itself evidence of stronger coverage, and it is not offered as such: the behavioural change is that the file now also forbids the optional guard anywhere in the route module.

`tests/unit/routes/cp12-assets-tier.test.js` (+67 / −17), `tests/integration/documentPresentationAssetApi.integration.test.js` (+36 / −8) and `tests/unit/routes/documentPresentationMutationInventory.test.js` (+17 / −3) were amended by the later work. Their mentions of `download` are unchanged in number across the two revisions — 6 and 6, 35 and 35, 1 and 1 — and in `cp12-assets-tier.test.js` the only download-related change is the same `noStore` insertion in its pinned regex, alongside an added comment reading "GET /:id/download/:type is UNCHANGED below and must stay that way."

## §5.4 Finding

**No later implementation weakened the original authorization or the storage-reference restrictions.** The service is byte-identical; the route's only change is additive middleware in front of the existing guards; the tests that pin this route's behaviour kept their pins and gained one. No substantive regression was found, and none was repaired, because none was needed.

# §6. The original authorization, and why this ruling is fresh

**MEASURED — the original ruling of 2026-12-18 was not recovered.** A bounded read-only search was performed across six source classes before this amendment was prepared, and is recorded here because the register should say plainly what it could not establish:

| Source | Result |
|---|---|
| PR #4044 body (11,119 bytes, 146 lines) | 0 blockquotes. Headings `## What`, `## Validation run (paste raw output, H1)`, `## Guardrails`. Assistant-written implementation report. |
| PR #4044 issue comments | 0 |
| PR #4044 reviews | 0 |
| PR #4044 review comments | 0 |
| PR #4044's two commits, and the merge commit | Assistant-written messages describing the implementation. No authorization text. Authored 2026-12-18T23:24:37Z and 2026-12-19T00:30:35Z by a session other than the filing session. |
| Conversation records available to the filing session | One transcript, whose earliest entry is 2026-12-19T13:01:33Z — after the implementation merged. Of 76 text-bearing entries, the 32 that mention the presigner or downloads are all authorizations for the **later** catalog work. |
| The register at the Basis | 0 files titled for a presigner or download ruling. |
| Issues | No issue references PR #4044. |

**INFERRED, and said so:** the original authorization was almost certainly given in the earlier session whose transcript is not available to the filing session. No record states that, and this amendment does not assert it as fact.

**The classification the ruling's recovery required**, applied to what was found: Evoni's explicit authorization — **NOT FOUND**. Assistant-proposed authorization wording — not found either, the PR body proposes no ruling text. Implementation reports — found (the PR body and both commit messages). Local commit, push, PR and merge authorizations — not found in any record available here, although the PR was created and merged under the owner's account on 2026-12-19. Production deployment authorization — not found, and none implied; the PR body itself states production behaviour is unverified.

**Consequence, recorded for the chain.** The ruling in §2 is a **fresh ruling of 2026-12-20**. It resolves the current authorization question. It does **not** establish the wording or the provenance of the historical authorization of 2026-12-18, which remains unavailable. No historical wording was reconstructed, nothing was backdated, and no filed document was edited to accommodate this.

**One further MEASURED observation, acted on in no way.** PR #4044's two historical commit messages carry a private session URL in GitHub's stored history. Its value is not reproduced in this document or anywhere else by the filing session, and git history was not rewritten to remove it.

# §7. Validation evidence

## §7.1 Historical, from PR #4044 (ATTESTED)

The figures below come from the PR #4044 body — a report written by an assistant session, not a CI artifact — and are ATTESTED, not MEASURED: a new offline unit suite of 124 tests covering authorization order, variant isolation, reference validation, log sanitization and middleware ordering with a mocked signer and no database; 54 focused and 94 adjacent integration tests against a disposable loopback PostgreSQL 16 cluster with synthetic fixtures and a mocked signing boundary; 8 skipped unit tests, described as pre-existing and gated on `TEST_DATABASE_URL`. The same report states its own limits: production behaviour and live ADMIN group membership for real operating accounts were not verified, and CI ran against its own PostgreSQL 15 service rather than any real database.

## §7.2 Current, on the merged Basis (MEASURED)

Independent main validation of the Basis: GitHub Actions run **50645867443**, workflow `Validate` #8849, `event=push`, attempt 1, head `1c9b0c1e265df55c8b3c20418b02ffd778e765b4`, conclusion **success**, 2026-12-20 15:46:21 → 16:45:40 UTC. **Six checks, all success:** Cost Exposure Audit, Route Validation, ESLint, A2 constraints (PostgreSQL 17), Frontend Tests, Tests (PostgreSQL 15).

Backend, from the job log:

```
Test Suites: 1 skipped, 1321 passed, 1321 of 1322 total
Tests:       52 skipped, 19011 passed, 19063 total
Time:        3455.096 s
```

0 `FAIL` lines, 1321 `PASS` lines. Frontend: `Test Files 1087 passed (1087)`, `Tests 9117 passed (9117)`. PostgreSQL 17 constraints: `[A2 constraints] PostgreSQL 17.12 (Debian 17.12-1.pgdg13+1)`, `Test Suites: 4 passed, 4 total`, `Tests: 42 passed, 42 total`. **28 asset and document-presentation suites passed by name**, among them `assetDownloadPresigner-admin-only`, `cp12-assets-tier`, `documentPresentationAssetApi.integration` and `documentPresentationMutationInventory`.

**A standing limitation on CI evidence, MEASURED.** CI runs Jest non-verbose: the job log carries `PASS` and `FAIL` lines and no per-test lines at all. **Per-suite test counts cannot be derived from these logs.** Any per-suite figure in this document or in the session record is a local measurement or an ATTESTED report, never a reading of CI.

Warnings on the run, all pre-existing and none introduced by the work recorded here: ESLint `1 problem (0 errors, 1 warning)`, the standing `no-console` at `src/middleware/auth.js:167`; route validation `Warnings: 14`; cost audit `No uncontrolled cost patterns found.`; 52 skipped backend tests, the single fully-skipped suite being `tests/integration/voiceStudioMedia.integration.test.js`, media-gated; and a Node.js 20 runner deprecation notice.

## §7.3 Network monitoring on that run (MEASURED, report-only)

Artifact **17376422966**. `schema: 2`, `mode: report`, `status: complete`, `finalized: true`, `issues: []`. **This is report-only monitoring: it records attempts and does not block them, and it is not described here as enforced blocking.** 1322/1322 files instrumented, `executedFiles: 1322`. Canaries verified: `ok: true`, 15 canaries, 20 observed blocked events against 20 expected, `issues: []`. External attempts: **2, both deliberate self-tests** against RFC 5737 TEST-NET-2 documentation addresses — `198.51.100.7` from `tests/unit/guards/migrationDatabaseGuard.test.js` and `198.51.100.9` from `tests/integration/migrationProjectIsolation.integration.test.js`. **Zero observed ordinary external application attempts.** Report-only findings: `loopback-unregistered` 2342; `unix-unregistered`, `post-lookup-nonloopback`, `localhost-resolution-mismatch` and `noncanonical-ip-name` all 0; `lateAttempts` 543. `lostEvents` 0, `missingHooks` 0, `missingHeartbeats` 0, `missingFileEnds` 0, `tampers` 0, `registryErrors` 0, `reinstalled` 0, `proxyReached` 0, `removedAtStart` empty. Environment: `node v20.20.2`, `ffmpeg: false`, `ffprobe: false`, `testDatabase: true`. **No cause is inferred** for the variation in the loopback and late-attempt counts between runs, and they are not offered as evidence of a regression or of harmlessness.

# §8. What this amendment does not cover

It ratifies the PR #4044 implementation and authorizes this reconciliation. It closes nothing else.

**Production prerequisites, explicitly unresolved** — prerequisites for a separate deployment decision, **not proven production defects and not verified compatibility**:

- The actual running production revision.
- Operating-account ADMIN membership and its effective authorization.
- Compatibility of historical `s3_url_raw` and `s3_url_processed` references.
- Effective storage bucket and reference compatibility.
- Preservation of legitimate ADMIN access to existing uploaded footage, wardrobe assets, scene assets and other production materials.
- The complete deployment scope from the actual running revision.
- A security-conscious rollback procedure.
- Separate explicit deployment approval.
- Post-deployment verification.

**It is not claimed that every legitimate ADMIN download is functional in production.** Repository validation establishes the authorization implementation, not production reachability of any stored object. Any compatibility problem is to be reported and evaluated before a repair is authorized; none is authorized here.

**Deferred obligations, all retained and none closed:**

- Issue 3891 — the `EpisodeAsset` model declares `usage_type`, `scene_number`, `display_order` and `metadata`, while the only migration that builds the table creates `folder`, `sort_order`, `tags`, `added_at` and `added_by`.
- The missing `asset_labels` table, declared by `src/models/AssetLabel.js` and created by no migration.
- **Neither `GET /assets/labels` nor `GET /assets/:id/usage` is proven functional for an ADMIN.** Both are covered by expected-failure tests with unweakened assertions, and neither is represented anywhere as a working endpoint.
- The remaining storage-reference exposure.
- Bounded pagination on the collection reads.
- Scoped Creator and Collaborator permissions, which the ruling's §2 holds open and which require their own design and implementation approval.
- Three production-progress inconsistencies.
- The unused `checklistLeft` export.
- The legacy ignored integration-suite contract, `tests/integration/assets.integration.test.js`.
- The stale ordinal and bare-GET count in `src/routes/assets.js`'s own comment, explained in the CP12 amendment and not corrected there or here.

**Maintenance observations, recorded as observations and not as implementation tasks:** FFmpeg and FFprobe unavailable in CI; media and environment-gated test coverage; the after-file-end network attempts of §7.3; the Node.js 20 runner deprecation notice; unverified external deployment integration configurations.

**Explicitly outside this ruling:** any widening of accepted reference formats, bucket allowlists or storage configuration; any increase to the signed-URL expiration or any public download link; any expansion of signing access; any modification, migration, rewriting or regeneration of existing assets or their historical storage references; any new permission system; any database migration; and production deployment.

# §9. Tails, re-derived

```
$ grep -rhoE 'FD-[0-9]+' docs/audit/ | sed 's/FD-//' | sort -n | uniq -c | tail -3
    171 68
    289 69
    214 70

$ grep -rhoE 'XK-[0-9]+' docs/audit/ | sed 's/XK-//' | sort -n | uniq -c | tail -3
    329 2
    376 3
    276 4

$ grep -ohE 'PE #[0-9]+' docs/audit/Session_PE_Roster.md | sed 's/PE #//' | sort -n | uniq -c | tail -3
      5 66
      2 67
      2 68
```

FD tail **FD-70**, XK tail **XK-4**, PE tail **PE #68**. **This amendment mints none of them and moves no tail.** The PE tail is taken from `Session_PE_Roster.md`, the minting authority; a register-wide grep for `PE #69` returns occurrences in other documents, but the roster tops out at 68 and the roster is what mints. The FD-70 and XK-3/XK-4 counts include this document's own citations of those tails, and stand above the figures filed in the CP12 amendment hours earlier both for that reason and because that amendment is itself now merged and cites them — a measurement artifact of the register's own text, not a tail that moved.

# §10. Production standing

**Production remains frozen by Evoni's current explicit instruction**, given in the session of 2026-12-20 and repeated in every authorization of this work, including the ruling of §2 at its own §9.

That instruction is **not** the register's own standing, and the two are kept apart. The newest Fix Plan revision, `F-Deploy-1_Fix_Plan_v1.56.md` (filed 2026-09-26), states at line 260: "Production's freeze is lifted (`F-Deploy-1_Fix_Plan_v1.53.md` §1)". **That is the historical statement**, recording Evoni's ruling of 2026-09-20, and it is cited here as history rather than as the current position. No newer Fix Plan revision exists and none is invented by this document. What an agent session may do in production is set by `CLAUDE.md` and `F-Tools-5_AgentProductionAccess_Ruling_2026-10-31.md` as amended, not by the freeze standing.

Neither the merge of PR #4044, nor the merge of the Basis, nor the independent validation of §7.2 constitutes deployment authorization.

`[skip-automerge]` remains a required repository convention. **No repository workflow, script or hook enforces it** — the seven workflow definitions and the three pre-push gates were read, and none inspects a commit subject for it.

---

**Document type:** amendment, F-AUTH-1 family, filed under the register's mint-never-edit rule. No filed document was edited in place and no banner was added to one.

**What it rules:** nothing of its own. It carries Evoni's ruling of 2026-12-20, quoted verbatim at §2.

**What it mints:** nothing. No FD, XK or PE number; the tails of §9 are re-derived and unmoved.

**Host, AWS, database and Cognito contact by the filing session:** none.

**Production standing:** production remains frozen by Evoni's current explicit instruction (§10), which is kept distinct from the register's historical statement that the freeze is lifted (`F-Deploy-1_Fix_Plan_v1.53.md` §1, carried in `F-Deploy-1_Fix_Plan_v1.56.md`). Agent sessions' production access is governed by `CLAUDE.md` and F-Tools-5 as amended.
