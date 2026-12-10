# Read: `claude-code-ops` AWS access verified from a cloud session (read, 2026-12-10)

- **Status:** read only. Nothing was changed. No credential was created, rotated, copied, displayed, deactivated or deleted. No contact with the production instance.
- **Basis:** `origin/main` at `de39493623ef621b725d278ed6e3d4dd82fdc250` (#4029).
- **Date:** 2026-12-10. Measured from two cloud sessions under Evoni's in-conversation authorization (F-Tools-5, `CLAUDE.md`).
- **Production standing at basis:** freeze lifted (`F-Deploy-1_Fix_Plan_v1.56.md`, the newest of the three register tails that states it). Session access to AWS is set by `CLAUDE.md` and F-Tools-5, not by the freeze standing.

Recording rule: no account number, ARN, credential, database endpoint, database user name or IP address is written here, even where the measurement carried one. Instance ids, target group names, ports and agent versions are recorded, as the 2026-11-10 load balancer reads record them.

Markers: **MEASURED** is a live AWS read at this date. **PRIOR** means the register already records the same fact, with the citation. **NEW** means no prior record was found.

---

## §0 Answer first

1. **A cloud session can reach AWS as `claude-code-ops`, and the identity is exactly the intended one.** `sts:GetCallerIdentity` returned the `claude-code-ops` user in the expected account. **MEASURED**
2. **The earlier failure was environment selection, not a credential fault.** A cloud session started on the `Prime Studios — GitHub Intake` environment has only `AWS_DEFAULT_REGION` configured; its `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` were runtime placeholders, and `sts:GetCallerIdentity` returned `InvalidClientTokenId`. The `Default` environment carries the real credentials. **MEASURED**
3. **SSM to the development instance works end to end.** `i-016395bb5f7a51a0b` is `Online`; one `AWS-RunShellScript` running `uptime` returned `ResponseCode 0`, `Status Success`. **MEASURED**
4. **Read-only EC2, ELB and RDS are allowed; two SSM/IAM reads are not.** `ssm:ListCommands` is denied with no policy allowing it. `iam:ListUserPolicies` and `iam:ListAttachedUserPolicies` on the user itself are denied by an **explicit** Deny in the policy `claude-code-ops-gated-infra-changes`. **MEASURED**
5. **`ssm:CancelCommand` remains unverified and was not tested.** Testing it would require cancelling a command, which was out of scope. Its status cannot be read from this identity because IAM self-inspection is explicitly denied. **MEASURED** (as a limit)
6. **The load balancer port split is not a new finding.** It is already filed and already adjudicated. Today's measurement only confirms it unchanged. See §3.1. **PRIOR**

---

## §1 Capability map for `claude-code-ops`, measured 2026-12-10

| Action | Result |
|---|---|
| `sts:GetCallerIdentity` | allowed |
| `ssm:DescribeInstanceInformation` | allowed |
| `ssm:SendCommand` (development instance) | allowed |
| `ssm:GetCommandInvocation` | allowed |
| `ec2:DescribeInstances` | allowed |
| `ec2:DescribeSecurityGroups` | allowed |
| `elasticloadbalancing:DescribeLoadBalancers` | allowed |
| `elasticloadbalancing:DescribeTargetGroups` | allowed |
| `elasticloadbalancing:DescribeTargetHealth` | allowed |
| `rds:DescribeDBInstances` | allowed |
| `rds:DescribeDBSnapshots` | allowed |
| `ssm:ListCommands` | **denied** — implicit; "no identity-based policy allows the `ssm:ListCommands` action" |
| `iam:ListUserPolicies` (on itself) | **denied** — explicit Deny, policy `claude-code-ops-gated-infra-changes` |
| `iam:ListAttachedUserPolicies` (on itself) | **denied** — explicit Deny, same policy |
| `ssm:CancelCommand` | **undetermined** — not tested, not readable |

All **MEASURED**.

The SSM round trip: command id `b797c60c-dba4-43a4-a804-106fd7f3ba08` on `i-016395bb5f7a51a0b`, `uptime`, `ResponseCode 0`, `Status Success`, output `21:25:11 up 35 days, 3:06, 0 users, load average: 0.01, 0.00, 0.00`.

**Bearing on F-Tools-5 Amendment 1.** That amendment bounds a cloud session's own gated-but-reversible commands "by the IAM policy on `claude-code-ops`". This read establishes that the policy exists, is named `claude-code-ops-gated-infra-changes`, and is deliberately unreadable from the agent identity. The bound is therefore real but not enumerable by a session. Enumerating it needs a read from Evoni's own identity.

---

## §2 Cloud environment configuration

Two environments carry AWS settings. Names only; no values were read or printed.

| Environment | AWS variables configured | Setup script | Network |
|---|---|---|---|
| `Default` | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_DEFAULT_REGION`, `PROD_INSTANCE_ID` | `pip install awscli` | unrestricted |
| `Prime Studios — GitHub Intake` | `AWS_DEFAULT_REGION` only | none | limited to three hosts |

All **MEASURED**.

Two consequences recorded:

1. **AWS work belongs on `Default`; repository and CI work belongs on `GitHub Intake`** (Evoni, 2026-12-10, this session). A session on `GitHub Intake` has no AWS identity and will fail at `sts:GetCallerIdentity`.
2. **The AWS CLI is not in the base container image.** It reaches `Default` only through that environment's `pip install awscli` setup script. A session on any environment without that script has no `aws` command until one is installed. **MEASURED**

---

## §3 Findings for later assessment

### §3.1 Load balancer target port: already filed, re-confirmed, no action owed — **PRIOR**

Measured today: target group `primepisodes-backend` is defined on port **3002**; its one registered target `i-02ae7608c531db485` is registered on port **3000** and is `healthy`; `HealthCheckPort` is `traffic-port`.

This is already recorded twice, and already judged:

- `docs/reads/2026-11-10-load-balancer-targets.md:194` — "**`primepisodes-backend` is defined with port 3002** while its only target is registered on 3000. It works because a target's registered port overrides the group's. The number is misleading, not wrong."
- `docs/audit/F-Deploy-1_Fix_Plan_v1.56.md:64` — the same split, recorded against production's confirmed request path: the load balancer sends HTTPS to the app on port 3000.

Today's measurement adds only that the state is unchanged as of 2026-12-10. **It is not a new discrepancy and nothing is owed on it.** Recorded here so that a later reader who re-measures it does not re-open it a third time.

One point of care for a future reader: port **3002** is the *dev* backend port (`CLAUDE.md`; `npm run dev` with `PORT=3002`). Production's app is on **3000**. The target group's number matching the dev port is a coincidence of configuration, not a dev/prod crossover.

### §3.2 SSM agent on the development instance is behind — **NEW**

`i-016395bb5f7a51a0b` reports `AgentVersion 3.3.4793.0`, `IsLatestVersion: false`, `PlatformName Ubuntu`, `PlatformVersion 22.04`, `PingStatus Online`.

No prior record of this instance's agent version was found in `docs/audit/` or `docs/reads/`. (`F-Deploy-1_Fix_Plan_v1.32.md` records a gated SSM agent snap restart on the dev box in July 2026; that is a service action, not a version record.)

Assessment owed: whether the agent is updated, and by what path. No action was taken. An agent update is a change to the instance and is Evoni's to authorize.

### §3.3 Development RDS backup retention is one day — **NEW**

`episode-control-dev` reports `BackupRetentionPeriod: 1`, `DBInstanceStatus available`, `db.t3.micro`, `postgres`, parameter group `default.postgres17`, `PreferredBackupWindow 05:39-06:09`. The newest filed manual snapshot read today, `canon-pre-reconcile-20260918`, reports `EngineVersion 17.9` and `Status available`.

No prior record of the retention value was found. The `docs/runbooks/agent-access.md` §2 check list asks that RDS automated backups be confirmed `ON (N-day retention)` and says the setup script will not change it.

Assessment owed: whether one day is the intended retention for the canon instance, given that this is the instance the register treats as canon despite its `-dev` name (`CLAUDE.md`). No change was made; a retention change is a `rds:Modify*` action and is gated.

Incidental confirmation, not a finding: `EngineVersion 17.9` and parameter group `default.postgres17` agree with the register's filed PostgreSQL 17 evidence, and the instance is RDS, not Neon, as `CLAUDE.md` states.

### §3.4 `ssm:ListCommands` is not granted — **NEW**

Practical effect: a session may send a command and read that invocation back by command id, but cannot enumerate command history. Any runbook, workflow or review step that assumes `aws ssm list-commands` works will fail with `AccessDeniedException`.

Assessment owed: whether command-history enumeration is wanted. Granting it is an IAM change and is not authorized.

### §3.5 `docs/runbooks/agent-access.md` §3 is stale — **NEW**

That runbook says in bold that Claude Code's environment secrets stay free of AWS credentials, and names `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` as values not to add. It rests on F-Tools-1 through F-Tools-3.

F-Tools-5 (2026-10-31) supersedes F-Tools-1 to F-Tools-4 and provides the opposite: a cloud session uses "the credentials she put in the environment secrets" (`CLAUDE.md`; F-Tools-5 §8 Q4 adds a dedicated agent IAM user and 90-day rotation). The `Default` environment is configured the way F-Tools-5 provides.

The runbook is a living doc outside `docs/audit/`, so correcting it is an ordinary edit, not an amendment. Not corrected in this read; recorded so the conflict is visible.

---

## §4 Limits of this read

1. **`ssm:CancelCommand` status is unknown.** Not testable without cancelling a command. Not readable, because IAM self-inspection is explicitly denied. Only a read from an identity with IAM permissions can settle it.
2. **The full policy surface is unknown.** Beyond the fifteen actions in §1, the allow/deny surface of `claude-code-ops-gated-infra-changes` was not enumerated and cannot be from this identity.
3. **Key age and rotation are unverified.** The access key is long-lived. Its creation date needs `iam:ListAccessKeys`, which this identity cannot call. F-Tools-5 §8 Q4's 90-day rotation expectation is therefore unverified against the live key.
4. **Production was not measured.** The `Default` environment carries a `PROD_INSTANCE_ID` variable; it was deliberately not read or used. Every SSM action in this read targeted `i-016395bb5f7a51a0b` only. The production instance `i-02ae7608c531db485` appears here only as a target-health field returned by a load balancer read; it was never contacted.
5. **No IAM, infrastructure, database, application-setting or deployment-workflow change was made or proposed.**

---

## §5 Evidence location

The full verification transcript, with every command and its raw output, is preserved in the archived cloud session `session_01FP3EUH4yymCR2p2S5KEWiS` (archived 2026-12-10 at Evoni's instruction; archival is read-only, history retained). Its parent session is `session_01FP3EUG5hcBSMvq7VDqNirY`.

No credential value appears in either transcript, in this document, or in the commit that adds it.
