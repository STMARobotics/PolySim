# PolySim backend and deployment

## Release status

The backend, authenticated frontend integration and CDK source are implemented. Local tests, browser QA and credential-free synthesis do not establish that a production deployment works. This workspace has no AWS credentials. AWS deployment, the actual shared Google OAuth client redirect registration, a real allowed/disallowed-account login test, DynamoDB integration and restore verification remain live release gates. Do not call the service production-verified until those checks pass.

The current scope is authentication, developer-published season manifests and team-wide robot CRUD through immutable revisions. A saved robot is private to its creator until they post it. All approved domain members can read, drive and duplicate posted robots. Only a robot's creator can revise, post or delete it, and posted robots cannot be revised. Archive/restore is restricted to explicitly configured Google subject IDs. Scenario persistence, cloud run summaries and large replay artifacts are not implemented; existing run reports remain local. Physics continues in the browser and is never run in Lambda.

## Verified FMEA alignment

Reference: [STMARobotics/fmea-app](https://github.com/STMARobotics/fmea-app), inspected November 19, 2026. Its backend stack and deployment workflow specify the following public values. Google client reuse was explicitly requested by the user.

| Setting | PolySim value |
| --- | --- |
| AWS account | `738044534240` |
| Backend/frontend region | `us-east-2` |
| Certificate and CloudFront region | `us-east-1` |
| Application URL | `https://polysim.7028robotics.com` |
| Route 53 hosted zone | `Z014656337LGZWAE9JKJP` / `7028robotics.com` |
| Google OAuth client | `574028865613-kh9gccmi9ccfqsv7s89rdttf7cc1ohj4.apps.googleusercontent.com` |
| OAuth secret | SSM SecureString `/polysim/google-client-secret`, `us-east-2` |
| Authorized Workspace domain | `stmarobotics.org` |

PolySim does not access FMEA records or share its session cookie. It reads its own `/polysim/google-client-secret` parameter while reusing FMEA's Google OAuth client. Rotating that client's secret requires updating both apps' parameter values. The secret is cached by the auth Lambda for at most five minutes. No secret is stored in source, CDK context, frontend configuration or deployment outputs.

## Architecture and access control

Browser → CloudFront (`polysim.7028robotics.com`) → private S3 for static assets; `/api/*` → API Gateway HTTP API → focused auth, robot and season Lambdas. The app UI imports its editor only after `/api/auth/session` succeeds. Static code and bundled practice assets contain no confidential team data; every data request is authorized on the server independently of the UI.

The auth Lambda uses Google OIDC authorization-code flow with S256 PKCE, random state, random nonce and a separate browser-binding cookie. OAuth state is held in DynamoDB under a hash and consumed with a conditional atomic delete. State expires after five minutes and cannot be replayed. Callback redirects are fixed, with no caller-supplied return URL.

Google's library verifies RSA signature, issuer, audience and expiry. The application additionally checks nonce, issued-at time, authorized party when present, nonempty subject, verified email, exact hosted-domain claim and matching email domain. A login hint or email suffix alone never authorizes a user. Rejected accounts receive no session.

The browser stores only `__Host-polysim-session`: Secure, HttpOnly, SameSite=Lax, host-only, path `/`. Session IDs have 256 bits of entropy; DynamoDB stores their SHA-256 hashes. The application enforces an eight-hour absolute expiration on every request even when expired rows remain pending TTL deletion. Logout deletes the session immediately. Auth/data handlers do not cache authorization. Mutations require exact Origin, same-origin fetch metadata when present, and a timing-safe CSRF check. GET session responses expose a session-derived CSRF token, never the raw cookie or Google tokens.

Google Workspace account suspension/domain membership changes are rechecked at the next Google login; existing app sessions can remain valid until their eight-hour expiration unless explicitly revoked in the sessions table. Operational offboarding must revoke active PolySim sessions. Roles are re-derived from the checked-in verified-email allowlist on every request. The initial administrators are `zack.osowski@stmarobotics.org` and `andy.gasser@stmarobotics.org`. Administrator changes require a source review and deployment; no GitHub variable or secret is involved.

User recovery data is namespaced by Google subject. Logout, account changes and observed session expiry clear scoped local drafts, local reports and revision pointers. Other tabs respond to local logout; a periodic session check detects server expiry/revocation. Network outages retain the loaded editor and draft; explicit shared saves report failure. The application does not silently overwrite shared data when reconnecting.

## Persistence and concurrency

Two independent on-demand DynamoDB tables:

- Robot data: `TEAM#stmarobotics.org#ROBOT#{uuid}` / `METADATA` and `REV#{zero-padded-number}`. `GSI1` lists season-scoped active/archived metadata by update time. Revision bodies are never projected into the metadata index.
- Private robots: the same rows with `private: true`, listed in `GSI1` under a partition for their creator and season. Posting moves the row to the season's team partition. Rows without `private` predate posting and count as posted.
- Posted names: `TEAM#stmarobotics.org#ROBOTNAMES#{season}` / normalized name, written in the same transaction as the post and removed with the robot.
- Sessions: `SESSION#{sha256}` / `SESSION` and `OAUTH#{state-sha256}` / `STATE`. TTL is cleanup, not an authorization mechanism.

Server schema validation strips unexpected fields, rejects prototype-sensitive identifiers, bounds arrays/strings/numbers and limits documents to 250 KiB of serialized UTF-8. Full stored revision records are capped at 300 KiB, leaving space below DynamoDB's 400 KiB item limit. Structurally safe but non-runnable drafts retain validation issues and `runnable=false`.

Saving a revision uses one transaction: conditional immutable revision insert, conditional current metadata replacement, and conditional idempotency record insert. `expectedRevision` prevents lost updates. The `Idempotency-Key` is scoped to actor and operation; reuse for different content conflicts. Retrying the same request returns its original immutable revision even if newer revisions exist. Idempotency records have a minimum 24-hour retention; TTL cleanup is asynchronous. After that retry window, callers must reload before starting a new save.

List APIs are paginated, at most 50 items per request. Cursors are scoped to the requested partition and team. Listings use an eventually consistent GSI; recently saved robots can take a moment to appear. Current metadata and revision reads are strongly consistent. Archive preserves all revisions.

Posting checks the name against the season's posted robots, which also covers robots from before names were held, then relies on the conditional name row so two posts at once cannot both take a name. A post therefore reads the season's list once; nothing else does. Anyone but the creator gets 404 for a private robot, administrators included.

A posted robot's high score (score, driver's name, gear) lives on its metadata row, so listing robots costs no extra reads. A finished match is one read, plus one conditional update only when the score is higher. Revisions, archiving and scores each update only their own attributes, so none can undo another. Scores come from the player's browser and are not verified.

## Implemented API

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/api/auth/start` | Begin Google OIDC |
| GET | `/api/auth/callback` | Verify callback and create session |
| GET | `/api/auth/session` | User, expiration and CSRF token; otherwise 401 |
| POST | `/api/auth/logout` | CSRF-protected revocation |
| GET | `/api/seasons`, `/api/seasons/{id}` | Bundled read-only REEFSCAPE and Practice Lab manifests |
| GET | `/api/robots?seasonId=practice-balls&limit=20&cursor=...` | Posted active robots, with their high scores. `private=true` lists the caller's own private robots instead |
| POST | `/api/robots` | Create `{document}` with `Idempotency-Key` |
| GET | `/api/robots/{id}` | Current metadata and document |
| POST | `/api/robots/{id}/revisions` | Save `{document, expectedRevision}` with `Idempotency-Key`. Private robots only |
| POST | `/api/robots/{id}/post` | Creator-only `{expectedRevision}`. 409 `NAME_TAKEN` has `details.mine` and, for the caller's own robot, a `suggestion` |
| GET | `/api/robots/{id}/revisions` | Paginated revision metadata |
| GET | `/api/robots/{id}/revisions/{revision}` | Immutable document |
| DELETE | `/api/robots/{id}` | Creator-only permanent deletion of the robot and every revision; 204 |
| POST | `/api/robots/{id}/score` | Finished match `{score, gear}`; any member, posted robots only. Kept only if it beats the robot's high score, returned with `record` |
| PATCH | `/api/robots/{id}/archive` | Admin-only `{archived, expectedRevision}` |

Errors use `{error:{code,message,details?},requestId}`. Payload/schema errors, forbidden actions, missing login, missing records and stale saves have distinct statuses. Unexpected failures return a redacted 503; logs contain request ID and exception type, not request bodies, OAuth codes, Google tokens, cookies or secret values.

## CDK and deployment

The root package contains three stacks: `polysim-certificate`, `polysim-backend`, `polysim-frontend`. Cross-region certificate references are managed by CDK; no manual certificate ARN copying is needed. None changes FMEA's stacks. The only shared dependency is its existing OAuth SecureString and public OAuth client.

1. In the existing Google OAuth web client, verify/add the exact redirect URI `https://polysim.7028robotics.com/api/auth/callback`. Keep FMEA's redirect URIs intact. Verify the client remains restricted appropriately to the organization. PolySim always applies its own server-side hosted-domain check.
2. Authenticate AWS access to account `738044534240`. Both regions must have the CDK bootstrap resources. If absent, an administrator must review and run `npx cdk bootstrap aws://738044534240/us-east-1 aws://738044534240/us-east-2` using the organization's deployment policies.
3. Run `npm ci`, `npm run verify`, and `node scripts/deployment-preflight.mjs`. Preflight checks only the AWS account and region using `sts:GetCallerIdentity`; it does not request the OAuth secret. The deployed auth role separately needs exact-parameter `ssm:GetParameter` and KMS permissions.
4. Review `npm run cdk:diff`. Then run `npm run cdk:deploy`. CloudFormation creates billable CloudFront, API, Lambda, DynamoDB and logs resources. PITR, AWS Backup, CloudWatch alarms, SNS and API Gateway detailed metrics are not created.
5. Run `node scripts/smoke-production.mjs https://polysim.7028robotics.com`. It checks public gate headers, 401s for unauthenticated APIs and PKCE login redirect/cookie configuration. It does not perform a Google login or verify the authorized redirect registration.
6. Complete the real-user release checks below before opening access.

The single `.github/workflows/deploy.yml` workflow matches FMEA's triggers and gates: pushes to every branch and pull requests run validation, pull requests configure the read-only `GitHubAction-PullRequestRole` and run `cdk diff`, and only pushes to `main` build/test/synthesize and deploy with `GitHubAction-AssumeRoleWithAction`. Both role ARNs are checked into the workflow; there are no GitHub repository variables, secrets, or action commit SHA pins. Deployment is automatic only for `main`; branch builds never receive the deployment role. Add AWS IAM trust/policy for the two existing FMEA OIDC roles only if they are not already authorized for `STMARobotics/PolySim`.

The public API has no CORS policy because frontend and API share one origin through CloudFront. API/auth responses use no-store and CloudFront caching is disabled. A private S3 origin uses OAC and TLS. CloudFront applies CSP with WASM support, frame denial, HSTS, no-referrer and disabled camera/microphone/geolocation. API Gateway and Lambda impose rate/concurrency limits. Direct API Gateway calls remain authenticated and throttled.

## Local development and validation

Requires Node 24. The production build is the default. `npm run build` performs type checking, builds the authenticated client and bundles the handlers. `npm run cdk:synth` reads local build artifacts and makes no AWS lookups. `npm run verify` runs simulator, backend and infrastructure checks and synthesis.

For local API development, copy `service/.env.example` to `service/.env`, use an AWS profile with access to the shared OAuth secret and run `npm run service:local` plus `npm run dev`. The API binds only to `127.0.0.1:3000`; Vite proxies `/api`. Register `http://127.0.0.1:5173/api/auth/callback` on Google for this local flow. The local adapter uses isolated memory storage and real Google authentication; restarting clears its data. No local route issues a fake production identity or disables authentication.

The explicit `npm run build:offline` / `npm run standalone` workflows produce `dist-offline/`. Those contain the earlier offline simulator and local storage. They are never the CDK frontend artifact. The standalone packaging script embeds fonts, WASM and worker code and requires no API. Robots saved offline are not uploaded.

Local browser QA used a synthetic Google provider in an ignored, loopback-only test harness and the real handlers against MemoryStore. It verified gating, two-tab saves/conflicts, copying a preserved draft, the shared library, Drive under CSP and logout across tabs. Real signature tests use generated RSA keys with Google's verifier. DynamoStore tests inspect SDK commands and conditional failure behavior; they do not substitute for a live DynamoDB transaction test.

## Operations, recovery and remaining release gates

Both tables have AWS-managed encryption, deletion protection and retain-on-delete/update-replacement. DynamoDB Point-in-Time Recovery (PITR) and AWS Backup are intentionally disabled to minimize fixed and ongoing cost. Frontend S3 is private, versioned and retained with noncurrent versions cleaned after 30 days. Application and API access logs retain seven days. API access logs record route keys rather than OAuth query strings. CloudWatch alarms, SNS topics, API Gateway detailed metrics and backup infrastructure are intentionally omitted because this is a low-priority application.

Backup cost background: DynamoDB PITR generally costs about $0.20 per GB-month for continuously restored storage in common US regions, with no fixed setup fee and a restore needed for recovery. AWS Backup DynamoDB storage is typically about $0.10 per GB-month for incremental backups, plus restore usage (commonly about $0.15 per GB) and any cross-region transfer. Rates vary by region, backup mode and current AWS pricing, so check the AWS console pricing calculator before enabling either. The 35-day AWS Backup plan previously configured here has no fixed vault fee, but it incurs monthly backup storage and can grow as retained robot revisions grow. PITR and AWS Backup are separate: no PITR means no automatic 35-day second-granularity restore window; no AWS Backup means no independent recovery points.

With no backup enabled, recovery is limited to retained DynamoDB tables, immutable revisions already stored, and manually exported JSON files. There is no accidental data deletion endpoint, but an application or account mistake could still remove or corrupt records. Without PITR/AWS Backup, recovery from such a mistake would require another copy or source. Do not restore session data without revoking sessions first.

Frontend rollback should redeploy a known-good source commit through the same build/deployment flow. Schema v1 is unchanged and revisions remain immutable. Avoid destructive stack replacement. DynamoDB deletion protection and retain policies intentionally require operator intervention for removal.

Release gates still requiring actual AWS/Google access:

- Verify shared Google client callback registration and secret decryption by the deployed auth role.
- Complete allowed Workspace login; reject personal Gmail, another Workspace and an email-domain lookalike; check logout/revocation and session expiry.
- Save/reopen on a second account/device, force a live concurrent revision conflict and retry an ambiguous save. Verify existing immutable revisions remain intact.
- Confirm DynamoDB transaction/IAM behavior, CloudFront cookies/no-store behavior, CSP including the worker, Route 53 and ACM validation.
- Complete/record a backup restore drill if an approved backup service is later enabled.
- Review dependency advisories and deployment diff; verify costs, quota headroom and the approved admin subject list.

Dependency audit for the integrated 0.16.1 release: both `npm audit --omit=dev --audit-level=moderate` and `npm audit --audit-level=moderate` report zero advisories after a fresh install. The concurrent main update to CDK 2.278.0 resolves the earlier bundled minimatch finding. Repeat both audits for subsequent releases; these results describe this checked lockfile and the advisory data available on November 20, 2026.

## Release verification (0.16)

[Release verification details](RELEASE-0.16.md) record the clean install, production dependency audit, 173-test suite, published-worker execution, hosted document round trip, builds and CDK synthesis. The lockfile's nested Rapier development dependency checksum was corrected against npm metadata. The concurrent main update's Rapier 0.21.0, admin-email configuration and automatic FMEA-style deployment workflow are retained. Integration version is app 0.16.1 / engine 0.12.0. On November 20, 2026 the public hostname returned ENOTFOUND, and this workspace had no AWS credentials. Preflight now validates AWS account and region only, with no secret lookup; see [deployment authorization details](AWS-OIDC.md). Live deployment/login/DynamoDB/alert/restore checks remain outstanding.

## State documents (0.9)

Robot schema v1 now includes optional named subsystem states, state transitions/layout and state-specific action references. Legacy robots migrate to a Default state while preserving prior collision flags. The backend validates exactly one default per subsystem, bounds the new collections and retains the definitions in immutable revisions. The season manifest advertises `subsystem-states`; the frontend checks this capability before saving so an older backend cannot silently strip state definitions. Deploy the backend before the new frontend; the CDK stack dependency enforces this order when deploying all stacks.

## Not Pressed triggers (0.11)

State and Travel Path transitions accept `not-pressed` in addition to `hold` and `press`. The manifest advertises `not-pressed-trigger`; the frontend checks for this capability before saving a design that uses it. Deploy the updated backend before the frontend. The offline bundle uses the same trigger evaluation locally and needs no backend deployment.

Travel Path transitions also accept `automatic`, advertised as `automatic-trigger` and checked the same way before saving. State transitions reject it.

A state transition may use the reserved source `any-state`, advertised as `any-state-transitions` and checked before saving. It is not a stored state, cannot be a target, and may have a `stateLayout` position.

## Targeting settings (0.12)

Subsystems retain optional targetingMode and targetingFreedom fields. Modes are manual, turret, sotm-turret and aim-with-drivetrain. Freedom is a total angular range in radians from 0 to 2π; the inspector displays degrees. Missing settings migrate to Manual and 360°. The API bounds and preserves both fields. The season manifest advertises subsystem-targeting, which the frontend requires before saving automatic targeting or a non-default stored range. Deploy the backend before the frontend. No deployment was performed as part of this local update.

## Season fields and typed pieces (0.13)

`GET /api/seasons` lists REEFSCAPE and Practice Lab; authenticated season detail endpoints expose trusted fixed geometry, piece definitions and default editable field settings. Manifest geometry uses SI with inch display units. Robot documents can contain field.scoringElements and field.sources, action accepts arrays and per-edge pieceType. The API bounds these collections, validates type compatibility and rejects geometry injected into editable field settings. Existing robot season IDs remain immutable, and listing/cursors stay isolated by season.

Clients require season-field-v1 and typed-pieces capabilities for the new season. Deploy the updated backend before publishing its frontend. The explicit offline build includes the same trusted season fixtures locally. Browser recovery moves to v2 and does not attempt to recover the old local workspace. No AWS deployment was performed for this update.

## Piece physics settings (0.14)

Field configuration accepts an optional bounciness record keyed by valid piece types for that robot's season. Values must be finite numbers from 0 to 1; missing values default to 0.35. The API preserves these settings in immutable robot revisions and advertises piece-physics-v2. The client refuses to save these settings to an older backend that would discard them. Existing browser data remains in the v2 namespace. REEFSCAPE fixture version 1.1.0 centers hanging elements and uses hollow Coral geometry; engine version 0.9.0 identifies the changed collision behavior.
