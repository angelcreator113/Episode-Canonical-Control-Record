| **PRIME STUDIOS** **F-DEPLOY-1 BANNER RECORD** *The additive status banner on `F-Deploy-1_PROD_SplitBrain_HAZARD.md`, discharging the owed item named at `F-Deploy-1_Fix_Plan_v1.53.md` §5. A banner record, not a Fix Plan revision and not a ruling.* |
| --- |

**Document version**

This is a new register document. It is not a Fix Plan revision, it amends no
filed document, and it rules on nothing. It accompanies one additive banner
prepended to `F-Deploy-1_PROD_SplitBrain_HAZARD.md` (repository root), whose
body is not edited (§3).

Basis: `origin/main` at `d12305ec2db07c83e75ada91f7bc09d20bc960c5`, read
2026-12-02.

**Author**

JAWIHP / Evoni — Prime Studios

**Status**

RECORD. Standings used here:

- **RULED**: Evoni's decision, quoted verbatim from the document that holds it.
- **MEASURED**: this repository at the basis above, with the command and its
  output pasted.
- **ATTESTED**: Evoni's own account as a filed document recorded it, carried
  as that document carried it and never upgraded.
- **CANNOT-TELL**: what neither this repository nor a filed account shows.

Nothing is upgraded. This document closes no keystone, mints no FD, XK or PE
number, and authorizes nothing. It records no credential, host, IP address,
ARN, account number or database user.

---

## §1. The ruling that lifted the freeze — RULED, cited not restated

`docs/audit/F-Deploy-1_Fix_Plan_v1.53.md` §1 holds Evoni's ruling of
2026-09-20. Her answer, as that revision quotes it:

> "lift it"

v1.53 §1 reads that answer as lifting the freeze **entirely**, not as a
one-time exception scoped to a single deploy, and states the effect on this
document:

> **Effect:** `F-Deploy-1_PROD_SplitBrain_HAZARD.md` Sec 3's numbered freeze
> rules (no `pm2 restart`/reload, no reboot or deploy against the prod box,
> no `.env` edit, no `pm2 save`, no RDS modification, no inter-instance data
> copy, no dev-box deploy pointed at either instance, no SG change, no
> re-enabling the disabled workflows) are lifted by this ruling.

That is the controlling ruling. This document does not re-read it, extend it
or narrow it.

## §2. Which rules were superseded, and by what

Two separate things happened, and they are not the same thing. Keeping them
apart is the point of this section.

**(a) The freeze rules were lifted by ruling** — §1. That is a decision, and
it is RULED.

**(b) The condition the freeze guarded against was separately recorded as no
longer describing the box.** That is a matter of fact, and every element of
it is **ATTESTED**, carried from the documents that recorded Evoni's
accounts:

- `docs/audit/F-Deploy-1_Fix_Plan_v1.52.md` records that the premise of the
  split-brain description did not hold at the 2026-09-18 reconciliation's
  start.
- `docs/audit/F-Deploy-1_Fix_Plan_v1.55.md` §6 records, after the 2026-09-26
  reboot fix, the live process's `DB_NAME` as `episode_metadata` and its
  `DB_HOST` compared against `.env` as SAME.

**No live infrastructure was measured for this record.** The filing session
made no host, AWS, database or Cognito contact. (b) above is ATTESTED on
those two documents' faces, not re-verified here, and a reader who needs the
box's state **now** must read it from the box, not from this document.

**What has happened since, MEASURED in this repository:** deploys and
migrations run through the Deploy workflow after Evoni approves each run.

```
$ ls .github/workflows/deploy.yml
.github/workflows/deploy.yml
$ grep -c 'pull_request' .github/workflows/deploy.yml
0
```

The workflow is manual-dispatch only and is governed by
`docs/audit/F-Deploy-1_Rule7_DeployWorkflow_Ruling_2026-10-10.md` (as amended
by `F-Deploy-1_Rule7_DeployRole_SnapshotDelete_Amendment_2026-10-22.md`), with
setup and recovery in `docs/runbooks/deploy-workflow.md`. Its first approved
run was Deploy #21, 2026-10-10, as `PROJECT_CONTEXT.md` §0 item 1 records.

## §3. The banner, and what it does not do

One banner block is prepended to `F-Deploy-1_PROD_SplitBrain_HAZARD.md`.

- It is **additive and newest-first**, in the form the register already uses
  (compare the banner at the top of
  `docs/audit/F-Deploy-1_Rule7_DeployWorkflow_Ruling_2026-10-10.md`).
- It **points and carries nothing**: the ruling stays in v1.53 §1, and what
  the repository says stays here.
- **The historical body is not edited.** It remains the record of the
  split-brain condition as found on 2026-05-30, its FREEZE paragraph
  included. That paragraph is left exactly as written precisely because it is
  what the ruling superseded; removing or softening it would destroy the
  record rather than correct it.

MEASURED — the body below the banner is byte-for-byte what it was:

```
$ git show d12305ec2db07c83e75ada91f7bc09d20bc960c5:F-Deploy-1_PROD_SplitBrain_HAZARD.md | sha256sum
a6e2f0e8ed562f856824320e714b77c3a896e66c030b0b230ef9efc6e038d6e6  -
$ tail -n +16 F-Deploy-1_PROD_SplitBrain_HAZARD.md | sha256sum
a6e2f0e8ed562f856824320e714b77c3a896e66c030b0b230ef9efc6e038d6e6  -
$ git show d12305ec2db07c83e75ada91f7bc09d20bc960c5:F-Deploy-1_PROD_SplitBrain_HAZARD.md | wc -l
235
$ wc -l < F-Deploy-1_PROD_SplitBrain_HAZARD.md
250
```

235 + 15 = 250: the banner's fifteen lines, and nothing else.

## §4. The owed item this discharges

`docs/audit/F-Deploy-1_Fix_Plan_v1.53.md` §5 named three owed items. This
filing discharges **the first only**, verbatim from that section:

> - **An additive banner on `F-Deploy-1_PROD_SplitBrain_HAZARD.md`** pointing
>   at this revision. The hazard document is immutable per the register's
>   carriage rules; this revision does not edit it. A banner is separate,
>   additive work.

The other two items in v1.53 §5 — the `PROJECT_CONTEXT.md` refresh of §0
item 1 and §7, and Evoni's deploy with F-AUTH-1 v2.77 §8(b)'s live
verification — are **not** discharged here. §0 item 1's single sentence about
this banner being owed is corrected in the same change as a narrow, dated
correction; the fuller §7 refresh that v1.53 §5 asked for is not performed,
and v2.77 §8(b) is untouched.

## §5. Tails — re-derived, not carried

```
$ ls docs/audit | grep -E '^FD-[0-9]+_' | sort -t- -k2 -n | tail -1
FD-69_Unauthenticated_Token_Issuance_2026-08-22_DRAFT.md
$ grep -n '^### XK-' docs/audit/Cross_Keystone_Register.md | tail -1
410:### XK-4 — tenancy absent from the route contract
$ grep -oE '^### PE #[0-9]+' docs/audit/Session_PE_Roster.md | grep -oE '[0-9]+' | sort -n | tail -1
68
```

The tails are FD-69, XK-4 and PE 68. Nothing is minted here.

---

## What this document does not do

- It adds nothing to the ruling. §1 cites v1.53's text; it does not restate or
  reinterpret it.
- It rewrites no historical finding. The hazard body is unedited (§3), and no
  filed document under `docs/audit/` is altered by this filing.
- It invents no ruling, authorization or deployment mechanism, and names no
  new one. The Deploy workflow and `DEVELOPMENT_WORKFLOW.md` §7.1 are the
  existing paths, cited as they stand.
- It measures no live infrastructure, and does not claim the box's current
  state (§2). It upgrades no ATTESTED account to MEASURED.
- It mints and closes nothing. F-Deploy-1's keystone standing is unchanged.
- It discharges only the first of v1.53 §5's three owed items (§4).
- The filing session made no host, AWS, database or Cognito contact.
